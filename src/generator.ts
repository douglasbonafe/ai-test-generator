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
    return callReplay(systemPrompt);
  }
  if (config.provider === "openai") {
    return callOpenAI(config, systemPrompt, userPrompt);
  }
  return callAnthropic(config, systemPrompt, userPrompt);
}

/** Offline provider: committed, hand-written responses. Needs no key and no network. */
function callReplay(systemPrompt: string): LLMResponse {
  const files: Record<string, string> = {
    [SYSTEM_FLOW_IDENTIFICATION]: "flows.json",
    [SYSTEM_TEST_GENERATION]: "tests.ts.txt",
    [SYSTEM_AUTH_SETUP]: "auth.ts.txt",
  };
  const file = path.join(__dirname, "..", "fixtures", "replay", files[systemPrompt]);
  return { content: fs.readFileSync(file, "utf-8"), tokensUsed: 0 };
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

function parseFlowsJson(raw: string): UserFlow[] {
  // Strip possible markdown fences that some models add despite instructions
  const cleaned = raw
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```$/m, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed.flows)) {
    throw new Error("LLM returned unexpected flows structure");
  }
  return parsed.flows as UserFlow[];
}

function stripCodeFences(code: string): string {
  return code
    .replace(/^```(?:typescript|ts)?\s*/m, "")
    .replace(/\s*```$/m, "")
    .trim();
}

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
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
      flows = parseFlowsJson(flowResponse.content);
    } catch (err) {
      throw new Error(
        `Failed to parse flow identification response.\nRaw LLM output:\n${flowResponse.content}\n\nError: ${err}`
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

    // Step 3 — Generate auth setup (always generated; only useful when --with-auth)
    const authResponse = await callLLM(
      this.config,
      SYSTEM_AUTH_SETUP,
      buildAuthSetupPrompt(analysis)
    );
    totalTokens += authResponse.tokensUsed;

    const authSetupCode = stripCodeFences(authResponse.content);

    // Persist to disk
    const safeName = new URL(analysis.url).hostname.replace(/\W+/g, "_");
    const testFilePath = path.join(outputDir, `${safeName}.spec.ts`);
    const authSetupFilePath = path.join(outputDir, "auth.setup.ts");

    ensureDir(testFilePath);
    fs.writeFileSync(testFilePath, testCode, "utf-8");
    fs.writeFileSync(authSetupFilePath, authSetupCode, "utf-8");

    return {
      flows,
      testCode,
      authSetupCode,
      testFilePath,
      authSetupFilePath,
      model: this.config.model,
      provider: this.config.provider,
      tokensUsed: totalTokens,
    };
  }
}
