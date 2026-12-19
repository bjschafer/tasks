# Tasks — v1 Spec

A personal task backend with a strict process model, hosted on Cloudflare Workers + D1, fronted by Cloudflare Access. It has one user. Process rules are enforced server-side so every client inherits them.

## 1. Goals and non-goals

**Goals**

- One person's list of things to do and possibilities to keep, captured from anywhere.
- A small, capped "Now" view for deliberate commitments, with a dates summary above them for overdue and next-24-hour due items and arrived requested returns. It can be empty, and opening or leaving it creates no work or review events. Age alone never selects an item for the summary. Review and Patterns stay available on request rather than prompting from the home screen.
- Unsized work is never allowed into Now except as a fixed-size "look."
- Due dates stay visible on tasks. They are plain metadata; nothing is written to a calendar.
- Every state change is logged so the process can be tuned from data later.
- Available when the homelab is not.

**Non-goals (v1)**

- Projects, areas, priorities, tags, subtasks, notes beyond a single free-text field.
- Habit tracking. Recurrence beyond "do this again in N days" on complete (§7.2).
- Reading or writing any calendar.
- Realtime sync (polling is fine).
- Mobile-native apps. Frontends are PWAs.
- Review prompts or counts on the home screen.
- Inferred deadlines or urgency from elapsed age, review queues or streaks.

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
- **Service auth:** Access service tokens for capture clients (Shortcut, Android share target). Service-token requests carry no email and act as the owner. Service tokens may only call `POST /items`.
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

Every state-changing handler writes the item update and its event row in a single D1 batch. Item intent is not a column; it is derived from `item_events` (§6).

## 5. State machine and rules

States: `backlog` → `now` → `done` or `backlog` → `done`, with `dropped` reachable from `backlog` or `now` and restorable to `backlog`.

Rules are enforced in the API. A client that violates one gets a `409` with a machine-readable code (§7.3). No rule is advisory.

| #   | Rule                                             | Enforcement                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | Capture always lands in `backlog`.               | `POST /items` ignores `state` for ordinary tasks. An idea with `state: 'now'` conflicts with R14.                                                                                                                                                                  |
| R3  | Now requires a size, unless the item is a look.  | `promote` rejects `size IS NULL AND is_look = 0` → `needs_size`.                                                                                                                                                                                                   |
| R4  | Looks are always `size = '15m'`.                 | `mark-look` sets size to `15m`; `PATCH` cannot change size on a look.                                                                                                                                                                                              |
| R5  | Now is capped.                                   | `promote` counts `state='now'`; if `>= now_cap` → `now_full`, unless `swap_out` given.                                                                                                                                                                             |
| R6  | Demote requires a reason.                        | `demote` rejects missing/invalid `reason` → `needs_reason`.                                                                                                                                                                                                        |
| R7  | Completing a look requires `found` text.         | `complete` on `is_look=1` rejects empty `found` → `needs_found`.                                                                                                                                                                                                   |
| R11 | Now goes stale.                                  | A `now` item with no event for `prefs.now_stale_days` days (default 3, 1..30) is `stale`: `/review/next` returns it ahead of backlog items until it is kept, demoted, completed, or dropped.                                                                       |
| R12 | Directly captured tasks need a sorting decision. | `/review/next?mode=recent` returns backlog tasks captured from web, share, or Shortcut in the last 7 days when no `reviewed`, `promoted`, `split`, or `resurface_scheduled` event follows the creation. Ideas and automatic spawn/split/repeat items are excluded. |
| R13 | A bring-back date defers backlog review.         | `POST /items/:id/resurface` records a local date, IANA time zone, and derived UTC instant in an event. While active it suppresses recent and ordinary aging review; on the chosen local day it enters aging Review until a decision consumes it.                   |
| R14 | Ideas are not tasks yet.                         | Only undated backlog items can become ideas. Ideas skip automatic Review and its digest count. Bring back still works. Promotion converts an idea to a task atomically; demotion keeps it a task.                                                                  |

