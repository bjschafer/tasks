# Tasks — v1 Spec

A personal task backend with a strict process model, hosted on Cloudflare Workers + D1, fronted by Cloudflare Access. It has one user. Process rules are enforced server-side so every client inherits them.

## 1. Goals and non-goals

**Goals**

- One person's list of things to do and possibilities to keep, captured from anywhere.
- A small, capped "Now" view for deliberate commitments, with a dates summary above them for overdue and next-24-hour due items and arrived requested returns. It can be empty, and opening or leaving it creates no events. Age alone never brings an item up anywhere.
- An item stays out of the way until the user picks it, or until a day the user chose for it arrives.
- Due dates stay visible on items. They are plain metadata; nothing is written to a calendar.
- Every state change is logged so the process can be tuned from data later.
- Available when the homelab is not.

**Non-goals (v1)**

- Projects, areas, priorities, tags, subtasks, permanent notes beyond a single free-text field.
- Habit tracking. Recurrence beyond "do this again in N days" on complete (§7.2).
- Reading or writing any calendar.
- Realtime sync (polling is fine).
- Mobile-native apps. Frontends are PWAs.
- Periodic check-ins, review queues, or prompts and counts that ask for them.
- Inferred deadlines or urgency from elapsed age, or streaks.

## 2. Architecture

```text
iOS Shortcut ─┐
Android share ─┤  (Access service token)
               ▼
   ┌───────────────────────┐
   │ Cloudflare Access     │
   │  IdP: Authentik (OIDC)│
   │  + one-time PIN       │
   └──────────┬────────────┘
              ▼
   ┌───────────────────────┐
   │ Worker: API + PWA     │
   │  Hono                 │
   │  D1 (SQLite)          │
   └───────────────────────┘
```

- **Hosting:** one Worker serving both the API (`/api/v1`) and the PWA as static assets, one D1 database. Custom domain in the existing Cloudflare zone.
- **Auth:** Cloudflare Access application covering the hostname. Identity providers: Authentik (generic OIDC) and one-time PIN. Access policy: allow-list of one email, the owner's. The Worker validates `Cf-Access-Jwt-Assertion` against the team's public keys on every request, and the `email` claim must equal `OWNER_EMAIL`; any other identity gets `403`. The Worker never contacts Authentik.
- **Service auth:** Access service tokens for capture clients (Shortcut, Android share target) and Hermes. Service-token requests carry no email and act as the owner. Service tokens may only call `POST /items`, except Hermes' token, which has the few more routes in §7.1.
- **Sessions:** Access session duration set long (e.g. 30 days) so an Authentik outage during an existing session is not noticed.

## 3. The user

One user, the owner, named by `OWNER_EMAIL` (§11). Their row is created on first request.

| field     | notes                                     |
| --------- | ----------------------------------------- |
| `email`   | primary key; from Access JWT              |
| `now_cap` | integer, default 5; editable              |
| `prefs`   | JSON blob for settings and layout choices |

## 4. Data model

