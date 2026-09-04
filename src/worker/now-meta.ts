import { DEFAULT_NOW_STALE_DAYS, NOW_STALE_DAYS_PREF, type Item } from "../shared/api";
import { getUserRow, type UserRow } from "./db";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Reads prefs.now_stale_days (R11): an integer 1..30, else the default. */
export function staleDaysFor(user: UserRow): number {
  const v = user.prefs[NOW_STALE_DAYS_PREF];
  if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30) return v;
  return DEFAULT_NOW_STALE_DAYS;
}

/** staleDaysFor, but for a caller that only has the assignee's email (a Now
 * item's assignee is always a user, per R2). Falls back to the default when
 * the row can't be found, which should not happen in practice. */
export async function staleDaysForAssignee(env: Env, assigneeEmail: string): Promise<number> {
  const row = await getUserRow(env, assigneeEmail);
  return row ? staleDaysFor(row) : DEFAULT_NOW_STALE_DAYS;
}

/**
 * Attaches touched_at / started_at / stale to each item (spec §7.2 view=now,
 * R11), from item_events, in two grouped queries. Mutates `items` in place.
 */
export async function attachNowMeta(
  env: Env,
  items: Item[],
  staleDays: number,
  now: number = Date.now(),
): Promise<void> {
  if (items.length === 0) return;
  const ids = items.map((i) => i.id);
  const placeholders = ids.map(() => "?").join(",");

  const { results: touchedRows } = await env.DB.prepare(
    `SELECT item_id, MAX(at) as touched_at FROM item_events WHERE item_id IN (${placeholders}) GROUP BY item_id`,
  )
    .bind(...ids)
    .all<{ item_id: string; touched_at: string }>();
  const touchedMap = new Map(touchedRows.map((r) => [r.item_id, r.touched_at]));

  const { results: startedRows } = await env.DB.prepare(
    `SELECT item_id, MAX(at) as started_at FROM item_events WHERE type = 'started' AND item_id IN (${placeholders}) GROUP BY item_id`,
  )
    .bind(...ids)
    .all<{ item_id: string; started_at: string }>();
  const startedMap = new Map(startedRows.map((r) => [r.item_id, r.started_at]));

  const staleMs = staleDays * DAY_MS;
  for (const item of items) {
    const touchedAt = touchedMap.get(item.id);
    item.touched_at = touchedAt;

    const startedAt = startedMap.get(item.id);
    item.started_at =
      startedAt !== undefined &&
      item.promoted_at !== null &&
      Date.parse(startedAt) >= Date.parse(item.promoted_at)
        ? startedAt
        : null;

    item.stale =
      item.state === "now" && touchedAt !== undefined && now - Date.parse(touchedAt) > staleMs;
  }
}
