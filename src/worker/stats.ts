import {
  DEMOTE_REASONS,
  type DemoteReason,
  type StatsBucket,
  type StatsCounts,
} from "../shared/api";
import type { AppContext } from "./db";
import { badRequest } from "./errors";

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const midValue = sorted[mid] as number;
  if (sorted.length % 2) return midValue;
  const prevValue = sorted[mid - 1] as number;
  return (prevValue + midValue) / 2;
}

function round(n: number | null, decimals: number): number | null {
  if (n === null) return null;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

async function computeStats(env: Env, windowStart: string): Promise<StatsBucket> {
  const { results: backlogRows } = await env.DB.prepare(
    "SELECT created_at FROM items WHERE state = 'backlog'",
  ).all<{ created_at: string }>();
  const nowMs = Date.now();
  const backlogAges = backlogRows.map((r) => (nowMs - Date.parse(r.created_at)) / 86400000);
  const backlog_age_median_days = round(median(backlogAges), 1);

  const eventWhere = "e.at >= ?";
  const eventParams: unknown[] = [windowStart];

  async function countEvents(type: string): Promise<number> {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) as count FROM item_events e JOIN items i ON i.id = e.item_id WHERE e.type = ? AND ${eventWhere}`,
    )
      .bind(type, ...eventParams)
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  const promotedCount = await countEvents("promoted");
  const rejectedCount = await countEvents("promote_rejected");
  const capDenom = promotedCount + rejectedCount;
  const cap_hit_rate = capDenom > 0 ? round(rejectedCount / capDenom, 3) : null;

  const demote_reasons = Object.fromEntries(DEMOTE_REASONS.map((r) => [r, 0])) as Record<
    DemoteReason,
    number
  >;
  const { results: demoteRows } = await env.DB.prepare(
    `SELECT e.payload FROM item_events e JOIN items i ON i.id = e.item_id WHERE e.type = 'demoted' AND ${eventWhere}`,
  )
    .bind(...eventParams)
    .all<{ payload: string }>();
  for (const r of demoteRows) {
    const payload = JSON.parse(r.payload) as { reason?: string };
    if (payload.reason && payload.reason in demote_reasons) {
      demote_reasons[payload.reason as DemoteReason] += 1;
    }
  }

  const { results: lookCompletedRows } = await env.DB.prepare(
    `SELECT e.payload FROM item_events e JOIN items i ON i.id = e.item_id WHERE e.type = 'completed' AND i.is_look = 1 AND ${eventWhere}`,
  )
    .bind(...eventParams)
    .all<{ payload: string }>();
  const lookDenom = lookCompletedRows.length;
  const lookNumerator = lookCompletedRows.filter((r) => {
    const payload = JSON.parse(r.payload) as { spawned?: string | string[] };
    return !!payload.spawned;
  }).length;
  const look_conversion_rate = lookDenom > 0 ? round(lookNumerator / lookDenom, 3) : null;

  const { results: completedRows } = await env.DB.prepare(
    `SELECT e.payload FROM item_events e JOIN items i ON i.id = e.item_id WHERE e.type = 'completed' AND ${eventWhere}`,
  )
    .bind(...eventParams)
    .all<{ payload: string }>();
  const minutesValues = completedRows
    .map((r) => (JSON.parse(r.payload) as { minutes_in_now?: number }).minutes_in_now)
    .filter((v): v is number => typeof v === "number");
  const median_minutes_in_now = round(median(minutesValues), 1);

  const droppedCount = await countEvents("dropped");
  const reviewedCount = await countEvents("reviewed");
  const counts: StatsCounts = {
    completed: completedRows.length,
    dropped: droppedCount,
    promoted: promotedCount,
    demoted: demoteRows.length,
    reviewed: reviewedCount,
    looks_completed: lookDenom,
  };

  return {
    backlog_age_median_days,
    cap_hit_rate,
    demote_reasons,
    look_conversion_rate,
    median_minutes_in_now,
    counts,
  };
}

export async function getStats(c: AppContext): Promise<Response> {
  const daysParam = c.req.query("days");
  const days = daysParam !== undefined ? Number(daysParam) : 30;
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw badRequest("days must be an integer between 1 and 365");
  }

  const windowStart = new Date(Date.now() - days * 86400000).toISOString();
  return c.json({ days, ...(await computeStats(c.env, windowStart)) });
}
