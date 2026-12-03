// ---------------------------------------------------------------------------
// Core domain types for AI Test Generator
// ---------------------------------------------------------------------------

export type AIProvider = "openai" | "anthropic" | "replay";

import type { SpecIssue } from "./validate";

/** Config loaded from environment variables */
export interface Config {
  provider: AIProvider;
  model: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  headless: boolean;
  storageStatePath: string;
}

/** An interactive element found on the page */
export interface InteractiveElement {
  tag: string;
  type?: string;
  name?: string;
  id?: string;
  placeholder?: string;
  label?: string;
  text?: string;
  href?: string;
  role?: string;
  ariaLabel?: string;
  selector: string;
}

/** A form discovered on the page */
export interface PageForm {
  id?: string;
  action?: string;
  method?: string;
  fields: InteractiveElement[];
  submitButton?: InteractiveElement;
}

/** Full analysis of a page produced by the Analyzer */
export interface PageAnalysis {
  url: string;
  title: string;
  description?: string;
  h1?: string;
  headings: string[];
  forms: PageForm[];
  buttons: InteractiveElement[];
  links: InteractiveElement[];
  inputs: InteractiveElement[];
  pageType: "login" | "dashboard" | "form" | "list" | "detail" | "unknown";
  visibleText: string;
  rawHtml: string;
}

/** A single user flow identified by the LLM */
export interface UserFlow {
  name: string;
  description: string;
  steps: string[];
  expectedOutcome: string;
  priority: "high" | "medium" | "low";
}

/** Final output produced by the Generator */
export interface GenerationResult {
  flows: UserFlow[];
  testCode: string;
  /** Only present when --with-auth was requested. */
  authSetupCode?: string;
  testFilePath: string;
  authSetupFilePath?: string;
  model: string;
  provider: AIProvider;
  tokensUsed: number;
  /** Static review of the generated spec (see validate.ts). */
  issues: SpecIssue[];
}
