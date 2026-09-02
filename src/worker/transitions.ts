import {
  ANYONE,
  DEMOTE_REASONS,
  SIZES,
  type CompleteBody,
  type DemoteBody,
  type DropBody,
  type Item,
  type PromoteBody,
  type ReassignBody,
} from "../shared/api";
import { writeThroughCalendar } from "./calendar";
import {
  type AppContext,
  type ItemRow,
  eventInsert,
  getUserRow,
  isKnownEmail,
  getVisibleItemRow,
  mapItem,
  parseJsonBody,
  requiredParam,
} from "./db";
import { ApiError, badRequest, invalidTransition, notFound } from "./errors";
import { newId } from "./ids";

async function reload(env: Env, id: string): Promise<Item> {
  const row = await env.DB.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<ItemRow>();
  if (!row) throw notFound();
  return mapItem(row);
}

export async function claim(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);

  if (row.assignee !== ANYONE) {
    throw invalidTransition("item is not unassigned");
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET assignee = ?, updated_at = ? WHERE id = ?").bind(
      user.email,
      now,
      id,
    ),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "claimed",
      actor: user.email,
      at: now,
      payload: { from: ANYONE },
    }),
  ]);

  return c.json(await reload(env, id));
}

export async function reassign(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);
  const body = await parseJsonBody<ReassignBody>(c);

  const to = typeof body.to === "string" ? body.to.trim().toLowerCase() : "";
  if (!to) throw badRequest("to is required");
  if (to !== ANYONE) {
    if (!(await isKnownEmail(env, to))) throw badRequest("unknown target");
  }

  if (row.state === "done" || row.state === "dropped") {
    throw invalidTransition("item is done or dropped");
  }

  if (user.role === "guest" && to !== ANYONE && to !== user.email) {
    throw new ApiError(403, "forbidden_scope", "guests can only reassign to themselves or anyone");
  }

  const now = new Date().toISOString();
  const wasNow = row.state === "now";
  const newState = wasNow ? "backlog" : row.state;

  const statements = [
    env.DB.prepare("UPDATE items SET assignee = ?, state = ?, updated_at = ? WHERE id = ?").bind(
      to,
      newState,
      now,
      id,
    ),
  ];
  if (wasNow) {
    statements.push(
      eventInsert(env, {
        id: newId(),
        item_id: id,
        type: "demoted",
        actor: user.email,
        at: now,
        payload: { reason: "reassigned" },
      }),
    );
  }
  statements.push(
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "reassigned",
      actor: user.email,
      at: now,
      payload: { from: row.assignee, to },
    }),
  );
  await env.DB.batch(statements);

  return c.json(await reload(env, id));
}

async function setLook(c: AppContext, mark: boolean): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);

  if (row.state !== "backlog" && row.state !== "now") {
    throw invalidTransition("item is not in backlog or now");
  }

  const now = new Date().toISOString();
  const size = mark ? "15m" : null;
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET is_look = ?, size = ?, updated_at = ? WHERE id = ?").bind(
      mark ? 1 : 0,
      size,
      now,
      id,
    ),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: mark ? "marked_look" : "unmarked_look",
      actor: user.email,
      at: now,
      payload: {},
    }),
  ]);

  return c.json(await reload(env, id));
}

export const markLook = (c: AppContext) => setLook(c, true);
export const unmarkLook = (c: AppContext) => setLook(c, false);

export async function promote(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);
  const body = await parseJsonBody<PromoteBody>(c);

  if (row.state !== "backlog") throw invalidTransition("item is not in backlog");
  if (row.assignee === ANYONE) throw new ApiError(409, "needs_claim", "item has no assignee");
  if (!row.size && !row.is_look) throw new ApiError(409, "needs_size", "item has no size");

  const assigneeUser = await getUserRow(env, row.assignee);
  const cap = assigneeUser?.now_cap ?? 5;
  const { results: nowRows } = await env.DB.prepare(
    "SELECT * FROM items WHERE state = 'now' AND assignee = ?",
  )
    .bind(row.assignee)
    .all<ItemRow>();

  const now = new Date().toISOString();

  if (nowRows.length >= cap) {
    const swapId = body.swap_out;
    const swapRow = swapId ? nowRows.find((r) => r.id === swapId) : undefined;

    if (swapRow) {
      await env.DB.batch([
        env.DB.prepare("UPDATE items SET state = 'backlog', updated_at = ? WHERE id = ?").bind(
          now,
          swapRow.id,
        ),
        eventInsert(env, {
          id: newId(),
          item_id: swapRow.id,
          type: "demoted",
          actor: user.email,
          at: now,
          payload: { reason: "swapped" },
        }),
        env.DB.prepare(
          "UPDATE items SET state = 'now', promoted_at = ?, updated_at = ? WHERE id = ?",
        ).bind(now, now, id),
        eventInsert(env, {
          id: newId(),
          item_id: id,
          type: "promoted",
          actor: user.email,
          at: now,
          payload: { swap_out: swapId },
        }),
      ]);
    } else {
      await eventInsert(env, {
        id: newId(),
        item_id: id,
        type: "promote_rejected",
        actor: user.email,
        at: now,
        payload: { code: "now_full" },
      }).run();
      throw new ApiError(409, "now_full", `Now is full (${nowRows.length}/${cap}).`, {
        now: nowRows.map(mapItem),
      });
    }
  } else {
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE items SET state = 'now', promoted_at = ?, updated_at = ? WHERE id = ?",
      ).bind(now, now, id),
      eventInsert(env, {
        id: newId(),
        item_id: id,
        type: "promoted",
        actor: user.email,
        at: now,
        payload: {},
      }),
    ]);
  }

  const item = await reload(env, id);
  const { results: nowAfter } = await env.DB.prepare(
    "SELECT * FROM items WHERE state = 'now' AND assignee = ? ORDER BY promoted_at ASC",
  )
    .bind(row.assignee)
    .all<ItemRow>();

  return c.json({ item, now: nowAfter.map(mapItem) });
}

