/**
 * prompts.ts
 *
 * All prompt templates used in the generation pipeline.
 * Separated from generator.ts to make prompt engineering explicit and auditable.
 *
 * Pipeline uses a 2-step chain-of-thought strategy:
 *  Step 1 — FLOW IDENTIFICATION: ask the LLM to reason about what user flows exist
 *  Step 2 — TEST GENERATION: give it the flows and ask for executable Playwright code
 *
 * Why two steps?
 *  Asking for code directly skips reasoning and produces shallow tests.
 *  Forcing "identify flows first" makes the model think about edge cases, error states,
 *  and negative tests before writing a single line of code.
 */

import { PageAnalysis } from "./types";

// ---------------------------------------------------------------------------
// Prompt 1: Identify user flows from page analysis
// ---------------------------------------------------------------------------

export const SYSTEM_FLOW_IDENTIFICATION = `You are a senior QA engineer and test architect.
Your job is to analyze a web page structure and identify ALL meaningful user flows worth testing.

Think beyond the happy path. For every interaction, consider:
- The success scenario (happy path)
- Boundary conditions and edge cases
- Error states (network errors, invalid input, empty states)
- Security-relevant flows (e.g., brute force, unauthorized access)
- Accessibility-critical flows

Be thorough but realistic — focus on flows that provide real regression value.

Output ONLY valid JSON. No markdown, no explanation outside the JSON.`;

export function buildFlowIdentificationPrompt(analysis: PageAnalysis): string {
  const formsDescription = analysis.forms
    .map((form, i) => {
      const fields = form.fields
        .map((f) => `    - ${f.tag}[type=${f.type || "text"}] name="${f.name || ""}" placeholder="${f.placeholder || ""}" label="${f.label || ""}"`)
        .join("\n");
      return `  Form ${i + 1} (action: ${form.action || "none"}, method: ${form.method || "none"}):\n${fields}\n    Submit: ${form.submitButton?.text || "unknown"}`;
    })
    .join("\n\n");

  const buttonsDescription = analysis.buttons
    .slice(0, 10)
    .map((b) => `  - "${b.text || b.ariaLabel || b.tag}"`)
    .join("\n");

  const linksDescription = analysis.links
    .slice(0, 15)
    .map((l) => `  - "${l.text}" → ${l.href}`)
    .join("\n");

  return `Analyze this web page and identify all testable user flows.

PAGE DETAILS:
  URL: ${analysis.url}
  Title: ${analysis.title}
  Page type detected: ${analysis.pageType}
  H1: ${analysis.h1 || "none"}
  Headings: ${analysis.headings.slice(0, 5).join(" | ")}

FORMS FOUND:
${formsDescription || "  (none)"}

BUTTONS:
${buttonsDescription || "  (none)"}

NAVIGATION LINKS:
${linksDescription || "  (none)"}

VISIBLE TEXT EXCERPT:
  ${analysis.visibleText.slice(0, 800)}

Return a JSON object with this exact schema:
{
  "flows": [
    {
      "name": "short snake_case identifier",
      "description": "one sentence describing the flow",
      "steps": ["step 1", "step 2", "..."],
      "expectedOutcome": "what should happen if the flow succeeds",
      "priority": "high | medium | low"
    }
  ]
}

Include high-priority negative tests (invalid credentials, empty fields, etc.).`;
}

// ---------------------------------------------------------------------------
// Prompt 2: Generate Playwright test code from identified flows
// ---------------------------------------------------------------------------

export const SYSTEM_TEST_GENERATION = `You are a senior SDET who writes clean, maintainable Playwright tests in TypeScript.

Rules you MUST follow:
1. Use @playwright/test (import { test, expect } from "@playwright/test")
2. Use descriptive test names that read like specifications
3. Each test must be independent — no shared mutable state between tests
4. Use getByRole, getByLabel, getByPlaceholder over CSS selectors when possible
5. Add waitFor calls before assertions on dynamic content
6. Include proper expect assertions for EVERY test — never just navigate and return
7. Group related tests inside describe blocks
8. Use test.beforeEach only for navigation, never for auth (auth is handled by storageState)
9. Add helpful comments explaining WHY, not WHAT
10. For negative tests, assert error messages explicitly

Output ONLY the TypeScript file content. No markdown fences, no explanation.`;

export function buildTestGenerationPrompt(
  analysis: PageAnalysis,
  flowsJson: string
): string {
  const formsContext = analysis.forms
    .map((form, i) => {
      const fields = form.fields
        .map((f) => `    ${f.tag} selector="${f.selector}" label="${f.label || f.placeholder || f.name || "?"}"`)
        .join("\n");
      return `  Form ${i + 1}:\n${fields}\n    Submit selector: ${form.submitButton?.selector || 'button[type="submit"]'}`;
    })
    .join("\n");

  return `Generate a complete Playwright TypeScript test file for the following page.

TARGET PAGE: ${analysis.url}
PAGE TITLE: ${analysis.title}

IDENTIFIED USER FLOWS (your test cases):
${flowsJson}

SELECTORS REFERENCE (use these — do not invent selectors):
${formsContext || "  No forms found — use getByRole/getByLabel"}

IMPORTANT NOTES:
- The test file should start with: import { test, expect } from "@playwright/test";
- Base URL is read from playwright.config.ts — use relative paths like page.goto("/login")
- If the page is at the root path, use page.goto("/")
- Auth state is already injected via storageState in playwright.config.ts
  Do NOT write login steps inside regular tests — only in auth.setup.ts
- File must be 100% valid TypeScript, no "any" types unless unavoidable

Generate the complete test file now:`;
}

// ---------------------------------------------------------------------------
// Prompt 3: Generate auth setup file
// ---------------------------------------------------------------------------

export const SYSTEM_AUTH_SETUP = `You are a senior SDET who writes Playwright auth setup files.
The auth setup file logs in once and saves browser state to disk.
All subsequent test files reuse this state — they never log in themselves.

Output ONLY the TypeScript file content. No markdown fences, no explanation.`;

export function buildAuthSetupPrompt(analysis: PageAnalysis): string {
  const emailSelector =
    analysis.forms[0]?.fields.find((f) => f.type === "email" || f.name === "email" || f.name === "username")?.selector ||
    'input[type="email"]';
  const passwordSelector =
    analysis.forms[0]?.fields.find((f) => f.type === "password")?.selector ||
    'input[type="password"]';
  const submitSelector =
    analysis.forms[0]?.submitButton?.selector || 'button[type="submit"]';

  return `Generate a Playwright auth setup file for this login page.

LOGIN PAGE URL: ${analysis.url}
PAGE TITLE: ${analysis.title}

DETECTED SELECTORS:
  Email/username field: ${emailSelector}
  Password field: ${passwordSelector}
  Submit button: ${submitSelector}

The file must:
1. Use import { test as setup } from "@playwright/test"
2. Read credentials from environment: process.env.AUTH_EMAIL and process.env.AUTH_PASSWORD
3. Navigate to the login URL
4. Fill credentials and submit
5. Wait for navigation to confirm login succeeded
6. Save state with: await page.context().storageState({ path: process.env.STORAGE_STATE_PATH || ".auth/state.json" })
7. Create the .auth directory if needed using Node.js fs module
8. Define: const AUTH_FILE = process.env.STORAGE_STATE_PATH || ".auth/state.json"

Generate the complete auth setup file now:`;
}
