# Household Tasks — v1 Spec

Shared household task backend with a strict process model, hosted on Cloudflare Workers + D1, fronted by Cloudflare Access. Multiple frontends (per person) talk to one API. Process rules are enforced server-side so every client inherits them.

## 1. Goals and non-goals

**Goals**

- A shared list of household items that Braxton, Jackie, and (for a subset) a housemate can see and act on.
- A small, capped "Now" view per person for deliberate commitments, with a dates summary above them for overdue and next-24-hour due items and arrived requested returns. It can be empty, and opening or leaving it creates no work or review events. Age alone never selects an item for the summary. Review and Patterns stay available on request rather than prompting from the home screen.
- Unsized work is never allowed into Now except as a fixed-size "look."
- Due dates stay visible on tasks. Adding an item to the shared Fastmail calendar is a separate choice.
- Every state change is logged so the process can be tuned from data later.
- Available when the homelab is not.

**Non-goals (v1)**

- Projects, areas, priorities, tags, subtasks, notes beyond a single free-text field.
- Habit tracking. Recurrence beyond "do this again in N days" on complete (§7.2).
- Reading back from the calendar.
- Realtime sync (polling is fine).
- Mobile-native apps. Frontends are PWAs.
- Review prompts or counts on the home screen.
- Inferred deadlines or urgency from elapsed age, review queues or streaks.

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

