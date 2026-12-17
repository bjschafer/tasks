/**
 * Human-readable labels for the enums in src/shared/api.ts, plus small
 * date/time helpers. Kept dependency-free (no date library).
 */
import type { DemoteReason, ErrorCode, ItemEvent, Notification, Size } from "../shared/api";

const SIZE_LABELS: Record<Size, string> = {
  "15m": "15 minutes",
  "1h": "1 hour",
  half_day: "Half day",
  multi_day: "Multiple days",
};

export function sizeLabel(size: Size | null): string {
  if (size === null) return "No size";
  return SIZE_LABELS[size];
}

const REASON_LABELS: Record<DemoteReason, string> = {
  blocked: "Blocked",
  not_today: "Not today",
  wrong_size: "Wrong size",
  swapped: "Swapped out",
  reassigned: "Reassigned",
};

export function reasonLabel(reason: DemoteReason): string {
  return REASON_LABELS[reason];
}

const TIME_UNITS: [number, string][] = [
  [60, "second"],
  [60, "minute"],
  [24, "hour"],
  [7, "day"],
  [4.345, "week"],
  [12, "month"],
  [Number.POSITIVE_INFINITY, "year"],
];

/** Shared by relativeTime and timeSince: how many of which unit an absolute second count is. */
function durationParts(absSec: number): { rounded: number; unit: string } {
  let value = absSec;
  let unit = "second";
  for (const [size, name] of TIME_UNITS) {
    if (value < size) {
      unit = name;
      break;
    }
    value = Math.floor(value / size);
    unit = name;
  }
  return { rounded: Math.max(1, Math.floor(value)), unit };
}

/** Coarse relative time ("3 minutes ago", "5 days ago"). Good enough for a task list. */
export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const diffSec = Math.round((Date.now() - then) / 1000);
  const future = diffSec < 0;
  const { rounded, unit } = durationParts(Math.abs(diffSec));
  const plural = rounded === 1 ? unit : `${unit}s`;
  return future ? `in ${rounded} ${plural}` : `${rounded} ${plural} ago`;
}

/**
 * Bare duration, no "ago": "under a minute", "12 minutes", "5 hours", "3 days",
 * "2 weeks". Same unit ladder as relativeTime, for sentences that supply
 * their own frame ("In Now for 3 days").
 */
export function timeSince(iso: string, now = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const diffSec = Math.round((now - then) / 1000);
  if (diffSec < 60) return "under a minute";
  const { rounded, unit } = durationParts(diffSec);
  const plural = rounded === 1 ? unit : `${unit}s`;
  return `${rounded} ${plural}`;
}

/** "m:ss" countdown, clamped at 0:00. For the look timer. */
export function countdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function roundedNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * A minute count as a person reads it: "45 minutes", "2.5 hours", "3 days".
 * Used by Patterns, which gets everything in minutes from the API.
 */
export function minutesLabel(minutes: number | null): string {
  if (minutes === null) return "no data";
  if (minutes < 60) {
    const m = Math.round(minutes);
    return `${m} ${m === 1 ? "minute" : "minutes"}`;
  }
  if (minutes < 60 * 24) {
    const hours = Math.round((minutes / 60) * 2) / 2;
    return `${roundedNumber(hours)} ${hours === 1 ? "hour" : "hours"}`;
  }
  const days = Math.round((minutes / (60 * 24)) * 2) / 2;
  return `${roundedNumber(days)} ${days === 1 ? "day" : "days"}`;
}

/**
 * Due dates as a person reads them: the near ones by name, the rest by date.
 * `due_at` is either a plain YYYY-MM-DD (all day) or a full timestamp, so both
 * are compared on local calendar days.
 */
export function dueLabel(dueAt: string): { text: string; overdue: boolean; soon: boolean } {
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.exec(dueAt);
  const due = dayOnly ? new Date(`${dueAt}T00:00:00`) : new Date(dueAt);
  if (Number.isNaN(due.getTime())) return { text: `Due ${dueAt}`, overdue: false, soon: false };

  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(due) - startOfDay(new Date())) / 86_400_000);
  const time = dayOnly
    ? ""
    : ` ${due.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;

  let text: string;
  if (days === 0) text = `Due today${time}`;
  else if (days === 1) text = `Due tomorrow${time}`;
  else if (days === -1) text = "Due yesterday";
  else if (days < 0) text = `${Math.abs(days)} days overdue`;
  else if (days <= 6) {
    text = `Due ${due.toLocaleDateString(undefined, { weekday: "long" })}${time}`;
  } else {
    text = `Due ${due.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  }
  return { text, overdue: days < 0, soon: days >= 0 && days <= 1 };
}

export function ageDays(iso: string): number {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 0;
  return Math.max(0, Math.floor((Date.now() - then) / 86_400_000));
}

