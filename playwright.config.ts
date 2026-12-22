import { defineConfig, devices } from "@playwright/test";

const port = process.env.E2E_PORT ?? "5173";

// These clear and fill the one dev user's Now, so they take turns.
const SHARES_NOW = /(flows|now)\.spec\.ts/;

/**
 * Browser-driving setup for local work: Playwright boots `bun run dev` itself
 * (reusing a server that is already up) and points at the Worker + PWA on
 * :5173, where .dev.vars' DEV_ACTOR stands in for Cloudflare Access.
 *
 * Specs live in ./e2e and end in .spec.ts so vitest, which only collects
 * .test.ts under test/ inside the Workers pool, never tries to run them.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
  },
  // Phone first, since that is where the PWA actually gets used; the desktop
  // pass catches the wider layouts. WebKit is the engine iOS will run it in.
  projects: [
    { name: "mobile", use: { ...devices["iPhone 14"] }, testIgnore: SHARES_NOW },
    {
      name: "mobile-now",
      use: { ...devices["iPhone 14"] },
      testMatch: SHARES_NOW,
      workers: 1,
    },
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: SHARES_NOW },
  ],
  webServer: {
    command: `bun run dev -- --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