export async function demote(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);
  const body = await parseJsonBody<DemoteBody>(c);

  if (row.state !== "now") throw invalidTransition("item is not in now");
  if (!DEMOTE_REASONS.includes(body.reason)) {
    throw new ApiError(409, "needs_reason", "a valid reason is required");
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET state = 'backlog', updated_at = ? WHERE id = ?").bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "demoted",
      actor: user.email,
      at: now,
      payload: { reason: body.reason },
    }),
  ]);

  return c.json(await reload(env, id));
}

export async function complete(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);
  const body = await parseJsonBody<CompleteBody>(c);

  if (row.state !== "now" && row.state !== "backlog") {
    throw invalidTransition("item is not in now or backlog");
  }

  const found = typeof body.found === "string" ? body.found.trim() : "";
  if (row.is_look && !found) {
    throw new ApiError(409, "needs_found", "found is required to complete a look");
  }

  let spawnId: string | null = null;
  if (body.spawn) {
    if (typeof body.spawn.title !== "string" || !body.spawn.title.trim()) {
      throw badRequest("spawn.title is required");
    }
    if (!(SIZES as readonly string[]).includes(body.spawn.size)) {
      throw badRequest("spawn.size is invalid");
    }
    spawnId = newId();
  }

  const now = new Date().toISOString();
  const minutesInNow = row.promoted_at
    ? Math.round((Date.parse(now) - Date.parse(row.promoted_at)) / 60000)
    : 0;

  const statements = [
    env.DB.prepare(
      "UPDATE items SET state = 'done', found = ?, completed_at = ?, updated_at = ? WHERE id = ?",
    ).bind(found || null, now, now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "completed",
      actor: user.email,
      at: now,
      payload: {
        ...(found ? { found } : {}),
        ...(spawnId ? { spawned: spawnId } : {}),
        minutes_in_now: minutesInNow,
      },
    }),
  ];

  if (spawnId && body.spawn) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO items
          (id, title, note, state, assignee, scope, is_look, size, created_by, created_at, updated_at)
         VALUES (?, ?, ?, 'backlog', ?, ?, 0, ?, ?, ?, ?)`,
      ).bind(
        spawnId,
        body.spawn.title.trim(),
        body.spawn.note ?? "",
        user.email,
        row.scope,
        body.spawn.size,
        user.email,
        now,
        now,
      ),
    );
    statements.push(
      env.DB.prepare("UPDATE items SET spawned_from = ? WHERE id = ?").bind(id, spawnId),
    );
    statements.push(
      eventInsert(env, {
        id: newId(),
        item_id: spawnId,
        type: "created",
        actor: user.email,
        at: now,
        payload: { source: "spawn" },
      }),
    );
  }

  await env.DB.batch(statements);

  const item = await reload(env, id);
  const response: Record<string, unknown> = { ...item };
  if (spawnId) {
    response.spawned = await reload(env, spawnId);
  }
  return c.json(response);
}

export async function drop(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);
  const body = await parseJsonBody<DropBody>(c);

  if (row.state !== "backlog" && row.state !== "now") {
    throw invalidTransition("item is not in backlog or now");
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE items SET state = 'dropped', completed_at = ?, updated_at = ? WHERE id = ?",
    ).bind(now, now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "dropped",
      actor: user.email,
      at: now,
      payload: body.reason ? { reason: body.reason } : {},
    }),
  ]);

  let item = await reload(env, id);
  if (item.calendar_uid) {
    const result = await writeThroughCalendar(env, item, user.email, "delete");
    // Drop always succeeds even if the calendar delete fails; the failure is
    // recorded as a calendar_error event by writeThroughCalendar.
    item = result.item;
  }

  return c.json(item);
}
