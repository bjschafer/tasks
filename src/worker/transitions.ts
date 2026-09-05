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
  type RepeatInput,
  type SpawnInput,
  type SplitBody,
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
import { notifyTargets } from "./notifications";
import { attachNowMeta, staleDaysForAssignee } from "./now-meta";
import { sendPushTo } from "./push";

async function reload(env: Env, id: string): Promise<Item> {
  const row = await env.DB.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<ItemRow>();
  if (!row) throw notFound();
  return mapItem(row);
}

/** Validates one spawn/split entry: title non-empty, size a known Size. */
function requireSpawnInput(v: unknown, label: string): SpawnInput {
  if (!v || typeof v !== "object") throw badRequest(`${label} is required`);
  const entry = v as Record<string, unknown>;
  if (typeof entry.title !== "string" || !entry.title.trim()) {
    throw badRequest(`${label}.title is required`);
  }
  if (!(SIZES as readonly string[]).includes(entry.size as string)) {
    throw badRequest(`${label}.size is invalid`);
  }
  return {
    title: entry.title.trim(),
    size: entry.size as SpawnInput["size"],
    note: typeof entry.note === "string" ? entry.note : "",
  };
}

function insertSpawnedItem(
  env: Env,
  input: SpawnInput,
  opts: {
    id: string;
    assignee: string;
    scope: string;
    spawnedFrom: string;
    actor: string;
    now: string;
  },
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO items
      (id, title, note, state, assignee, scope, is_look, size, spawned_from, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'backlog', ?, ?, 0, ?, ?, ?, ?, ?)`,
  ).bind(
    opts.id,
    input.title,
    input.note ?? "",
    opts.assignee,
    opts.scope,
    input.size,
    opts.spawnedFrom,
    opts.actor,
    opts.now,
    opts.now,
  );
}

/** Inserts the backlog copy made by complete's `repeat` (spec §7.2): same
 * title/note/size/is_look/assignee/scope as `row`, due on `dueAt`. */
function insertRepeatedItem(
  env: Env,
  row: ItemRow,
  opts: { id: string; dueAt: string; spawnedFrom: string; actor: string; now: string },
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO items
      (id, title, note, state, assignee, scope, is_look, size, due_at, spawned_from, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'backlog', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    opts.id,
    row.title,
    row.note,
    row.assignee,
    row.scope,
    row.is_look,
    row.size,
    opts.dueAt,
    opts.spawnedFrom,
    opts.actor,
    opts.now,
    opts.now,
  );
}

/** UTC calendar date `days` after `fromIso`, as YYYY-MM-DD. */
function addDaysAsDate(fromIso: string, days: number): string {
  const d = new Date(fromIso);
  const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days));
  return shifted.toISOString().slice(0, 10);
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

  // Phase 2 push (spec §14.3): assignment only, best-effort, after the batch.
  const target = notifyTargets(
    { type: "reassigned", actor: user.email, payload: { from: row.assignee, to } },
    row.created_by,
  );
  if (target) {
    sendPushTo(env, c.executionCtx, target, {
      title: user.name,
      body: row.title,
      url: `/items/${id}`,
      tag: id,
    });
  }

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

/** "I looked at this and decided to keep it" (spec §7.2, R11 touch). Changes
 * nothing but updated_at; the reviewed event is what un-stales the item. */
export async function keep(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);

  if (row.state !== "backlog" && row.state !== "now") {
    throw invalidTransition("item is not in backlog or now");
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET updated_at = ? WHERE id = ?").bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "reviewed",
      actor: user.email,
      at: now,
      payload: { state: row.state },
    }),
  ]);

  return c.json(await reload(env, id));
}

/** Starts (or restarts) a look's 15-minute clock (spec §7.2, R11 touch). */
export async function start(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);

  if (row.state !== "now") throw invalidTransition("item is not in now");

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET updated_at = ? WHERE id = ?").bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "started",
      actor: user.email,
      at: now,
      payload: {},
    }),
  ]);

  const item = await reload(env, id);
  await attachNowMeta(env, [item], await staleDaysForAssignee(env, row.assignee));
  return c.json(item);
}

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

  const spawnInputs: SpawnInput[] = body.spawn
    ? (Array.isArray(body.spawn) ? body.spawn : [body.spawn]).map((s) =>
        requireSpawnInput(s, "spawn"),
      )
    : [];
  const spawnIds = spawnInputs.map(() => newId());

  const repeat: RepeatInput | undefined = body.repeat;
  if (
    repeat !== undefined &&
    (!Number.isInteger(repeat.after_days) || repeat.after_days < 1 || repeat.after_days > 365)
  ) {
    throw badRequest("repeat.after_days must be an integer between 1 and 365");
  }
  const repeatId = repeat ? newId() : null;

  const now = new Date().toISOString();
  const repeatDueAt = repeat ? addDaysAsDate(now, repeat.after_days) : null;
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
        ...(spawnIds.length ? { spawned: spawnIds } : {}),
        minutes_in_now: minutesInNow,
      },
    }),
  ];

  spawnInputs.forEach((input, i) => {
    const spawnId = spawnIds[i] as string;
    statements.push(
      insertSpawnedItem(env, input, {
        id: spawnId,
        assignee: user.email,
        scope: row.scope,
        spawnedFrom: id,
        actor: user.email,
        now,
      }),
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
  });

  if (repeatId && repeatDueAt) {
    statements.push(
      insertRepeatedItem(env, row, {
        id: repeatId,
        dueAt: repeatDueAt,
        spawnedFrom: id,
        actor: user.email,
        now,
      }),
    );
    statements.push(
      eventInsert(env, {
        id: newId(),
        item_id: repeatId,
        type: "created",
        actor: user.email,
        at: now,
        payload: { source: "repeat", due_at: repeatDueAt },
      }),
    );
  }

  await env.DB.batch(statements);

  const item = await reload(env, id);
  const response: Record<string, unknown> = { ...item };
  if (spawnIds.length) {
    response.spawned = await Promise.all(spawnIds.map((sid) => reload(env, sid)));
  }
  if (repeatId) {
    // R9: the copy goes on the calendar only if the completed item was on it.
    // That write follows drop's rule, not create's (spec §7.2): a failure logs
    // calendar_error and complete still returns 200.
    const repeated = await reload(env, repeatId);
    if (row.calendar_uid) {
      const result = await writeThroughCalendar(env, repeated, user.email, "put");
      response.repeated = result.item;
    } else {
      response.repeated = repeated;
    }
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

/** Restores a dropped item to the backlog. Calendar membership is not restored:
 * drop already removed the external event, and re-adding it stays explicit. */
export async function restore(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);

  if (row.state !== "dropped") {
    throw invalidTransition("item is not dropped");
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE items SET state = 'backlog', completed_at = NULL, updated_at = ? WHERE id = ?",
    ).bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "restored",
      actor: user.email,
      at: now,
      payload: {},
    }),
  ]);

  return c.json(await reload(env, id));
}

/** Splits additional work off an item. The original stays active and the new
 * items land in backlog carrying its assignee and scope. */
export async function split(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await getVisibleItemRow(env, id, user);
  const body = await parseJsonBody<SplitBody>(c);

  if (row.state !== "backlog" && row.state !== "now") {
    throw invalidTransition("item is not in backlog or now");
  }

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    throw badRequest("items must be an array of 1 to 20 entries");
  }
  const inputs = body.items.map((s) => requireSpawnInput(s, "items[]"));
  const childIds = inputs.map(() => newId());

  const now = new Date().toISOString();
  const statements = [
    env.DB.prepare("UPDATE items SET updated_at = ? WHERE id = ?").bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "split",
      actor: user.email,
      at: now,
      payload: { into: childIds },
    }),
  ];

  inputs.forEach((input, i) => {
    const childId = childIds[i] as string;
    statements.push(
      insertSpawnedItem(env, input, {
        id: childId,
        assignee: row.assignee,
        scope: row.scope,
        spawnedFrom: id,
        actor: user.email,
        now,
      }),
    );
    statements.push(
      eventInsert(env, {
        id: newId(),
        item_id: childId,
        type: "created",
        actor: user.email,
        at: now,
        payload: { source: "split" },
      }),
    );
  });

  await env.DB.batch(statements);

  const item = await reload(env, id);
  const items = await Promise.all(childIds.map((cid) => reload(env, cid)));
  return c.json({ item, items });
}
