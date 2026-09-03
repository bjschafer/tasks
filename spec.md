# Household Tasks — v1 Spec

Shared household task backend with a strict process model, hosted on Cloudflare Workers + D1, fronted by Cloudflare Access. Multiple frontends (per person) talk to one API. Process rules are enforced server-side so every client inherits them.

## 1. Goals and non-goals

**Goals**

- A shared list of household items that Braxton, Jackie, and (for a subset) a housemate can see and act on.
- A small, capped "Now" view per person that is the only thing you look at day to day.
- Unsized work is never allowed into Now except as a fixed-size "look."
- Date-bound items are written through to the shared Fastmail calendar, not tracked here.
- Every state change is logged so the process can be tuned from data later.
- Available when the homelab is not.

**Non-goals (v1)**

- Projects, areas, priorities, tags, subtasks, notes beyond a single free-text field.
- Habit tracking, recurrence.
- Reading back from the calendar.
- Realtime sync (polling is fine).
- Mobile-native apps. Frontends are PWAs.

## 2. Architecture

```text
iOS Shortcut ─┐
Android share ─┤  (Access service token)
               ▼
   ┌───────────────────────┐        ┌──────────────┐
   │ Cloudflare Access     │        │ Fastmail     │
   │  IdP: Authentik (OIDC)│        │ CalDAV       │
   │  + one-time PIN       │        └──────▲───────┘
   └──────────┬────────────┘               │ VEVENT write-through
              ▼                            │
   ┌───────────────────────┐               │
   │ Worker: API           │───────────────┘
   │  Hono (or similar)    │
   │  D1 (SQLite)          │
   └──────────┬────────────┘
              ▼
   Pages: frontend(s), one per person if/when they diverge
```

- **Hosting:** one Worker for the API, one D1 database, one or more Pages projects for frontends. Custom domain in the existing Cloudflare zone.
- **Auth:** Cloudflare Access application covering the API and frontend hostnames. Identity providers: Authentik (generic OIDC) and one-time PIN. Access policy: allow-list of three emails. The Worker validates `Cf-Access-Jwt-Assertion` against the team's public keys on every request. The `email` claim is the user identity. The Worker never contacts Authentik.
- **Service auth:** Access service tokens for capture clients (Shortcut, Android share target). Service-token requests carry no email; the client sends `X-Actor: <email>` and the Worker verifies that the actor is a known user. Service tokens may only call `POST /items`.
- **Sessions:** Access session duration set long (e.g. 30 days) so an Authentik outage during an existing session is not noticed.

## 3. Users and roles

Three users, seeded by migration or first-login provisioning from the JWT email.

| field     | notes                                             |
| --------- | ------------------------------------------------- |
| `email`   | primary key; from Access JWT                      |
| `name`    | display                                           |
| `role`    | `member` (Braxton, Jackie) or `guest` (housemate) |
| `now_cap` | integer, default 5; editable per user             |
| `prefs`   | JSON blob for frontend layout preferences         |

- `member` sees everything. `guest` sees and creates only `scope = all` items and cannot reassign to anyone but themselves or `anyone`.

## 4. Data model

