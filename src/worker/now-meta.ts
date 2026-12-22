import type { Item } from "../shared/api";

/**
 * Attaches started_at (spec §7.2 view=now) from item_events: the latest
 * `started` since the item entered Now. Mutates `items` in place.
 */
export async function attachStartedAt(env: Env, items: Item[]): Promise<void> {
  if (items.length === 0) return;
  const ids = items.map((i) => i.id);
  const { results } = await env.DB.prepare(
    `SELECT item_id, MAX(at) as started_at FROM item_events
     WHERE type = 'started' AND item_id IN (${ids.map(() => "?").join(",")})
     GROUP BY item_id`,
  )
    .bind(...ids)
    .all<{ item_id: string; started_at: string }>();
  const started = new Map(results.map((r) => [r.item_id, r.started_at]));

  for (const item of items) {
    const at = started.get(item.id);
    item.started_at =
      at !== undefined &&
      item.promoted_at !== null &&
      Date.parse(at) >= Date.parse(item.promoted_at)
        ? at
        : null;
  }
}
