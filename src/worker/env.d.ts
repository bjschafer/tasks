// Secrets and dev-only bindings that are NOT in worker-configuration.d.ts
// because they come from `wrangler secret put` / `.dev.vars`, never from
// wrangler.jsonc `vars` (see CLAUDE.md: DEV_ACTOR must fail closed in prod).
//
// worker-configuration.d.ts declares both a global `interface Env` and a
// `Cloudflare.Env` (used by cloudflare:test); augment both so the binding is
// visible from worker code (`Env`) and from tests (`Cloudflare.Env`).
interface Env {
  FASTMAIL_USER?: string;
  FASTMAIL_APP_PASSWORD?: string;
  FASTMAIL_CALENDAR_URL?: string;
  DEV_ACTOR?: string;
}

declare namespace Cloudflare {
  interface Env {
    FASTMAIL_USER?: string;
    FASTMAIL_APP_PASSWORD?: string;
    FASTMAIL_CALENDAR_URL?: string;
    DEV_ACTOR?: string;
  }
}