```sql
CREATE TABLE users (
  email       TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('member','guest')),
  now_cap     INTEGER NOT NULL DEFAULT 5,
  prefs       TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);

CREATE TABLE items (
  id            TEXT PRIMARY KEY,           -- ulid
  title         TEXT NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL CHECK (state IN ('backlog','now','done','dropped')),
  assignee      TEXT NOT NULL DEFAULT 'anyone', -- user email or 'anyone'
  scope         TEXT NOT NULL CHECK (scope IN ('household','all')) DEFAULT 'household',
  is_look       INTEGER NOT NULL DEFAULT 0,
  size          TEXT CHECK (size IN ('15m','1h','half_day','multi_day')),
  due_at        TEXT,                       -- ISO 8601; presence triggers calendar write-through
  calendar_uid  TEXT,                       -- VEVENT UID on Fastmail
  found         TEXT,                       -- set when a look is completed
  spawned_from  TEXT REFERENCES items(id),
  created_by    TEXT NOT NULL REFERENCES users(email),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  promoted_at   TEXT,                       -- last entry into 'now'
  completed_at  TEXT
);
CREATE INDEX items_state_assignee ON items(state, assignee);
CREATE INDEX items_scope ON items(scope);

CREATE TABLE item_events (
  id        TEXT PRIMARY KEY,               -- ulid
  item_id   TEXT NOT NULL REFERENCES items(id),
  type      TEXT NOT NULL,                  -- see §6
  actor     TEXT NOT NULL,                  -- user email
  at        TEXT NOT NULL,
  payload   TEXT NOT NULL DEFAULT '{}'      -- JSON
);
CREATE INDEX item_events_item ON item_events(item_id, at);
CREATE INDEX item_events_at ON item_events(at);

CREATE TABLE idempotency (
  key        TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

Every state-changing handler writes the item update and its event row in a single D1 batch.

## 5. State machine and rules

States: `backlog` → `now` → `done`, with `dropped` reachable from `backlog` or `now`.

Rules are enforced in the API. A client that violates one gets a `409` with a machine-readable code (§7.3). No rule is advisory.

| #   | Rule                                            | Enforcement                                                                                           |
| --- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| R1  | Capture always lands in `backlog`.              | `POST /items` ignores any `state` in the body.                                                        |
| R2  | Now requires a person.                          | `promote` rejects `assignee = 'anyone'` → `needs_claim`.                                              |
| R3  | Now requires a size, unless the item is a look. | `promote` rejects `size IS NULL AND is_look = 0` → `needs_size`.                                      |
| R4  | Looks are always `size = '15m'`.                | `mark-look` sets size to `15m`; `PATCH` cannot change size on a look.                                 |
| R5  | Now is capped per person.                       | `promote` counts `state='now' AND assignee=X`; if `>= now_cap` → `now_full`, unless `swap_out` given. |
| R6  | Demote requires a reason.                       | `demote` rejects missing/invalid `reason` → `needs_reason`.                                           |
| R7  | Completing a look requires `found` text.        | `complete` on `is_look=1` rejects empty `found` → `needs_found`.                                      |
| R8  | Reassign lands in the target's backlog.         | `reassign` sets `state='backlog'` if it was `now`, with a `demote` event reason `reassigned`.         |
| R9  | Date-bound items are written to the calendar.   | Any create/patch that sets `due_at` creates/updates a VEVENT; clearing `due_at` deletes it.           |
| R10 | Guests only touch `scope='all'`.                | All handlers filter by scope for `role='guest'`.                                                      |

Demote reasons: `blocked`, `not_today`, `wrong_size`, `swapped`, `reassigned`.

## 6. Event types

Written on every transition. `payload` fields listed per type.

| type                                    | payload                                         |
| --------------------------------------- | ----------------------------------------------- |
| `created`                               | `{source: 'web'                                 | 'shortcut' | 'share' | 'spawn' | 'split', due_at?, assignee?}` |
| `edited`                                | `{changed: [field,...]}`                        |
| `claimed`                               | `{from: 'anyone'}`                              |
| `reassigned`                            | `{from, to}`                                    |
| `marked_look` / `unmarked_look`         | `{}`                                            |
| `promoted`                              | `{swap_out?: item_id}`                          |
| `demoted`                               | `{reason}`                                      |
| `completed`                             | `{found?, spawned?: item_id[], minutes_in_now}` |
| `dropped`                               | `{reason?, into?: item_id[]}`                   |
| `calendar_written` / `calendar_deleted` | `{uid}`                                         |
| `calendar_error`                        | `{message}`                                     |

`created.assignee` is written only when the item was captured for someone other than the actor. It records who the item was _for at the time_, which is what §14 reads; the `items.assignee` column has since moved on.

## 7. API

Base path `/api/v1`. JSON in and out. All timestamps ISO 8601 UTC.

### 7.1 Auth on every request

1. If `Cf-Access-Jwt-Assertion` present: verify signature, audience, expiry. Actor = `email` claim. Upsert user row on first sight with `role='guest'` unless pre-seeded.
2. Else if a valid Access service token was used (Access sets `Cf-Access-Authenticated-User-Email` empty and the request reached the Worker): require `X-Actor` header matching a known user. Only `POST /items` is permitted; anything else → `403`.
3. Else → `401`.

### 7.2 Endpoints

```text
GET   /me
      → {email, name, role, now_cap, prefs, now_count}

PATCH /me
      {prefs?, now_cap?}                 (now_cap: members only)

POST  /items
      Headers: Idempotency-Key (optional; 24h dedupe)
      {title, note?, assignee?, scope?, due_at?, size?, is_look?}
      → 201 item                         (state forced to 'backlog')

