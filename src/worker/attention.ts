import { DIGEST_TZ_PREF, type AttentionResponse } from "../shared/api";
import { type AppContext, type ItemRow, type UserRow, mapItem } from "./db";
import { activeResurfacesForBacklog, requireTimeZone, startOfLocalDate } from "./resurfacing";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The zone the owner last set the digest from, for callers that do not say. */
export function homeTimeZone(user: UserRow): string {
  const tz = user.prefs[DIGEST_TZ_PREF];
  return typeof tz === "string" && tz ? tz : "UTC";
}

/** A day without a time is due from the start of that day where the user is. */
function dueInstant(dueAt: string, timeZone: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(dueAt) ? startOfLocalDate(dueAt, timeZone) : dueAt);
}

/**
 * Time-sensitive open items: overdue or due within 24 hours, plus scheduled
 * returns that have arrived. Age never selects anything. A due date wins over
 * a return for the same item.
 */
export async function attention(
  env: Env,
  now: number,
  timeZone: string,
): Promise<AttentionResponse> {
  const [{ results }, schedules] = await Promise.all([
    env.DB.prepare("SELECT * FROM items WHERE state IN ('now', 'backlog')").all<ItemRow>(),
    activeResurfacesForBacklog(env),
  ]);

  const horizon = now + DAY_MS;
  const due: { at: number; row: ItemRow & { due_at: string } }[] = [];
  const returning: { at: number; row: ItemRow }[] = [];
  for (const row of results) {
    if (row.due_at) {
      const at = dueInstant(row.due_at, timeZone);
      if (at <= horizon) {
        due.push({ at, row: { ...row, due_at: row.due_at } });
        continue;
      }
    }
    const schedule = schedules.get(row.id);
    if (!schedule) continue;
    const at = Date.parse(schedule.resurface_at);
    if (at <= now) returning.push({ at, row });
  }

  const order = (a: { at: number; row: ItemRow }, b: { at: number; row: ItemRow }) =>
    a.at - b.at || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0);
  return {
    as_of: new Date(now).toISOString(),
    due: due.sort(order).map(({ row }) => ({ id: row.id, title: row.title, due_at: row.due_at })),
    returning: returning
      .sort(order)
      .map(({ row }) => ({ ...mapItem(row), resurface: schedules.get(row.id) ?? null })),
  };
}

export async function getAttention(c: AppContext): Promise<Response> {
  const zone = c.req.query("time_zone");
  const timeZone = zone === undefined ? homeTimeZone(c.get("user")) : requireTimeZone(zone);
  const body = await attention(c.env, Date.now(), timeZone);
  c.header("Cache-Control", "no-store");
  return c.json(body);
}
