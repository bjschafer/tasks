import { type AppContext, type EventRow, mapEvent } from "./db";

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

export async function listEvents(c: AppContext): Promise<Response> {
  const env = c.env;
  const item = c.req.query("item");
  const since = c.req.query("since");

  let limit = Number(c.req.query("limit") ?? DEFAULT_LIMIT);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  limit = Math.min(Math.floor(limit), MAX_LIMIT);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (item) {
    conditions.push("item_id = ?");
    params.push(item);
  }
  if (since) {
    conditions.push("at > ?");
    params.push(since);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT * FROM item_events ${where} ORDER BY at DESC LIMIT ?`;
  params.push(limit);

  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all<EventRow>();
  return c.json({ events: results.map(mapEvent) });
}
