import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAuthSetupPrompt, buildFlowIdentificationPrompt, buildTestGenerationPrompt } from "../../src/prompts";
import { signInAnalysis } from "./helpers";

test("the flow prompt describes every field with its label, type and name", () => {
  const prompt = buildFlowIdentificationPrompt(signInAnalysis());
  assert.ok(prompt.includes('input[type=email] name="email" placeholder="name@company.com" label="Work email"'));
  assert.ok(prompt.includes('input[type=password] name="password" placeholder="" label="Password"'));
  assert.ok(prompt.includes('"Forgot password?" → /reset.html'));
  assert.ok(prompt.includes("Page type detected: login"));
});

test("the flow prompt says (none) instead of an empty section when the page has no forms", () => {
  const prompt = buildFlowIdentificationPrompt({ ...signInAnalysis(), forms: [], buttons: [], links: [] });
  const forms = prompt.split("FORMS FOUND:\n")[1].split("\n")[0];
  assert.equal(forms, "  (none)");
});

test("the code prompt lists the extracted selectors the model must use", () => {
  const prompt = buildTestGenerationPrompt(signInAnalysis(), '{"flows":[]}');
  assert.ok(prompt.includes('input selector="[name="email"]" label="Work email"'));
  assert.ok(prompt.includes("Submit selector: #submit"));
});

test("the auth prompt picks the email, password and submit selectors from the first form", () => {
  const prompt = buildAuthSetupPrompt(signInAnalysis());
  assert.ok(prompt.includes('Email/username field: [name="email"]'));
  assert.ok(prompt.includes('Password field: [name="password"]'));
  assert.ok(prompt.includes("Submit button: #submit"));
});

test("the auth prompt falls back to generic selectors when no form was found", () => {
  const prompt = buildAuthSetupPrompt({ ...signInAnalysis(), forms: [] });
  assert.ok(prompt.includes('Email/username field: input[type="email"]'));
  assert.ok(prompt.includes('Submit button: button[type="submit"]'));
});