R2, R8, R9 and R10 covered assignment, reassignment, the calendar and guest scope, and went with them; the other numbers are kept so references stay stable.

Demote reasons: `blocked`, `not_today`, `wrong_size`, `swapped`.

R11 exists because being in Now is a promise, not progress. An item that sits
there untouched is not "in progress"; it is a decision nobody has made yet.
Surfacing it in Review turns the quiet guilt into one of the same five
choices as any other item, and records which one.

R14 keeps ideas out of the work pipeline. A backlog task must be undated
before it can become an idea, and an idea must become a task before it can
take a date. An explicit Bring back date is the only thing that surfaces an
idea in Review.

## 6. Event types

Written on every transition. `payload` fields listed per type.

| type                                                       | payload                                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `created`                                                  | `{source, due_at?, intent?}`; source is `web`, `shortcut`, `share`, `spawn`, `split`, or `repeat` |
| `intent_changed`                                           | `{intent}` (`task` or `idea`)                                                                     |
| `edited`                                                   | `{changed: [field,...]}`                                                                          |
| `claimed` / `reassigned`                                   | no longer written; kept in the history of items from when the list was shared                     |
| `marked_look` / `unmarked_look`                            | `{}`                                                                                              |
| `promoted`                                                 | `{swap_out?: item_id}`                                                                            |
| `demoted`                                                  | `{reason}`                                                                                        |
| `completed`                                                | `{found?, spawned?: item_id[], minutes_in_now}`                                                   |
| `dropped`                                                  | `{reason?, into?: item_id[]}`                                                                     |
| `restored`                                                 | `{}`                                                                                              |
| `split`                                                    | `{into: item_id[]}`                                                                               |
| `calendar_written` / `calendar_deleted` / `calendar_error` | no longer written; kept in the history of items from when there was a calendar                    |
| `promote_rejected`                                         | `{code}` (the 409 code; feeds `cap_hit_rate`)                                                     |
| `reviewed`                                                 | `{state}` (`backlog` or `now` at the time)                                                        |
| `started`                                                  | `{}` (work began on a Now item; for a Look, its clock was started; R11 touch)                     |
| `resurface_scheduled`                                      | `{date, time_zone, resurface_at}`                                                                 |
| `resurface_canceled`                                       | `{date}`                                                                                          |

`reviewed` and `started` change no state. They exist so that "I looked at
this and decided to keep it" and "I began" both count as touching the item,
which is what R11 and aging Review measure. `reviewed` is also an explicit
sorting decision for R12. A successful `split` is a sorting decision for the
original; split-off children, spawned follow-ups, and repeated copies do not
enter recent capture sorting. Edits, size choices, merely opening a
queue, and canceled dialogs are not decisions. A successful promotion leaves
recent sorting by state and remains decided if it is later demoted.

Resurfacing is item metadata, not a separate reminder. A
`resurface_scheduled` event stores the chosen `YYYY-MM-DD`, the browser's IANA
zone, and the first instant of that local date in UTC. A later schedule
replaces it. A later `resurface_canceled`, `reviewed`, `promoted`, `split`,
`completed`, `dropped`, or `restored` consumes it. Edits do not.
Completion and drop also exclude the item by state;
restore does not revive the old schedule. Reads derive the active value from
all event rows, never only the detail page's last 20 events.

Intent follows the same event-derived pattern: the latest `created.payload.intent`
or `intent_changed.payload.intent` in event row order wins, defaulting to
`task`. A deliberate `PATCH {intent}` conversion writes `intent_changed`. A
successful promotion of an idea writes `intent_changed` with `intent: 'task'`
in the same D1 batch as `promoted`; a failed promotion writes neither, and
demotion never writes an intent change. Reads derive intent from all event
rows, never only the detail page's last 20 events.

## 7. API

