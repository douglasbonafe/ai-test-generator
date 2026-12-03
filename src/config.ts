import * as dotenv from "dotenv";
import path from "path";
import { Config } from "./types";

dotenv.config();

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
    // For replay, the "model" is the directory holding the recorded prompts and responses.
    replay: path.join(__dirname, "..", "fixtures", "replay"),
  };

  return {
    provider,
    model: process.env.AI_MODEL || defaultModels[provider],
    openaiApiKey: process.env.OPENAI_API_KEY,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    headless: process.env.HEADLESS !== "false",
    storageStatePath: process.env.STORAGE_STATE_PATH || ".auth/state.json",
  };
}
