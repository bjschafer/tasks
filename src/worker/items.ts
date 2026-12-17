import {
  SIZES,
  type CreateItemBody,
  type CreateSource,
  type Item,
  type ItemIntent,
  type PatchItemBody,
} from "../shared/api";
import {
  type AppContext,
  type ItemRow,
  CURRENT_INTENT,
  eventInsert,
  getItemRow,
  mapEvent,
  mapItem,
  parseJsonBody,
  requireItemRow,
  requiredParam,
} from "./db";
import { ApiError, badRequest, invalidTransition, notFound } from "./errors";
import { newId } from "./ids";
import { attachNowMeta, staleDaysFor } from "./now-meta";
import { attachActiveResurface } from "./resurfacing";

const CREATE_SOURCES: readonly CreateSource[] = ["web", "shortcut", "share"];
const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

function isValidSize(v: unknown): v is Item["size"] {
  return typeof v === "string" && (SIZES as readonly string[]).includes(v);
}

function isValidDueAt(v: string): boolean {
  return !Number.isNaN(Date.parse(v));
}

function validateIntent(intent: ItemIntent | undefined) {
  if (intent !== undefined && intent !== "task" && intent !== "idea") {
    throw badRequest("invalid intent");
  }
}

function checkIdeaFields(body: CreateItemBody | PatchItemBody) {
  if (body.due_at != null || ("state" in body && body.state === "now")) {
    throw invalidTransition("Choose a task for a due date or Now. Ideas stay in Backlog.");
  }
}

export async function createItem(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const kind = c.get("kind");
  const body = await parseJsonBody<CreateItemBody>(c);

  if (typeof body.title !== "string" || !body.title.trim()) {
    throw badRequest("title is required");
  }

  validateIntent(body.intent);
  if (body.intent === "idea") checkIdeaFields(body);
  const note = typeof body.note === "string" ? body.note : "";

  const isLook = body.is_look === true;
  let size: Item["size"] = null;
  if (isLook) {
    size = "15m";
  } else if (body.size !== undefined && body.size !== null) {
    if (!isValidSize(body.size)) throw badRequest("invalid size");
    size = body.size;
  }

  let dueAt: string | null = null;
  if (body.due_at !== undefined && body.due_at !== null) {
    if (!isValidDueAt(body.due_at)) throw badRequest("invalid due_at");
    dueAt = body.due_at;
  }

  let source: CreateSource = kind === "service" ? "shortcut" : "web";
  if (body.source !== undefined) {
    if (!CREATE_SOURCES.includes(body.source)) throw badRequest("invalid source");
    source = body.source;
  }

  const idemHeader = c.req.header("Idempotency-Key");
  const idemKey = idemHeader ? `${user.email}:${idemHeader}` : null;
  if (idemKey) {
    const existing = await env.DB.prepare(
      "SELECT item_id, created_at FROM idempotency WHERE key = ?",
    )
      .bind(idemKey)
      .first<{ item_id: string; created_at: string }>();
    if (existing && Date.now() - Date.parse(existing.created_at) < IDEMPOTENCY_WINDOW_MS) {
      const row = await getItemRow(env, existing.item_id);
      if (row) return c.json(mapItem(row), 200);
    }
  }

  const id = newId();
  const now = new Date().toISOString();

  const createdPayload: Record<string, unknown> = { source };
  if (body.intent === "idea") createdPayload.intent = "idea";
  if (dueAt) createdPayload.due_at = dueAt;

  const statements = [
    env.DB.prepare(
      `INSERT INTO items
        (id, title, note, state, is_look, size, due_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'backlog', ?, ?, ?, ?, ?, ?)`,
    ).bind(id, body.title.trim(), note, isLook ? 1 : 0, size, dueAt, user.email, now, now),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "created",
      actor: user.email,
      at: now,
      payload: createdPayload,
    }),
  ];
  if (idemKey) {
    statements.push(
      env.DB.prepare(
        "INSERT OR REPLACE INTO idempotency (key, item_id, created_at) VALUES (?, ?, ?)",
      ).bind(idemKey, id, now),
    );
  }
  await env.DB.batch(statements);

  const row = await getItemRow(env, id);
  if (!row) throw new ApiError(500, "internal", "item vanished after insert");
  return c.json(mapItem(row), 201);
}

const VIEW_ORDER: Record<string, string> = {
  backlog: "created_at ASC",
  now: "promoted_at ASC",
  looks: "created_at ASC",
  done: "completed_at DESC",
};

export async function listItems(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const view = c.req.query("view") ?? "";
  if (!(view in VIEW_ORDER)) throw badRequest("invalid or missing view");

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (view === "backlog") {
    conditions.push("state = 'backlog'");
  } else if (view === "now") {
    conditions.push("state = 'now'");
  } else if (view === "looks") {
    conditions.push("is_look = 1", "state IN ('backlog','now')");
  } else {
    // done
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    conditions.push("state IN ('done','dropped')", "completed_at >= ?");
    params.push(thirtyDaysAgo);
  }

  const since = c.req.query("since");
  if (since) {
    conditions.push("updated_at > ?");
    params.push(since);
  }

  const columns = view === "now" ? "*" : `*, ${CURRENT_INTENT} AS intent`;
  const sql = `SELECT ${columns} FROM items WHERE ${conditions.join(" AND ")} ORDER BY ${VIEW_ORDER[view]}`;
  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all<ItemRow>();

  const items = results.map(mapItem);
  // The done screen shows why something was dropped, and that lives in the
  // event, not on the row (spec §12).
  if (view === "done") await attachDropReasons(env, items);
  if (view === "now") await attachNowMeta(env, items, staleDaysFor(user));
  return c.json({ items });
}

