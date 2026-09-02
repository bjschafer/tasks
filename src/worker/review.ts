import { ANYONE } from "../shared/api";
import { type AppContext, type ItemRow, mapItem } from "./db";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export async function reviewNext(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const assigneeParam = c.req.query("assignee") ?? "me";
  const assignee = assigneeParam === "anyone" ? ANYONE : user.email;

  const conditions = ["state = 'backlog'", "assignee = ?"];
  const params: unknown[] = [assignee];

  if (user.role === "guest") conditions.push("scope = 'all'");

  const cutoff = new Date(Date.now() - SEVEN_DAYS_MS).toISOString();
  conditions.push(
    "NOT EXISTS (SELECT 1 FROM item_events e WHERE e.item_id = items.id AND e.at >= ?)",
  );
  params.push(cutoff);

  const sql = `SELECT * FROM items WHERE ${conditions.join(" AND ")} ORDER BY created_at ASC`;
  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all<ItemRow>();

  const [first] = results;
  if (!first) {
    return c.json({ item: null, remaining: 0 });
  }
  return c.json({ item: mapItem(first), remaining: results.length });
}
