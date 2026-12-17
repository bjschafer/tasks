/**
 * The API contract (spec §7), shared by the Worker and the PWA. This is the
 * only file both halves import; keep it free of runtime dependencies.
 */

export type Role = "member" | "guest";
export type ItemState = "backlog" | "now" | "done" | "dropped";
export type ItemIntent = "task" | "idea";
export type Scope = "household" | "all";
export type Size = "15m" | "1h" | "half_day" | "multi_day";
export const SIZES: readonly Size[] = ["15m", "1h", "half_day", "multi_day"];

export type DemoteReason = "blocked" | "not_today" | "wrong_size" | "swapped" | "reassigned";
export const DEMOTE_REASONS: readonly DemoteReason[] = [
  "blocked",
  "not_today",
  "wrong_size",
  "swapped",
  "reassigned",
];

/** The `assignee` column: a user email or the literal 'anyone'. */
export const ANYONE = "anyone";

export interface User {
  email: string;
  name: string;
  role: Role;
  now_cap: number;
  prefs: Record<string, unknown>;
}

export interface Me extends User {
  now_count: number;
}

/** What one user is allowed to know about the others (GET /users). */
export interface UserSummary {
  email: string;
  name: string;
  role: Role;
}
export interface UsersResponse {
  users: UserSummary[];
}

export interface Item {
  id: string;
  title: string;
  note: string;
  state: ItemState;
  /** Older responses without an intent describe ordinary tasks. */
  intent?: ItemIntent;
  assignee: string;
  scope: Scope;
  is_look: boolean;
  size: Size | null;
  due_at: string | null;
  calendar_uid: string | null;
  found: string | null;
  /**
   * Why a dropped item was dropped, read from its `dropped` event rather than
   * stored on the row (spec §12). Only populated where it is shown: the done
   * view and the item detail.
   */
  drop_reason?: string | null;
  spawned_from: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  promoted_at: string | null;
  completed_at: string | null;
  /**
   * The active backlog resurfacing choice, derived from the complete event
   * stream. Omitted on list responses that do not need it.
   */
  resurface?: ResurfaceSchedule | null;
  /**
   * Derived from item_events, attached only on `view=now` and `/review/next`
   * (spec §7.2). `touched_at` is the latest event; `stale` is true when that
   * is more than `prefs.now_stale_days` days ago (R11); `started_at` is the
   * latest `started` event since promotion, or null.
   */
  touched_at?: string;
  stale?: boolean;
  started_at?: string | null;
}

export type EventType =
  | "created"
  | "intent_changed"
  | "edited"
  | "claimed"
  | "reassigned"
  | "marked_look"
  | "unmarked_look"
  | "promoted"
  | "demoted"
  | "completed"
  | "dropped"
  | "restored"
  | "split"
  | "calendar_written"
  | "calendar_deleted"
  | "calendar_error"
  | "promote_rejected"
  | "reviewed"
  | "started"
  | "resurface_scheduled"
  | "resurface_canceled";

export interface ResurfaceSchedule {
  /** Calendar day chosen by the user, interpreted in `time_zone`. */
  date: string;
  /** IANA time zone used to turn the day into an instant. */
  time_zone: string;
  /** First instant of `date` in `time_zone`, as ISO 8601 UTC. */
  resurface_at: string;
}

export interface ItemEvent {
  id: string;
  item_id: string;
  type: EventType;
  actor: string;
  at: string;
  payload: Record<string, unknown>;
}

/** `spawn`, `split` and `repeat` are only ever set server-side (complete / split). */
export type CreateSource = "web" | "shortcut" | "share" | "spawn" | "split" | "repeat";

// ---- request bodies -------------------------------------------------------

export interface CreateItemBody {
  title: string;
  intent?: ItemIntent;
  note?: string;
  assignee?: string;
  scope?: Scope;
  due_at?: string | null;
  size?: Size | null;
  is_look?: boolean;
  /** Opt the new item onto the shared calendar (R9). Needs due_at, else needs_due. */
  calendar?: boolean;
  /** Who is capturing: defaults to 'web'. Service-token callers may say 'shortcut' or 'share'. */
  source?: CreateSource;
}

export interface PatchItemBody {
  intent?: ItemIntent;
  title?: string;
  note?: string;
  scope?: Scope;
  due_at?: string | null;
  size?: Size | null;
}

export interface PatchMeBody {
  prefs?: Record<string, unknown>;
  now_cap?: number;
}

export interface ReassignBody {
  to: string;
}
export interface PromoteBody {
  swap_out?: string;
}
export interface DemoteBody {
  reason: DemoteReason;
}
export interface ScheduleResurfaceBody {
  /** YYYY-MM-DD local calendar date. */
  date: string;
  /** IANA time zone, e.g. America/Chicago. */
  time_zone: string;
}
/** A follow-up item created alongside a transition (complete, split). */
export interface SpawnInput {
  title: string;
  size: Size;
  note?: string;
}
/** Complete-and-repeat: a copy of the item lands in the backlog, due in `after_days`. */
export interface RepeatInput {
  /** 1..365 */
  after_days: number;
}
export interface CompleteBody {
  found?: string;
  /** One or more follow-ups. A bare object is accepted for backward compat. */
  spawn?: SpawnInput | SpawnInput[];
  repeat?: RepeatInput;
}
/** Split additional work off an item. The original stays active; new items land in backlog. */
export interface SplitBody {
  items: SpawnInput[];
}

// ---- AI drafting (Workers AI) ---------------------------------------------
// The model only proposes; nothing here writes to D1. Drafted items are
// created through complete/split/POST /items after the user confirms them.

