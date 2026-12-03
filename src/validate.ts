/**
 * validate.ts
 *
 * Static review of a generated spec before anyone runs or trusts it.
 *
 * A model can return code that compiles and still tests nothing: a test with no
 * assertion, an `expect(true)`, a `test.only` that silences the rest of the
 * suite, or a locator for a field that does not exist on the page. Those
 * failures are cheap to detect from the syntax tree, so every generated spec
 * is checked here and the CLI refuses to report success when an error-level
 * issue is found.
 */

import ts from "typescript";
import { PageAnalysis } from "./types";

export type IssueRule =
  | "syntax"
  | "missing-import"
  | "no-tests"
  | "no-assertion"
  | "trivial-assertion"
  | "focused-or-skipped"
  | "fixed-sleep"
  | "ungrounded-locator";

export interface SpecIssue {
  rule: IssueRule;
  severity: "error" | "warning";
  /** Title of the test the issue belongs to, when it belongs to one. */
  test?: string;
  /** 1-based line in the generated file. */
  line: number;
  message: string;
}

/** Roles whose accessible name must match something the analyzer saw on the page. */
const GROUNDED_ROLES = new Set(["button", "link", "textbox"]);

export function validateSpec(code: string, analysis: PageAnalysis): SpecIssue[] {
  const issues: SpecIssue[] = [];
  const file = ts.createSourceFile("generated.spec.ts", code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

  const syntax = ts.transpileModule(code, { reportDiagnostics: true, fileName: "generated.spec.ts" }).diagnostics ?? [];
  for (const d of syntax) {
    const line = d.start !== undefined ? file.getLineAndCharacterOfPosition(d.start).line + 1 : 1;
    issues.push({ rule: "syntax", severity: "error", line, message: ts.flattenDiagnosticMessageText(d.messageText, "\n") });
  }
  if (syntax.length > 0) return issues; // the tree is unreliable after a parse error

  const importsPlaywright = file.statements.some(
    (s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === "@playwright/test"
  );
  if (!importsPlaywright) {
    issues.push({ rule: "missing-import", severity: "error", line: 1, message: 'no import from "@playwright/test"' });
  }

  const grounding = groundingSets(analysis);
  let testCount = 0;

  const visit = (node: ts.Node, currentTest: string | undefined): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const title = testTitle(node);

      // test.only / test.skip / test.describe.only / test.fixme
      const modifier = focusModifier(callee);
      if (modifier) {
        issues.push({
          rule: "focused-or-skipped",
          severity: "error",
          test: title ?? currentTest,
          line: lineOf(node),
          message: `${callee.getText(file)} would ${modifier === "only" ? "silently skip every other test" : "never run this test"}`,
        });
      }

      if (title !== undefined) {
        testCount++;
        const body = node.arguments[node.arguments.length - 1];
        const assertions = countAssertions(body);
        if (assertions === 0) {
          issues.push({ rule: "no-assertion", severity: "error", test: title, line: lineOf(node), message: "test has no expect(...).matcher() call, so it can only fail by crashing" });
        }
        ts.forEachChild(node, (child) => visit(child, title));
        return;
      }

      if (ts.isIdentifier(callee) && callee.text === "expect") {
        const arg = node.arguments[0];
        if (arg && isLiteral(arg)) {
          issues.push({ rule: "trivial-assertion", severity: "error", test: currentTest, line: lineOf(node), message: `expect(${arg.getText(file)}) asserts a constant, not the page` });
        }
      }

      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "waitForTimeout") {
        issues.push({ rule: "fixed-sleep", severity: "warning", test: currentTest, line: lineOf(node), message: "fixed sleep: prefer a web-first assertion that waits for the condition" });
      }

      const ungrounded = checkLocator(node, grounding);
      if (ungrounded) {
        issues.push({ rule: "ungrounded-locator", severity: "error", test: currentTest, line: lineOf(node), message: ungrounded });
      }
    }
    ts.forEachChild(node, (child) => visit(child, currentTest));
  };
  visit(file, undefined);

  if (testCount === 0) {
    issues.push({ rule: "no-tests", severity: "error", line: 1, message: "the file declares no test(...)" });
  }
  return issues;
}

