/**
 * generator.ts
 *
 * Orchestrates the multi-step LLM pipeline:
 *
 *   1. Flow identification  →  structured JSON of user flows
 *   2. Test code generation →  executable Playwright TypeScript
 *   3. Auth setup generation → auth.setup.ts for storageState
 *
 * Supports OpenAI (gpt-4o, etc.) and Anthropic (claude-*) interchangeably.
 * The interface is unified: both return { content: string, tokensUsed: number }.
 */

import path from "path";
import fs from "fs";
import {
  PageAnalysis,
  GenerationResult,
  UserFlow,
  Config,
} from "./types";
import {
  SYSTEM_FLOW_IDENTIFICATION,
  buildFlowIdentificationPrompt,
  SYSTEM_TEST_GENERATION,
  buildTestGenerationPrompt,
  SYSTEM_AUTH_SETUP,
  buildAuthSetupPrompt,
} from "./prompts";
import { parseFlows, stripCodeFences } from "./parse";
import { validateSpec } from "./validate";

interface LLMResponse {
  content: string;
  tokensUsed: number;
}

// ---------------------------------------------------------------------------
// Unified LLM caller
// ---------------------------------------------------------------------------

async function callLLM(
  config: Config,
  systemPrompt: string,
  userPrompt: string
): Promise<LLMResponse> {
  if (config.provider === "replay") {
    return callReplay(config.model, systemPrompt, userPrompt);
  }
  if (config.provider === "openai") {
    return callOpenAI(config, systemPrompt, userPrompt);
  }
  return callAnthropic(config, systemPrompt, userPrompt);
}

const REPLAY_STEPS: Record<string, string> = {
  [SYSTEM_FLOW_IDENTIFICATION]: "flows",
  [SYSTEM_TEST_GENERATION]: "tests",
  [SYSTEM_AUTH_SETUP]: "auth",
};
const REPLAY_RESPONSE_FILES: Record<string, string> = { flows: "flows.json", tests: "tests.ts.txt", auth: "auth.ts.txt" };

/**
 * Offline provider. Each step has a committed prompt and a hand-written
 * response. The response is returned only when the prompt the pipeline built
 * is byte-identical to the committed one, so a change in the analyzer or in a
 * prompt template fails the offline run instead of being masked by a canned
 * answer. REPLAY_UPDATE=1 rewrites the committed prompts (review the diff).
 */
export function callReplay(dir: string, systemPrompt: string, userPrompt: string): LLMResponse {
  const step = REPLAY_STEPS[systemPrompt];
  if (!step) throw new Error("replay: unknown system prompt");
  const promptFile = path.join(dir, `${step}.prompt.txt`);
  if (process.env.REPLAY_UPDATE === "1") {
    fs.writeFileSync(promptFile, userPrompt, "utf-8");
  }
  const expected = fs.readFileSync(promptFile, "utf-8");
  if (expected !== userPrompt) {
    const a = expected.split("\n");
    const b = userPrompt.split("\n");
    const i = a.findIndex((line, n) => line !== b[n]);
    const at = i === -1 ? a.length : i;
    throw new Error(
      `replay: the ${step} prompt differs from ${promptFile} at line ${at + 1}\n` +
        `  recorded: ${JSON.stringify(a[at] ?? "<end>")}\n` +
        `  built:    ${JSON.stringify(b[at] ?? "<end>")}\n` +
        "If the change is intended, run with REPLAY_UPDATE=1 and review the diff."
    );
  }
  const content = fs.readFileSync(path.join(dir, REPLAY_RESPONSE_FILES[step]), "utf-8");
  return { content, tokensUsed: 0 };
}

async function callOpenAI(
  config: Config,
  systemPrompt: string,
  userPrompt: string
): Promise<LLMResponse> {
  const OpenAI = (await import("openai")).default;
  const client = new OpenAI({ apiKey: config.openaiApiKey });

  const response = await client.chat.completions.create({
    model: config.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.2, // Low temperature for deterministic code
    max_tokens: 4096,
  });

  const content = response.choices[0]?.message?.content ?? "";
  const tokensUsed = response.usage?.total_tokens ?? 0;
  return { content, tokensUsed };
}

async function callAnthropic(
  config: Config,
  systemPrompt: string,
  userPrompt: string
): Promise<LLMResponse> {
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic({ apiKey: config.anthropicApiKey });

  const response = await client.messages.create({
    model: config.model,
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
    max_tokens: 4096,
  });

  const content =
    response.content[0]?.type === "text" ? response.content[0].text : "";
  const tokensUsed =
    response.usage.input_tokens + response.usage.output_tokens;
  return { content, tokensUsed };
}

// ---------------------------------------------------------------------------
// Step helpers
// ---------------------------------------------------------------------------

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/** "https://app.example.com:8443/login" -> "app_example_com_login.spec.ts" */
export function specFileName(url: string): string {
  const u = new URL(url);
  const slug = `${u.hostname}${u.pathname}`.replace(/\W+/g, "_").replace(/^_+|_+$/g, "");
  return `${slug || "page"}.spec.ts`;
}

// ---------------------------------------------------------------------------
// Main Generator class
// ---------------------------------------------------------------------------

export class TestGenerator {
  constructor(private config: Config) {}

  async generate(
    analysis: PageAnalysis,
    withAuth: boolean,
    outputDir: string
  ): Promise<GenerationResult> {
    let totalTokens = 0;

    // Step 1 — Identify user flows
    const flowResponse = await callLLM(
      this.config,
      SYSTEM_FLOW_IDENTIFICATION,
      buildFlowIdentificationPrompt(analysis)
    );
    totalTokens += flowResponse.tokensUsed;

    let flows: UserFlow[];
    try {
      flows = parseFlows(flowResponse.content);
    } catch (err) {
      throw new Error(
        `Failed to parse flow identification response: ${(err as Error).message}\nRaw LLM output:\n${flowResponse.content}`
      );
    }

    // Step 2 — Generate test code
    const testResponse = await callLLM(
      this.config,
      SYSTEM_TEST_GENERATION,
      buildTestGenerationPrompt(analysis, JSON.stringify({ flows }, null, 2))
    );
    totalTokens += testResponse.tokensUsed;
    const testCode = stripCodeFences(testResponse.content);

    // Step 3 — Auth setup, only when asked for
    let authSetupCode: string | undefined;
    if (withAuth) {
      const authResponse = await callLLM(this.config, SYSTEM_AUTH_SETUP, buildAuthSetupPrompt(analysis));
      totalTokens += authResponse.tokensUsed;
      authSetupCode = stripCodeFences(authResponse.content);
    }

    // Persist to disk. Files are written even when review finds issues, so they can be inspected.
    const testFilePath = path.join(outputDir, specFileName(analysis.url));
    ensureDir(testFilePath);
    fs.writeFileSync(testFilePath, testCode, "utf-8");
    let authSetupFilePath: string | undefined;
    if (authSetupCode !== undefined) {
      authSetupFilePath = path.join(outputDir, "auth.setup.ts");
      fs.writeFileSync(authSetupFilePath, authSetupCode, "utf-8");
    }

    return {
      flows,
      testCode,
      authSetupCode,
      testFilePath,
      authSetupFilePath,
      model: this.config.model,
      provider: this.config.provider,
      tokensUsed: totalTokens,
      issues: validateSpec(testCode, analysis),
    };
  }
}
