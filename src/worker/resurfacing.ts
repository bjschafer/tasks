import type { Item, ResurfaceSchedule, ScheduleResurfaceBody } from "../shared/api";
import {
  type AppContext,
  type ItemRow,
  eventInsert,
  requireItemRow,
  mapItem,
  parseJsonBody,
  requiredParam,
} from "./db";
import { badRequest, invalidTransition } from "./errors";
import { newId } from "./ids";
import { isValidTimeZone } from "./users";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const RESURFACE_DECISIONS = [
  "resurface_scheduled",
  "resurface_canceled",
  "reviewed",
  "promoted",
  "split",
  "completed",
  "dropped",
  "restored",
] as const;

interface ScheduleRow {
  item_id: string;
  payload: string;
}

function parseSchedule(payload: string): ResurfaceSchedule | null {
  try {
    const value = JSON.parse(payload) as Record<string, unknown>;
    if (
      typeof value.date !== "string" ||
      typeof value.time_zone !== "string" ||
      typeof value.resurface_at !== "string" ||
      !DATE_PATTERN.test(value.date) ||
      Number.isNaN(Date.parse(value.resurface_at))
    ) {
      return null;
    }
    return {
      date: value.date,
      time_zone: value.time_zone,
      resurface_at: value.resurface_at,
    };
  } catch {
    return null;
  }
}

function localDateKey(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    calendar: "iso8601",
    numberingSystem: "latn",
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(at));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return get("year") * 10_000 + get("month") * 100 + get("day");
}

export function requireTimeZone(value: unknown): string {
  const timeZone = typeof value === "string" ? value.trim() : "";
  if (!timeZone || !isValidTimeZone(timeZone)) {
    throw badRequest("time_zone must be a valid IANA time zone");
  }
  return timeZone;
}

/** The local calendar day `days` after the one containing `at`, as YYYY-MM-DD. */
export function localDateAfter(at: number, days: number, timeZone: string): string {
  const key = localDateKey(at, timeZone);
  const date = Date.UTC(
    Math.floor(key / 10_000),
    (Math.floor(key / 100) % 100) - 1,
    (key % 100) + days,
  );
  return new Date(date).toISOString().slice(0, 10);
}

/**
 * The first instant belonging to a local calendar day. Searching by the
 * rendered date handles offset changes and rare zones whose day starts at a
 * time other than 00:00 without assuming a fixed UTC offset.
 */
export function startOfLocalDate(date: string, timeZone: string): string {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw badRequest("date must be YYYY-MM-DD");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const nominal = Date.UTC(year, month - 1, day);
  const normalized = new Date(nominal);
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() !== month - 1 ||
    normalized.getUTCDate() !== day
  ) {
    throw badRequest("date must be a real calendar day");
  }

  const target = year * 10_000 + month * 100 + day;
  let low = nominal - 36 * 60 * 60 * 1000;
  let high = nominal + 36 * 60 * 60 * 1000;
  if (localDateKey(low, timeZone) >= target || localDateKey(high, timeZone) < target) {
    throw badRequest("date is outside the supported time-zone range");
  }
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (localDateKey(mid, timeZone) >= target) high = mid;
    else low = mid;
  }
  if (localDateKey(high, timeZone) !== target) {
    throw badRequest("date does not exist in that time zone");
  }
  return new Date(high).toISOString();
}

export function scheduleFor(date: string, timeZone: string): ResurfaceSchedule {
  return { date, time_zone: timeZone, resurface_at: startOfLocalDate(date, timeZone) };
}

const latestScheduleSql = (where: string) => `
  SELECT scheduled.item_id, scheduled.payload
  FROM item_events scheduled
  JOIN items ON items.id = scheduled.item_id
  WHERE scheduled.type = 'resurface_scheduled'
    AND ${where}
    AND scheduled.rowid = (
      SELECT MAX(decision.rowid)
      FROM item_events decision
      WHERE decision.item_id = scheduled.item_id
        AND decision.type IN (${RESURFACE_DECISIONS.map(() => "?").join(", ")})
    )`;

function bindDecisionTypes(params: unknown[]): unknown[] {
  return [...params, ...RESURFACE_DECISIONS];
}

/** Active schedule for detail and mutation responses. Reads all history. */
export async function activeResurfaceForItem(
  env: Env,
  itemId: string,
): Promise<ResurfaceSchedule | null> {
  const row = await env.DB.prepare(latestScheduleSql("scheduled.item_id = ?"))
    .bind(...bindDecisionTypes([itemId]))
    .first<ScheduleRow>();
  return row ? parseSchedule(row.payload) : null;
}

/** Active schedules on backlog items, keyed by item id. */
export async function activeResurfacesForBacklog(
  env: Env,
): Promise<Map<string, ResurfaceSchedule>> {
  const { results } = await env.DB.prepare(latestScheduleSql("items.state = 'backlog'"))
    .bind(...bindDecisionTypes([]))
    .all<ScheduleRow>();
  const schedules = new Map<string, ResurfaceSchedule>();
  for (const row of results) {
    const schedule = parseSchedule(row.payload);
    if (schedule) schedules.set(row.item_id, schedule);
  }
  return schedules;
}

export async function attachActiveResurface(env: Env, item: Item): Promise<void> {
  item.resurface = await activeResurfaceForItem(env, item.id);
}

export async function scheduleResurface(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
  if (row.state !== "backlog") throw invalidTransition("only backlog items can be scheduled");

  const body = await parseJsonBody<ScheduleResurfaceBody>(c);
  if (typeof body.date !== "string") throw badRequest("date is required");
  const schedule = scheduleFor(body.date.trim(), requireTimeZone(body.time_zone));
  const now = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare("UPDATE items SET updated_at = ? WHERE id = ?").bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "resurface_scheduled",
      actor: user.email,
      at: now,
      payload: { ...schedule },
    }),
  ]);

  const item = mapItem({ ...row, updated_at: now } as ItemRow);
  item.resurface = schedule;
  return c.json(item);
}

export async function cancelResurface(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const id = requiredParam(c, "id");
  const row = await requireItemRow(env, id);
  if (row.state !== "backlog") throw invalidTransition("only backlog items can be scheduled");

  const current = await activeResurfaceForItem(env, id);
  if (!current) return c.json({ ...mapItem(row), resurface: null });

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE items SET updated_at = ? WHERE id = ?").bind(now, id),
    eventInsert(env, {
      id: newId(),
      item_id: id,
      type: "resurface_canceled",
      actor: user.email,
      at: now,
      payload: { date: current.date },
    }),
  ]);
  return c.json({ ...mapItem({ ...row, updated_at: now } as ItemRow), resurface: null });
}
