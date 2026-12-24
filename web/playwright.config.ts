import { defineConfig, devices } from "@playwright/test";

// E2E tests for TixRush (Step 6.5).
// Before running: `docker compose up -d` at the repo root, and stop your own `go run .` and `npm run dev`.
// Playwright starts both servers itself with test settings, then resets the data (e2e/global-setup.ts).
export default defineConfig({
  testDir: "./e2e",
  // The tests share one database and one Redis, so run them one at a time
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      // Go API with a short hold, so the expiry test takes seconds, not minutes
      command: "go run .",
      cwd: "..",
      url: "http://localhost:8080/events/1/seats",
      env: { HOLD_TTL: "8s", WAITING_ROOM: "on" },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "npm run dev",
      url: "http://localhost:3000",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
