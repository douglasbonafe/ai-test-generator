# AI Test Generator

> Point it at a URL. Get working Playwright tests.

An AI-powered CLI tool that crawls any web page with Playwright, extracts its structure, and uses an LLM (OpenAI or Anthropic) to generate a full suite of typed, executable Playwright tests in TypeScript — including auth setup, negative tests, and edge cases.

```
$ npx ts-node src/index.ts --url https://yourapp.com/login --with-auth

  Analyzing https://yourapp.com/login with Playwright...  ✔ login page, 1 form
  Generating tests with openai/gpt-4o...                  ✔ 6 flows → tests/generated/yourapp.spec.ts

  Identified Flows:
  [HIGH] 1. valid_login           — User logs in with correct credentials
  [HIGH] 2. invalid_credentials   — Login fails with wrong password
  [HIGH] 3. empty_fields          — Form validates required fields
  [MED ] 4. forgot_password       — Password reset flow is accessible
  [MED ] 5. remember_me           — Session persists across page reload
  [LOW ] 6. redirect_after_login  — User lands on dashboard after login
```

---

## Table of Contents

- [Architecture](#architecture)
- [Prompt Engineering Design](#prompt-engineering-design)
- [Setup](#setup)
- [Secrets Configuration](#secrets-configuration)
- [Usage](#usage)
- [GitHub Actions CI](#github-actions-ci)
- [Generated File Structure](#generated-file-structure)
- [Adding Support for New AI Models](#adding-support-for-new-ai-models)

---

## Architecture

```
src/
├── index.ts       CLI — parses flags, wires up analyzer + generator, prints summary
├── config.ts      Loads and validates all config from environment variables
├── types.ts       TypeScript interfaces (PageAnalysis, UserFlow, GenerationResult, …)
├── analyzer.ts    Playwright-based page crawler — extracts forms, buttons, links, text
├── prompts.ts     All prompt templates — isolated for auditability and iteration
└── generator.ts   LLM pipeline orchestrator — calls OpenAI/Anthropic, writes files

tests/generated/   Output directory for generated test files
.github/workflows/ CI workflow (generate + run)
```

**Data flow:**

```
URL
 └─► PageAnalyzer (Playwright headless)
       └─► PageAnalysis (structured DOM snapshot)
             └─► LLM Step 1: Flow Identification
                   └─► UserFlow[] (JSON)
                         └─► LLM Step 2: Test Code Generation
                               └─► *.spec.ts  +  auth.setup.ts
```

---

## Prompt Engineering Design

This is the core intellectual work of the project. The generator uses a **two-step chain-of-thought pipeline** instead of asking for code directly.

### Why two steps?

Asking an LLM "generate Playwright tests for this page" in a single prompt produces shallow, happy-path-only tests. The model jumps to code before reasoning about what *should* be tested.

By splitting the task, the model is forced to reason first:

**Step 1 — Flow Identification** (`prompts.ts: buildFlowIdentificationPrompt`)

The model receives a structured description of the page (forms, fields, labels, visible text) and must output a JSON array of `UserFlow` objects before writing any code. Each flow has a name, description, step sequence, expected outcome, and priority.

This step surfaces:
- Negative tests (invalid input, empty fields)
- Security-adjacent flows (brute force lock, unauthorized redirects)
- Edge cases the developer might not have specified

**Step 2 — Test Code Generation** (`prompts.ts: buildTestGenerationPrompt`)

The model receives both the page analysis AND the flows from Step 1. It now generates TypeScript with the full context of what flows need coverage. The system prompt enforces:
- `getByRole` / `getByLabel` over brittle CSS selectors
- Independent tests (no shared state)
- Explicit assertions on every test
- Auth handled by `storageState` — never inside test bodies

**Step 3 — Auth Setup Generation** (`prompts.ts: buildAuthSetupPrompt`)

Generates `auth.setup.ts` which logs in once and saves the session. All regular tests consume this state without re-authenticating. Runs as a separate Playwright project with the `auth-setup` project name.

### Low temperature

OpenAI calls use `temperature: 0.2`. Code generation needs consistency, not creativity. Higher temperatures produce syntactically unstable TypeScript.

### Selector extraction

The analyzer passes concrete selectors to the code generation prompt (extracted from the live DOM), not descriptions. This reduces hallucinated selectors significantly.

---

## Setup

**Prerequisites:** Node.js 18+, npm 8+

```bash
# 1. Clone and install
git clone https://github.com/douglasbonafe/ai-test-generator
cd ai-test-generator
npm install

# 2. Install Playwright browsers
npx playwright install chromium firefox

# 3. Configure secrets
cp secrets.example.env .env
# Edit .env with your values (see next section)
```

---

## Secrets Configuration

All secrets live in `.env` (locally) and GitHub repository secrets (in CI). The file is **never committed** — `.gitignore` excludes it.

### Local development

```bash
cp secrets.example.env .env
```

Edit `.env`:

| Variable | Required | Description |
|---|---|---|
| `AI_PROVIDER` | Yes | `openai` or `anthropic` |
| `OPENAI_API_KEY` | If provider=openai | Your OpenAI API key |
| `ANTHROPIC_API_KEY` | If provider=anthropic | Your Anthropic API key |
| `AI_MODEL` | No | Model name (defaults: `gpt-4o` / `claude-3-5-sonnet-20241022`) |
| `BASE_URL` | Yes | Base URL of the app under test |
| `AUTH_URL` | If `--with-auth` | URL of the login page |
| `AUTH_EMAIL` | If `--with-auth` | Test account email/username |
| `AUTH_PASSWORD` | If `--with-auth` | Test account password |
| `AUTH_EMAIL_SELECTOR` | No | Override CSS selector for email field |
| `AUTH_PASSWORD_SELECTOR` | No | Override CSS selector for password field |
| `AUTH_SUBMIT_SELECTOR` | No | Override CSS selector for submit button |
| `STORAGE_STATE_PATH` | No | Path for session state file (default: `.auth/state.json`) |
| `HEADLESS` | No | `true` (default) or `false` for visible browser |

### GitHub Actions secrets

In your repository: **Settings → Secrets and variables → Actions → New repository secret**

Add the same variables as above. The workflow reads them as `${{ secrets.VARIABLE_NAME }}`.

The auth state file (`.auth/state.json`) is **never uploaded** to GitHub. The CI recreates it at the start of each run via `auth.setup.ts`.

---

## Usage

### Generate tests for a public page

```bash
npx ts-node src/index.ts --url https://example.com
```

### Generate tests for a page that requires login

```bash
# Make sure AUTH_* vars are set in .env
npx ts-node src/index.ts --url https://app.example.com/dashboard --with-auth
```

### Debug: show identified flows and raw analysis

```bash
npx ts-node src/index.ts --url https://example.com/login --show-flows
```

### Custom output directory

```bash
npx ts-node src/index.ts --url https://example.com --output e2e/tests
```

### Run the generated tests

```bash
# Run all generated tests
npx playwright test

# Run with visible browser (useful for debugging generated selectors)
HEADLESS=false npx playwright test

# Open the HTML report
npx playwright show-report
```

### All CLI options

```
Options:
  -u, --url <url>       Target URL to analyze and generate tests for  (required)
  -o, --output <dir>    Output directory for generated test files      (default: tests/generated)
  --with-auth           Generate an auth setup file                    (default: false)
  --show-flows          Print identified flows before generating code  (default: false)
  -V, --version         Output the version number
  -h, --help            Display help
```

---

## GitHub Actions CI

`.github/workflows/ai-tests.yml` runs on every push, on every pull request and **every Monday**. It needs **no API key**:

| Job | What it proves |
|---|---|
| Secret scan | gitleaks finds no credential anywhere in the git history |
| Pipeline | The real analyzer opens the fixture site, the generator writes the spec, and the spec passes in Chromium |
| Self-test | The generated spec **fails** on each of 5 injected defects, and the right test is the one that fails |
| Live generation | Manual only. Calls a real model, using repository secrets |

The offline run uses `AI_PROVIDER=replay`. Its responses in `fixtures/replay/` are **hand-written**, so this CI verifies the analyzer, the pipeline and the generated suite. It does **not** measure how good a given model is at writing tests; use the manual live job for that.

```bash
npm ci
npx playwright install chromium
npm test               # generate from the fixture site, then run
npm run test:selftest  # every injected defect must be caught
```

For the live job, set `AI_PROVIDER` and `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` under **Settings > Secrets and variables > Actions**.

---

## Generated File Structure

After running, `tests/generated/` contains:

```
tests/generated/
├── auth.setup.ts          # Logs in once, saves .auth/state.json
└── yourapp_com.spec.ts    # All user flow tests for the target page
```

Example of generated output for a login page:

```typescript
import { test, expect } from "@playwright/test";

test.describe("Login Page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
  });

  test("valid_login — user logs in with correct credentials", async ({ page }) => {
    // Auth is handled by storageState in playwright.config.ts
    // This test verifies the post-login state is correct
    await expect(page).toHaveURL(/dashboard/);
    await expect(page.getByRole("heading", { name: /welcome/i })).toBeVisible();
  });

  test("invalid_credentials — login fails with wrong password", async ({ page }) => {
    await page.getByLabel("Email").fill("user@example.com");
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: /sign in/i }).click();

    // Should stay on login page and show error
    await expect(page).toHaveURL(/login/);
    await expect(
      page.getByText(/invalid credentials|incorrect password/i)
    ).toBeVisible();
  });

  // ...more tests
});
```

---

## Adding Support for New AI Models

Add the provider/model in `src/generator.ts` inside `callLLM()`. The unified interface (`systemPrompt + userPrompt → { content, tokensUsed }`) makes adding new providers straightforward without touching any prompt logic.
