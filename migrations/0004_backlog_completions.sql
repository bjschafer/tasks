-- Items completed straight from the backlog recorded time in Now they never
-- spent (0 minutes, or everything since an earlier stay), which dragged the
-- median in Patterns down. Only a completion made from Now keeps the figure.

UPDATE item_events
SET payload = json_remove(payload, '$.minutes_in_now')
WHERE type = 'completed'
  AND COALESCE((
    SELECT prior.type FROM item_events prior
    WHERE prior.item_id = item_events.item_id
      AND prior.type IN ('promoted', 'demoted')
      AND prior.rowid < item_events.rowid
    ORDER BY prior.rowid DESC LIMIT 1
  ), 'demoted') <> 'promoted';
