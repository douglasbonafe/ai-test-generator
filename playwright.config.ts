import { defineConfig, devices } from "@playwright/test";
import * as dotenv from "dotenv";

dotenv.config();

// Without BASE_URL the suite runs against the local fixture site (offline).
const baseURL = process.env.BASE_URL || "http://127.0.0.1:43173";
const useFixture = !process.env.BASE_URL;
// Authentication is optional: it is only wired in when credentials are configured.
const hasAuth = Boolean(process.env.AUTH_EMAIL && process.env.AUTH_PASSWORD);
const statePath = process.env.STORAGE_STATE_PATH || ".auth/state.json";
const auth = hasAuth ? { storageState: statePath } : {};
const dependencies = hasAuth ? ["auth-setup"] : [];

export default defineConfig({
  // Directory where generated test files live
  testDir: "./tests/generated",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["list"],
  ],

  use: {
    // Base URL from env — falls back to the target site used during generation
    baseURL,

    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",

    headless: process.env.HEADLESS !== "false",
  },

  webServer: useFixture
    ? { command: "node fixtures/server.mjs", url: baseURL, reuseExistingServer: false }
    : undefined,

  projects: [
    // Auth setup project — runs once, saves cookies/localStorage to disk
    {
      name: "auth-setup",
      testMatch: "**/auth.setup.ts",
      use: { storageState: undefined },
    },

    // Main test suite — depends on auth setup
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...auth,
      },
      dependencies,
    },

    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        ...auth,
      },
      dependencies,
    },
  ],
});
