import { type AppContext, type EventRow, mapEvent } from "./db";

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

export async function listEvents(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const item = c.req.query("item");
  const since = c.req.query("since");

  let limit = Number(c.req.query("limit") ?? DEFAULT_LIMIT);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  limit = Math.min(Math.floor(limit), MAX_LIMIT);

  const conditions: string[] = [];
  const params: unknown[] = [];
  const guest = user.role === "guest";

  if (item) {
    conditions.push("e.item_id = ?");
    params.push(item);
  }
  if (since) {
    conditions.push("e.at > ?");
    params.push(since);
  }
  if (guest) conditions.push("i.scope = 'all'");

  const from = guest ? "item_events e JOIN items i ON i.id = e.item_id" : "item_events e";
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT e.* FROM ${from} ${where} ORDER BY e.at DESC LIMIT ?`;
  params.push(limit);

  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all<EventRow>();
  return c.json({ events: results.map(mapEvent) });
}
