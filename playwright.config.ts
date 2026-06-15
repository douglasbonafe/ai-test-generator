import { defineConfig, devices } from "@playwright/test";
import * as dotenv from "dotenv";

dotenv.config();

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
    baseURL: process.env.BASE_URL,

    // Auth state produced by the auth setup step (if the site requires login)
    storageState: process.env.STORAGE_STATE_PATH || undefined,

    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",

    headless: process.env.HEADLESS !== "false",
  },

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
        storageState: process.env.STORAGE_STATE_PATH || ".auth/state.json",
      },
      dependencies: ["auth-setup"],
    },

    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        storageState: process.env.STORAGE_STATE_PATH || ".auth/state.json",
      },
      dependencies: ["auth-setup"],
    },
  ],
});
