import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { validateSpec, hasErrors, SpecIssue } from "../../src/validate";
import { stripCodeFences } from "../../src/parse";
import { signInAnalysis } from "./helpers";

const wrap = (body: string) => `import { test, expect } from "@playwright/test";\n\n${body}\n`;
const rules = (issues: SpecIssue[]) => issues.map((i) => `${i.rule}${i.test ? `@${i.test}` : ""}`).sort();

test("the committed replay spec passes review with no issues", () => {
  const code = stripCodeFences(fs.readFileSync(path.join(__dirname, "../../fixtures/replay/tests.ts.txt"), "utf-8"));
  assert.deepEqual(validateSpec(code, signInAnalysis()), []);
});

test("a test that only navigates is flagged as having no assertion", () => {
  const issues = validateSpec(
    wrap(`test("opens", async ({ page }) => { await page.goto("/"); });
test("checks", async ({ page }) => { await expect(page).toHaveTitle(/Payroll/); });`),
    signInAnalysis()
  );
  assert.deepEqual(rules(issues), ["no-assertion@opens"]);
  assert.equal(issues[0].line, 3);
});

test("expect(x) without a matcher does not count as an assertion", () => {
  const issues = validateSpec(wrap(`test("t", async ({ page }) => { expect(page); });`), signInAnalysis());
  assert.deepEqual(rules(issues), ["no-assertion@t"]);
});

test("negated and soft assertions count as assertions", () => {
  const issues = validateSpec(
    wrap(`test("t", async ({ page }) => { await expect(page.getByRole("alert")).not.toBeVisible(); });
test("u", async ({ page }) => { await expect.soft(page).toHaveTitle(/Payroll/); });`),
    signInAnalysis()
  );
  assert.deepEqual(issues, []);
});

test("an assertion on a constant is flagged", () => {
  const issues = validateSpec(wrap(`test("t", async () => { expect(true).toBe(true); });`), signInAnalysis());
  assert.deepEqual(rules(issues), ["trivial-assertion@t"]);
});

test("test.only and test.skip are flagged", () => {
  const issues = validateSpec(
    wrap(`test.only("a", async ({ page }) => { await expect(page).toHaveURL("/"); });
test.skip("b", async ({ page }) => { await expect(page).toHaveURL("/"); });`),
    signInAnalysis()
  );
  assert.deepEqual(rules(issues), ["focused-or-skipped@a", "focused-or-skipped@b"]);
});

test("a fixed sleep is a warning, not an error", () => {
  const issues = validateSpec(
    wrap(`test("t", async ({ page }) => { await page.waitForTimeout(2000); await expect(page).toHaveURL("/"); });`),
    signInAnalysis()
  );
  assert.deepEqual(rules(issues), ["fixed-sleep@t"]);
  assert.equal(hasErrors(issues), false);
});

test("locators for fields that are not on the page are flagged", () => {
  const issues = validateSpec(
    wrap(`test("t", async ({ page }) => {
  await page.getByLabel("Username").fill("x");
  await page.getByPlaceholder("Search").fill("x");
  await page.locator("#login-button").click();
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByRole("link", { name: "Create account" }).click();
  await expect(page).toHaveURL("/");
});`),
    signInAnalysis()
  );
  assert.deepEqual(rules(issues), Array(5).fill("ungrounded-locator@t"));
  assert.match(issues.find((i) => i.message.startsWith("getByLabel"))!.message, /labels: work email, password/);
});

test("locators that exist on the page pass, matching like Playwright (substring, any case)", () => {
  const issues = validateSpec(
    wrap(`test("t", async ({ page }) => {
  await page.getByLabel("email").fill("x");
  await page.getByPlaceholder("name@company.com").fill("x");
  await page.locator('[name="password"]').fill("x");
  await page.getByRole("textbox", { name: "Work email" }).fill("x");
  await page.getByRole("button", { name: /sign/i }).click();
  await page.getByRole("heading", { name: "Only after login" }).waitFor();
  await expect(page.getByRole("link", { name: "forgot password" })).toBeVisible();
});`),
    signInAnalysis()
  );
  assert.deepEqual(issues, []);
});

test("a file with no tests, no Playwright import or a syntax error is rejected", () => {
  assert.deepEqual(rules(validateSpec(`import { test } from "@playwright/test";\n`, signInAnalysis())), ["no-tests"]);
  assert.deepEqual(
    rules(validateSpec(`test("t", async ({ page }) => { await expect(page).toHaveURL("/"); });`, signInAnalysis())),
    ["missing-import"]
  );
  const broken = validateSpec(wrap(`test("t", async ({ page }) => { await expect(page).toHaveURL("/"); `), signInAnalysis());
  assert.equal(broken[0].rule, "syntax");
  assert.equal(hasErrors(broken), true);
});
