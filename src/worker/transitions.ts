import {
  DEMOTE_REASONS,
  FIRST_STEPS_PREF,
  FOCUS_ITEM_PREF,
  RESUME_NOTES_PREF,
  SIZES,
  type CompleteBody,
  type DemoteBody,
  type DropBody,
  type Item,
  type PromoteBody,
  type RepeatInput,
  type ResurfaceSchedule,
  type SpawnInput,
  type SplitBody,
} from "../shared/api";
import {
  type AppContext,
  type ItemRow,
  type UserRow,
  eventInsert,
  getItemRow,
  mapItem,
  parseJsonBody,
  requireItemRow,
  requiredParam,
} from "./db";
import { ApiError, badRequest, invalidTransition, notFound } from "./errors";
import { newId } from "./ids";
import { attachStartedAt } from "./now-meta";
import { requireTimeZone, scheduleFor, localDateAfter } from "./resurfacing";

async function reload(env: Env, id: string): Promise<Item> {
  const row = await getItemRow(env, id);
  if (!row) throw notFound();
  return mapItem(row);
}

/** Forgets what prefs hold about `itemId` as it leaves Now: its pin, if it is
 * the pinned one, its suggested first step and its "Where I left off" line. */
function forgetInNow(env: Env, user: UserRow, itemId: string): D1PreparedStatement[] {
  const pin = `$.${FOCUS_ITEM_PREF}`;
  return [
    env.DB.prepare(
      "UPDATE users SET prefs = json_remove(prefs, ?) WHERE email = ? AND json_extract(prefs, ?) = ?",
    ).bind(pin, user.email, pin, itemId),
    env.DB.prepare("UPDATE users SET prefs = json_remove(prefs, ?, ?) WHERE email = ?").bind(
      `$.${FIRST_STEPS_PREF}."${itemId}"`,
      `$.${RESUME_NOTES_PREF}."${itemId}"`,
      user.email,
    ),
  ];
}

/** Validates one spawn/split entry: title non-empty, size a known Size or absent. */
function requireSpawnInput(v: unknown, label: string): SpawnInput {
  if (!v || typeof v !== "object") throw badRequest(`${label} is required`);
  const entry = v as Record<string, unknown>;
  if (typeof entry.title !== "string" || !entry.title.trim()) {
    throw badRequest(`${label}.title is required`);
  }
  const size = entry.size ?? null;
  if (size !== null && !(SIZES as readonly unknown[]).includes(size)) {
    throw badRequest(`${label}.size is invalid`);
  }
  return {
    title: entry.title.trim(),
    size: size as SpawnInput["size"],
    note: typeof entry.note === "string" ? entry.note : "",
  };
}

function insertSpawnedItem(
  env: Env,
  input: SpawnInput,
  opts: {
    id: string;
    spawnedFrom: string;
    actor: string;
    now: string;
  },
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO items
      (id, title, note, state, is_look, size, spawned_from, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'backlog', 0, ?, ?, ?, ?, ?)`,
  ).bind(
    opts.id,
    input.title,
    input.note ?? "",
    input.size ?? null,
    opts.spawnedFrom,
    opts.actor,
    opts.now,
    opts.now,
  );
}

/** Inserts the backlog copy made by complete's `repeat` (spec §7.2): same
 * title/note/size/is_look as `row`, with no due date. */
function insertRepeatedItem(
  env: Env,
  row: ItemRow,
  opts: { id: string; spawnedFrom: string; actor: string; now: string },
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO items
      (id, title, note, state, is_look, size, spawned_from, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'backlog', ?, ?, ?, ?, ?, ?)`,
  ).bind(
    opts.id,
    row.title,
    row.note,
    row.is_look,
    row.size,
    opts.spawnedFrom,
    opts.actor,
    opts.now,
    opts.now,
  );
}

async function setLook(c: AppContext, mark: boolean): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);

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

/** Records beginning work; for a Look this also (re)starts its clock. */
export async function start(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);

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
  await attachStartedAt(env, [item]);
  return c.json(item);
}

export async function promote(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
  const body = await parseJsonBody<PromoteBody>(c);

  if (row.state !== "backlog") throw invalidTransition("item is not in backlog");

  const cap = user.now_cap;
  const { results: nowRows } = await env.DB.prepare(
    "SELECT * FROM items WHERE state = 'now'",
  ).all<ItemRow>();

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const payload: Record<string, unknown> = {};

  if (nowRows.length >= cap) {
    const swapId = body.swap_out;
    const swapRow = swapId ? nowRows.find((r) => r.id === swapId) : undefined;

    if (swapRow) {
      payload.swap_out = swapId;
      statements.push(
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
        ...forgetInNow(env, user, swapRow.id),
      );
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
  }

  statements.push(
    env.DB.prepare(
      "UPDATE items SET state = 'now', promoted_at = ?, updated_at = ? WHERE id = ?",
    ).bind(now, now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "promoted",
      actor: user.email,
      at: now,
      payload,
    }),
  );
  await env.DB.batch(statements);

  const item = await reload(env, id);
  const { results: nowAfter } = await env.DB.prepare(
    "SELECT * FROM items WHERE state = 'now' ORDER BY promoted_at ASC",
  ).all<ItemRow>();

  return c.json({ item, now: nowAfter.map(mapItem) });
}

export async function demote(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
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
    ...forgetInNow(env, user, id),
  ]);

  return c.json(await reload(env, id));
}

export async function complete(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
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

  const now = new Date().toISOString();
  let repeated: { id: string; schedule: ResurfaceSchedule } | null = null;
  if (repeat) {
    const timeZone = requireTimeZone(repeat.time_zone);
    const date = localDateAfter(Date.parse(now), repeat.after_days, timeZone);
    repeated = { id: newId(), schedule: scheduleFor(date, timeZone) };
  }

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
        // Finished straight from the backlog, it spent no time in Now.
        ...(row.state === "now" && row.promoted_at
          ? {
              minutes_in_now: Math.round((Date.parse(now) - Date.parse(row.promoted_at)) / 60000),
            }
          : {}),
      },
    }),
    ...forgetInNow(env, user, id),
  ];

  spawnInputs.forEach((input, i) => {
    const spawnId = spawnIds[i] as string;
    statements.push(
      insertSpawnedItem(env, input, {
        id: spawnId,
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

  if (repeated) {
    statements.push(
      insertRepeatedItem(env, row, {
        id: repeated.id,
        spawnedFrom: id,
        actor: user.email,
        now,
      }),
      eventInsert(env, {
        id: newId(),
        item_id: repeated.id,
        type: "created",
        actor: user.email,
        at: now,
        payload: { source: "repeat" },
      }),
      eventInsert(env, {
        id: newId(),
        item_id: repeated.id,
        type: "resurface_scheduled",
        actor: user.email,
        at: now,
        payload: { ...repeated.schedule },
      }),
    );
  }

  await env.DB.batch(statements);

  const item = await reload(env, id);
  const response: Record<string, unknown> = { ...item };
  if (spawnIds.length) {
    response.spawned = await Promise.all(spawnIds.map((sid) => reload(env, sid)));
  }
  if (repeated) {
    response.repeated = { ...(await reload(env, repeated.id)), resurface: repeated.schedule };
  }
  return c.json(response);
}

export async function drop(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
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
    ...forgetInNow(env, user, id),
  ]);

  return c.json(await reload(env, id));
}

/** Restores a dropped item to the backlog. */
export async function restore(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);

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
 * items land in backlog. */
export async function split(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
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