Base path `/api/v1`. JSON in and out. All timestamps ISO 8601 UTC.

### 7.1 Auth on every request

1. If `Cf-Access-Jwt-Assertion` present: verify signature, audience, expiry. Actor = `email` claim, which must equal `OWNER_EMAIL`, else `403`. Create the owner's user row on first sight.
2. Else if a valid Access service token was used (the JWT carries `common_name` and no email): act as the owner. Only `POST /items` is permitted; anything else → `403`.
3. Else → `401`.

### 7.2 Endpoints

```text
GET   /me
      → {email, now_cap, prefs, now_count}

PATCH /me
      {prefs?, now_cap?}

POST  /items
      Headers: Idempotency-Key (optional; 24h dedupe)
      {title, note?, due_at?, size?, is_look?, intent?}
      → 201 item                         (state forced to 'backlog')
      intent is 'task' (default) or 'idea'. Creating an idea with due_at
      or state: 'now' → invalid_transition; invalid intent → bad_request.

GET   /items?view=now|backlog|looks|done&since=<ts>
      → {items: [...]}
      view=now      state='now'; each item
                    carries touched_at, stale (R11) and started_at, derived
                    from item_events
      view=backlog  state='backlog', ordered by created_at asc (oldest first)
      view=looks    is_look=1 AND state IN ('backlog','now')
      view=done     state IN ('done','dropped'), last 30 days

GET   /items/:id
      → item + last 20 events

      Items include projected intent ('task' or 'idea'); items with no intent
      decision project 'task'.

GET   /attention
      → {as_of, due, returning}
      Read-only dates summary (spec §10): no events, Cache-Control: no-store.
      as_of is server time, ISO 8601 UTC. Both lists cover open items across
      Now and backlog (state IN ('now','backlog')). Completed, dropped and
      age-only items never appear.
      due: [{id, title, due_at}], items with a due_at at or before
      as_of + 24h (inclusive, overdue included), earliest parsed instant
      first, then id ascending. Timestamps use Date.parse semantics:
      YYYY-MM-DD is UTC midnight and ISO offsets are honored. An explicit due
      date stays visible during an active future resurface deferral and is
      never dismissed by a check-in, pin or review.
      returning: [{id, title, resurface_at}], open backlog items whose active
      resurface schedule has arrived (resurface_at <= as_of, inclusive),
      using the latest schedule's stored UTC instant (spec §6), earliest
      first, then id ascending. An item already in due is omitted from
      returning, so due wins. Requested returns imply no deadline and are
      consumed by existing resurfacing decisions.

PATCH /items/:id
      {title?, note?, due_at?, size?, intent?}
      Rule R4, R14 apply. Intent edits convert only in backlog; converting
      to idea requires no due_at, and an idea cannot take a due_at.
      Conflicting or non-backlog conversion → invalid_transition; invalid
      intent → bad_request.

POST  /items/:id/mark-look               sets is_look=1, size='15m'
POST  /items/:id/unmark-look             sets is_look=0, size=NULL
POST  /items/:id/promote    {swap_out?}  rules R3, R5; a successful promote
                                         of an idea writes intent_changed to
                                         task in the same batch, while a failed
                                         promote leaves it an idea
POST  /items/:id/demote     {reason}     rule R6; demotion keeps task intent
POST  /items/:id/keep                    backlog or now: writes `reviewed`,
                                         changes nothing else (R11 touch)
POST  /items/:id/start                   now only: writes `started`; for a Look
                                         this starts its timer, and a second
                                         explicit start restarts it
POST  /items/:id/resurface {date, time_zone}
                                         backlog only; records/replaces a
                                         bring-back date;
                                         ideas may be scheduled and surface
                                         when the date arrives
DELETE /items/:id/resurface              backlog only; cancels an active date;
                                         no-op when none is active
POST  /items/:id/complete   {found?, spawn?: {title, size, note?} | [...],
                             repeat?: {after_days}}
                                         backlog or now; rule R7.
                                         spawn creates backlog item(s)
                                         with spawned_from=:id.
                                         repeat (1..365 days) creates one more
                                         backlog item: same title, note, size
                                         and is_look as the original,
                                         spawned_from=:id,
                                         created{source:'repeat'}, and
                                         due_at = today + after_days as an
                                         all-day date.
                                         → item + {spawned?, repeated?}
POST  /items/:id/drop       {reason?}
POST  /items/:id/restore                 dropped -> backlog
POST  /items/:id/split      {items: [{title, size, note?}, ...]}  1..20 items
                                         original stays in its current state and
                                         gets a split event; each new item gets
                                         spawned_from=:id and state backlog
                                         → {item: original, items: [...new items]}

POST  /ai/draft-items       {purpose: 'look_followups' | 'split', text, context?}
                                         proposes items; writes nothing
                                         → {items: [{title, note, size}], model}
POST  /ai/match-situation   {situation}  1..500 characters after trimming
                                         → {ids: [...]} matching backlog IDs only

GET   /review/next?mode=aging|recent
      → {mode, item, remaining}; item is the next item that needs a decision
        or null. `remaining` counts only the named mode's queue.
        mode defaults to `aging` for compatibility.
        aging: first any stale Now item (R11), oldest promoted first; then
        backlog items whose active
        bring-back instant has arrived, earliest first (including ideas with
        an explicit Bring back); then backlog tasks not
        touched in the last 7 days, oldest first (ideas excluded). An active
        future bring-back schedule suppresses ordinary aging. "Touched" = any
        event, including `reviewed`. The item carries the same derived fields
        as view=now plus its active resurface value when applicable.
        recent: backlog tasks whose `created.source` is web, share, or
        shortcut, created in the last 7 days, with no sorting decision since
        creation, oldest first (ideas excluded). The bounded window prevents
        a historical migration queue; items receive no hidden processed
        marker when they age out and may enter aging Review normally.
        Scheduling is a sorting decision.

GET   /digest
      → {body}                           what the daily digest (§15) would say
                                         right now for the actor; body is null
                                         when there is nothing to say. Ideas are
                                         excluded from automatic review totals;
                                         an explicit Bring back still surfaces.

GET   /events?item=<id>|since=<ts>&limit=200
      → {events: [...]}

GET   /stats?days=30
      → {
          backlog_age_median_days,
          cap_hit_rate,            -- promotes returning now_full / all promotes
          demote_reasons: {blocked, not_today, wrong_size, swapped},
          look_conversion_rate,    -- looks completed with spawn / looks completed
          median_minutes_in_now,
          counts: {completed, dropped, promoted, demoted, reviewed,
                   looks_completed}    -- plain event tallies in the window
```