- **Hosting:** one Worker serving both the API (`/api/v1`) and the PWA as static assets, one D1 database. Custom domain in the existing Cloudflare zone. (The diagram's separate Pages project was the original plan; a second frontend would still be a second assets build against the same API.)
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
  due_at        TEXT,                       -- ISO 8601; plain metadata, no calendar side effect
  calendar_uid  TEXT,                       -- VEVENT UID on Fastmail; non-null means the item is on the calendar (R9)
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

Every state-changing handler writes the item update and its event row in a single D1 batch. Item intent is not a column; it is derived from `item_events` (§6).

## 5. State machine and rules

States: `backlog` → `now` → `done`, with `dropped` reachable from `backlog` or `now` and restorable to `backlog`.

Rules are enforced in the API. A client that violates one gets a `409` with a machine-readable code (§7.3). No rule is advisory.

| #   | Rule                                             | Enforcement                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | Capture always lands in `backlog`.               | `POST /items` ignores `state` for ordinary tasks. An idea with `state: 'now'` conflicts with R14.                                                                                                                                                                                                                              |
| R2  | Now requires a person.                           | `promote` rejects `assignee = 'anyone'` → `needs_claim`.                                                                                                                                                                                                                                                                       |
| R3  | Now requires a size, unless the item is a look.  | `promote` rejects `size IS NULL AND is_look = 0` → `needs_size`.                                                                                                                                                                                                                                                               |
| R4  | Looks are always `size = '15m'`.                 | `mark-look` sets size to `15m`; `PATCH` cannot change size on a look.                                                                                                                                                                                                                                                          |
| R5  | Now is capped per person.                        | `promote` counts `state='now' AND assignee=X`; if `>= now_cap` → `now_full`, unless `swap_out` given.                                                                                                                                                                                                                          |
| R6  | Demote requires a reason.                        | `demote` rejects missing/invalid `reason` → `needs_reason`.                                                                                                                                                                                                                                                                    |
| R7  | Completing a look requires `found` text.         | `complete` on `is_look=1` rejects empty `found` → `needs_found`.                                                                                                                                                                                                                                                               |
| R8  | Reassign lands in the target's backlog.          | `reassign` sets `state='backlog'` if it was `now`, with a `demote` event reason `reassigned`.                                                                                                                                                                                                                                  |
| R9  | The calendar is opt-in, per item.                | An item is on the calendar only while `calendar_uid` is set. `POST /items/:id/calendar` puts it there and needs a `due_at` (else `needs_due`); `DELETE /items/:id/calendar` takes it off. While it is on, changing `due_at` rewrites the VEVENT and clearing `due_at` takes it off.                                            |
| R10 | Guests only touch `scope='all'`.                 | All handlers filter by scope for `role='guest'`.                                                                                                                                                                                                                                                                               |
| R11 | Now goes stale.                                  | A `now` item with no event for `prefs.now_stale_days` days (default 3, 1..30) is `stale`: `/review/next` returns it ahead of backlog items until it is kept, demoted, completed, or dropped.                                                                                                                                   |
| R12 | Directly captured tasks need a sorting decision. | `/review/next?mode=recent` returns backlog tasks captured from web, share, or Shortcut in the last 7 days when no `reviewed`, `promoted`, or `split` event follows the latest creation/reassignment boundary. Reassignment starts a new boundary for the recipient. Ideas and automatic spawn/split/repeat items are excluded. |
| R13 | A bring-back date defers backlog review.         | `POST /items/:id/resurface` records a local date, IANA time zone, and derived UTC instant in an event. While active it suppresses recent and ordinary aging review; on the chosen local day it enters aging Review until a decision consumes it.                                                                               |
| R14 | Ideas are not tasks yet.                         | Only undated backlog items off the calendar can become ideas. Ideas skip automatic Review and its digest count. Bring back still works. Promotion converts an idea to a task atomically; demotion keeps it a task.                                                                                                             |

Demote reasons: `blocked`, `not_today`, `wrong_size`, `swapped`, `reassigned`.

R9 used to read the other way: any `due_at` wrote a VEVENT. That made the
household calendar a mirror of the task list, which is not what a calendar is
for, and it put the biggest side effect on the dumbest input path, since
capture (§9) takes a `due_at` and nothing else. `due_at` now earns its keep
elsewhere anyway: the backlog's "due soonest" sort, the daily digest (§15), and
the date complete-and-repeat sets on the next copy. Putting something in front
of the whole household is a separate decision, so it takes a separate gesture.

R11 exists because being in Now is a promise, not progress. An item that sits
there untouched is not "in progress"; it is a decision nobody has made yet.
Surfacing it in Review turns the quiet guilt into one of the same five
choices as any other item, and records which one.

R14 keeps ideas out of the work pipeline without making them private. A
backlog task must be undated and off the calendar before it can become an
idea, and an idea must become a task before it can take a date or go on the
calendar. An explicit Bring back date is the only thing that surfaces an idea
in Review.

## 6. Event types

Written on every transition. `payload` fields listed per type.

| type                                    | payload                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `created`                               | `{source, due_at?, assignee?, intent?}`; source is `web`, `shortcut`, `share`, `spawn`, `split`, or `repeat` |
| `intent_changed`                        | `{intent}` (`task` or `idea`)                                                                                |
| `edited`                                | `{changed: [field,...]}`                                                                                     |
| `claimed`                               | `{from: 'anyone'}`                                                                                           |
| `reassigned`                            | `{from, to}`                                                                                                 |
| `marked_look` / `unmarked_look`         | `{}`                                                                                                         |
| `promoted`                              | `{swap_out?: item_id}`                                                                                       |
| `demoted`                               | `{reason}`                                                                                                   |
| `completed`                             | `{found?, spawned?: item_id[], minutes_in_now}`                                                              |
| `dropped`                               | `{reason?, into?: item_id[]}`                                                                                |
| `restored`                              | `{}`                                                                                                         |
| `split`                                 | `{into: item_id[]}`                                                                                          |
| `calendar_written` / `calendar_deleted` | `{uid}`                                                                                                      |
| `calendar_error`                        | `{message}`                                                                                                  |
| `promote_rejected`                      | `{code}` (the 409 code; feeds `cap_hit_rate`)                                                                |
| `reviewed`                              | `{state}` (`backlog` or `now` at the time)                                                                   |
| `started`                               | `{}` (work began on a Now item; for a Look, its clock was started; R11 touch)                                |
| `resurface_scheduled`                   | `{date, time_zone, resurface_at}`                                                                            |
| `resurface_canceled`                    | `{date}`                                                                                                     |

`reviewed` and `started` change no state. They exist so that "I looked at
this and decided to keep it" and "I began" both count as touching the item,
which is what R11 and aging Review measure. `reviewed` is also an explicit
sorting decision for R12. A successful `split` is a sorting decision for the
original; split-off children, spawned follow-ups, and repeated copies do not
enter recent capture sorting. Edits, size choices, claims, merely opening a
queue, and canceled dialogs are not decisions. A successful promotion leaves
recent sorting by state and remains decided if it is later demoted.
`created.assignee` is written only when the item was captured for someone other than the actor. It records who the item was _for at the time_, which is what §14 reads; the `items.assignee` column has since moved on.

Resurfacing is assignee-oriented item metadata, not a private reminder. A
`resurface_scheduled` event stores the chosen `YYYY-MM-DD`, the browser's IANA
zone, and the first instant of that local date in UTC. A later schedule
replaces it. A later `resurface_canceled`, `reviewed`, `promoted`, `split`,
`completed`, `dropped`, or `restored` consumes it. Edits, claims, and
reassignment do not: a handoff carries the schedule to the new assignee,
including `anyone`. Completion and drop also exclude the item by state;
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
      {title, note?, assignee?, scope?, due_at?, size?, is_look?, intent?, calendar?}
      → 201 item                         (state forced to 'backlog')
      intent is 'task' (default) or 'idea'. Creating an idea with due_at,
      calendar: true or state: 'now' → invalid_transition; invalid intent → bad_request.
      calendar: true opts the new item onto the calendar (R9); it needs a
      due_at, else needs_due. Capture clients leave it off.

GET   /items?view=now|backlog|looks|done&assignee=me|<email>|anyone&since=<ts>
      → {items: [...]}
      view=now      state='now', assignee=me unless overridden; each item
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
      Read-only personal dates summary for the actor (spec §10): no events,
      no calendar calls, Cache-Control: no-store.
      as_of is server time, ISO 8601 UTC. Both lists cover only the actor's
      open items across Now and backlog (state IN ('now','backlog'),
      assignee = actor, never 'anyone'). Completed, dropped, other people's
      items, unclaimed Anyone items and age-only items never appear. Guest
      requests still filter to scope='all', so household-scoped items hidden
      from a guest do not appear for them. Shared and Anyone items remain
      discoverable in Backlog.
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
      {title?, note?, scope?, due_at?, size?, intent?}
      Rule R4, R9, R14 apply. Intent edits convert only in backlog; converting
      to idea requires no due_at and no calendar_uid, and an idea cannot take
      a due_at. Conflicting or non-backlog conversion → invalid_transition;
      invalid intent → bad_request.

POST  /items/:id/claim                   assignee 'anyone' → actor
POST  /items/:id/reassign   {to}         to = email | 'anyone'; rule R8
POST  /items/:id/mark-look               sets is_look=1, size='15m'
POST  /items/:id/unmark-look             sets is_look=0, size=NULL
POST  /items/:id/promote    {swap_out?}  rules R2, R3, R5; a successful promote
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
                                         backlog only; records/replaces an
                                         assignee-oriented bring-back date;
                                         ideas may be scheduled and surface
                                         when the date arrives
DELETE /items/:id/resurface              backlog only; cancels an active date;
                                         no-op when none is active
POST  /items/:id/complete   {found?, spawn?: {title, size, note?} | [...],
                             repeat?: {after_days}}
                                         rule R7; spawn creates backlog item(s)
                                         with spawned_from=:id, assignee=actor.
                                         repeat (1..365 days) creates one more
                                         backlog item: same title, note, size,
                                         is_look, assignee and scope as the
                                         original, spawned_from=:id,
                                         created{source:'repeat'}, and
                                         due_at = today + after_days as an
                                         all-day date. The copy inherits the
                                         original's calendar membership (R9):
                                         it is put on the calendar only if the
                                         completed item was on it. That write
                                         follows drop's rule, not create's: a
                                         failure logs calendar_error on the new
                                         item and the completion still returns
                                         200.
                                         → item + {spawned?, repeated?}
POST  /items/:id/drop       {reason?}
POST  /items/:id/restore                 dropped -> backlog
POST  /items/:id/split      {items: [{title, size, note?}, ...]}  1..20 items
                                         original stays in its current state and
                                         gets a split event; each new item gets
                                         spawned_from=:id, state backlog, and
                                         inherited assignee/scope
                                         → {item: original, items: [...new items]}

POST   /items/:id/calendar               puts the item on the shared calendar
                                         (R9); needs due_at, else needs_due.
                                         Already on: rewrites the VEVENT.
                                         An idea → invalid_transition.
DELETE /items/:id/calendar               takes it off; no-op if it was not on

POST  /ai/draft-items       {purpose: 'look_followups' | 'split', text, context?}
                                         proposes items; writes nothing
                                         → {items: [{title, note, size}], model}

GET   /review/next?assignee=me|anyone&mode=aging|recent
      → {mode, item, remaining}; item is the next item that needs a decision
        or null. `remaining` counts only the named mode and assignee queue.
        mode defaults to `aging` for compatibility.
        aging: first any stale Now item (R11; assignee=me only, since Now has
        an owner), oldest promoted first; then backlog items whose active
        bring-back instant has arrived, earliest first (including ideas with
        an explicit Bring back); then backlog tasks for that assignee not
        touched in the last 7 days, oldest first (ideas excluded). An active
        future bring-back schedule suppresses ordinary aging. "Touched" = any
        event, including `reviewed`. The item carries the same derived fields
        as view=now plus its active resurface value when applicable.
        recent: backlog tasks whose `created.source` is web, share, or
        shortcut, created in the last 7 days, with no sorting decision after
        the latest creation/reassignment boundary, oldest first (ideas
        excluded). The bounded window prevents a historical migration queue;
        items receive no hidden processed marker when they age out and may
        enter aging Review normally. Scheduling is a sorting decision, and an
        active schedule remains out of recent mode after reassignment so it
        can travel to the recipient.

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
          demote_reasons: {blocked, not_today, wrong_size, swapped, reassigned},
          look_conversion_rate,    -- looks completed with spawn / looks completed
          median_minutes_in_now,
          counts: {completed, dropped, promoted, demoted, reviewed,
                   looks_completed},   -- plain event tallies in the window
          per_user: {...same, keyed by email}
        }
