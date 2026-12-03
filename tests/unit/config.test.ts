import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import path from "path";
import { loadConfig } from "../../src/config";

const KEYS = ["AI_PROVIDER", "AI_MODEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "HEADLESS", "STORAGE_STATE_PATH"];
beforeEach(() => KEYS.forEach((k) => delete process.env[k]));

test("replay needs no key and points at the committed recordings", () => {
  process.env.AI_PROVIDER = "replay";
  const c = loadConfig();
  assert.equal(c.model, path.resolve(__dirname, "../../fixtures/replay"));
  assert.equal(c.headless, true);
  assert.equal(c.storageStatePath, ".auth/state.json");
});

test("a real provider without its key is a configuration error", () => {
  process.env.AI_PROVIDER = "anthropic";
  assert.throws(loadConfig, /ANTHROPIC_API_KEY is required/);
  process.env.AI_PROVIDER = "openai";
  assert.throws(loadConfig, /OPENAI_API_KEY is required/);
});

test("an unknown provider is rejected", () => {
  process.env.AI_PROVIDER = "gemini";
  assert.throws(loadConfig, /must be "openai", "anthropic" or "replay"/);
});

test("AI_MODEL and HEADLESS=false override the defaults", () => {
  process.env.AI_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.AI_MODEL = "claude-haiku-5-5";
  process.env.HEADLESS = "false";
  const c = loadConfig();
  assert.equal(c.model, "claude-haiku-5-5");
  assert.equal(c.headless, false);
});