All transitions return the updated item. `promote` additionally returns `{item, now: [...]}` so the client can render the Now list without a second call.

### 7.3 Errors

```json
{ "error": "now_full", "message": "Now is full (5/5).", "now": [ ...items ] }
```

Codes: `needs_size`, `needs_reason`, `needs_found`, `now_full`, `invalid_transition`, `not_found`, `bad_request`, `ai_failed`.

`bad_request` (400) is returned for malformed JSON or invalid input values, including an unknown `intent`. Intent conflicts return `invalid_transition` with a message naming the fix: clear the date first, or convert the item in Backlog.

`ai_failed` (502) is returned by `POST /ai/draft-items` or `POST /ai/match-situation` when inference fails or the response is unusable. Neither endpoint writes anything.

## 8. Calendar

The app neither reads nor writes a calendar. A due date is metadata on the
task; real deadline reminders belong in the owner's own calendar. (An earlier
version wrote opt-in VEVENTs to a shared Fastmail calendar; it went when the
list stopped being shared.)

## 9. Capture clients

**iOS Shortcut**: share sheet + Siri. `POST /items` with service token headers (`CF-Access-Client-Id`, `CF-Access-Client-Secret`) and `Idempotency-Key = UUID`. Body `{title, note?, due_at?}`. No other fields; capture is deliberately dumb.

