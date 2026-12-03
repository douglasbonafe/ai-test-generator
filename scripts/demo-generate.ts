// Offline end-to-end run of the real pipeline, with no API key:
// fixture server -> PageAnalyzer (Chromium) -> prompts -> replay provider -> parse -> files -> review.
// The replay provider answers only if the prompts built from the live page match the
// committed ones, so an analyzer or prompt regression fails here.
import { spawn } from "child_process";
import { PageAnalyzer } from "../src/analyzer";
import { TestGenerator } from "../src/generator";
import { loadConfig } from "../src/config";

const PORT = "43174";

async function waitForServer(url: string): Promise<void> {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`fixture server did not start at ${url}`);
}

async function main(): Promise<void> {
  process.env.AI_PROVIDER = "replay";
  process.env.AI_MODEL = "";
  process.env.STORAGE_STATE_PATH = ".auth/none.json";
  const url = `http://127.0.0.1:${PORT}/`;
  const server = spawn("node", ["fixtures/server.mjs"], {
    env: { ...process.env, PORT, FIXTURE_BUG: "" },
    stdio: "inherit",
  });
  const config = loadConfig();
  const analyzer = new PageAnalyzer(config);
  try {
    await waitForServer(url);
    const analysis = await analyzer.analyze(url);
    await analyzer.close();
    const result = await new TestGenerator(config).generate(analysis, true, "tests/generated");
    console.log(`Analyzed "${analysis.title}" as a ${analysis.pageType} page`);
    console.log(`Generated ${result.flows.length} flows -> ${result.testFilePath}`);
    for (const issue of result.issues) console.error(`${issue.severity} ${issue.rule} line ${issue.line}: ${issue.message}`);
    if (result.issues.length > 0) throw new Error("the generated spec failed review");
  } finally {
    await analyzer.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
