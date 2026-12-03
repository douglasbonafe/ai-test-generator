import { PageAnalysis } from "../../src/types";

/** A hand-written analysis of the fixture sign-in page (what the analyzer should report). */
export function signInAnalysis(): PageAnalysis {
  return {
    url: "http://127.0.0.1:43174/",
    title: "Sign in | Harbor Payroll",
    h1: "Sign in to Harbor Payroll",
    headings: ["Sign in to Harbor Payroll"],
    forms: [
      {
        id: "login",
        action: "http://127.0.0.1:43174/",
        method: "get",
        fields: [
          { tag: "input", type: "email", name: "email", id: "email", placeholder: "name@company.com", label: "Work email", selector: '[name="email"]' },
          { tag: "input", type: "password", name: "password", id: "password", label: "Password", selector: '[name="password"]' },
        ],
        submitButton: { tag: "button", text: "Sign in", selector: "#submit" },
      },
    ],
    buttons: [{ tag: "button", text: "Sign in", id: "submit", selector: "#submit" }],
    links: [{ tag: "a", text: "Forgot password?", href: "/reset.html", selector: 'a:has-text("Forgot password?")' }],
    inputs: [],
    pageType: "login",
    visibleText:
      "Sign in to Harbor Payroll Use your work email to see payslips, tax forms and time off. Work email Password Sign in Forgot password?",
    rawHtml: "",
  };
}