**Android**: PWA registered as a Web Share Target, opening the same quick-add form. Distinct `title`, `text`, and `url` inputs are combined in that order without duplicating identical content. Fallback: a bookmarked quick-add page in the PWA.

Capture stays dumb on purpose: no sizing, no splitting, no AI at the point of capture. `POST /items` accepts optional `intent: 'idea'`; it needs only a title and cannot carry `due_at`. Quick capture remains an ordinary task by default. A blob captured in a hurry gets broken into items later, in-app, via `POST /items/:id/split` (§7.2).

## 10. Frontend v1

One PWA served by the Worker. Prefs from `/me` drive layout.

1. **Now**: deliberate commitments, oldest promotion first. Keep **Capture** and **Settings** in the header. Settings controls `now_stale_days`, `now_cap`, push on this device and the daily digest (§14, §15). Show capacity only when adding an item hits the cap, in the swap dialog. No review prompts, counts or review requests on Now.
   - Above the commitments, show a dates summary from `GET /attention`, separate from check-ins. It has two groups: overdue and due in the next 24 hours (labeled with that literal window), and arrived requested returns under **You asked to see this again**; returns carry no deadline by implication. Show up to two items per group by default, with an accessible control to expand the rest; the expanded panel explains the scope: open items across Now and Backlog, excluding completed and dropped items. An item that is both due and returning appears only in the due group. Keep the summary compact during Focus.
   - On a fresh successful response with no due items, show **No Tasks due in the next 24 hours or overdue.**; arrived returns, when any, still show separately. Loading, offline, failed or stale data is never an all-clear: on failure or when the endpoint is unavailable, show **Couldn’t check dates · Retry** with a working Retry. A due date cannot be dismissed by a check-in, pin or review. The app reads and writes no calendar; real deadline reminders stay on your own calendar. Check-ins via Review are unchanged.
   - With no focus, show **I chose to work on** above the list. An empty list says **Nothing picked.** with a quiet **Help me pick something** link, without implying the calendar is clear. A failed load is not an empty list.
   - Cards show size, due labels and Look timing, not elapsed age, stale badges or last activity. Item detail shows history and, for stale Now items, check-in status and last activity.
   - **Work on this** writes `started` the first time and pins the task in `prefs.focus_item`. **Return to this** only changes the pin. For Looks, **Start 15 minutes** writes `started`, starts the countdown and pins the item; only explicit Restart resets the clock. Rendering, polling and expanding the list write no start events.
   - The focused item comes first under **Doing**. Other Now items collapse behind a keyboard- and touch-accessible control with a count. **Leave focus** clears only the pin. Switching focus does not demote an item. **Put aside** still requires a reason and records a `demoted` event. The pin survives reload and clears when the item leaves Now. Preference failures roll back the optimistic focus and are surfaced; a failed `/start` never presents the task as started or focused.
