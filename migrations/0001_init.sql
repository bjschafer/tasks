-- Household tasks v1 schema (spec §4). Timestamps are ISO 8601 UTC text.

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
  due_at        TEXT,                       -- presence triggers calendar write-through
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
  type      TEXT NOT NULL,                  -- spec §6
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
