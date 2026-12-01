// Runs the real analyzer and generator against the fixture site, with no API key.
import { spawn } from "child_process";
import { PageAnalyzer } from "../src/analyzer";
import { TestGenerator } from "../src/generator";
import { loadConfig } from "../src/config";

async function main(): Promise<void> {
  process.env.AI_PROVIDER = "replay";
  process.env.AI_MODEL = "";
  process.env.STORAGE_STATE_PATH = ".auth/none.json";
  const url = "http://127.0.0.1:43174/";
  const server = spawn("node", ["fixtures/server.mjs"], {
    env: { ...process.env, PORT: "43174", FIXTURE_BUG: "" },
    stdio: "inherit",
  });
  const config = loadConfig();
  const analyzer = new PageAnalyzer(config);
  try {
    await new Promise((r) => setTimeout(r, 1000));
    const analysis = await analyzer.analyze(url);
    // Guard the analyzer itself: a silent extraction failure must break the build.
    const names = analysis.forms[0]?.fields.map((f) => f.name);
    if (analysis.pageType !== "login" || names?.join() !== "email,password") {
      throw new Error(`Analyzer regression: ${analysis.pageType} [${names}]`);
    }
    const result = await new TestGenerator(config).generate(analysis, false, "tests/generated");
    console.log(`Generated ${result.flows.length} flows -> ${result.testFilePath}`);
  } finally {
    await analyzer.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
