import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { callReplay, specFileName, TestGenerator } from "../../src/generator";
import { SYSTEM_FLOW_IDENTIFICATION, buildFlowIdentificationPrompt } from "../../src/prompts";
import { Config } from "../../src/types";
import { signInAnalysis } from "./helpers";

const FIXTURE_REPLAY = path.join(__dirname, "../../fixtures/replay");

/** A throwaway replay directory with chosen responses; prompts are recorded on first use. */
function cassette(responses: { flows: string; tests: string; auth?: string }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "replay-"));
  fs.writeFileSync(path.join(dir, "flows.json"), responses.flows);
  fs.writeFileSync(path.join(dir, "tests.ts.txt"), responses.tests);
  fs.writeFileSync(path.join(dir, "auth.ts.txt"), responses.auth ?? "");
  return dir;
}

const config = (dir: string): Config => ({ provider: "replay", model: dir, headless: true, storageStatePath: ".auth/none.json" });

async function generate(dir: string, withAuth: boolean) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "out-"));
  process.env.REPLAY_UPDATE = "1";
  try {
    return { out, result: await new TestGenerator(config(dir)).generate(signInAnalysis(), withAuth, out) };
  } finally {
    delete process.env.REPLAY_UPDATE;
  }
}

const FLOWS = JSON.stringify({
  flows: [{ name: "empty_fields", description: "d", steps: ["Submit"], expectedOutcome: "error", priority: "high" }],
});

test("replay returns the recorded response when the built prompt matches the committed one", () => {
  const prompt = buildFlowIdentificationPrompt(signInAnalysis());
  const response = callReplay(FIXTURE_REPLAY, SYSTEM_FLOW_IDENTIFICATION, prompt);
  assert.match(response.content, /"name": "lockout"/);
});

test("replay refuses a prompt that drifted and names the first differing line", () => {
  const analysis = signInAnalysis();
  analysis.forms[0].fields[0].label = "Email";
  assert.throws(
    () => callReplay(FIXTURE_REPLAY, SYSTEM_FLOW_IDENTIFICATION, buildFlowIdentificationPrompt(analysis)),
    /flows prompt differs .* at line 12[\s\S]*recorded: .*label=\\"Work email\\"[\s\S]*built: .*label=\\"Email\\"/
  );
});

test("replay rejects a system prompt it has no recording for", () => {
  assert.throws(() => callReplay(FIXTURE_REPLAY, "You are a poet.", "x"), /unknown system prompt/);
});

test("generate writes the fence-stripped spec, skips auth unless asked, and reviews the spec", async () => {
  const spec = 'import { test, expect } from "@playwright/test";\ntest("empty_fields: refused", async ({ page }) => { await page.goto("/"); });';
  const { out, result } = await generate(cassette({ flows: FLOWS, tests: "```ts\n" + spec + "\n```" }), false);
  assert.equal(result.testFilePath, path.join(out, "127_0_0_1.spec.ts"));
  assert.equal(fs.readFileSync(result.testFilePath, "utf-8"), spec);
  assert.equal(result.authSetupFilePath, undefined);
  assert.equal(fs.existsSync(path.join(out, "auth.setup.ts")), false);
  assert.deepEqual(result.issues.map((i) => i.rule), ["no-assertion"]);
  assert.deepEqual(result.flows.map((f) => f.name), ["empty_fields"]);
});

test("generate writes auth.setup.ts when asked", async () => {
  const { out, result } = await generate(cassette({ flows: FLOWS, tests: "x", auth: "```typescript\nAUTH\n```" }), true);
  assert.equal(result.authSetupFilePath, path.join(out, "auth.setup.ts"));
  assert.equal(fs.readFileSync(result.authSetupFilePath!, "utf-8"), "AUTH");
});

test("generate stops before writing anything when the flows response is malformed", async () => {
  const dir = cassette({ flows: '{"flows": [{"name": "x"}]}', tests: "never used" });
  await assert.rejects(generate(dir, false), /Failed to parse flow identification response: .*flows\.0/);
  // the test-generation step was never reached, so its prompt was never recorded
  assert.equal(fs.existsSync(path.join(dir, "tests.prompt.txt")), false);
});

test("specFileName keeps host and path so two pages of one site do not overwrite each other", () => {
  assert.equal(specFileName("https://app.example.com:8443/login"), "app_example_com_login.spec.ts");
  assert.equal(specFileName("https://app.example.com/settings/billing/"), "app_example_com_settings_billing.spec.ts");
  assert.equal(specFileName("http://127.0.0.1:43174/"), "127_0_0_1.spec.ts");
});