```sql
CREATE TABLE users (
  email       TEXT PRIMARY KEY,
  now_cap     INTEGER NOT NULL DEFAULT 5,
  prefs       TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL
);

CREATE TABLE items (
  id            TEXT PRIMARY KEY,           -- ulid
  title         TEXT NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL CHECK (state IN ('backlog','now','done','dropped')),
  is_look       INTEGER NOT NULL DEFAULT 0,
  size          TEXT CHECK (size IN ('15m','1h','half_day','multi_day')),
  due_at        TEXT,                       -- ISO 8601; plain metadata
  found         TEXT,                       -- set when a look is completed
  spawned_from  TEXT REFERENCES items(id),
  created_by    TEXT NOT NULL REFERENCES users(email),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  promoted_at   TEXT,                       -- last entry into 'now'
  completed_at  TEXT
);
CREATE INDEX items_state ON items(state);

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

States: `backlog` → `now` → `done` or `backlog` → `done`, with `dropped` reachable from `backlog` or `now` and restorable to `backlog`.

Rules are enforced in the API. A client that violates one gets a `409` with a machine-readable code (§7.3). No rule is advisory.

| #   | Rule                                     | Enforcement                                                                            |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------- |
| R1  | Capture always lands in `backlog`.       | `POST /items` ignores `state`.                                                         |
| R4  | Looks are always `size = '15m'`.         | `mark-look` sets size to `15m`; `PATCH` cannot change size on a look.                  |
| R5  | Now is capped.                           | `promote` counts `state='now'`; if `>= now_cap` → `now_full`, unless `swap_out` given. |
| R6  | Demote requires a reason.                | `demote` rejects missing/invalid `reason` → `needs_reason`.                            |
| R7  | Completing a look requires `found` text. | `complete` on `is_look=1` rejects empty `found` → `needs_found`.                       |

R2, R3 and R8 to R14 are retired; the other numbers are kept so references
stay stable. R2, R8, R9 and R10 covered assignment, reassignment, the calendar
and guest scope. R3 required a size before Now: nothing was ever put aside for
being the wrong size, and most items never had one. R11 (stale Now), R12
(sorting recent captures) and R13's place in Review went with periodic
check-ins, which mostly led to another check-in. R14 kept ideas apart from
tasks, a distinction that only mattered while tasks were checked in on.

Demote reasons: `blocked`, `not_today`, `wrong_size`, `swapped`.

## 6. Event types

Written on every transition. `payload` fields listed per type.

| type                                                       | payload                                                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `created`                                                  | `{source, due_at?}`; source is `web`, `shortcut`, `share`, `hermes`, `spawn`, `split`, or `repeat` |
| `intent_changed` / `reviewed`                              | no longer written; kept in the history of items from when ideas and check-ins existed              |
| `edited`                                                   | `{changed: [field,...]}`                                                                           |
| `claimed` / `reassigned`                                   | no longer written; kept in the history of items from when the list was shared                      |
| `marked_look` / `unmarked_look`                            | `{}`                                                                                               |
| `promoted`                                                 | `{swap_out?: item_id}`                                                                             |
| `demoted`                                                  | `{reason}`                                                                                         |
| `completed`                                                | `{found?, spawned?: item_id[], minutes_in_now?}`; the minutes only when completed from Now         |
| `dropped`                                                  | `{reason?, into?: item_id[]}`                                                                      |
| `restored`                                                 | `{}`                                                                                               |
| `split`                                                    | `{into: item_id[]}`                                                                                |
| `calendar_written` / `calendar_deleted` / `calendar_error` | no longer written; kept in the history of items from when there was a calendar                     |
| `promote_rejected`                                         | `{code}` (the 409 code; feeds `cap_hit_rate`)                                                      |
| `started`                                                  | `{}` (work began on a Now item; for a Look, its clock was started)                                 |
| `resurface_scheduled`                                      | `{date, time_zone, resurface_at}`                                                                  |
| `resurface_canceled`                                       | `{date}`                                                                                           |

`started` changes no state.

Resurfacing (Bring back) is item metadata, not a separate reminder. A
`resurface_scheduled` event stores the chosen `YYYY-MM-DD`, the browser's IANA
zone, and the first instant of that local date in UTC. A later schedule
replaces it. A later `resurface_canceled`, `reviewed`, `promoted`, `split`,
`completed`, `dropped`, or `restored` consumes it. Edits do not.
Completion and drop also exclude the item by state;
restore does not revive the old schedule. Reads derive the active value from
all event rows, never only the detail page's last 20 events.

## 7. API

Base path `/api/v1`. JSON in and out. All timestamps ISO 8601 UTC.

### 7.1 Auth on every request

1. If `Cf-Access-Jwt-Assertion` present: verify signature, audience, expiry. Actor = `email` claim, which must equal `OWNER_EMAIL`, else `403`. Create the owner's user row on first sight.
2. Else if a valid Access service token was used (the JWT carries `common_name`, the token's client ID, and no email): act as the owner. Only `POST /items` is permitted; anything else → `403`. The token whose client ID is `HERMES_CLIENT_ID` may also call:
   - `GET /items`, `GET /items/:id` and `GET /attention`
   - `PATCH /items/:id` with `due_at` only
   - `POST /items/:id/resurface`
   - `POST /items/:id/complete` with `found` only, so no follow-ups or repeats

   A body naming any other field is `403`.

3. Else → `401`.

### 7.2 Endpoints

```text
GET   /me
      → {email, now_cap, prefs, now_count}

PATCH /me
      {prefs?, now_cap?}
      prefs are merged key by key and null removes a key, so a client
      holding an old copy cannot undo another device's change.

POST  /items
      Headers: Idempotency-Key (optional; 24h dedupe)
      {title, note?, due_at?, size?, is_look?}
      → 201 item                         (state forced to 'backlog')

