import { ANYONE, type ReviewMode } from "../shared/api";
import { CURRENT_INTENT, type AppContext, type ItemRow, type UserRow, mapItem } from "./db";
import { badRequest } from "./errors";
import { attachNowMeta, staleDaysFor } from "./now-meta";
import { activeResurfaceForItem, activeResurfacesForBacklog } from "./resurfacing";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const REVIEW_MODES: readonly ReviewMode[] = ["aging", "recent"];

/** Only tasks age into Review. Explicit Bring back choices are independent. */
async function untouchedBacklog(
  env: Env,
  user: UserRow,
  assignee: string,
  now: number,
): Promise<ItemRow[]> {
  const conditions = ["state = 'backlog'", "assignee = ?", `${CURRENT_INTENT} = 'task'`];
  const params: unknown[] = [assignee];
  if (user.role === "guest") conditions.push("scope = 'all'");

  const cutoff = new Date(now - SEVEN_DAYS_MS).toISOString();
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

async function scheduledItems(env: Env, user: UserRow, assignee: string): Promise<ItemRow[]> {
  const conditions = [
    "state = 'backlog'",
    "assignee = ?",
    "EXISTS (SELECT 1 FROM item_events e WHERE e.item_id = items.id AND e.type = 'resurface_scheduled')",
  ];
  const params: unknown[] = [assignee];
  if (user.role === "guest") conditions.push("scope = 'all'");
  const { results } = await env.DB.prepare(
    `SELECT *, ${CURRENT_INTENT} AS intent FROM items WHERE ${conditions.join(" AND ")} ORDER BY created_at ASC`,
  )
    .bind(...params)
    .all<ItemRow>();
  return results;
}

/** Due schedules first, then ordinarily untouched backlog items. Any active
 * future schedule suppresses ordinary aging until its chosen local day. */
async function backlogReviewQueue(
  env: Env,
  user: UserRow,
  assignee: string,
  now: number,
): Promise<ItemRow[]> {
  const [scheduled, untouched, schedules] = await Promise.all([
    scheduledItems(env, user, assignee),
    untouchedBacklog(env, user, assignee, now),
    activeResurfacesForBacklog(env, user, assignee),
  ]);
  const due = scheduled
    .filter((row) => {
      const schedule = schedules.get(row.id);
      return schedule ? Date.parse(schedule.resurface_at) <= now : false;
    })
    .sort((a, b) => {
      const aAt = schedules.get(a.id)?.resurface_at ?? "";
      const bAt = schedules.get(b.id)?.resurface_at ?? "";
      return aAt.localeCompare(bAt) || a.created_at.localeCompare(b.created_at);
    });
  return [...due, ...untouched.filter((row) => !schedules.has(row.id))];
}

/** Stale Now items owned by `user` (R11), oldest promoted first. */
async function staleNow(env: Env, user: UserRow, now: number): Promise<ItemRow[]> {
  const staleDays = staleDaysFor(user);
  const cutoff = new Date(now - staleDays * 24 * 60 * 60 * 1000).toISOString();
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
export async function reviewQueueForMe(
  env: Env,
  user: UserRow,
  now: number = Date.now(),
): Promise<ItemRow[]> {
  const [stale, backlog] = await Promise.all([
    staleNow(env, user, now),
    backlogReviewQueue(env, user, user.email, now),
  ]);
  return [...stale, ...backlog];
}

/**
 * Direct captures from the last seven days that have not received a sorting
 * decision since their latest assignment. This is deliberately based on the
 * event stream, not missing metadata: a fully-sized capture still needs a
 * decision, while an edit or size choice does not make one for the user.
 *
 * `rowid` supplies an insertion-order boundary for reassignment. A handoff
 * therefore becomes visible to the recipient even if the previous assignee
 * had already reviewed the item. Successful review, promotion, or split are
 * decisions. Completed/dropped items and successfully promoted items also
 * leave by state; retaining `promoted` here prevents a recently demoted item
 * from re-entering this capture queue.
 *
 * Spawned, split-off, and repeated items are excluded by source so automatic
 * workflow output does not become a mandatory capture-sorting chore.
 */
async function recentCaptures(env: Env, user: UserRow, assignee: string): Promise<ItemRow[]> {
  const conditions = [
    "items.state = 'backlog'",
    "items.assignee = ?",
    `${CURRENT_INTENT} = 'task'`,
    "created.type = 'created'",
    "created.at >= ?",
    "json_extract(created.payload, '$.source') IN ('web', 'shortcut', 'share')",
    `NOT EXISTS (
      SELECT 1 FROM item_events decision
      WHERE decision.item_id = items.id
        AND decision.type IN ('reviewed', 'promoted', 'split', 'resurface_scheduled')
        AND decision.rowid > COALESCE(
          (SELECT MAX(boundary.rowid) FROM item_events boundary
           WHERE boundary.item_id = items.id AND boundary.type = 'reassigned'),
          created.rowid
        )
    )`,
  ];
  const params: unknown[] = [assignee, new Date(Date.now() - SEVEN_DAYS_MS).toISOString()];
  if (user.role === "guest") conditions.push("items.scope = 'all'");

  const { results } = await env.DB.prepare(
    `SELECT items.* FROM items
     JOIN item_events created ON created.item_id = items.id
     WHERE ${conditions.join(" AND ")}
     ORDER BY created.at ASC, created.rowid ASC`,
  )
    .bind(...params)
    .all<ItemRow>();
  const schedules = await activeResurfacesForBacklog(env, user, assignee);
  return results.filter((row) => !schedules.has(row.id));
}

export async function reviewNext(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const assigneeParam = c.req.query("assignee") ?? "me";
  const modeParam = c.req.query("mode") ?? "aging";
  if (!(REVIEW_MODES as readonly string[]).includes(modeParam)) {
    throw badRequest("invalid review mode");
  }
  const mode = modeParam as ReviewMode;
  const now = Date.now();

  let rows: ItemRow[];
  if (mode === "recent") {
    rows = await recentCaptures(env, user, assigneeParam === "anyone" ? ANYONE : user.email);
  } else {
    // Now always has an owner (R2), so the "anyone" aging queue is backlog only.
    rows =
      assigneeParam === "anyone"
        ? await backlogReviewQueue(env, user, ANYONE, now)
        : await reviewQueueForMe(env, user, now);
  }

  const [first] = rows;
  if (!first) {
    return c.json({ mode, item: null, remaining: 0 });
  }

  const item = mapItem(first);
  item.resurface = await activeResurfaceForItem(env, item.id);
  await attachNowMeta(env, [item], staleDaysFor(user));
  return c.json({ mode, item, remaining: rows.length });
}