export type DraftPurpose = "look_followups" | "split";
export interface DraftItemsBody {
  purpose: DraftPurpose;
  /** The free text to turn into items: a look's `found` note, or a captured blob. */
  text: string;
  /** Optional context for the model, e.g. the look's title. */
  context?: { title?: string; note?: string };
}
export interface DraftedItem {
  title: string;
  note: string;
  size: Size | null;
}
export interface DraftItemsResponse {
  items: DraftedItem[];
  model: string;
}
export interface DropBody {
  reason?: string;
}

// ---- responses ------------------------------------------------------------

export type ItemsView = "now" | "backlog" | "looks" | "done";

export interface ItemsResponse {
  items: Item[];
}
export interface ItemDetailResponse extends Item {
  events: ItemEvent[];
}
export interface PromoteResponse {
  item: Item;
  now: Item[];
}
export interface CompleteResponse extends Item {
  /** Present only when at least one follow-up was created. */
  spawned?: Item[];
  /** Present only when `repeat` was given: the new backlog copy. */
  repeated?: Item;
}
export interface SplitResponse {
  /** The original, still active and otherwise unchanged. */
  item: Item;
  items: Item[];
}
export interface EventsResponse {
  events: ItemEvent[];
}

export interface AttentionResponse {
  as_of: string;
  due: { id: string; title: string; due_at: string }[];
  returning: { id: string; title: string; resurface_at: string }[];
}

export type ReviewMode = "aging" | "recent";
/**
 * The next item that needs a decision in the requested queue. `mode` makes
 * the count's meaning explicit so aging and recent totals are never mixed.
 */
export interface ReviewNextResponse {
  mode: ReviewMode;
  item: Item | null;
  remaining: number;
}

/** Plain counts over the stats window; every one is an event type tally. */
export interface StatsCounts {
  completed: number;
  dropped: number;
  promoted: number;
  demoted: number;
  reviewed: number;
  looks_completed: number;
}

export interface StatsBucket {
  backlog_age_median_days: number | null;
  cap_hit_rate: number | null;
  demote_reasons: Record<DemoteReason, number>;
  look_conversion_rate: number | null;
  median_minutes_in_now: number | null;
  counts: StatsCounts;
}
export interface StatsResponse extends StatsBucket {
  days: number;
  per_user: Record<string, StatsBucket>;
}

// ---- notifications (spec §14) ---------------------------------------------
// Derived from item_events, never stored. The only persisted state is the
// reader's high-water mark, `prefs.notifications_seen_at`.

/** Why an event concerns you (spec §14.1). */
export type NotificationReason = "assigned" | "finished";

/** Enough of the item to render a row without a second request. */
export type NotificationItem = Pick<Item, "id" | "title" | "state" | "is_look">;

export interface Notification {
  /** The event that caused it; its `id` is also the notification's identity. */
  event: ItemEvent;
  item: NotificationItem;
  reason: NotificationReason;
  /** False once the event is at or before the reader's `seen_at`. */
  unread: boolean;
}

export interface NotificationsResponse {
  notifications: Notification[];
  /** Every unread event in the window, not just this page. */
  unread: number;
  seen_at: string | null;
}

export interface SeenBody {
  /** ISO 8601; defaults to now. The stored mark never moves backwards. */
  at?: string;
}
export interface SeenResponse {
  seen_at: string;
}

/** The prefs key holding the read high-water mark. */
export const SEEN_AT_PREF = "notifications_seen_at";

// ---- prefs keys -----------------------------------------------------------
// Per-user settings live in `users.prefs` (spec §12: no new columns). The
// Worker reads the ones that drive a rule or the digest; the rest are the
// frontend's.

/** Days a Now item may go untouched before it is stale (R11). Integer 1..30. */
export const NOW_STALE_DAYS_PREF = "now_stale_days";
export const DEFAULT_NOW_STALE_DAYS = 3;
/** Item id pinned at the top of Now as the one thing being done. Frontend only. */
export const FOCUS_ITEM_PREF = "focus_item";
/** Local hour (0..23) to send the daily digest; absent or null means off (spec §15). */
export const DIGEST_HOUR_PREF = "digest_hour";
/** IANA time zone the digest hour is in, e.g. "America/Chicago". */
export const DIGEST_TZ_PREF = "digest_tz";

/** What the daily digest would say right now (GET /digest, spec §15). */
export interface DigestResponse {
  /** Null when there is nothing to say: Now is empty and nothing needs review. */
  body: string | null;
}

// ---- web push (spec §14.4) ------------------------------------------------

export interface PushKeyResponse {
  /** VAPID public key, base64url, for PushManager.subscribe(). Null when push is off. */
  key: string | null;
}

export interface PushSubscribeBody {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export interface PushUnsubscribeBody {
  endpoint: string;
}

/** What the service worker receives in an encrypted push payload. */
export interface PushPayload {
  title: string;
  body: string;
  /** In-app path to open on click, e.g. /items/<id>. */
  url: string;
  /** The item id, so a later push about the same item replaces this one. */
  tag: string;
}

export type ErrorCode =
  | "needs_claim"
  | "needs_size"
  | "needs_reason"
  | "needs_found"
  | "needs_due"
  | "now_full"
  | "invalid_transition"
  | "forbidden_scope"
  | "not_found"
  | "calendar_failed"
  | "ai_failed"
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "internal";

export interface ApiError {
  error: ErrorCode;
  message: string;
  /** Present on now_full so the client can offer a swap without another call. */
  now?: Item[];
  /** Present on calendar_failed: the item write succeeded, only the calendar did not. */
  item?: Item;
}