GET   /items?view=now|backlog|looks|done&since=<ts>
      → {items: [...]}
      view=now      state='now'; each item carries started_at, derived from
                    item_events
      view=backlog  state='backlog', ordered by created_at asc (oldest first);
                    each item carries resurface, its active bring-back or null
      view=looks    is_look=1 AND state IN ('backlog','now')
      view=done     state IN ('done','dropped'), last 30 days

GET   /items?q=<text>                    1..200 characters, at most 20 words
      → {items: [...]}                   up to 100, whatever their state or age
      Every word must appear in the title, note or findings, ignoring ASCII
      case and the shape of apostrophes. Open items first, then finished ones,
      newest first.

GET   /items/:id
      → item + last 20 events

GET   /attention?time_zone=<IANA zone>
      → {as_of, due, returning}
      Read-only dates summary (spec §10): no events, Cache-Control: no-store.
      as_of is server time, ISO 8601 UTC. Both lists cover open items across
      Now and backlog (state IN ('now','backlog')). Completed, dropped and
      age-only items never appear.
      due: [{id, title, due_at}], items with a due_at at or before
      as_of + 24h (inclusive, overdue included), earliest instant first, then
      id ascending. YYYY-MM-DD is due from the start of that day in time_zone
      (default prefs.digest_tz, then UTC); ISO offsets are honored. An
      explicit due date stays visible during an active future resurface
      deferral and is never dismissed by a pin.
      returning: [item + resurface], open backlog items whose active
      resurface schedule has arrived (resurface_at <= as_of, inclusive),
      using the latest schedule's stored UTC instant (spec §6), earliest
      first, then id ascending. An item already in due is omitted from
      returning, so due wins. Requested returns imply no deadline and are
      consumed by the decisions in §6.

PATCH /items/:id
      {title?, note?, due_at?, size?}
      Rule R4 applies.

POST  /items/:id/mark-look               sets is_look=1, size='15m'
POST  /items/:id/unmark-look             sets is_look=0, size=NULL
POST  /items/:id/promote    {swap_out?}  rule R5
POST  /items/:id/demote     {reason}     rule R6
POST  /items/:id/start                   now only: writes `started`; for a Look
                                         this starts its timer, and a second
                                         explicit start restarts it
POST  /items/:id/resurface {date, time_zone}
                                         backlog only; records/replaces a
                                         bring-back date;
DELETE /items/:id/resurface              backlog only; cancels an active date;
                                         no-op when none is active. Leaves an
                                         arrived item in the backlog undated
POST  /items/:id/complete   {found?, spawn?: {title, size?, note?} | [...],
                             repeat?: {after_days, time_zone}}
                                         backlog or now; rule R7.
                                         spawn creates backlog item(s)
                                         with spawned_from=:id.
                                         repeat (1..365 days) creates one more
                                         backlog item: same title, note, size
                                         and is_look as the original,
                                         spawned_from=:id,
                                         created{source:'repeat'}, no due_at,
                                         and a resurface_scheduled event for
                                         after_days local days from today
                                         → item + {spawned?, repeated?}
POST  /items/:id/drop       {reason?}
POST  /items/:id/restore                 dropped -> backlog
POST  /items/:id/split      {items: [{title, size?, note?}, ...]}  1..20 items
                                         original stays in its current state and
                                         gets a split event; each new item gets
                                         spawned_from=:id and state backlog
                                         → {item: original, items: [...new items]}

POST  /ai/draft-items       {purpose: 'look_followups' | 'split', text, context?}
                                         proposes items; writes nothing
                                         → {items: [{title, note, size}], model}
POST  /ai/match-situation   {situation, taste?, steer?, from?}
                                         situation: up to 500 trimmed characters;
                                         empty only with taste or steer
                                         taste: quick, make, tinker, easy,
                                         challenge, mindless or fun
                                         instead of taste, steer: easier, fun or
                                         different, with from: 1..3 distinct IDs
                                         → {ids: [...]} matching backlog IDs only
POST  /ai/interests         {ids}        1..3 distinct pick IDs
                                         → {bits: {id: question, ...}} for
                                         available items with an angle only
POST  /ai/approach          {item_id, barrier, avoid?}
                                         open item; barrier: big, boring, mistake,
                                         energy, stuck or unsure; avoid up to 20
                                         prior suggestions → {suggestion}