```

All transitions return the updated item. `promote` additionally returns `{item, now: [...]}` so the client can render the Now list without a second call.

### 7.3 Errors

```json
{ "error": "now_full", "message": "Now is full (5/5).", "now": [ ...items ] }
```

Codes: `needs_claim`, `needs_size`, `needs_reason`, `needs_found`, `needs_due`, `now_full`, `invalid_transition`, `forbidden_scope`, `not_found`, `bad_request`, `calendar_failed`, `ai_failed`.

`bad_request` (400) is returned for malformed JSON or invalid input values, including an unknown `intent`. Intent conflicts return `invalid_transition` with a message naming the fix: clear the date or calendar first, or convert the item in Backlog.

`needs_due` (409) is returned when something is asked onto the calendar without a `due_at`. There is no VEVENT to write without a date.

`calendar_failed` is returned only when the item write succeeded but the calendar write did not; the item is saved with `calendar_uid = NULL` and a `calendar_error` event. The client should surface it but not block.

`ai_failed` (502) is returned by `POST /ai/draft-items` when the model call fails or returns output that cannot be parsed into items. Nothing is written either way, since drafting never writes.

## 8. Calendar write-through (Fastmail CalDAV)

- Secrets: `FASTMAIL_USER`, `FASTMAIL_APP_PASSWORD`, `FASTMAIL_CALENDAR_URL` (the shared household calendar's collection URL).
- Nothing here happens on its own. A write is triggered only by `POST /items/:id/calendar`, by `POST /items` with `calendar: true`, or by a later change to an item that is already on the calendar (R9).
- On add: `PUT` a VEVENT to `<collection>/<item.id>.ics` with `UID = item.id`, `SUMMARY = title`, `DESCRIPTION = note + "\n\n" + item URL`. All-day if `due_at` has no time component; otherwise a 30-minute event. `calendar_uid` is set only when the `PUT` succeeds, so a failed add leaves the item honestly off the calendar and the client can retry.
- On a change to `title`, `note` or `due_at` while on the calendar: same `PUT` (overwrite), since those are the fields the VEVENT carries. An edit that fails the calendar write still saved the item, so it returns `calendar_failed` and the client treats the edit as done.
- On remove, `due_at` cleared, or item dropped or split: `DELETE`.
- On complete: leave the event in place (history).
- One-way only. Never read the calendar.
- Do the CalDAV call after the D1 write, inside `ctx.waitUntil` is **not** acceptable for v1 — do it synchronously so the client learns about failure. Revisit if latency is a problem.

## 9. Capture clients

**iOS Shortcut** (Braxton): share sheet + Siri. `POST /items` with service token headers (`CF-Access-Client-Id`, `CF-Access-Client-Secret`), `X-Actor`, `Idempotency-Key = UUID`. Body `{title, note?, due_at?}`. No other fields; capture is deliberately dumb.

**Android** (Jackie): PWA registered as a Web Share Target, opening the same quick-add form. Distinct `title`, `text`, and `url` inputs are combined in that order without duplicating identical content. Fallback: a bookmarked quick-add page in the PWA.

Both default `assignee` to the actor and `scope` to `household`.

Capture stays dumb on purpose: no sizing, no splitting, no AI at the point of capture. `POST /items` accepts optional `intent: 'idea'`; it needs only a title and cannot carry `due_at` or `calendar: true`. Quick capture remains an ordinary task by default. A blob captured in a hurry gets broken into items later, in-app, via `POST /items/:id/split` (§7.2).

## 10. Frontend v1

One PWA served by the Worker. Per-user prefs from `/me` drive layout.

1. **Now**: the actor's deliberate commitments, oldest promotion first. Keep **Capture** and **Settings** in the header. Settings controls `now_stale_days` and, for members, `now_cap`. Show capacity only when adding an item hits the cap, in the swap dialog. No review prompts, counts or review requests on Now.
   - Above the commitments, show a personal dates summary from `GET /attention`, separate from check-ins. It has two groups: overdue and due in the next 24 hours (labeled with that literal window), and arrived requested returns under **You asked to see this again**; returns carry no deadline by implication. Show up to two items per group by default, with an accessible control to expand the rest; the expanded panel explains the scope: only the actor's open items across Now and backlog, excluding completed, dropped, other people's items and unclaimed Anyone items, with shared items still discoverable in Backlog and guest visibility rules applied. An item that is both due and returning appears only in the due group. Keep the summary compact during Focus.
   - On a fresh successful response with no due items, show **No personal Tasks due in the next 24 hours or overdue.**; arrived returns, when any, still show separately. Loading, offline, failed or stale data is never an all-clear: on failure or when the endpoint is unavailable, show **Couldn’t check dates · Retry** with a working Retry. A due date cannot be dismissed by a check-in, pin or review. Calendar sync stays outbound only; real deadline reminders stay on the calendar. Check-ins via Review are unchanged.
   - With no focus, show **I chose to work on** above the list. An empty list says **Nothing picked.** without suggesting more work or implying the calendar is clear. A failed load is not an empty list.
   - Cards show ownership, size, due labels and Look timing, not elapsed age, stale badges or last activity. Item detail shows history and, for stale Now items, check-in status and last activity.
   - **Work on this** writes `started` the first time and pins the task in `prefs.focus_item`. **Return to this** only changes the pin. For Looks, **Start 15 minutes** writes `started`, starts the countdown and pins the item; only explicit Restart resets the clock. Rendering, polling and expanding the list write no start events.
   - The focused item comes first under **Doing**. Other Now items collapse behind a keyboard- and touch-accessible control with a count. **Leave focus** clears only the pin. Switching focus does not demote an item. **Put aside** still requires a reason and records a `demoted` event. The pin survives reload and clears when the item leaves Now. Preference failures roll back the optimistic focus and are surfaced; a failed `/start` never presents the task as started or focused.
2. **Backlog** — actor's + `anyone` items, oldest first, with a filter for Jackie's/housemate's and a visible **Ideas** filter that narrows the list to ideas. Ideas are labeled and cannot take a date or calendar membership until converted. A sort control offers oldest first (the default), newest first, due soonest, and quickest first; undated and unsized items sort last, and age is always the tiebreak. The choice is stored as `prefs.backlog_sort` so it follows the person between devices. Ordering is a display choice the screen makes over the whole view the API returned, not a rule the API enforces. Cards omit elapsed age; due labels, ownership, and size remain. Actions: **Add to Now** (the normal promote transition, with a size picker if unsized and swap dialog on `now_full`), mark-look, claim, reassign, drop.
3. **Review** — has separate Recent captures and Check-ins modes (the latter is API `mode=aging`) and calls `/review/next` one item at a time. Ideas are excluded from both modes and their counts; an explicit Bring back still surfaces in Check-ins. A visit offers a batch of three explicit decisions and shows progress through that batch instead of foregrounding the full queue count. After the third successful decision it fetches no unseen item and offers **Go to Now** or **Review more**, which begins another batch of three. If fewer than three items remain, the mode ends naturally. Merely viewing, canceling or failing an action does not increment progress; leaving or reloading does not decide unseen items. A Mine / Anyone chip switches queues and starts a fresh batch. The Review tab is the entry point to both modes; Now shows no review links, counts, or polls. Backlog items offer **Add to Now** (normal promotion), Keep for later (`/keep`), Bring back on a local date, Look, Split, and Drop. A stale Now item (R11) asks **Still relevant?** and offers Keep in Now (`/keep`), Put aside (the normal reason picker and demote transition), Look, Split, and Drop. Real due and overdue dates remain visible, and choosing a bring-back day after an earlier deadline warns that the deadline remains. Loading and request failures remain distinct from an empty queue; a repeated item after a successful action is shown as an error rather than a false completion.
4. **Done** — completed and dropped items, last 30 days, with a link to **Patterns**. A dropped item's detail page can restore it to the backlog.
5. **Patterns** — renders `/stats` in plain language: the counts, median time in Now, cap hit rate, demote reasons as a bar list, look conversion, backlog age; 7 and 30 day windows; per-person for members. Text and CSS bars, no chart library. This is the only place the event log is read back, and the reason it is kept.
6. **Inbox** — see §14.5. Also hosts the digest setting (§15).
7. **Add**, **Help**, and the item detail. Add starts with one free-text capture field: its first nonblank line is the title and its remaining lines are the note. Assignee, size, due date, extra note, calendar, and sharing controls are collapsed under Details. Expanded capture offers **Just an idea** for a title alone, with no date, size, or schedule required and visibility made explicit before saving; ideas stay household-shared, not private, and appear under the **Ideas** filter in Backlog. Item detail shows an idea's kind and offers conversion only in Backlog: an undated, off-calendar task can be kept as an idea, and an idea can be made a task before it takes a date or calendar event. Successful capture clears the form in place and confirms it briefly so another thought can be entered; Add links directly back to Now. Now has the same capture form behind a small Capture control, without changing the focused item. An unfinished capture and its details are stored in browser local storage under the signed-in email until a confirmed creation or explicit discard. A `calendar_failed` response counts as confirmed creation and clears the draft. A new Web Share Target payload cannot overwrite a stored draft without an explicit append, replace, or keep choice. This storage is draft restoration only, not an offline submission queue.

On the calendar: the item detail sits next to the due date editor as a single
"on the household calendar" toggle, calling `POST`/`DELETE /items/:id/calendar`.
It is disabled with a line of explanation until the item has a date, and it
says so plainly when the calendar write fails, because a failure means the
event is not there. A card for an item that is on the calendar carries a small
marker; a date alone gets none.

Bring back: a backlog item's Review actions and detail page can schedule,
reschedule, or cancel one local calendar day. The item stays in Backlog and
searchable throughout. It returns in Review's Check-ins mode and on its
assignee's Now screen, not as an exact-time notification. This works for
ideas too. A Now item must first use the normal Put aside transition. This
control never writes `due_at` or `calendar_uid`.

Complete-and-repeat: the complete dialog offers "do this again in" with a few presets (1 day, 3 days, a week, 2 weeks, a month) and a custom number of days; on confirm it sends `repeat`.

Complete-a-look flow: required `found` field, then optional follow-ups (title + size + note each), either typed by hand or drafted by the model from `found` via `POST /ai/draft-items` and edited before submit.

Split: available from Review and from the item detail page (backlog or now items only). Proposes additional work to split off from the title + note via `POST /ai/draft-items`, editable, then `POST /items/:id/split` on confirm; the original stays active and the new items land in the backlog.

Polling: refetch the active view every 30s and on focus.

Frontend must not implement any rule the API enforces; it only renders API errors nicely. If a second frontend is built later, it inherits everything.

## 11. Configuration

Wrangler secrets: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `FASTMAIL_USER`, `FASTMAIL_APP_PASSWORD`, `FASTMAIL_CALENDAR_URL`. Vars: `USERS_SEED` (JSON array of `{email, name, role}`) applied by a migration or on first boot. Bindings: `AI` (Workers AI, for `POST /ai/draft-items`).

## 12. Deferred (do not build in v1)

- Durable Objects / WebSocket live updates.
- Reading calendar events back into the app.
- Recurring items.
- Push notifications. **Superseded by §14** (inbox and push) and **§15** (the daily digest). Only per-item reminders are still deferred.
- Per-person Pages projects (fork only when layouts actually diverge).
- Anything that adds a field to `items` not listed in §4. Add it to `prefs` or `payload` first and promote it to a column after a month of use.

## 13. Acceptance checks

- Add accepts a title alone or a title followed by paragraph text, creates one backlog item with the actor's default ownership and scope, and clears only after confirmed creation. Reloading restores an unfinished account-scoped draft; a failed request preserves it; a `calendar_failed` response clears it without submitting the item again.
- A Web Share Target payload preserves distinct title, text, and URL values without duplicating an identical field. If an unfinished draft exists, the payload waits for an explicit append, replace, or keep choice. Capture from Now leaves `prefs.focus_item` unchanged.
- Capturing from the Shortcut twice with the same Idempotency-Key creates one item.
- Creating an idea stores optional `intent` in `created` and projects `intent: 'idea'`; items with no intent decision project `task`. `PATCH {intent}` writes `intent_changed` only in backlog, requires an undated off-calendar item to become an idea, and rejects dated or calendar items converted to idea, ideas given a date or calendar, and non-backlog intent edits with `invalid_transition`; an invalid intent returns `bad_request`. Creating an idea with `due_at` or `calendar: true` returns `invalid_transition` and writes nothing.
- Promoting an idea writes `intent_changed{intent:'task'}` in the same batch as `promoted`; a failed promotion leaves it an idea, and demotion keeps task intent.
- Ideas are excluded from recent captures and untouched-backlog aging Review, their counts, and the digest, while an explicit Bring back still surfaces. Ideas follow household scope rules and are never private.
- Expanded capture offers **Just an idea** with a title alone, optional notes and explicit household visibility. The Backlog **Ideas** filter searches titles and notes across visible ideas. Item detail converts only undated, off-calendar backlog items to ideas.
- Promoting a sixth item returns `now_full` with the five current items; promoting with `swap_out` succeeds and logs a `demoted{reason:'swapped'}` event on the swapped item.
- Promoting an unsized non-look returns `needs_size`; marking it a look then promoting succeeds.
- Completing a look without `found` returns `needs_found`; with `found` and `spawn` creates a linked backlog item.
- Setting `due_at` on an item writes nothing to the calendar. `POST /items/:id/calendar` on it creates a VEVENT visible on Jackie's phone within one sync; changing `due_at` afterwards moves that event; clearing `due_at`, or `DELETE /items/:id/calendar`, deletes it and leaves `calendar_uid` NULL.
- `POST /items/:id/calendar` without a due date returns `needs_due` for a task or `invalid_transition` for an idea, and writes nothing.
- Completing with `repeat` puts the copy on the calendar only if the completed item was on it.
- Housemate login via one-time PIN sees only `scope='all'` items and cannot see `/stats` per-user breakdown for others.
- `/stats` returns non-null numbers after ten transitions.
- A Now item with no event for `now_stale_days` days is returned by `/review/next` before any backlog item and carries `stale: true`; `POST /keep` on it makes `/review/next` move on.
- `POST /keep` on a backlog item stops `/review/next` returning it for another 7 days.
- A new web, share, or Shortcut capture is immediately returned by `/review/next?mode=recent`, even when it already has an assignee and size. Keep removes it across reloads without removing it from Backlog.
- Recent capture sorting excludes automatic spawn, split, and repeat output. Its 7-day window does not mark older backlog items processed; reassignment resets the decision boundary so the current recipient sees the handoff.
- Recent and aging responses name their mode and count only that queue. The daily digest's review segment continues to use aging Review only.
- Review stops after three successful decisions without fetching a fourth item, then can go directly to Now or begin another batch. Canceled or failed actions do not advance the batch; a shorter queue ends naturally; due and overdue labels remain visible.
- Scheduling a backlog item removes it from recent and aging Review until the first instant of the chosen local day, including across DST; then it remains in Check-ins until an explicit decision. Rescheduling and cancellation survive reload, edits do not cancel a schedule, reassignment carries it to the new assignee, and Anyone/guest scope rules still apply.
- Resurfacing derives from event history beyond the detail endpoint's last 20 events. Completion and drop prevent resurfacing; restore does not revive a consumed schedule. Scheduling does not change `due_at`, `calendar_uid`, or call the calendar, and the digest's aging count includes a scheduled item only once it is ready.
- `GET /attention` returns `{as_of, due, returning}` for the authenticated actor with `as_of` in ISO UTC and `Cache-Control: no-store`; reads write no items, events or calendar calls. `due` includes the actor's open Now and backlog items overdue or due at or before `as_of + 24h` (inclusive), earliest parsed instant first with an id tiebreak, using `Date.parse` semantics (including UTC midnight for `YYYY-MM-DD` and ISO offsets), including a date with no calendar event and while a future resurface deferral is active; a due date is never cleared by keep, check-in, pin or review.
- `returning` includes open backlog items whose latest active resurface schedule has arrived (`resurface_at <= as_of`, inclusive), earliest first with an id tiebreak, follows time-zone changes, disappears when canceled or consumed by a decision, and omits any item already in `due` so due wins; returns carry no deadline.
- Attention excludes completed, dropped, other people's items, unclaimed Anyone items, age-only items (41 untouched items after 30 days produce zero rows), and household-scoped items hidden from a guest (guests see only `scope='all'`); reassignment moves rows between people, claiming makes an Anyone item personal, and shared/Anyone items stay discoverable in Backlog.
- Now renders the dates summary above commitments, compact during Focus, with up to two items per group and an expand control that explains the personal scope; arrived returns are separate under **You asked to see this again**. A fresh successful response with no due items shows **No personal Tasks due in the next 24 hours or overdue.**; failure or unavailability shows **Couldn’t check dates · Retry** with Retry, and loading, offline or stale data is never treated as an all-clear. Check-ins via Review are unchanged, calendar sync remains outbound only, and real deadline reminders stay on the calendar.
- Now shows **I chose to work on** above its items when nothing is focused, **Nothing picked.** when Now is empty, and an accessible **Now settings** button without a capacity count; numeric capacity appears only in the swap dialog when Now is full. Capture stays in the Now header. Opening and leaving Now with empty, focused, or full lists writes no work or review events, and Now polls no review endpoints.
- Now and Backlog cards omit elapsed age, stale badges and last activity while keeping due labels, Look timing, ownership and size. Done and item detail retain history. Check-in status and last activity remain visible in stale Now item detail and Check-ins; Patterns retains its age and duration metrics.
- **Leave focus** clears `prefs.focus_item` without changing the item or writing an item event, while **Put aside** remains a separate demotion requiring a reason. Focused Now shows the Doing slot with other items collapsed; switching focus does not demote.
- `POST /start` on an ordinary task or Look in Now sets `started_at` on `view=now`; on a backlog item it returns `invalid_transition`. Starting an ordinary task focuses it, while returning to it, reloading, polling, or revealing other Now items does not write another `started` event. Starting a Look also focuses it without adding a second Start control or resetting its timer except through explicit Restart.
- Completing with `repeat: {after_days: 7}` creates a backlog item with the same title and assignee, `spawned_from` the original, `due_at` seven days out, and a `created{source:'repeat'}` event.
- `/stats.counts.reviewed` increments on `POST /keep`.
- With `digest_hour` unset, the scheduled handler sends nothing. With it set to the current hour in `digest_tz` and something to say, it pushes one message to that user; a user with an empty Now and nothing to review gets none. A user whose only backlog items are plain ideas has nothing waiting and gets none; an explicit Bring back still counts once ready.

## 14. Notifications

Three things wear this word and they need different machinery, so they are
specified and built separately.

1. **Someone did a thing to your item.** Already fully described by
   `item_events`: an event whose `actor` is not the person it concerns. No new
   state. Phase 1 (the inbox) and phase 2 (push) below.
2. **Per-item reminder.** A user-set time on one item, distinct from `due_at`,
   which writes to the calendar (§8). Needs stored per-item state and a clock.
   Deferred.
3. **Recurring nudge.** A daily digest. Needs a clock and a per-user hour.
   Specified in §15.

For the few items deliberately put on the calendar (R9) a `VALARM` on the
existing VEVENT costs nothing. The gap phase 3 fills is everything else, which
is now most things.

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
| done this week | `4 done this week` (completed in the last 7 days, by anyone, for the actor's items)                                                       |

A check-in count names the oldest one's days since activity. Ideas are
excluded from the review total; an explicit Bring back that has arrived still
surfaces through aging Review and counts once ready. When Now is empty and
nothing is waiting, there is no digest at all, whatever was done this week:
silence is the signal that nothing is owed. `GET /digest` returns the same
body (or null) so the Inbox can show what tomorrow's would say and tests can
check the wording.

### 15.2 Schedule and delivery

- Prefs: `digest_hour` (integer 0..23, local) and `digest_tz` (IANA zone, e.g.
  `America/Chicago`). Absent or null `digest_hour` means off. Validated in
  `PATCH /me`.
- A Cron Trigger runs hourly. The scheduled handler loads every user with a
  `digest_hour`, computes that user's current local hour from `digest_tz`,
  and for those where it matches builds the body and sends it to all of that
  user's push subscriptions through the same best-effort path as §14.3:
  `tag: 'digest'`, `url: '/'`, `title: 'Tasks'`.
- No send is recorded anywhere. The cron is hourly, so a user matches at most
  once a day; the DST hour that repeats or vanishes once a year is accepted.
- No subscriptions, no VAPID secrets, or a null body all mean nothing is sent
  and nothing is logged as an error.

### 15.3 Frontend

The Inbox screen gains a **Daily digest** control beside the push control:
off, or on at an hour (a select of local hours; the browser's zone is stored
as `digest_tz`). Under it, in small text, what today's digest would say, from
`GET /digest`, or "Nothing to say right now" when null. The control is
offered only where push is offered (§14.5), since without push there is
nothing to deliver.
