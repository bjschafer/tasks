import type { Context } from "hono";
import type { EventType, Item, ItemEvent, ItemIntent } from "../shared/api";
import { badRequest, notFound } from "./errors";

// Use insertion order even when several decisions share the same timestamp.
export const CURRENT_INTENT = `COALESCE((
  SELECT json_extract(decision.payload, '$.intent') FROM item_events decision
  WHERE decision.item_id = items.id AND decision.type IN ('created', 'intent_changed')
  ORDER BY decision.rowid DESC LIMIT 1
), 'task')`;

export interface ItemRow {
  id: string;
  title: string;
  note: string;
  state: string;
  intent?: ItemIntent;
  is_look: number;
  size: string | null;
  due_at: string | null;
  found: string | null;
  spawned_from: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  promoted_at: string | null;
  completed_at: string | null;
}

export interface EventRow {
  id: string;
  item_id: string;
  type: string;
  actor: string;
  at: string;
  payload: string;
}

export interface UserRow {
  email: string;
  now_cap: number;
  prefs: Record<string, unknown>;
  created_at: string;
}

export interface RawUserRow {
  email: string;
  now_cap: number;
  prefs: string;
  created_at: string;
}

/** Hono context Variables set by the auth middleware. */
export interface AuthVars {
  user: UserRow;
  kind: "user" | "service";
}

export type AppContext = Context<{ Bindings: Env; Variables: AuthVars }>;

export function mapItem(row: ItemRow): Item {
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    state: row.state as Item["state"],
    intent: row.intent ?? "task",
    is_look: !!row.is_look,
    size: (row.size as Item["size"] | null) ?? null,
    due_at: row.due_at,
    found: row.found,
    spawned_from: row.spawned_from,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    promoted_at: row.promoted_at,
    completed_at: row.completed_at,
  };
}

export function mapEvent(row: EventRow): ItemEvent {
  return {
    id: row.id,
    item_id: row.item_id,
    type: row.type as EventType,
    actor: row.actor,
    at: row.at,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
  };
}

export function mapUser(row: RawUserRow): UserRow {
  return {
    email: row.email,
    now_cap: row.now_cap,
    prefs: JSON.parse(row.prefs) as Record<string, unknown>,
    created_at: row.created_at,
  };
}

export async function getUserRow(env: Env, email: string): Promise<UserRow | null> {
  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first<RawUserRow>();
  return row ? mapUser(row) : null;
}

export async function getItemRow(env: Env, id: string): Promise<ItemRow | null> {
  return env.DB.prepare(`SELECT *, ${CURRENT_INTENT} AS intent FROM items WHERE id = ?`)
    .bind(id)
    .first<ItemRow>();
}

export async function requireItemRow(env: Env, id: string): Promise<ItemRow> {
  const row = await getItemRow(env, id);
  if (!row) throw notFound();
  return row;
}

export function eventInsert(
  env: Env,
  e: {
    id: string;
    item_id: string;
    type: EventType;
    actor: string;
    at: string;
    payload?: Record<string, unknown>;
  },
  guard?: "afterUpdate" | "ifIdea",
): D1PreparedStatement {
  const values = [e.id, e.item_id, e.type, e.actor, e.at, JSON.stringify(e.payload ?? {})];
  let sql =
    "INSERT INTO item_events (id, item_id, type, actor, at, payload) SELECT ?, ?, ?, ?, ?, ?";
  if (guard === "afterUpdate") sql += " WHERE changes() = 1";
  if (guard === "ifIdea") {
    sql += ` FROM items WHERE id = ? AND ${CURRENT_INTENT} = 'idea'`;
    values.push(e.item_id);
  }
  return env.DB.prepare(sql).bind(...values);
}

/** `c.req.param(name)` types as `string | undefined` on our generic
 * AppContext (Hono needs the literal path pattern to narrow it); every route
 * here is registered with the named param, so treat a miss as a bug. */
export function requiredParam(c: AppContext, name: string): string {
  const value = c.req.param(name);
  if (!value) throw notFound();
  return value;
}

/** Parse a JSON request body; malformed JSON -> 400 bad_request (spec §7.3).
 * An empty body is treated as `{}` so no-body actions (mark-look, keep, ...)
 * don't need a special case at call sites. */
export async function parseJsonBody<T>(c: AppContext): Promise<T> {
  const text = await c.req.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw badRequest("malformed JSON body");
  }
}
