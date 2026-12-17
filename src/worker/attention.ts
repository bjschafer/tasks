import type { AttentionResponse } from "../shared/api";
import type { AppContext, ItemRow } from "./db";
import { activeResurfacesForBacklog } from "./resurfacing";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Time-sensitive open items: overdue or due within 24 hours, plus scheduled
 * returns that have arrived. Age never selects anything. A due date wins over
 * a return for the same item.
 */
export async function attention(env: Env, now: number): Promise<AttentionResponse> {
  const [{ results }, schedules] = await Promise.all([
    env.DB.prepare("SELECT id, title, due_at FROM items WHERE state IN ('now', 'backlog')").all<
      Pick<ItemRow, "id" | "title" | "due_at">
    >(),
    activeResurfacesForBacklog(env),
  ]);

  const horizon = now + DAY_MS;
  const due: (AttentionResponse["due"][number] & { at: number })[] = [];
  const returning: (AttentionResponse["returning"][number] & { at: number })[] = [];
  for (const row of results) {
    if (row.due_at) {
      const at = Date.parse(row.due_at);
      if (at <= horizon) {
        due.push({ id: row.id, title: row.title, due_at: row.due_at, at });
        continue;
      }
    }
    const schedule = schedules.get(row.id);
    if (!schedule) continue;
    const at = Date.parse(schedule.resurface_at);
    if (at > now) continue;
    returning.push({ id: row.id, title: row.title, resurface_at: schedule.resurface_at, at });
  }

  const order = (a: { at: number; id: string }, b: { at: number; id: string }) =>
    a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    as_of: new Date(now).toISOString(),
    due: due.sort(order).map(({ id, title, due_at }) => ({ id, title, due_at })),
    returning: returning
      .sort(order)
      .map(({ id, title, resurface_at }) => ({ id, title, resurface_at })),
  };
}

export async function getAttention(c: AppContext): Promise<Response> {
  const body = await attention(c.env, Date.now());
  c.header("Cache-Control", "no-store");
  return c.json(body);
}
