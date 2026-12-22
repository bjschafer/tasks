## What this is

A personal, single-user task list with a strict, server-enforced process model. `spec.md` is the source of truth for behaviour: data model, the rules (§5), event types (§6), the API (§7), and the acceptance checks (§13). When code and spec disagree, the spec wins unless the user says otherwise.

One Cloudflare Worker serves both the Hono API (`src/worker`, mounted at `/api/v1`) and the React PWA (`src/web`, built to static assets). D1 is the only store. Auth is Cloudflare Access in front of the whole hostname; the Worker validates the Access JWT itself, never talks to the IdP, and accepts only `OWNER_EMAIL` (service tokens act as that owner).

## Commands

Toolchain is **bun**. Tests run on **vitest** inside the Workers runtime (`@cloudflare/vitest-plugin`) so they hit a real local D1.

```bash
bun install
bun run db:migrate:local  # once, and after adding a migration: local D1 schema for dev
bun run dev            # vite dev server on :5173, Worker runs inside it (needs .dev.vars, see .dev.vars.example)
bun run build          # vite build -> dist/client + dist/tasks
bun run typecheck      # web + worker + e2e tsconfigs; the primary gate
bun run lint           # oxlint (must stay green)
bun run fmt            # oxfmt; run before committing, fmt:check must be green
bun run test           # vitest (Workers pool + local D1)
bun run e2e            # playwright: browser specs in e2e/, boots the dev server itself
bun run e2e:install    # once per machine: download the chromium + webkit builds
bun run drive /backlog # ad-hoc: open a screen, screenshot it to .screenshots/, report console errors
bun run cf-typegen     # regenerate worker-configuration.d.ts after wrangler.jsonc changes
```

**Deployment is automatic.** Cloudflare Workers Builds is git-connected to `bjschafer/tasks` and deploys every push to `main` (it runs `bun run build`, then applies D1 migrations, then `wrangler deploy`). Do not run `wrangler deploy` to ship a change; commit and push. The build trigger pins `BUN_VERSION` to match `.bun-version`; bump both together, since an older bun cannot read a newer `bun.lock`.

## Layout

```text
src/shared/api.ts   the API contract types; the only file both halves import
src/worker/         Hono app: auth, rules, handlers, digest push, stats
src/web/            React PWA: Now / Backlog / Pick / Done screens, search, polling, share target
migrations/         D1 migrations (wrangler d1 migrations)
test/               route tests against the Worker in Miniflare
e2e/                playwright specs (*.spec.ts) driving the real UI on :5173
```

## Rules that govern the code

- **Every process rule lives in the Worker.** The frontend never pre-validates a rule the API enforces; it renders the API's error codes (spec §7.3). This is what lets a second frontend inherit everything.
- **Item update and its event row go in one D1 batch.** No transition without an `item_events` row.
- **Push is best-effort.** It carries only the daily digest, is sent inside `ctx.waitUntil`, and a failure never fails anything.
- **No new columns on `items`** (spec §12). New per-item data goes in event `payload` or user `prefs` first.
- Auth fails closed: any identity other than `OWNER_EMAIL` gets 403, and `DEV_ACTOR` is honoured only from `.dev.vars`, never from `wrangler.jsonc`.
- **Items come back only on a day the user chose** (Bring back, or a due date). Don't add age-based prompts, review queues or counts; they were tried and removed (spec §5).
- **Workers AI only suggests.** The `/ai/*` endpoints write nothing; drafted items are created through the normal endpoints (complete, split, `POST /items`) after the user confirms them. Models were chosen by running real items through them, so re-check that way before swapping one. Tests stub the model with `setModelRunner` (`src/worker/ai.ts`).

## Conventions

- TypeScript strict. `bun run typecheck`, `lint`, and `fmt:check` must stay green.
- Comments explain the unexpected and are brief. No pointers to planning docs or session notes in code.
- No em or en dashes in user-facing copy.
- Personal project: commit directly to `main`, commit working changes once they typecheck. No `Co-Authored-By` trailers. Done includes pushing to main unless said otherwise.
- Cloudflare Access, DNS, and the capture service token are managed in `~/development/infrastructure/tf-cloudflare` (resources `tasks`, `tasks_capture`), not here.
