// Secrets and dev-only bindings that are NOT in worker-configuration.d.ts
// because they come from `wrangler secret put` / `.dev.vars`, never from
// wrangler.jsonc `vars` (see CLAUDE.md: DEV_ACTOR must fail closed in prod).
//
// worker-configuration.d.ts declares both a global `interface Env` and a
// `Cloudflare.Env` (used by cloudflare:test); augment both so the binding is
// visible from worker code (`Env`) and from tests (`Cloudflare.Env`).
interface Env {
  DEV_ACTOR?: string;
  // Web push (spec §14). All three unset means push is off.
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  // Access client ID of the Hermes service token. Unset leaves it capture-only.
  HERMES_CLIENT_ID?: string;
}

declare namespace Cloudflare {
  interface Env {
    DEV_ACTOR?: string;
    VAPID_PUBLIC_KEY?: string;
    VAPID_PRIVATE_KEY?: string;
    VAPID_SUBJECT?: string;
    HERMES_CLIENT_ID?: string;
  }
}
