import type { Item } from "../shared/api";
import { eventInsert } from "./db";
import { newId } from "./ids";

interface CalendarConfig {
  user: string;
  password: string;
  baseUrl: string;
}

interface CalendarResult {
  ok: boolean;
  message?: string;
}

function config(env: Env): CalendarConfig | null {
  if (!env.FASTMAIL_USER || !env.FASTMAIL_APP_PASSWORD || !env.FASTMAIL_CALENDAR_URL) return null;
  return {
    user: env.FASTMAIL_USER,
    password: env.FASTMAIL_APP_PASSWORD,
    baseUrl: env.FASTMAIL_CALENDAR_URL,
  };
}

// Fastmail's settings page hands out the collection URL with a doubled slash
// after the host and no trailing slash; the server answers 405 to a PUT under
// that form, so normalise it rather than making the operator retype it.
function eventUrl(baseUrl: string, uid: string): string {
  const url = new URL(baseUrl);
  url.pathname = url.pathname.replace(/\/{2,}/g, "/").replace(/\/?$/, "/");
  return new URL(`${uid}.ics`, url).toString();
}

function authHeader(cfg: CalendarConfig): string {
  return `Basic ${btoa(`${cfg.user}:${cfg.password}`)}`;
}

// RFC 5545 §3.3.11 text escaping.
function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

// RFC 5545 §3.1 line folding: continuation lines are prefixed with a space,
// each physical line at most 75 octets.
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let limit = 75;
  for (const ch of line) {
    const candidate = current + ch;
    if (encoder.encode(candidate).length > limit) {
      out.push(current);
      current = ch;
      limit = 74; // continuation lines lose one octet to the leading space
    } else {
      current = candidate;
    }
  }
  out.push(current);
  return out.join("\r\n ");
}

function icsUtc(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function nextDayCompact(dateStr: string): string {
  // Caller already validated dateStr against /^\d{4}-\d{2}-\d{2}$/.
  const [y, m, d] = dateStr.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10).replace(/-/g, "");
}

function buildIcs(env: Env, item: Item): string {
  const dueAt = item.due_at;
  if (!dueAt) throw new Error("buildIcs requires due_at");

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//tasks.cmdcentral.net//v1//EN",
    "BEGIN:VEVENT",
    `UID:${item.id}`,
    `DTSTAMP:${icsUtc(new Date())}`,
    `SUMMARY:${escapeText(item.title)}`,
    `DESCRIPTION:${escapeText(`${item.note}\n\n${env.APP_URL}/items/${item.id}`)}`,
  ];

  if (/^\d{4}-\d{2}-\d{2}$/.test(dueAt)) {
    lines.push(`DTSTART;VALUE=DATE:${dueAt.replace(/-/g, "")}`);
    lines.push(`DTEND;VALUE=DATE:${nextDayCompact(dueAt)}`);
  } else {
    const start = new Date(dueAt);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    lines.push(`DTSTART:${icsUtc(start)}`);
    lines.push(`DTEND:${icsUtc(end)}`);
  }

  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

async function putEvent(env: Env, item: Item): Promise<CalendarResult> {
  const cfg = config(env);
  if (!cfg) return { ok: false, message: "calendar not configured" };
  try {
    const res = await fetch(eventUrl(cfg.baseUrl, item.id), {
      method: "PUT",
      headers: {
        Authorization: authHeader(cfg),
        "Content-Type": "text/calendar; charset=utf-8",
      },
      body: buildIcs(env, item),
    });
    if (res.ok) return { ok: true };
    return { ok: false, message: `calendar PUT failed: ${res.status}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "calendar request failed" };
  }
}

async function deleteEvent(env: Env, item: Item): Promise<CalendarResult> {
  const cfg = config(env);
  if (!cfg) return { ok: false, message: "calendar not configured" };
  const uid = item.calendar_uid ?? item.id;
  try {
    const res = await fetch(eventUrl(cfg.baseUrl, uid), {
      method: "DELETE",
      headers: { Authorization: authHeader(cfg) },
    });
    // A 412 or 404 on DELETE means there was nothing to delete; still success.
    if (res.ok || res.status === 412 || res.status === 404) return { ok: true };
    return { ok: false, message: `calendar DELETE failed: ${res.status}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "calendar request failed" };
  }
}

export interface CalendarWriteResult {
  item: Item;
  failed: boolean;
  message?: string;
}

/** Calendar write-through (spec §8), called synchronously after the D1
 * write. On success, records calendar_written/calendar_deleted and updates
 * calendar_uid; on failure, records calendar_error and leaves calendar_uid
 * untouched (cleared for a delete, left NULL for a failed put). */
export async function writeThroughCalendar(
  env: Env,
  item: Item,
  actor: string,
  action: "put" | "delete",
): Promise<CalendarWriteResult> {
  const result = action === "put" ? await putEvent(env, item) : await deleteEvent(env, item);
  const at = new Date().toISOString();

  if (result.ok) {
    const uid = action === "put" ? item.id : null;
    await env.DB.batch([
      env.DB.prepare("UPDATE items SET calendar_uid = ? WHERE id = ?").bind(uid, item.id),
      eventInsert(env, {
        id: newId(),
        item_id: item.id,
        type: action === "put" ? "calendar_written" : "calendar_deleted",
        actor,
        at,
        payload: { uid: action === "put" ? item.id : (item.calendar_uid ?? item.id) },
      }),
    ]);
    return { item: { ...item, calendar_uid: uid }, failed: false };
  }

  await eventInsert(env, {
    id: newId(),
    item_id: item.id,
    type: "calendar_error",
    actor,
    at,
    payload: { message: result.message },
  }).run();
  return { item, failed: true, message: result.message };
}

/** Exposed for tests only. */
export const eventUrlForTest = eventUrl;