POST  /ai/first-step        {item_id, avoid?}
                                         suggests one small way in; writes nothing
                                         → {step}  null when the title already
                                         says where to start. avoid lists up to
                                         20 steps already seen; sending it, even
                                         empty, asks for a different one

GET   /digest
      → {body}                           what the daily digest (§15) would say
                                         right now for the actor; body is null
                                         when there is nothing to say

GET   /events?item=<id>|since=<ts>&limit=200
      → {events: [...]}

GET   /stats?days=30
      → {
          backlog_age_median_days,
          cap_hit_rate,            -- promotes returning now_full / all promotes
          demote_reasons: {blocked, not_today, wrong_size, swapped},
          look_conversion_rate,    -- looks completed with spawn / looks completed
          median_minutes_in_now,
          counts: {completed, dropped, promoted, demoted, looks_completed}
                                   -- plain event tallies in the window
```

All transitions return the updated item. Completing, demoting, dropping or swapping out an item removes its pin (`prefs.focus_item`, if it is the pinned one), suggested step (`prefs.first_steps[id]`) and resume text (`prefs.resume_notes[id]`) in the same batch. `promote` additionally returns `{item, now: [...]}` so the client can render the Now list without a second call.

### 7.3 Errors

```json
{ "error": "now_full", "message": "Now is full (5/5).", "now": [ ...items ] }
```

Codes: `needs_reason`, `needs_found`, `now_full`, `invalid_transition`, `not_found`, `bad_request`, `ai_failed`.

`bad_request` (400) is returned for malformed JSON or invalid input values.

`ai_failed` (502) is returned by the `/ai/*` endpoints when inference fails or the response is unusable. None of them writes anything.

## 8. Calendar

The app neither reads nor writes a calendar. A due date is metadata on the
task; real deadline reminders belong in the owner's own calendar. (An earlier
version wrote opt-in VEVENTs to a shared Fastmail calendar; it went when the
list stopped being shared.)

## 9. Capture clients

**iOS Shortcut**: share sheet + Siri. `POST /items` with service token headers (`CF-Access-Client-Id`, `CF-Access-Client-Secret`) and `Idempotency-Key = UUID`. Body `{title, note?, due_at?}`. No other fields; capture is deliberately dumb.

**Android**: PWA registered as a Web Share Target, opening the same quick-add form. Distinct `title`, `text`, and `url` inputs are combined in that order without duplicating identical content. Fallback: a bookmarked quick-add page in the PWA.

**Hermes** (the owner's Telegram assistant): `POST /items` with its own service token and `source: hermes`, only when the owner asks. It passes on their words, not its own rewrite of them. Also on request, it reads and searches items, finishes one, or changes its due or bring-back day (§7.1). It cannot drop, delete, promote or reword anything.

Capture stays dumb on purpose: no sizing, no splitting, no AI at the point of capture. It needs only a title. A blob captured in a hurry gets broken into items later, in-app, via `POST /items/:id/split` (§7.2).

## 10. Frontend v1

One PWA served by the Worker. Prefs from `/me` drive layout.

The tabs are Now, Backlog, Pick and Done, with Help set apart.

1. **Now**: deliberate commitments, oldest promotion first. Keep **Capture** and **Settings** in the header. Settings controls `now_cap`, push on this device and the daily digest (§14, §15). Show capacity only when adding an item hits the cap, in the swap dialog.
   - Above the commitments, show a dates summary from `GET /attention`. It has two groups: overdue and due in the next 24 hours (labeled with that literal window), and arrived requested returns under **You asked to see this again**; returns carry no deadline by implication. Each return has a menu: **Add to Now**, **Complete**, **Another day**, **Leave in Backlog** (cancels the schedule) and **Drop**. Show up to two items per group by default, with an accessible control to expand the rest; the expanded panel explains the scope: open items across Now and Backlog, excluding completed and dropped items. An item that is both due and returning appears only in the due group. Keep the summary compact during Focus.
   - On a fresh successful response with no due items, show **Nothing due in the next 24 hours or overdue.**; arrived returns, when any, still show separately. Loading, offline, failed or stale data is never an all-clear: on failure or when the endpoint is unavailable, show **Couldn’t check dates · Retry** with a working Retry. The app reads and writes no calendar; real deadline reminders stay on your own calendar.
   - Background refreshes are silent: the summary changes only when its answer does. The exception is an empty result over a minute old, as when the app wakes after a while, which reads **Checking dates…** until the refresh lands.
   - With no focus, show **I chose to work on** above the list. An empty list says **Nothing picked.** with a quiet **Help me pick something** link, without implying the calendar is clear. A failed load is not an empty list.
   - Cards show size, due labels and Look timing, not elapsed age or last activity. Item detail shows history.
   - **Work on this** writes `started` the first time and pins the task in `prefs.focus_item`. **Return to this** only changes the pin. For Looks, **Start 15 minutes** writes `started`, starts the countdown and pins the item; only explicit Restart resets the clock. Rendering, polling and expanding the list write no start events.
   - The focused item comes first under **Doing**. Other Now items collapse behind a keyboard- and touch-accessible control with a count. **Leave focus** clears only the pin. Switching focus does not demote an item. **Put aside** still requires a reason and records a `demoted` event. The pin survives reload, and the API clears it when the item leaves Now; a pin naming an item that is not in Now is ignored, never written back. Preference failures roll back the optimistic focus and are surfaced; a failed `/start` never presents the task as started or focused.
   - **That’s enough for now** on the focused item offers an optional line (up to 200 characters) about where work stopped. **Stop here** clears focus and saves, replaces or clears the line in a single preference patch. Empty means clear. Show it on the Now card, including after reload and **Return to this**. It does not change the item, history, start or Look clock. A failed save keeps the draft for retry.
2. **Backlog**: open backlog items, oldest first. A sort control offers oldest first (the default), newest first, due soonest, and quickest first; undated and unsized items sort last, and age is always the tiebreak. The choice is stored as `prefs.backlog_sort` so it follows between devices. Ordering is a display choice the screen makes over the whole view the API returned, not a rule the API enforces. Cards omit elapsed age; due labels, size and a future bring-back day remain. Actions: **Add to Now** (with the swap dialog on `now_full`), **Complete**, **Bring back**, mark-look, drop. Items can go straight to Done without a free Now slot.
3. **Search**: Backlog and Done each have a **Search** field over `GET /items?q=`. While it has text, its results replace the list, say which list each open item is on, and keep the row menu on backlog items. The text survives opening a result and coming back, but not a reload.
4. **Done**: completed and dropped items, last 30 days, with a link to **Patterns**. A dropped item's detail page can restore it to the backlog.
5. **Patterns**: renders `/stats` in plain language: the counts, median time in Now, cap hit rate, demote reasons as a bar list, look conversion, backlog age; 7 and 30 day windows. Text and CSS bars, no chart library.
6. **Add** (`/add`, not a tab), **Help**, and the item detail. Add starts with one free-text capture field: its first nonblank line is the title and its remaining lines are the note. Size, due date and extra note controls are collapsed under Details. Successful capture clears the form in place and confirms it briefly so another thought can be entered; Add links directly back to Now. Now has the same capture form behind a small Capture control, without changing the focused item. Repeating a save whose response was lost reuses its `Idempotency-Key`, so it creates one item. An unfinished capture and its details are stored in browser local storage under the signed-in email until a confirmed creation or explicit discard. A new Web Share Target payload cannot overwrite a stored draft without an explicit append, replace, or keep choice. This storage is draft restoration only, not an offline submission queue.

**Pick** (`/pick`) is a tab, and **Help me pick something** links to it from empty Now and Backlog.
Offer up to three random choices from the backlog without ranking, counts or
automatic commitments. Leave out items put away until a later day. Show notes
on demand. Show unseen choices before repeating, with a fresh shuffle
available at the end. Never mind leaves without a decision. An opened choice
offers **Do this now** (adds it to Now, writes `started` and pins it), **Add to
Now**, and a menu with **Already did it**, **Bring back** and **Drop**, so
picking is also where stale items get cleared out. Both of the first two use
the normal swap flow, and success opens Now.

**Surprise me** opens a single random pick from the current pool without
committing. **What sounds good?** offers A quick win, Make something, Tinker,
Something easy, A challenge, Something mindless and Just have fun. Each can be
used alone or with a situation (Cat on my lap, Desk, 15 minutes, Printlab,
Woodshop, or free text). A chip checks immediately; tapping it again removes
it. **Find matches** applies the text. **Less effort**, **More fun** and
**Totally different** replace the preference, keep the applied situation and
contrast against the visible picks. Prefer unseen alternatives and exclude the
current hand. If none fit, say so and keep the hand.

Only matching and steering send these criteria and each available backlog
item's title, note excerpt, size and Look status to Workers AI. Check preference
and feasibility separately and take the intersection. Draw randomly, not by
confidence. Never save the criteria, tag items or record activity. **Clear**
restores the whole pool. Shuffling, Surprise me and polling never call AI. The Worker
adds a fixed description of places at home, so the garage woodshop and the
printlab are not interchangeable, and says a phone is always at hand, so
errands it can handle fit anywhere. The two place chips say the user is there
to use the place, which keeps those errands out.

**What’s interesting here?** sends only the current picks’ titles and note
excerpts to Workers AI on request. Show one short question alongside each
original title that has a creative choice or puzzle, never change the title.
Skip routine chores and items without a hook. Leave the draw usable on failure.

**I don’t wanna** on a pick or Now item offers six barriers. Only choosing one
asks Workers AI for a brief, optional strategy based on that barrier and the
item’s title and note. For risky work ask for observation or a question, not
instructions. Allow retry, another suggestion, changing barriers and closing.
These strategies and questions are transient, never recorded as first steps.

**Where would I start?** is on an opened pick and on each item in Now. Only a
tap sends that item's title and note to Workers AI. It answers with one small
first step, never a plan, or with nothing when the title already says what to
do. For wiring, gas and the like it only suggests looking. **Try another**
avoids the steps already shown; **Hide** removes it. Pick forgets the step on
leaving unless the item is added to Now, which brings it along. In Now it is
kept in `prefs.first_steps`, by item id, until the item leaves. It never
touches the note and records no event.

Bring back: a backlog item can be given, moved to, or taken off one local
calendar day from its row menu, its detail page, Pick, or its return on Now.
The item stays in Backlog and searchable throughout, and out of Pick until the
day arrives. It returns on the Now screen and in the digest, not as an
exact-time notification. A Now item must first use the normal Put aside
transition. This control never writes `due_at`.

Complete-and-repeat: the complete dialog offers "do this again in" with a few presets (from 1 day to a year) and a custom number of days; on confirm it sends `repeat` with the browser's time zone. The copy is brought back that day and has no due date, since a repeat is a reminder rather than a deadline.

Complete-a-look flow: required `found` field, then optional follow-ups (title + size + note each), either typed by hand or drafted by the model from `found` via `POST /ai/draft-items` and edited before submit.

Split: available from the item detail page (backlog or now items only). Proposes additional work to split off from the title + note via `POST /ai/draft-items`, editable, then `POST /items/:id/split` on confirm; the original stays active and the new items land in the backlog.

Polling: refetch the active view every 30s and on focus, and the user whenever the app comes back into view.

Frontend must not implement any rule the API enforces; it only renders API errors nicely. If a second frontend is built later, it inherits everything.

## 11. Configuration

Vars (`wrangler.jsonc`): `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `OWNER_EMAIL`. Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (§14). Bindings: `DB` (D1), `AI` (Workers AI for drafting, matching, questions, approaches and first steps).

## 12. Deferred (do not build in v1)

- Durable Objects / WebSocket live updates.
- Reading calendar events back into the app.
- Recurring items.
- Push notifications. **Superseded by §14** (web push) and **§15** (the daily digest). Per-item reminders are still deferred.
- Anything that adds a field to `items` not listed in §4. Add it to `prefs` or `payload` first and promote it to a column after a month of use.

## 13. Acceptance checks

- Add accepts a title alone or a title followed by paragraph text, creates one backlog item, and clears only after confirmed creation. Reloading restores an unfinished account-scoped draft; a failed request preserves it.
- A Web Share Target payload preserves distinct title, text, and URL values without duplicating an identical field. If an unfinished draft exists, the payload waits for an explicit append, replace, or keep choice. Capture from Now leaves `prefs.focus_item` unchanged.
- Capturing from the Shortcut twice with the same Idempotency-Key creates one item.
- Promoting a sixth item returns `now_full` with the five current items; promoting with `swap_out` succeeds and logs a `demoted{reason:'swapped'}` event on the swapped item.
- Promoting an item with no size succeeds and leaves it unsized.
- Completing a look without `found` returns `needs_found`; with `found` and `spawn` creates a linked backlog item.
- Setting `due_at` on an item makes no external call.
- An Access identity other than `OWNER_EMAIL` gets `403`. A service token acts as the owner and may only `POST /items`; the Hermes token may also read, finish and reschedule, and gets `403` for anything else, including a `PATCH` naming a title.
- `/stats` returns non-null numbers after ten transitions.
- `GET /items?q=` finds completed and dropped items older than 30 days, matches words in any order across title, note and findings, treats `%` and `_` as text, and rejects a blank query.
- `PATCH /me {prefs}` changes only the keys it names. Opening the app with a pin whose item has left Now sends no write.
- Completing, demoting, dropping or swapping out the pinned item clears the pin; doing so to another item does not.
- Scheduling a backlog item keeps it out of Pick and situation matching until the first instant of the chosen local day, including across DST; then it shows on Now until a decision. Rescheduling and cancellation survive reload, and edits do not cancel a schedule.
- Resurfacing derives from event history beyond the detail endpoint's last 20 events. Completion and drop prevent resurfacing; restore does not revive a consumed schedule. Scheduling does not change `due_at`.
- `GET /attention` returns `{as_of, due, returning}` with `as_of` in ISO UTC and `Cache-Control: no-store`; reads write no items or events. `due` includes open Now and backlog items overdue or due at or before `as_of + 24h` (inclusive), earliest instant first with an id tiebreak, honoring ISO offsets and counting `YYYY-MM-DD` from the start of that day in the caller's zone, including while a future resurface deferral is active.
- `returning` includes open backlog items whose latest active resurface schedule has arrived (`resurface_at <= as_of`, inclusive), earliest first with an id tiebreak, follows time-zone changes, disappears when canceled or consumed by a decision, and omits any item already in `due` so due wins; returns carry no deadline.
- Attention excludes completed, dropped and age-only items (41 untouched items after 30 days produce zero rows).
- Now renders the dates summary above commitments, compact during Focus, with up to two items per group and an expand control that explains the scope; arrived returns are separate under **You asked to see this again**. A fresh successful response with no due items shows **Nothing due in the next 24 hours or overdue.**; failure or unavailability shows **Couldn’t check dates · Retry** with Retry, and loading, offline or stale data is never treated as an all-clear. The app reads and writes no calendar.
- Now shows **I chose to work on** above its items when nothing is focused, **Nothing picked.** when Now is empty, and an accessible **Now settings** button without a capacity count; numeric capacity appears only in the swap dialog when Now is full. Capture stays in the Now header. Opening and leaving Now with empty, focused, or full lists writes no events.
- Opening the picker, inspecting an item, shuffling and leaving write nothing. Small backlogs show only available items; a failed fetch offers retry instead of an empty state. Polls update items without reshuffling.
- Situation matching never includes items outside Backlog or put away until later. Empty matches are distinct from failures and never padded with unrelated picks. A failed check allows retry and leaves the whole draw usable. Leaving forgets the situation.
- Combining a preference and a situation excludes picks that fit only one. Steering keeps the situation, excludes the current picks and saves nothing. Surprise me opens one item without starting it.
- Interesting questions and barrier strategies require an explicit request, leave titles, notes and events unchanged, and distinguish failure from a quiet answer.
- Stopping for now keeps the item started and in Now, with optional text that survives resuming but not leaving Now. Failure keeps the text for retry.
- Asking where to start writes no event. A step chosen in Pick shows on the item in Now after a reload, asking about another item keeps it, and it is gone once the item leaves Now. A failed request offers a retry.
- Now and Backlog cards omit elapsed age and last activity while keeping due labels, Look timing and size. Done and item detail retain history. Patterns retains its age and duration metrics.
- **Leave focus** clears `prefs.focus_item` without changing the item or writing an item event, while **Put aside** remains a separate demotion requiring a reason. Focused Now shows the Doing slot with other items collapsed; switching focus does not demote.
- `POST /start` on an ordinary task or Look in Now sets `started_at` on `view=now`; on a backlog item it returns `invalid_transition`. Starting an ordinary task focuses it, while returning to it, reloading, polling, or revealing other Now items does not write another `started` event. Starting a Look also focuses it without adding a second Start control or resetting its timer except through explicit Restart.
- Completing with `repeat: {after_days: 1, time_zone}` at 10pm creates a backlog item with the same title, `spawned_from` the original, no `due_at`, a `created{source:'repeat'}` event, and a bring-back for tomorrow's local date.
- Completing from the backlog records no `minutes_in_now`, so Patterns' median covers only time actually spent in Now.
- With `digest_hour` unset, the scheduled handler sends nothing. With it set to the current hour in `digest_tz` and something to say, it pushes one message. Something due by the same time tomorrow is enough to send one with an empty Now; untouched backlog items never are.

## 14. Web push

Push carries one thing: the daily digest (§15). Per-item reminders are still
deferred.

### 14.1 Endpoints

```text
GET   /push/key
      → {key}                            VAPID public key, base64url; null
                                         when push is not configured

POST  /push/subscriptions  {endpoint, keys: {p256dh, auth}}
      → 201                              idempotent on endpoint

DELETE /push/subscriptions {endpoint}
      → 204
```

### 14.2 Delivery

Push is best-effort and asynchronous. A dropped digest loses nothing, since
the same status is visible on opening the app. So:

- Send inside `ctx.waitUntil`, never synchronously.
- A push failure never fails the run that triggered it.
- A `404` or `410` from the push service means the subscription is dead;
  delete the row.
- With no VAPID secrets configured, push is silently off. Dev and tests run
  this way by default.

### 14.3 Subscriptions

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

This is device state, not process state, which is why it lives outside
`items` and `item_events`.

Payloads are encrypted per RFC 8291 (`aes128gcm`) and requests authorised with
a VAPID JWT (RFC 8292), both signed with WebCrypto. The payload carries
`{title, body, url, tag}`; a later push with the same `tag` replaces the
earlier one rather than stacking.

### 14.4 Frontend

The push permission control lives in Settings, per device, and is only offered
where `PushManager` exists. On iOS that means the PWA must be installed to the
home screen; Safari exposes no push API in a browser tab, so the control is
simply absent there.

The service worker (`public/sw.js`) handles `push` and `notificationclick`. A
click focuses an already-open client if there is one rather than opening a
second window.

### 14.5 Configuration

Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (base64url, P-256),
`VAPID_SUBJECT` (a `mailto:` URL). Generate with `bun run vapid:keys`. All
three unset is a valid configuration and means push is off.

### 14.6 Acceptance checks

- With no VAPID secrets set, `/push/key` returns null and nothing is sent.
- A push to an endpoint that answers `410` deletes the subscription row.

## 15. Daily digest

A push, once a day, at an hour the user picks, that says where things stand.
It is opt-in and off by default.

### 15.1 It reports, it never asks

A push that says "do X" arriving when the reader has neither the time nor the
headspace for X trains them to dismiss it, and then every later push is
dismissed too. So the digest is a status line, not an assignment: it names
what the user put a day on, uses no imperative verbs, and opens Now when
tapped.

The body is assembled from the segments that apply, in this order, joined by
". ":

| segment        | wording                                                               |
| -------------- | --------------------------------------------------------------------- |
| due            | `Due: Renew passport, Dentist and 1 more` (`due` in `GET /attention`) |
| returning      | `Back: Change the furnace filter` (`returning` in `GET /attention`)   |
| Now            | `Now: 3`                                                              |
| done this week | `4 done this week` (completed in the last 7 days)                     |

Up to two titles are named, each cut to 60 characters. Days without a time
are read in `digest_tz`. When nothing is due, back or in Now, there is no
digest at all, whatever was done this week: silence is the signal that
nothing is owed. `GET /digest` returns the same body (or null) so Settings can
show what tomorrow's would say and tests can check the wording.

### 15.2 Schedule and delivery

- Prefs: `digest_hour` (integer 0..23, local) and `digest_tz` (IANA zone, e.g.
  `America/Chicago`). Absent or null `digest_hour` means off. Validated in
  `PATCH /me`.
- A Cron Trigger runs hourly. The scheduled handler reads the user's
  `digest_hour`, computes the current local hour from `digest_tz`, and when
  it matches builds the body and sends it to every push subscription through
  the best-effort path of §14.2: `tag: 'digest'`, `url: '/'`,
  `title: 'Tasks'`.
- No send is recorded anywhere. The cron is hourly, so the hour matches at most
  once a day; the DST hour that repeats or vanishes once a year is accepted.
- No subscriptions, no VAPID secrets, or a null body all mean nothing is sent
  and nothing is logged as an error.

### 15.3 Frontend

Settings has a **Daily digest** control beside the push control:
off, or on at an hour (a select of local hours; the browser's zone is stored
as `digest_tz`). Under it, in small text, what today's digest would say, from
`GET /digest`, or "Nothing to say right now" when null. The control is
offered only where push is offered (§14.4), since without push there is
nothing to deliver.
