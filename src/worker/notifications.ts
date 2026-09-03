import {
  ANYONE,
  SEEN_AT_PREF,
  type EventType,
  type Notification,
  type NotificationItem,
  type NotificationReason,
  type SeenBody,
} from "../shared/api";
import { type AppContext, type EventRow, mapEvent, parseJsonBody } from "./db";
import { badRequest } from "./errors";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function readSeenAt(prefs: Record<string, unknown>): string | null {
  const v = prefs[SEEN_AT_PREF];
  return typeof v === "string" ? v : null;
}

/**
 * Spec §14.1: an event whose actor isn't `email` and whose payload (or, for
 * completed/dropped, the item's creator) names `email` concerns them. This is
 * the same predicate the list query below encodes in SQL; the push hooks
 * (transitions.ts reassign, items.ts createItem) call this instead of
 * re-deriving it so the rule for "who does this concern" lives once in JS.
 */
export function notifyTargets(
  event: { type: EventType; actor: string; payload: Record<string, unknown> },
  itemCreatedBy: string,
): string | null {
  let target: string | null = null;
  if (event.type === "reassigned") {
    const to = event.payload.to;
    target = typeof to === "string" ? to : null;
  } else if (event.type === "created") {
    const assignee = event.payload.assignee;
    target = typeof assignee === "string" ? assignee : null;
  } else if (event.type === "completed" || event.type === "dropped") {
    target = itemCreatedBy;
  }
  if (!target || target === ANYONE || target === event.actor) return null;
  return target;
}

interface NotificationRow extends EventRow {
  i_title: string;
  i_state: string;
  i_is_look: number;
}

function reasonFor(type: EventType): NotificationReason {
  return type === "reassigned" || type === "created" ? "assigned" : "finished";
}

function mapNotification(row: NotificationRow, seenAt: string | null): Notification {
  const event = mapEvent(row);
  const item: NotificationItem = {
    id: row.item_id,
    title: row.i_title,
    state: row.i_state as NotificationItem["state"],
    is_look: !!row.i_is_look,
  };
  return {
    event,
    item,
    reason: reasonFor(event.type),
    unread: seenAt === null || event.at > seenAt,
  };
}

/** The shared predicate behind both the page query and the unread count
 * (spec §14.1): concerns someone other than the actor, within the window,
 * via reassignment/creation targeting them or completion/drop of their item.
 * Guests only ever see scope='all' items (R10). */
function buildWhere(guest: boolean): string {
  const conditions = [
    "e.actor != ?",
    "e.at > ?",
    "(" +
      "(e.type = 'reassigned' AND json_extract(e.payload, '$.to') = ?)" +
      " OR (e.type = 'created' AND json_extract(e.payload, '$.assignee') = ?)" +
      " OR (e.type IN ('completed','dropped') AND i.created_by = ?)" +
      ")",
  ];
  if (guest) conditions.push("i.scope = 'all'");
  return conditions.join(" AND ");
}

export async function listNotifications(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");

  let limit = Number(c.req.query("limit") ?? DEFAULT_LIMIT);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  limit = Math.min(Math.floor(limit), MAX_LIMIT);

  const seenAt = readSeenAt(user.prefs);
  const windowStart = new Date(Date.now() - WINDOW_MS).toISOString();
  const guest = user.role === "guest";
  const where = buildWhere(guest);
  const baseParams = [user.email, windowStart, user.email, user.email, user.email];

  const listSql = `SELECT e.*, i.title AS i_title, i.state AS i_state, i.is_look AS i_is_look
    FROM item_events e JOIN items i ON i.id = e.item_id
    WHERE ${where}
    ORDER BY e.at DESC LIMIT ?`;
  const { results } = await env.DB.prepare(listSql)
    .bind(...baseParams, limit)
    .all<NotificationRow>();

  let unreadSql = `SELECT COUNT(*) as count FROM item_events e JOIN items i ON i.id = e.item_id WHERE ${where}`;
  const unreadParams = [...baseParams];
  if (seenAt !== null) {
    unreadSql += " AND e.at > ?";
    unreadParams.push(seenAt);
  }
  const unreadRow = await env.DB.prepare(unreadSql)
    .bind(...unreadParams)
    .first<{ count: number }>();

  return c.json({
    notifications: results.map((row) => mapNotification(row, seenAt)),
    unread: unreadRow?.count ?? 0,
    seen_at: seenAt,
  });
}

export async function markNotificationsSeen(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await parseJsonBody<SeenBody>(c);

  // Normalised, not stored as sent: `unread` compares this against event
  // timestamps as a string, so an equally valid "+00:00" spelling from a
  // client would otherwise sort wrong against our own toISOString() rows.
  let at = new Date().toISOString();
  if (body.at !== undefined) {
    if (typeof body.at !== "string" || Number.isNaN(Date.parse(body.at))) {
      throw badRequest("at must be a valid ISO 8601 string");
    }
    at = new Date(body.at).toISOString();
  }

  const existing = readSeenAt(user.prefs);
  const next = existing !== null && Date.parse(existing) > Date.parse(at) ? existing : at;

  await env.DB.prepare(
    `UPDATE users SET prefs = json_set(prefs, '$.${SEEN_AT_PREF}', ?) WHERE email = ?`,
  )
    .bind(next, user.email)
    .run();

  return c.json({ seen_at: next });
}