GET   /items?view=now|backlog|looks|done&assignee=me|<email>|anyone&since=<ts>
      → {items: [...]}
      view=now      state='now', assignee=me unless overridden
      view=backlog  state='backlog', ordered by created_at asc (oldest first)
      view=looks    is_look=1 AND state IN ('backlog','now')
      view=done     state IN ('done','dropped'), last 30 days

GET   /items/:id
      → item + last 20 events

PATCH /items/:id
      {title?, note?, scope?, due_at?, size?}
      Rule R4, R9 apply.

POST  /items/:id/claim                   assignee 'anyone' → actor
POST  /items/:id/reassign   {to}         to = email | 'anyone'; rule R8
POST  /items/:id/mark-look               sets is_look=1, size='15m'
POST  /items/:id/unmark-look             sets is_look=0, size=NULL
POST  /items/:id/promote    {swap_out?}  rules R2, R3, R5
POST  /items/:id/demote     {reason}     rule R6
POST  /items/:id/complete   {found?, spawn?: {title, size, note?} | [...]}
                                         rule R7; spawn creates backlog item(s)
                                         with spawned_from=:id, assignee=actor
POST  /items/:id/drop       {reason?}
POST  /items/:id/split      {items: [{title, size, note?}, ...]}  1..20 items
                                         original -> dropped (reason 'split');
                                         each child gets spawned_from=:id,
                                         state backlog, assignee/scope inherited
                                         → {item: original, items: [...children]}

POST  /ai/draft-items       {purpose: 'look_followups' | 'split', text, context?}
                                         proposes items; writes nothing
                                         → {items: [{title, note, size}], model}

GET   /review/next?assignee=me|anyone
      → oldest backlog item for that assignee not touched in the last 7 days,
        or null. "Touched" = any event.

GET   /events?item=<id>|since=<ts>&limit=200
      → {events: [...]}

GET   /stats?days=30
      → {
          backlog_age_median_days,
          cap_hit_rate,            -- promotes returning now_full / all promotes
          demote_reasons: {blocked, not_today, wrong_size, swapped, reassigned},
          look_conversion_rate,    -- looks completed with spawn / looks completed
          median_minutes_in_now,
          per_user: {...same, keyed by email}
        }
