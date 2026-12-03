import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFlows, stripCodeFences } from "../../src/parse";

const flow = (over: Record<string, unknown> = {}) => ({
  name: "valid_login",
  description: "A known account signs in",
  steps: ["Fill both fields", "Submit"],
  expectedOutcome: "Welcome heading is shown",
  priority: "high",
  ...over,
});

test("stripCodeFences removes a typescript fence and keeps the body intact", () => {
  assert.equal(stripCodeFences("```typescript\nconst a = 1;\nconst b = 2;\n```"), "const a = 1;\nconst b = 2;");
});

test("stripCodeFences leaves unfenced code alone, including inner backticks", () => {
  const code = "const s = `x`;\nconst t = '```';";
  assert.equal(stripCodeFences(code), code);
});

test("parseFlows accepts a fenced JSON response", () => {
  const flows = parseFlows("```json\n" + JSON.stringify({ flows: [flow()] }) + "\n```");
  assert.deepEqual(flows.map((f) => [f.name, f.priority, f.steps.length]), [["valid_login", "high", 2]]);
});

test("parseFlows rejects a priority outside high/medium/low", () => {
  assert.throws(() => parseFlows(JSON.stringify({ flows: [flow({ priority: "urgent" })] })), /flows\.0\.priority/);
});

test("parseFlows rejects a flow without steps", () => {
  assert.throws(() => parseFlows(JSON.stringify({ flows: [flow({ steps: [] })] })), /flows\.0\.steps/);
});

test("parseFlows rejects a name that cannot become a test title prefix", () => {
  assert.throws(() => parseFlows(JSON.stringify({ flows: [flow({ name: "Valid login" })] })), /snake_case/);
});

test("parseFlows rejects duplicate flow names", () => {
  assert.throws(() => parseFlows(JSON.stringify({ flows: [flow(), flow()] })), /duplicate flow name: valid_login/);
});

test("parseFlows rejects an empty list and prose around the JSON", () => {
  assert.throws(() => parseFlows(JSON.stringify({ flows: [] })), /no flows/);
  assert.throws(() => parseFlows("Here are the flows: {}"), /not valid JSON/);
});