2. **Backlog** — open backlog items, oldest first, with a visible **Ideas** filter that narrows the list to ideas. Ideas are labeled and cannot take a date until converted. A sort control offers oldest first (the default), newest first, due soonest, and quickest first; undated and unsized items sort last, and age is always the tiebreak. The choice is stored as `prefs.backlog_sort` so it follows between devices. Ordering is a display choice the screen makes over the whole view the API returned, not a rule the API enforces. Cards omit elapsed age; due labels and size remain. Actions: **Add to Now** (the normal promote transition, with a size picker if unsized and swap dialog on `now_full`), **Complete**, mark-look, drop. Both the row menu and item detail offer the same **Complete** dialog as Now. Tasks and ideas can go straight to Done without sizing, promotion or a free Now slot. Completing an idea leaves it an idea.
3. **Review** — has separate Recent captures and Check-ins modes (the latter is API `mode=aging`) and calls `/review/next` one item at a time. Ideas are excluded from both modes and their counts; an explicit Bring back still surfaces in Check-ins. A visit offers a batch of three explicit decisions and shows progress through that batch instead of foregrounding the full queue count. After the third successful decision it fetches no unseen item and offers **Go to Now** or **Review more**, which begins another batch of three. If fewer than three items remain, the mode ends naturally. Merely viewing, canceling or failing an action does not increment progress; leaving or reloading does not decide unseen items. The Review tab is the entry point to both modes; Now shows no review links, counts, or polls. Backlog items offer **Add to Now** (normal promotion), Keep for later (`/keep`), Bring back on a local date, Look, Split, and Drop. A stale Now item (R11) asks **Still relevant?** and offers Keep in Now (`/keep`), Put aside (the normal reason picker and demote transition), Look, Split, and Drop. Real due and overdue dates remain visible, and choosing a bring-back day after an earlier deadline warns that the deadline remains. Loading and request failures remain distinct from an empty queue; a repeated item after a successful action is shown as an error rather than a false completion.
4. **Done** — completed and dropped items, last 30 days, with a link to **Patterns**. A dropped item's detail page can restore it to the backlog.
5. **Patterns** — renders `/stats` in plain language: the counts, median time in Now, cap hit rate, demote reasons as a bar list, look conversion, backlog age; 7 and 30 day windows. Text and CSS bars, no chart library. This is the only place the event log is read back, and the reason it is kept.
6. **Add**, **Help**, and the item detail. Add starts with one free-text capture field: its first nonblank line is the title and its remaining lines are the note. Size, due date and extra note controls are collapsed under Details. Expanded capture offers **Just an idea** for a title alone, with no date, size, or schedule required; ideas appear under the **Ideas** filter in Backlog. Item detail shows an idea's kind and offers conversion only in Backlog: an undated task can be kept as an idea, and an idea can be made a task before it takes a date. Successful capture clears the form in place and confirms it briefly so another thought can be entered; Add links directly back to Now. Now has the same capture form behind a small Capture control, without changing the focused item. An unfinished capture and its details are stored in browser local storage under the signed-in email until a confirmed creation or explicit discard. A new Web Share Target payload cannot overwrite a stored draft without an explicit append, replace, or keep choice. This storage is draft restoration only, not an offline submission queue.

**Pick** (`/pick`) is a tab, and **Help me pick something** links to it from empty Now and Backlog.
Backlog has All, Tasks and Ideas filters; the picker starts with the whole
backlog regardless of those filters. Offer up to three random choices without ranking, counts or automatic
commitments. Show notes on demand. Show unseen choices before repeating, with
a fresh shuffle available at the end. Never mind leaves without a decision.
Only **Add to Now** starts the usual size and swap flow. Success opens Now.

The picker always shows a situation field above the draw, with quick
situations (Cat on my lap, Desk, Printlab, Woodshop) that
check immediately when tapped. Only a quick situation or **Find matches**
sends the situation and each backlog item's title, note excerpt, size and Look
status to Workers AI. Ask whether the activity as written fits, not whether
it matters. Draw randomly from the matches, not by confidence. Never save
the situation, tag items or record activity. A new check replaces the matches;
Clear restores the whole pool. Shuffling and polling never call AI. The Worker
adds a fixed description of places at home, so the garage woodshop and the
printlab are not interchangeable.

Bring back: a backlog item's Review actions and detail page can schedule,
reschedule, or cancel one local calendar day. The item stays in Backlog and
searchable throughout. It returns in Review's Check-ins mode and on the Now
screen, not as an exact-time notification. This works for ideas too. A Now
item must first use the normal Put aside transition. This control never
writes `due_at`.

Complete-and-repeat: the complete dialog offers "do this again in" with a few presets (1 day, 3 days, a week, 2 weeks, a month) and a custom number of days; on confirm it sends `repeat`.

