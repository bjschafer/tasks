-- Single-user cutover: the list stops being shared and loses its calendar.
-- Jackie's open items are dropped (restorable); her finished items and the
-- events on them go entirely; the other users' rows go.

INSERT INTO item_events (id, item_id, type, actor, at, payload)
SELECT
  CASE id
    WHEN '01M1JKQKMSH06YVRGS7YCB97V6' THEN '01MCZ7E3Q8KXV1B6W6Y2G0A4D1'
    WHEN '01M1VKZPXGG2SE5R3P1S423C1H' THEN '01MCZ7E3Q8KXV1B6W6Y2G0A4D2'
    WHEN '01M5CY9A50J7QRGDCGDRXCPJX4' THEN '01MCZ7E3Q8KXV1B6W6Y2G0A4D3'
  END,
  id, 'dropped', 'braxton@cmdcentral.xyz', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  '{"reason":"Was assigned to Jackie"}'
FROM items
WHERE id IN ('01M1JKQKMSH06YVRGS7YCB97V6', '01M1VKZPXGG2SE5R3P1S423C1H', '01M5CY9A50J7QRGDCGDRXCPJX4')
  AND state IN ('backlog', 'now');

UPDATE items
SET state = 'dropped',
    completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id IN ('01M1JKQKMSH06YVRGS7YCB97V6', '01M1VKZPXGG2SE5R3P1S423C1H', '01M5CY9A50J7QRGDCGDRXCPJX4')
  AND state IN ('backlog', 'now');

DELETE FROM item_events
WHERE actor = 'jacqueline.schafer@cmdcentral.xyz'
   OR item_id IN (
     SELECT id FROM items
     WHERE created_by = 'jacqueline.schafer@cmdcentral.xyz'
        OR (assignee = 'jacqueline.schafer@cmdcentral.xyz' AND state = 'done')
   );
DELETE FROM idempotency
WHERE item_id IN (
  SELECT id FROM items
  WHERE created_by = 'jacqueline.schafer@cmdcentral.xyz'
     OR (assignee = 'jacqueline.schafer@cmdcentral.xyz' AND state = 'done')
);
DELETE FROM items
WHERE created_by = 'jacqueline.schafer@cmdcentral.xyz'
   OR (assignee = 'jacqueline.schafer@cmdcentral.xyz' AND state = 'done');
DELETE FROM push_subscriptions WHERE email != 'braxton@cmdcentral.xyz';
DELETE FROM users WHERE email != 'braxton@cmdcentral.xyz';
UPDATE users SET prefs = json_remove(prefs, '$.notifications_seen_at');

DROP INDEX items_state_assignee;
DROP INDEX items_scope;
ALTER TABLE items DROP COLUMN assignee;
ALTER TABLE items DROP COLUMN scope;
ALTER TABLE items DROP COLUMN calendar_uid;
CREATE INDEX items_state ON items(state);

ALTER TABLE users DROP COLUMN role;
ALTER TABLE users DROP COLUMN name;