```

All transitions return the updated item. `promote` additionally returns `{item, now: [...]}` so the client can render the Now list without a second call.

### 7.3 Errors

```json
{ "error": "now_full", "message": "Now is full (5/5).", "now": [ ...items ] }
```

Codes: `needs_claim`, `needs_size`, `needs_reason`, `needs_found`, `now_full`, `invalid_transition`, `forbidden_scope`, `not_found`, `calendar_failed`, `ai_failed`.

`calendar_failed` is returned only when the item write succeeded but the calendar write did not; the item is saved with `calendar_uid = NULL` and a `calendar_error` event. The client should surface it but not block.

`ai_failed` (502) is returned by `POST /ai/draft-items` when the model call fails or returns output that cannot be parsed into items. Nothing is written either way, since drafting never writes.

## 8. Calendar write-through (Fastmail CalDAV)

- Secrets: `FASTMAIL_USER`, `FASTMAIL_APP_PASSWORD`, `FASTMAIL_CALENDAR_URL` (the shared household calendar's collection URL).
- On `due_at` set: `PUT` a VEVENT to `<collection>/<item.id>.ics` with `UID = item.id`, `SUMMARY = title`, `DESCRIPTION = note + "\n\n" + item URL`. All-day if `due_at` has no time component; otherwise a 30-minute event.
- On `due_at` change: same `PUT` (overwrite).
- On `due_at` cleared, or item dropped: `DELETE`.
- On complete: leave the event in place (history).
- One-way only. Never read the calendar.
- Do the CalDAV call after the D1 write, inside `ctx.waitUntil` is **not** acceptable for v1 — do it synchronously so the client learns about failure. Revisit if latency is a problem.

## 9. Capture clients

**iOS Shortcut** (Braxton): share sheet + Siri. `POST /items` with service token headers (`CF-Access-Client-Id`, `CF-Access-Client-Secret`), `X-Actor`, `Idempotency-Key = UUID`. Body `{title, note?, due_at?}`. No other fields; capture is deliberately dumb.

**Android** (Jackie): PWA registered as a Web Share Target, posting the same shape. Fallback: a bookmarked "quick add" page in the PWA.

Both default `assignee` to the actor and `scope` to `household`.

Capture stays dumb on purpose: no sizing, no splitting, no AI at the point of capture. A blob captured in a hurry gets broken into items later, in-app, via `POST /items/:id/split` (§7.2).

## 10. Frontend v1

One Pages project, one PWA, three screens. Per-user prefs from `/me` drive layout.

1. **Now** — the actor's Now items (cap shown as `n/5`). Looks are visually distinct and show the 15-minute rule inline. Actions: complete, demote (reason picker), open.
2. **Backlog** — actor's + `anyone` items, oldest first, with a filter for Jackie's/housemate's. A sort control offers oldest first (the default), newest first, due soonest, and quickest first; undated and unsized items sort last, and age is always the tiebreak. The choice is stored as `prefs.backlog_sort` so it follows the person between devices. Ordering is a display choice the screen makes over the whole view the API returned, not a rule the API enforces. Actions: promote (size picker if unsized; swap dialog on `now_full`), mark-look, claim, reassign, drop.
3. **Review** — calls `/review/next` in a loop. One item on screen. Five buttons: keep / promote / look / split / drop. Shows count remaining.

Complete-a-look flow: required `found` field, then optional follow-ups (title + size + note each), either typed by hand or drafted by the model from `found` via `POST /ai/draft-items` and edited before submit.

Split: available from Review and from the item detail page (backlog or now items only). Proposes a breakdown of the title + note via `POST /ai/draft-items`, editable, then `POST /items/:id/split` on confirm; the original is dropped and the children land in the backlog.

Polling: refetch the active view every 30s and on focus.

Frontend must not implement any rule the API enforces; it only renders API errors nicely. If a second frontend is built later, it inherits everything.

## 11. Configuration

Wrangler secrets: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `FASTMAIL_USER`, `FASTMAIL_APP_PASSWORD`, `FASTMAIL_CALENDAR_URL`. Vars: `USERS_SEED` (JSON array of `{email, name, role}`) applied by a migration or on first boot. Bindings: `AI` (Workers AI, for `POST /ai/draft-items`).

## 12. Deferred (do not build in v1)

- Durable Objects / WebSocket live updates.
- Reading calendar events back into the app.
- Recurring items.
- Push notifications. **Superseded by §14**, which specifies the inbox and web push. Only §14's phase 3 (scheduled per-item reminders and the review digest) is still deferred.
- Per-person Pages projects (fork only when layouts actually diverge).
- Anything that adds a field to `items` not listed in §4. Add it to `prefs` or `payload` first and promote it to a column after a month of use.

## 13. Acceptance checks

- Capturing from the Shortcut twice with the same Idempotency-Key creates one item.
- Promoting a sixth item returns `now_full` with the five current items; promoting with `swap_out` succeeds and logs a `demoted{reason:'swapped'}` event on the swapped item.
- Promoting an unsized non-look returns `needs_size`; marking it a look then promoting succeeds.
- Completing a look without `found` returns `needs_found`; with `found` and `spawn` creates a linked backlog item.
- Setting `due_at` on an item creates a VEVENT visible on Jackie's phone within one sync; clearing it deletes the event.
- Housemate login via one-time PIN sees only `scope='all'` items and cannot see `/stats` per-user breakdown for others.
- `/stats` returns non-null numbers after ten transitions.

## 14. Notifications

Three things wear this word and they need different machinery, so they are
specified and built separately.

1. **Someone did a thing to your item.** Already fully described by
   `item_events`: an event whose `actor` is not the person it concerns. No new
   state. Phase 1 (the inbox) and phase 2 (push) below.
2. **Per-item reminder.** A user-set time on one item, distinct from `due_at`,
   which writes to the calendar (§8). Needs stored per-item state and a clock.
   Phase 3, deferred.
3. **Recurring nudge.** A daily review digest. Needs a clock and a per-user
   hour. Phase 3, deferred.

For a dated item the calendar already nags: a `VALARM` on the existing VEVENT
costs nothing. The gap phase 3 fills is undated items.

### 14.1 The read model is derived, not stored

There is no `notifications` table. "What concerns me" is a query over
`item_events`, the way `/review/next` is a query over `items`. The only stored
state is a per-user high-water mark, `prefs.notifications_seen_at`.

This keeps the rule for what is notification-worthy in the Worker, so the
inbox, the unread badge, and the push payload are all the same computation and
a second frontend inherits it (§10).

An event concerns a user when `actor != user` and one of:

| event                   | condition                      | reason     |
| ----------------------- | ------------------------------ | ---------- |
| `reassigned`            | `payload.to = user`            | `assigned` |
| `created`               | `payload.assignee = user`      | `assigned` |
| `completed` / `dropped` | the item's `created_by = user` | `finished` |

`created` matches on the payload, not on `items.assignee`, so an item captured
for `anyone` and reassigned to you later does not retroactively become a
notification about its creation (§6).

Items assigned to `anyone` notify nobody: nothing was assigned to a person.
Guests see only `scope = 'all'`, as everywhere else (R10). The window is the
last 30 days, matching `view=done`.

### 14.2 Endpoints

```text
GET   /notifications?limit=50            (limit 1..100, default 50)
      → {notifications: [{event, item, reason, unread}], unread, seen_at}
      unread counts every unread event in the window, not just this page.

