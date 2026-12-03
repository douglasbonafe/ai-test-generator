# AI Test Generator

> **Demo project, demo pipeline.** This repository is a portfolio demo, so its CI is a demo too. To save GitHub Actions minutes it does not run on every push or pull request: it runs on a schedule, on the 1st and 16th of each month (about every 15 days), and on demand from the Actions tab. To use it as a real gate, add `push` and `pull_request` triggers back to the workflow. GitHub pauses scheduled workflows after 60 days without repository activity; re-enable them from the Actions tab.

A CLI that opens a web page in Playwright, describes its structure to an LLM (OpenAI or Anthropic), and writes a Playwright test file from the answer. Before the file is reported as usable, it goes through a static review that rejects the usual ways generated tests go wrong: tests with no assertion, `expect(true)`, `test.only`, syntax errors, and locators for fields that do not exist on the page.

The point of the project is the second half. Generating test code with a model is easy; knowing whether the code actually tests anything is the part that needs engineering.

## Demo (no API key)

```bash
npm ci
npx playwright install chromium
npm run demo
```

`npm run demo` runs the real pipeline against a bundled fixture: the sign-in page of a fictional payroll portal, "Harbor Payroll" (work email + password, an error with the remaining attempts, a lockout after three wrong passwords, a password-reset link).

1. `fixtures/server.mjs` serves the page.
2. `PageAnalyzer` opens it in headless Chromium and extracts the forms, labels, selectors, buttons, links and visible text.
3. The prompts are built from that analysis and sent to the **replay** provider (see below), which returns recorded answers.
4. The flows JSON is validated, the code fences are stripped, and the spec is written to `tests/generated/`.
5. The spec is reviewed (`src/validate.ts`) and then run in Chromium: 5 tests (valid login, wrong password, empty form, lockout, reset link).

## How it works

```
URL ─► PageAnalyzer (Chromium) ─► PageAnalysis
         └─► step 1 prompt ─► model ─► flows JSON ─► parseFlows (zod schema)
               └─► step 2 prompt ─► model ─► spec ─► validateSpec ─► tests/generated/*.spec.ts
               └─► step 3 (only with --with-auth) ─► auth.setup.ts
```

| File | Role |
|---|---|
| `src/analyzer.ts` | Extracts forms, field labels (`<label for>`, wrapping `<label>`, `aria-label`), selectors, buttons, links; classifies the page type |
| `src/prompts.ts` | The three prompt templates. Flows are identified first, so the model reasons about negative paths before writing code |
| `src/parse.ts` | Validates the flows response against a schema (snake_case names, non-empty steps, priority enum, unique names) |
| `src/validate.ts` | Static review of the generated spec using the TypeScript compiler API |
| `src/generator.ts` | Runs the steps, the providers (OpenAI, Anthropic, replay) and writes the files |
| `src/index.ts` | CLI |

### The review (`src/validate.ts`)

| Rule | Severity | Catches |
|---|---|---|
| `syntax` | error | Code that does not parse |
| `missing-import` / `no-tests` | error | A file that is not a Playwright spec |
| `no-assertion` | error | A test with no `expect(...).matcher()` (a bare `expect(x)` does not count) |
| `trivial-assertion` | error | `expect(true)`, `expect(1)`, ... |
| `focused-or-skipped` | error | `test.only`, `test.skip`, `test.fixme` |
| `ungrounded-locator` | error | `getByLabel`, `getByPlaceholder`, `locator(css)` and `getByRole("button"/"link"/"textbox", { name })` that match nothing the analyzer saw on the page |
| `fixed-sleep` | warning | `page.waitForTimeout` |

The CLI writes the files either way (so you can inspect them) but exits with code 2 when an error-level issue is found.

Limits, stated plainly: only string arguments are checked (a regex or a variable cannot be resolved statically), and roles that appear only after an interaction (`heading`, `alert`, ...) are not checked, because the analyzer sees the page's initial state. The review proves that a spec is *not obviously hollow*; it does not prove that its assertions are the right ones. That is what running it against a known-broken page is for (see the self-test).

### The replay provider

`AI_PROVIDER=replay` is how the pipeline runs without a key. Each step has a committed prompt (`fixtures/replay/*.prompt.txt`) and a hand-written response. The response is returned **only if the prompt the pipeline just built is identical to the committed one**; otherwise the run fails and names the first differing line. So a change in the analyzer or in a prompt template breaks the offline run instead of being hidden behind a canned answer.

The responses were written by hand, in the shape a model returns (including markdown fences, which the parser must strip). The offline run therefore verifies the analyzer, the prompts, the parsing, the review and the generated suite. It does **not** measure how good any model is at writing tests; use the live mode for that.

If you change the analyzer or a prompt on purpose: `npm run replay:update`, then review the diff of `fixtures/replay/*.prompt.txt`.

## Usage with a real model

```bash
cp secrets.example.env .env    # set AI_PROVIDER and OPENAI_API_KEY or ANTHROPIC_API_KEY
npm run generate -- --url https://your-app.example/login
npm run generate -- --url https://your-app.example/login --with-auth   # also writes auth.setup.ts
```

Options: `-u, --url` (required), `-o, --output <dir>` (default `tests/generated`), `--with-auth`, `--show-flows` (prints the raw analysis).

Defaults: `gpt-4o` (temperature 0.2) or `claude-sonnet-5-5`; override with `AI_MODEL`. With `BASE_URL` set in `.env`, `npm run test:e2e` runs the generated tests against your app; without it, against the fixture site. With `AUTH_EMAIL` and `AUTH_PASSWORD` set, Playwright runs `auth.setup.ts` first and the tests reuse the saved session (`.auth/`, git-ignored).

## Tests and CI

| Command | What it does |
|---|---|
| `npm run test:unit` | 38 `node:test` tests: flow parsing, every review rule, replay drift detection, prompt content, config, generator orchestration, and the analyzer in real Chromium against an inline page |
| `npm run demo` | The offline pipeline above, then the generated spec in Chromium |
| `npm test` | `test:unit` + `demo` |
| `npm run test:selftest` | Injects 7 defects into the fixture page (accepts any password, accepts an empty form, hides errors, broken reset link, no welcome page, no lockout, lockout one attempt late) and requires the generated spec to fail on each, with exactly the expected tests failing. Run after `npm run demo` |
| `npm run typecheck` | `tsc` over `src`, tests and scripts |

`.github/workflows/ai-tests.yml` runs on the 1st and 16th of each month and on demand, with no secrets: secret scan of the full history (gitleaks), type check, `npm test`, `npm run test:selftest`. A manual `workflow_dispatch` job generates tests for a given URL with a real model, using repository secrets (`AI_PROVIDER`, `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, optional `AI_MODEL`).

## Limits

- One page per run. Multi-page journeys are only as good as what the model infers from one page.
- The analyzer reads the page as loaded; content behind clicks or scrolling is not seen.
- Expected outcomes (error texts, post-login state) come from the model, which has not seen them. A real run needs a human to review the generated assertions; the review rules catch hollow tests, not wrong expectations.

## License

MIT