const ERROR_MESSAGES: Record<ErrorCode, string> = {
  needs_claim: "This item needs a person before it can go to Now.",
  needs_size: "This item needs a size before it can go to Now.",
  needs_reason: "Pick a reason to continue.",
  needs_found: "Say what you found before completing a look.",
  needs_due: "Give this item a date before putting it on the calendar.",
  now_full: "Now is full.",
  invalid_transition: "That action is not allowed for this item right now.",
  forbidden_scope: "You do not have access to that item.",
  not_found: "That item could not be found.",
  calendar_failed: "Saved, but the calendar update failed.",
  ai_failed: "Could not get suggestions right now.",
  bad_request: "That request was not valid.",
  unauthorized: "You are not signed in.",
  forbidden: "You do not have permission to do that.",
  internal: "Something went wrong.",
};

/** Prefer the server's message (it is usually specific, e.g. "Now is full (5/5)."); fall back to a friendly label. */
export function describeError(code: ErrorCode, message: string): string {
  if (message && message.trim().length > 0) return message;
  return ERROR_MESSAGES[code];
}

function payloadString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === "string" ? value : undefined;
}

/** One-line summary of an event's payload for the item detail timeline. */
export function describeEvent(evt: ItemEvent): string {
  const p = evt.payload;
  switch (evt.type) {
    case "created": {
      const source = payloadString(p, "source") ?? "web";
      if (source === "split") return "Created by splitting another item";
      if (source === "repeat") return "Created by repeating a finished item";
      if (p.intent === "idea") return `Saved as an idea via ${source}`;
      return `Created via ${source}`;
    }
    case "intent_changed":
      return p.intent === "idea" ? "Kept as an idea" : "Made a task";
    case "edited": {
      const changed = p.changed;
      return `Edited: ${Array.isArray(changed) ? changed.join(", ") : "fields changed"}`;
    }
    case "claimed":
      return `Claimed from ${payloadString(p, "from") ?? "anyone"}`;
    case "reassigned":
      return `Reassigned from ${payloadString(p, "from") ?? "?"} to ${payloadString(p, "to") ?? "?"}`;
    case "marked_look":
      return "Marked as a look";
    case "unmarked_look":
      return "Unmarked as a look";
    case "promoted": {
      const swapOut = payloadString(p, "swap_out");
      return swapOut ? "Added to Now (put another item aside)" : "Added to Now";
    }
    case "demoted": {
      const reason = payloadString(p, "reason");
      const known = REASON_LABELS as Record<string, string | undefined>;
      return `Put aside: ${(reason && known[reason]) || reason || "no reason given"}`;
    }
    case "completed": {
      const spawned = p.spawned;
      const count =
        typeof spawned === "string" && spawned ? 1 : Array.isArray(spawned) ? spawned.length : 0;
      if (count === 0) return "Completed";
      return `Completed, with ${count === 1 ? "a follow-up" : `${count} follow-ups`}`;
    }
    case "dropped": {
      const reason = payloadString(p, "reason");
      // Older splits were represented as drops. Keep their history readable.
      if (reason === "split" && Array.isArray(p.into)) {
        return `Split into ${p.into.length} items`;
      }
      return reason ? `Dropped: ${reason}` : "Dropped";
    }
    case "split":
      return Array.isArray(p.into)
        ? `Split off ${p.into.length} item${p.into.length === 1 ? "" : "s"}`
        : "Split off additional work";
    case "restored":
      return "Restored to the backlog";
    case "calendar_written":
      return "Calendar event written";
    case "calendar_deleted":
      return "Calendar event removed";
    case "calendar_error":
      return `Calendar error: ${payloadString(p, "message") ?? "unknown"}`;
    case "promote_rejected":
      return "Could not add to Now: Now was full";
    case "reviewed":
      return payloadString(p, "state") === "now"
        ? "Reviewed: kept in Now"
        : "Reviewed: kept for later";
    case "started":
      return "Started the clock";
    case "resurface_scheduled":
      return `Set to come back on ${payloadString(p, "date") ?? "a later date"}`;
    case "resurface_canceled":
      return "Canceled its bring-back date";
    default:
      return evt.type;
  }
}

/**
 * Plain-language row for the inbox (spec §14.5): who did what to your item.
 * `reason` picks the verb family, the event's own type only breaks the tie
 * within it (completed vs. dropped both mean "finished").
 *
 * Returned in two parts rather than one string: an item title reads as part
 * of the sentence otherwise ("Jackie finished Book the dentist"), so the
 * screen sets it apart.
 */
export function notificationParts(
  n: Notification,
  personName: (email: string) => string,
): { lead: string; title: string } {
  const actor = personName(n.event.actor);
  const verb =
    n.reason === "assigned" ? "assigned you" : n.event.type === "dropped" ? "dropped" : "finished";
  return { lead: `${actor} ${verb}`, title: n.item.title };
}
