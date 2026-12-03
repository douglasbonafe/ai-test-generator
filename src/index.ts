#!/usr/bin/env node
/**
 * index.ts — CLI entry point
 *
 * Usage:
 *   npx ts-node src/index.ts --url https://example.com/login
 *   npx ts-node src/index.ts --url https://app.com --with-auth --output tests/generated
 */

import { program } from "commander";
import chalk from "chalk";
import ora from "ora";
import path from "path";
import { loadConfig } from "./config";
import { PageAnalyzer } from "./analyzer";
import { TestGenerator } from "./generator";
import { hasErrors } from "./validate";
import { PageAnalysis, GenerationResult } from "./types";

// ---------------------------------------------------------------------------
// CLI definition
// ---------------------------------------------------------------------------

program
  .name("ai-test-gen")
  .description("AI-powered Playwright test generator")
  .version("1.0.0")
  .requiredOption("-u, --url <url>", "Target URL to analyze and generate tests for")
  .option(
    "-o, --output <dir>",
    "Output directory for generated test files",
    "tests/generated"
  )
  .option(
    "--with-auth",
    "Generate an auth setup file (requires AUTH_* env vars)",
    false
  )
  .option("--show-flows", "Print identified flows before generating code", false)
  .parse(process.argv);

const options = program.opts<{
  url: string;
  output: string;
  withAuth: boolean;
  showFlows: boolean;
}>();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function printBanner(): void {
  console.log(
    chalk.bold.cyan(`
╔════════════════════════════════════════╗
║      AI Test Generator  v1.0.0         ║
║  Playwright × TypeScript × LLM         ║
╚════════════════════════════════════════╝
`)
  );
}

function printSummary(analysis: PageAnalysis, result: GenerationResult): void {
  console.log(chalk.bold("\n📄 Page Analysis Summary"));
  console.log(`  URL:        ${chalk.cyan(analysis.url)}`);
  console.log(`  Title:      ${analysis.title}`);
  console.log(`  Page type:  ${chalk.yellow(analysis.pageType)}`);
  console.log(`  Forms:      ${analysis.forms.length}`);
  console.log(`  Buttons:    ${analysis.buttons.length}`);
  console.log(`  Links:      ${analysis.links.length}`);

  console.log(chalk.bold("\n🤖 AI Generation Summary"));
  console.log(`  Provider:   ${chalk.yellow(result.provider)}`);
  console.log(`  Model:      ${result.model}`);
  console.log(`  Tokens:     ${result.tokensUsed.toLocaleString()}`);

  console.log(chalk.bold("\n📝 Identified User Flows"));
  result.flows.forEach((flow, i) => {
    const priority =
      flow.priority === "high"
        ? chalk.red("HIGH")
        : flow.priority === "medium"
        ? chalk.yellow("MED ")
        : chalk.gray("LOW ");
    console.log(`  [${priority}] ${i + 1}. ${flow.name}`);
    console.log(`         ${chalk.gray(flow.description)}`);
  });

  console.log(chalk.bold("\n✅ Generated Files"));
  console.log(`  Tests:      ${chalk.green(result.testFilePath)}`);
  if (result.authSetupFilePath) {
    console.log(`  Auth setup: ${chalk.green(result.authSetupFilePath)}`);
  }

  console.log(chalk.bold("\n🔎 Review of the generated spec"));
  if (result.issues.length === 0) {
    console.log(chalk.green("  No issues: every test asserts, and every checked locator exists on the page."));
  }
  for (const issue of result.issues) {
    const tag = issue.severity === "error" ? chalk.red("ERROR") : chalk.yellow("WARN ");
    const where = issue.test ? ` [${issue.test}]` : "";
    console.log(`  ${tag} line ${issue.line} ${issue.rule}${where}: ${issue.message}`);
  }

  if (options.withAuth) {
    console.log(
      chalk.bold("\n🔐 Auth Setup Notes\n") +
        chalk.gray(
          "  With AUTH_EMAIL and AUTH_PASSWORD set, `npx playwright test` runs auth.setup.ts\n" +
            "  first (the auth-setup project) and the suite reuses the saved session from: " +
            (process.env.STORAGE_STATE_PATH ?? ".auth/state.json") +
            "\n  Make sure AUTH_EMAIL, AUTH_PASSWORD, AUTH_URL are set."
        )
    );
  }

  console.log(
    chalk.bold("\n🚀 Next Steps\n") +
      chalk.gray(
        "  1. Review generated tests in " +
          options.output +
          "\n" +
          "  2. Copy secrets.example.env to .env and fill in your values\n" +
          "  3. Run: npx playwright test\n" +
          "  4. View report: npx playwright show-report"
      )
  );
}

// ---------------------------------------------------------------------------
// Main execution
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  printBanner();

  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(chalk.red(`\n❌ Configuration error: ${(err as Error).message}`));
    console.error(
      chalk.gray("  Copy secrets.example.env to .env and fill in the required values.")
    );
    process.exit(1);
  }

  const outputDir = path.resolve(options.output);
  const analyzer = new PageAnalyzer(config);
  const generator = new TestGenerator(config);

  // Step 1 — Analyze the page
  let analysis: PageAnalysis;
  const analyzeSpinner = ora({
    text: `Analyzing ${chalk.cyan(options.url)} with Playwright...`,
    prefixText: "  ",
  }).start();

  try {
    analysis = await analyzer.analyze(options.url);
    analyzeSpinner.succeed(
      `Page analyzed: ${chalk.yellow(analysis.pageType)} page with ${analysis.forms.length} form(s)`
    );
  } catch (err) {
    analyzeSpinner.fail(`Failed to analyze page: ${(err as Error).message}`);
    process.exit(1);
  } finally {
    await analyzer.close();
  }

  if (options.showFlows) {
    console.log(chalk.bold("\n📊 Raw Page Analysis (for debugging)"));
    console.log(JSON.stringify({ ...analysis, rawHtml: "[truncated]" }, null, 2));
  }

  // Step 2 — Generate tests via LLM
  const genSpinner = ora({
    text: `Generating tests with ${chalk.yellow(config.provider)}/${chalk.yellow(config.model)}...`,
    prefixText: "  ",
  }).start();

  let result: GenerationResult;
  try {
    result = await generator.generate(analysis, options.withAuth, outputDir);
    genSpinner.succeed(
      `Tests generated: ${result.flows.length} flows → ${chalk.green(result.testFilePath)}`
    );
  } catch (err) {
    genSpinner.fail(`Generation failed: ${(err as Error).message}`);
    console.error(chalk.red((err as Error).stack ?? ""));
    process.exit(1);
  }

  printSummary(analysis, result);

  if (hasErrors(result.issues)) {
    console.error(chalk.red("\n❌ The generated spec failed review. Fix or regenerate it before running it."));
    process.exit(2);
  }
}

main().catch((err) => {
  console.error(chalk.red(`\nUnexpected error: ${err.message}`));
  process.exit(1);
});