export function hasErrors(issues: SpecIssue[]): boolean {
  return issues.some((i) => i.severity === "error");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns the title when `node` is `test("title", fn)` or `test.only/skip(...)`. */
function testTitle(node: ts.CallExpression): string | undefined {
  const callee = node.expression;
  const isTest =
    (ts.isIdentifier(callee) && callee.text === "test") ||
    (ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === "test" &&
      ["only", "skip", "fixme", "fail"].includes(callee.name.text));
  const first = node.arguments[0];
  if (!isTest || node.arguments.length < 2 || !first || !ts.isStringLiteralLike(first)) return undefined;
  return first.text;
}

function focusModifier(callee: ts.Expression): "only" | "skip" | undefined {
  if (!ts.isPropertyAccessExpression(callee)) return undefined;
  const name = callee.name.text;
  let root: ts.Expression = callee.expression;
  while (ts.isPropertyAccessExpression(root)) root = root.expression;
  if (!ts.isIdentifier(root) || root.text !== "test") return undefined;
  if (name === "only") return "only";
  if (name === "skip" || name === "fixme") return "skip";
  return undefined;
}

/** Counts `expect(x).matcher(...)`, `expect(x).not.matcher(...)` and `expect.soft(x).matcher(...)`. */
function countAssertions(body: ts.Node | undefined): number {
  if (!body) return 0;
  let count = 0;
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      let target: ts.Expression = node.expression.expression;
      if (ts.isPropertyAccessExpression(target) && target.name.text === "not") target = target.expression;
      if (ts.isCallExpression(target) && isExpectCallee(target.expression)) count++;
    }
    ts.forEachChild(node, walk);
  };
  walk(body);
  return count;
}

function isExpectCallee(e: ts.Expression): boolean {
  if (ts.isIdentifier(e)) return e.text === "expect";
  return ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "expect" && e.name.text === "soft";
}

function isLiteral(e: ts.Expression): boolean {
  return (
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword ||
    ts.isNumericLiteral(e) ||
    ts.isStringLiteralLike(e)
  );
}

interface Grounding {
  labels: Set<string>;
  placeholders: Set<string>;
  selectors: Set<string>;
  names: Map<string, Set<string>>; // role -> accessible names
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Playwright matches a string name or label as a case-insensitive substring by default. */
const matchesAny = (known: Set<string> | undefined, value: string) =>
  [...(known ?? [])].some((k) => k.includes(norm(value)));

function groundingSets(analysis: PageAnalysis): Grounding {
  const fields = [...analysis.forms.flatMap((f) => f.fields), ...analysis.inputs];
  const submits = analysis.forms.flatMap((f) => (f.submitButton ? [f.submitButton] : []));
  const textboxNames = fields.filter((f) => f.tag === "textarea" || !["checkbox", "radio", "submit", "button", "hidden"].includes(f.type ?? "text")).flatMap((f) => [f.label, f.placeholder]);
  return {
    labels: new Set(fields.map((f) => f.label).filter((x): x is string => !!x).map(norm)),
    placeholders: new Set(fields.map((f) => f.placeholder).filter((x): x is string => !!x).map(norm)),
    selectors: new Set([...fields, ...submits, ...analysis.buttons, ...analysis.links].map((e) => e.selector)),
    names: new Map([
      ["button", new Set([...analysis.buttons, ...submits].flatMap((b) => [b.text, b.ariaLabel]).filter((x): x is string => !!x).map(norm))],
      ["link", new Set(analysis.links.map((l) => l.text).filter((x): x is string => !!x).map(norm))],
      ["textbox", new Set(textboxNames.filter((x): x is string => !!x).map(norm))],
    ]),
  };
}

/**
 * Checks locators that must point at something the analyzer saw on the page.
 * Only string arguments are checked: a regex or a variable cannot be resolved
 * statically. Roles that can appear after an interaction (heading, alert, ...)
 * are not checked, because the analyzer only sees the page's initial state.
 */
function checkLocator(node: ts.CallExpression, g: Grounding): string | undefined {
  if (!ts.isPropertyAccessExpression(node.expression)) return undefined;
  const method = node.expression.name.text;
  const arg = node.arguments[0];
  if (!arg || !ts.isStringLiteralLike(arg)) return undefined;
  const value = arg.text;

  if (method === "getByLabel" && !matchesAny(g.labels, value)) {
    return `getByLabel("${value}") matches no field label on the analyzed page (labels: ${[...g.labels].join(", ") || "none"})`;
  }
  if (method === "getByPlaceholder" && !matchesAny(g.placeholders, value)) {
    return `getByPlaceholder("${value}") matches no placeholder on the analyzed page`;
  }
  if (method === "locator" && !g.selectors.has(value)) {
    return `locator("${value}") is not one of the selectors the analyzer extracted`;
  }
  if (method === "getByRole" && GROUNDED_ROLES.has(value)) {
    const options = node.arguments[1];
    if (!options || !ts.isObjectLiteralExpression(options)) return undefined;
    const nameProp = options.properties.find(
      (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "name"
    );
    if (!nameProp || !ts.isStringLiteralLike(nameProp.initializer)) return undefined;
    const name = nameProp.initializer.text;
    if (!matchesAny(g.names.get(value), name)) {
      return `getByRole("${value}", { name: "${name}" }) matches no ${value} on the analyzed page`;
    }
  }
  return undefined;
}
