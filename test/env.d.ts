// Extends this Worker's generated `Env` (worker-configuration.d.ts) with the
// migrations vitest.config.ts injects for test/setup.ts.
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("@cloudflare/vitest-plugin").D1Migration[];
  }
}
