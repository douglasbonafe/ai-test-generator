import * as dotenv from "dotenv";
import { Config } from "./types";

dotenv.config();

function require_env(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env variable: ${key}`);
  return val;
}

export function loadConfig(): Config {
  const provider =
    (process.env.AI_PROVIDER as Config["provider"]) || "openai";

  if (provider !== "openai" && provider !== "anthropic" && provider !== "replay") {
    throw new Error(`AI_PROVIDER must be "openai", "anthropic" or "replay", got "${provider}"`);
  }

  // Validate API keys
  if (provider === "openai" && !process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is required when AI_PROVIDER=openai");
  }
  if (provider === "anthropic" && !process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic");
  }

  const defaultModels: Record<Config["provider"], string> = {
    openai: "gpt-4o",
    anthropic: "claude-sonnet-5-5",
    replay: "fixtures/replay",
  };

  return {
    provider,
    model: process.env.AI_MODEL || defaultModels[provider],
    openaiApiKey: process.env.OPENAI_API_KEY,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    headless: process.env.HEADLESS !== "false",
    storageStatePath: process.env.STORAGE_STATE_PATH || ".auth/state.json",
    baseUrl: process.env.BASE_URL,
    // Auth credentials — optional; needed when --with-auth flag is used
    authEmail: process.env.AUTH_EMAIL,
    authPassword: process.env.AUTH_PASSWORD,
    authUrl: process.env.AUTH_URL,
    authEmailSelector: process.env.AUTH_EMAIL_SELECTOR || 'input[type="email"], input[name="email"], input[name="username"], #email, #username',
    authPasswordSelector: process.env.AUTH_PASSWORD_SELECTOR || 'input[type="password"], input[name="password"], #password',
    authSubmitSelector: process.env.AUTH_SUBMIT_SELECTOR || 'button[type="submit"], input[type="submit"], button:has-text("Login"), button:has-text("Sign in")',
  };
}
