import { ANYONE } from "../shared/api";
import { type AppContext, type ItemRow, type UserRow, mapItem } from "./db";
import { attachNowMeta, staleDaysFor } from "./now-meta";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/** Backlog items for `assignee`, untouched for 7 days, oldest created first.
 * Shared by both review/next branches (spec §7.2). */
async function untouchedBacklog(env: Env, user: UserRow, assignee: string): Promise<ItemRow[]> {
  const conditions = ["state = 'backlog'", "assignee = ?"];
  const params: unknown[] = [assignee];
  if (user.role === "guest") conditions.push("scope = 'all'");

  const cutoff = new Date(Date.now() - SEVEN_DAYS_MS).toISOString();
  conditions.push(
    "NOT EXISTS (SELECT 1 FROM item_events e WHERE e.item_id = items.id AND e.at >= ?)",
  );
  params.push(cutoff);

  const { results } = await env.DB.prepare(
    `SELECT * FROM items WHERE ${conditions.join(" AND ")} ORDER BY created_at ASC`,
  )
    .bind(...params)
    .all<ItemRow>();
  return results;
}

/** Stale Now items owned by `user` (R11), oldest promoted first. */
async function staleNow(env: Env, user: UserRow): Promise<ItemRow[]> {
  const staleDays = staleDaysFor(user);
  const cutoff = new Date(Date.now() - staleDays * 24 * 60 * 60 * 1000).toISOString();
  const conditions = ["state = 'now'", "assignee = ?"];
  const params: unknown[] = [user.email];
  if (user.role === "guest") conditions.push("scope = 'all'");
  conditions.push(
    "NOT EXISTS (SELECT 1 FROM item_events e WHERE e.item_id = items.id AND e.at >= ?)",
  );
  params.push(cutoff);

  const { results } = await env.DB.prepare(
    `SELECT * FROM items WHERE ${conditions.join(" AND ")} ORDER BY promoted_at ASC`,
  )
    .bind(...params)
    .all<ItemRow>();
  return results;
}

/**
 * The review queue for `assignee=me` (spec §7.2, R11): stale Now items first
 * (oldest promoted), then backlog items untouched for 7 days (oldest
 * created). Shared with the daily digest's review count (spec §15.1), so the
 * two never drift.
 */
export async function reviewQueueForMe(env: Env, user: UserRow): Promise<ItemRow[]> {
  const [stale, backlog] = await Promise.all([
    staleNow(env, user),
    untouchedBacklog(env, user, user.email),
  ]);
  return [...stale, ...backlog];
}

export async function reviewNext(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const assigneeParam = c.req.query("assignee") ?? "me";

  // Now always has an owner (R2), so the "anyone" queue is backlog only.
  const rows =
    assigneeParam === "anyone"
      ? await untouchedBacklog(env, user, ANYONE)
      : await reviewQueueForMe(env, user);

  const [first] = rows;
  if (!first) {
    return c.json({ item: null, remaining: 0 });
  }

  const item = mapItem(first);
  await attachNowMeta(env, [item], staleDaysFor(user));
  return c.json({ item, remaining: rows.length });
}
