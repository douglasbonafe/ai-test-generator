import { test, after } from "node:test";
import assert from "node:assert/strict";
import { PageAnalyzer, inferPageType } from "../../src/analyzer";

test("inferPageType: sign-in wording wins over everything else", () => {
  assert.equal(inferPageType("Sign in | Harbor Payroll", "https://x/", [], []), "login");
  assert.equal(inferPageType("Acme", "https://x/login", [], ["Dashboard"]), "login");
});

test("inferPageType: registration is a form, not a login", () => {
  assert.equal(inferPageType("Sign up", "https://x/join", [], []), "form");
});

test("inferPageType: a page with a form but no keyword is a form; without one, unknown", () => {
  assert.equal(inferPageType("Contact", "https://x/contact", [{ fields: [] }], []), "form");
  assert.equal(inferPageType("Contact", "https://x/contact", [], []), "unknown");
  assert.equal(inferPageType("Payslips overview", "https://x/", [], []), "dashboard");
});

// Runs the real analyzer in Chromium against an inline page.
const analyzer = new PageAnalyzer({ provider: "replay", model: "", headless: true, storageStatePath: ".auth/none.json" });
after(() => analyzer.close());

const PAGE = `<!doctype html><title>Request time off</title>
<h1>Request time off</h1>
<form id="pto" action="/pto" method="post">
  <label>Start date <input name="start" type="date"></label>
  <input id="reason" type="text" aria-label="Reason">
  <label for="type">Type</label><select id="type"><option>Vacation</option></select>
  <button>Submit request</button>
</form>
<input id="search" placeholder="Search policies">
<a href="/policy">Leave policy</a><a href="#">Top</a><a href="javascript:void(0)">Noop</a>`;

test("analyze extracts labels (wrapping, aria-label, for=), selectors, buttons and real links", async () => {
  const a = await analyzer.analyze("data:text/html," + encodeURIComponent(PAGE));
  assert.equal(a.title, "Request time off");
  assert.equal(a.pageType, "form");
  const fields = a.forms[0].fields.map((f) => [f.label, f.selector]);
  assert.deepEqual(fields, [
    ["Start date", '[name="start"]'],
    ["Reason", "#reason"],
    ["Type", "#type"],
  ]);
  assert.equal(a.forms[0].method, "post");
  assert.deepEqual(a.forms[0].submitButton, { tag: "button", text: "Submit request", selector: 'button[type="submit"]' });
  assert.deepEqual(a.inputs.map((i) => [i.placeholder, i.selector]), [["Search policies", "#search"]]);
  assert.deepEqual(a.links.map((l) => l.href), ["/policy"]);
});
