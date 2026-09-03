-- Web push subscriptions (spec §14.4). Device state, not process state, so it
-- lives outside items/item_events.

CREATE TABLE push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  email      TEXT NOT NULL REFERENCES users(email),
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX push_subscriptions_email ON push_subscriptions(email);