/** Fills in `drop_reason` from each item's `dropped` event, in one query. */
async function attachDropReasons(env: Env, items: Item[]): Promise<void> {
  const dropped = items.filter((i) => i.state === "dropped");
  if (dropped.length === 0) return;

  const placeholders = dropped.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT item_id, payload FROM item_events
     WHERE type = 'dropped' AND item_id IN (${placeholders})
     ORDER BY at ASC`,
  )
    .bind(...dropped.map((i) => i.id))
    .all<{ item_id: string; payload: string }>();

  const reasons = new Map<string, string>();
  for (const row of results) {
    const payload = JSON.parse(row.payload) as { reason?: unknown };
    // Before split preserved the original, it dropped it with reason "split".
    // Keep that historical representation out of the user-facing reason.
    if (typeof payload.reason !== "string" || payload.reason === "split") continue;
    reasons.set(row.item_id, payload.reason);
  }
  for (const item of dropped) item.drop_reason = reasons.get(item.id) ?? null;
}

export async function getItem(c: AppContext): Promise<Response> {
  const env = c.env;
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);

  const { results } = await env.DB.prepare(
    "SELECT * FROM item_events WHERE item_id = ? ORDER BY at DESC, rowid DESC LIMIT 20",
  )
    .bind(id)
    .all<{
      id: string;
      item_id: string;
      type: string;
      actor: string;
      at: string;
      payload: string;
    }>();

  const item = mapItem(row);
  await attachActiveResurface(env, item);
  return c.json({ ...item, events: results.map(mapEvent) });
}

export async function patchItem(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
  const body = await parseJsonBody<PatchItemBody>(c);

  validateIntent(body.intent);
  if (body.intent !== undefined && row.state !== "backlog") {
    throw invalidTransition("Only backlog items can change between tasks and ideas.");
  }
  const converting = body.intent !== undefined && body.intent !== row.intent;
  if ((body.intent ?? row.intent) === "idea") {
    if (row.due_at) {
      throw invalidTransition("Remove the due date before making this an idea.");
    }
    checkIdeaFields(body);
  }

  if (body.size !== undefined && row.is_look) {
    throw new ApiError(409, "invalid_transition", "size cannot change on a look");
  }

  const changed: string[] = [];
  const sets: string[] = [];
  const params: unknown[] = [];
  let newDueAt: string | null | undefined;

  if (body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim()) throw badRequest("invalid title");
    const title = body.title.trim();
    if (title !== row.title) {
      changed.push("title");
      sets.push("title = ?");
      params.push(title);
    }
  }

  if (body.note !== undefined) {
    if (typeof body.note !== "string") throw badRequest("invalid note");
    if (body.note !== row.note) {
      changed.push("note");
      sets.push("note = ?");
      params.push(body.note);
    }
  }

  if (body.size !== undefined) {
    if (body.size !== null && !isValidSize(body.size)) throw badRequest("invalid size");
    if (body.size !== row.size) {
      changed.push("size");
      sets.push("size = ?");
      params.push(body.size);
    }
  }

  if (body.due_at !== undefined) {
    if (body.due_at !== null && !isValidDueAt(body.due_at)) throw badRequest("invalid due_at");
    if (body.due_at !== row.due_at) {
      changed.push("due_at");
      sets.push("due_at = ?");
      params.push(body.due_at);
      newDueAt = body.due_at;
    }
  }

  if (!converting && changed.length === 0) {
    return c.json(mapItem(row));
  }

  const now = new Date().toISOString();
  sets.push("updated_at = ?");
  params.push(now);
  params.push(id);

  // Recheck the decision inside the batch: a concurrent promotion or date
  // edit must not let an idea acquire a deadline or enter Now as an idea.
  let where = "id = ?";
  if (converting || newDueAt) {
    where += ` AND ${CURRENT_INTENT} = ?`;
    params.push(row.intent);
  }
  if (converting) {
    where += " AND state = 'backlog' AND due_at IS NULL";
  }
  const statements = [
    env.DB.prepare(`UPDATE items SET ${sets.join(", ")} WHERE ${where}`).bind(...params),
  ];
  if (changed.length) {
    statements.push(
      eventInsert(
        env,
        {
          id: newId(),
          item_id: id,
          type: "edited",
          actor: user.email,
          at: now,
          payload: { changed },
        },
        "afterUpdate",
      ),
    );
  }
  if (converting) {
    statements.push(
      eventInsert(
        env,
        {
          id: newId(),
          item_id: id,
          type: "intent_changed",
          actor: user.email,
          at: now,
          payload: { intent: body.intent },
        },
        "afterUpdate",
      ),
    );
  }
  const [write] = await env.DB.batch(statements);
  if (!write?.meta.changes)
    throw invalidTransition("This item changed. Reload it before trying again.");

  const updated = await getItemRow(env, id);
  if (!updated) throw notFound();
  return c.json(mapItem(updated));
}