POST  /notifications/seen  {at?}         at defaults to now; never moves
                                         backwards
      → {seen_at}

GET   /push/key
      → {key}                            VAPID public key, base64url; null
                                         when push is not configured

POST  /push/subscriptions  {endpoint, keys: {p256dh, auth}}
      → 201                              idempotent on endpoint

DELETE /push/subscriptions {endpoint}
      → 204
```

### 14.3 Delivery

Push is best-effort and asynchronous, which is the deliberate opposite of the
calendar rule (§8). A failed CalDAV write loses data the user relies on outside
the app, so it is synchronous and surfaced. A dropped push loses nothing,
because the derived inbox shows it on next open. So:

- Send after the D1 batch, inside `ctx.waitUntil`. Never before, never
  synchronously.
- A push failure must never fail the transition and never appear in the
  response.
- A `404` or `410` from the push service means the subscription is dead;
  delete the row.
- With no VAPID secrets configured, push is silently off and the inbox still
  works. Dev and tests run this way by default.

Phase 2 pushes for the `assigned` reason only: `reassigned` to someone else,
and `created` for someone else. Everything else is inbox-only until the volume
argues otherwise.

### 14.4 Subscriptions

```sql
CREATE TABLE push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  email      TEXT NOT NULL REFERENCES users(email),
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX push_subscriptions_email ON push_subscriptions(email);
```

This is the first state that lives outside `items` and `item_events`. It is
device state, not process state, which is why it does not belong in either.

Payloads are encrypted per RFC 8291 (`aes128gcm`) and requests authorised with
a VAPID JWT (RFC 8292), both signed with WebCrypto. The payload carries
`{title, body, url, tag}`; `tag` is the item id so a second push about the same
item replaces the first rather than stacking.

### 14.5 Frontend

A sixth screen, **Inbox**, and an unread badge on its nav tab. Each row is one
event, in plain language, linking to the item. Opening the screen posts
`/notifications/seen`.

The push permission control lives on the Inbox screen, per device, and is only
offered where `PushManager` exists. On iOS that means the PWA must be installed
to the home screen; Safari exposes no push API in a browser tab, so the control
is simply absent there and the inbox is the whole feature.

The service worker (`public/sw.js`) gains `push` and `notificationclick`. A
click focuses an already-open client if there is one rather than opening a
second window.

### 14.6 Configuration

Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (base64url, P-256),
`VAPID_SUBJECT` (a `mailto:` URL). Generate with `bun run vapid:keys`. All
three unset is a valid configuration and means push is off.

### 14.7 Acceptance checks

- Jackie reassigns an item to Braxton: it appears in Braxton's inbox as
  `assigned` and not in Jackie's.
- Braxton reassigns an item to himself: nobody's inbox shows it.
- Reassigning to `anyone` notifies nobody.
- Completing an item notifies whoever created it, unless they completed it.
- An item created for `anyone` and later reassigned to Braxton shows one
  notification, the reassignment, not its creation.
- The housemate's inbox contains no `scope='household'` item.
- `POST /notifications/seen` twice with the older timestamp second leaves
  `seen_at` at the newer one.
- With no VAPID secrets set, a reassignment still succeeds and `/push/key`
  returns null.
- A push to an endpoint that answers `410` deletes the subscription row.
