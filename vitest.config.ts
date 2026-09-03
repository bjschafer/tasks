import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const migrations = await readD1Migrations("./migrations");

/**
 * Route tests run inside Miniflare (workerd + local D1) via
 * vitest-pool-workers. Migrations are applied by test/setup.ts before each
 * file; DEV_ACTOR is deliberately unset so tests exercise the real auth path
 * with fabricated JWTs and a stubbed JWKS (see test/helpers.ts).
 */
export default defineConfig({
  test: {
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
    projects: [
      {
        extends: true,
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // Workers AI has no local simulator; without this, startup tries
            // to open a remote-binding proxy session for the AI binding.
            // Tests stub the model instead (src/worker/ai.ts's setModelRunner).
            remoteBindings: false,
            miniflare: {
              bindings: {
                ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com",
                ACCESS_AUD: "test-aud",
                APP_URL: "https://tasks.test",
                TEST_MIGRATIONS: migrations,
                FASTMAIL_USER: "u",
                FASTMAIL_APP_PASSWORD: "p",
                FASTMAIL_CALENDAR_URL: "https://caldav.test/cal/",
                // wrangler auto-loads the developer's local .dev.vars (which
                // sets DEV_ACTOR for `bun run dev`); override it here so
                // tests always exercise the real Access JWT auth path.
                DEV_ACTOR: "",
                // Throwaway P-256 keypair (spec §14.6), generated once with
                // `bun run vapid:keys` and hardcoded so push is on in tests.
                // Not used for anything but this test suite.
                VAPID_PUBLIC_KEY:
                  "BCOFHQihoqmA7uH9p__oLRaFLRqPWsMs-dgDdx6NmgBGlQ2ULSLr7NDFz5scVPfbuXiNtlCO3CtrC8w7U6ftpMA",
                VAPID_PRIVATE_KEY: "YPh5Yd0YFiFcsGfl6PbQnasiJpvmGOEhd4s50_BQ49g",
                VAPID_SUBJECT: "mailto:test@tasks.test",
              },
            },
          }),
        ],
      },
    ],
  },
});