Complete-a-look flow: required `found` field, then optional follow-ups (title + size + note each), either typed by hand or drafted by the model from `found` via `POST /ai/draft-items` and edited before submit.

Split: available from Review and from the item detail page (backlog or now items only). Proposes additional work to split off from the title + note via `POST /ai/draft-items`, editable, then `POST /items/:id/split` on confirm; the original stays active and the new items land in the backlog.

Polling: refetch the active view every 30s and on focus.

Frontend must not implement any rule the API enforces; it only renders API errors nicely. If a second frontend is built later, it inherits everything.

## 11. Configuration

Vars (`wrangler.jsonc`): `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `OWNER_EMAIL`. Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (§14). Bindings: `DB` (D1), `AI` (Workers AI for drafting and situation matching).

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
- Creating an idea stores optional `intent` in `created` and projects `intent: 'idea'`; items with no intent decision project `task`. `PATCH {intent}` writes `intent_changed` only in backlog, requires an undated item to become an idea, and rejects dated items converted to idea, ideas given a date, and non-backlog intent edits with `invalid_transition`; an invalid intent returns `bad_request`. Creating an idea with `due_at` returns `invalid_transition` and writes nothing.
- Promoting an idea writes `intent_changed{intent:'task'}` in the same batch as `promoted`; a failed promotion leaves it an idea, and demotion keeps task intent.
- Ideas are excluded from recent captures and untouched-backlog aging Review, their counts, and the digest, while an explicit Bring back still surfaces.
- Expanded capture offers **Just an idea** with a title alone and optional notes. The Backlog **Ideas** filter searches titles and notes across ideas. Item detail converts only undated backlog items to ideas.
- Promoting a sixth item returns `now_full` with the five current items; promoting with `swap_out` succeeds and logs a `demoted{reason:'swapped'}` event on the swapped item.
- Promoting an unsized non-look returns `needs_size`; marking it a look then promoting succeeds.
- Completing a look without `found` returns `needs_found`; with `found` and `spawn` creates a linked backlog item.
- Setting `due_at` on an item makes no external call.
- An Access identity other than `OWNER_EMAIL` gets `403`. A service token acts as the owner and may only `POST /items`.
- `/stats` returns non-null numbers after ten transitions.
- A Now item with no event for `now_stale_days` days is returned by `/review/next` before any backlog item and carries `stale: true`; `POST /keep` on it makes `/review/next` move on.
- `POST /keep` on a backlog item stops `/review/next` returning it for another 7 days.
- A new web, share, or Shortcut capture is immediately returned by `/review/next?mode=recent`, even when it already has a size. Keep removes it across reloads without removing it from Backlog.
- Recent capture sorting excludes automatic spawn, split, and repeat output. Its 7-day window does not mark older backlog items processed.
- Recent and aging responses name their mode and count only that queue. The daily digest's review segment continues to use aging Review only.
- Review stops after three successful decisions without fetching a fourth item, then can go directly to Now or begin another batch. Canceled or failed actions do not advance the batch; a shorter queue ends naturally; due and overdue labels remain visible.
- Scheduling a backlog item removes it from recent and aging Review until the first instant of the chosen local day, including across DST; then it remains in Check-ins until an explicit decision. Rescheduling and cancellation survive reload, and edits do not cancel a schedule.
- Resurfacing derives from event history beyond the detail endpoint's last 20 events. Completion and drop prevent resurfacing; restore does not revive a consumed schedule. Scheduling does not change `due_at`, and the digest's aging count includes a scheduled item only once it is ready.
- `GET /attention` returns `{as_of, due, returning}` with `as_of` in ISO UTC and `Cache-Control: no-store`; reads write no items or events. `due` includes open Now and backlog items overdue or due at or before `as_of + 24h` (inclusive), earliest parsed instant first with an id tiebreak, using `Date.parse` semantics (including UTC midnight for `YYYY-MM-DD` and ISO offsets), including while a future resurface deferral is active; a due date is never cleared by keep, check-in, pin or review.
- `returning` includes open backlog items whose latest active resurface schedule has arrived (`resurface_at <= as_of`, inclusive), earliest first with an id tiebreak, follows time-zone changes, disappears when canceled or consumed by a decision, and omits any item already in `due` so due wins; returns carry no deadline.
- Attention excludes completed, dropped and age-only items (41 untouched items after 30 days produce zero rows).
- Now renders the dates summary above commitments, compact during Focus, with up to two items per group and an expand control that explains the scope; arrived returns are separate under **You asked to see this again**. A fresh successful response with no due items shows **No Tasks due in the next 24 hours or overdue.**; failure or unavailability shows **Couldn’t check dates · Retry** with Retry, and loading, offline or stale data is never treated as an all-clear. Check-ins via Review are unchanged, and the app reads and writes no calendar.
- Now shows **I chose to work on** above its items when nothing is focused, **Nothing picked.** when Now is empty, and an accessible **Now settings** button without a capacity count; numeric capacity appears only in the swap dialog when Now is full. Capture stays in the Now header. Opening and leaving Now with empty, focused, or full lists writes no work or review events, and Now polls no review endpoints.
- Opening the picker, inspecting an item, shuffling and leaving write nothing and never call Review. Small backlogs show only available items; a failed fetch offers retry instead of an empty state. Polls update items without reshuffling. Ideas and tasks both use normal promotion.
- Situation matching includes both tasks and ideas, never items outside Backlog. Empty matches are distinct from failures and never padded with unrelated picks. A failed check allows retry and leaves the whole draw usable. Leaving forgets the situation.
- Now and Backlog cards omit elapsed age, stale badges and last activity while keeping due labels, Look timing and size. Done and item detail retain history. Check-in status and last activity remain visible in stale Now item detail and Check-ins; Patterns retains its age and duration metrics.
- **Leave focus** clears `prefs.focus_item` without changing the item or writing an item event, while **Put aside** remains a separate demotion requiring a reason. Focused Now shows the Doing slot with other items collapsed; switching focus does not demote.
- `POST /start` on an ordinary task or Look in Now sets `started_at` on `view=now`; on a backlog item it returns `invalid_transition`. Starting an ordinary task focuses it, while returning to it, reloading, polling, or revealing other Now items does not write another `started` event. Starting a Look also focuses it without adding a second Start control or resetting its timer except through explicit Restart.
- Completing with `repeat: {after_days: 7}` creates a backlog item with the same title, `spawned_from` the original, `due_at` seven days out, and a `created{source:'repeat'}` event.
- `/stats.counts.reviewed` increments on `POST /keep`.
- With `digest_hour` unset, the scheduled handler sends nothing. With it set to the current hour in `digest_tz` and something to say, it pushes one message; an empty Now and nothing to review sends none. Plain ideas alone are nothing waiting; an explicit Bring back still counts once ready.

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
counts and ages, uses no imperative verbs, and opens Now when tapped. Its job
is to keep the system in view, not to schedule the reader's day.

The body is assembled from the segments that apply, in this order, joined by
". ":

| segment        | wording                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Now            | `Now: 3` / `Now: 3, 1 ready for a check-in after 5 days` / `Now: 1`                                                                       |
| review         | `2 waiting for a decision` (aging mode only: stale Now + ready scheduled items + backlog untouched 7 days, per `/review/next?mode=aging`) |
| done this week | `4 done this week` (completed in the last 7 days)                                                                                         |

A check-in count names the oldest one's days since activity. Ideas are
excluded from the review total; an explicit Bring back that has arrived still
surfaces through aging Review and counts once ready. When Now is empty and
nothing is waiting, there is no digest at all, whatever was done this week:
silence is the signal that nothing is owed. `GET /digest` returns the same
body (or null) so Settings can show what tomorrow's would say and tests can
check the wording.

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
