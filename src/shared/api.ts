/**
 * The API contract (spec §7), shared by the Worker and the PWA. This is the
 * only file both halves import; keep it free of runtime dependencies.
 */

export type ItemState = "backlog" | "now" | "done" | "dropped";
export type Size = "15m" | "1h" | "half_day" | "multi_day";
export const SIZES: readonly Size[] = ["15m", "1h", "half_day", "multi_day"];

export type DemoteReason = "blocked" | "not_today" | "wrong_size" | "swapped";
export const DEMOTE_REASONS: readonly DemoteReason[] = [
  "blocked",
  "not_today",
  "wrong_size",
  "swapped",
];

export interface User {
  email: string;
  now_cap: number;
  prefs: Record<string, unknown>;
}

export interface Me extends User {
  now_count: number;
}

export interface Item {
  id: string;
  title: string;
  note: string;
  state: ItemState;
  is_look: boolean;
  size: Size | null;
  due_at: string | null;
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
   * The active bring-back choice, derived from the complete event stream.
   * Attached on `view=backlog`, search, `/attention` returns and the detail.
   */
  resurface?: ResurfaceSchedule | null;
  /** The latest `started` event since promotion, or null. Attached on `view=now`. */
  started_at?: string | null;
}

/**
 * `claimed`, `reassigned` and `calendar_*` are no longer written; they remain
 * in the history of items from when the list was shared and had a calendar.
 * `intent_changed` and `reviewed` likewise remain from when ideas were kept
 * apart from tasks and untouched items came back for a check-in.
 */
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
export type CreateSource = "web" | "shortcut" | "share" | "hermes" | "spawn" | "split" | "repeat";

// ---- request bodies -------------------------------------------------------

export interface CreateItemBody {
  title: string;
  note?: string;
  due_at?: string | null;
  size?: Size | null;
  is_look?: boolean;
  /** Who is capturing: defaults to 'web'. Service-token callers may say 'shortcut' or 'share'. */
  source?: CreateSource;
}

export interface PatchItemBody {
  title?: string;
  note?: string;
  due_at?: string | null;
  size?: Size | null;
}

export interface PatchMeBody {
  /** Merged into the stored prefs key by key; null removes a key. */
  prefs?: Record<string, unknown>;
  now_cap?: number;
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
  size?: Size | null;
  note?: string;
}
/** Complete-and-repeat: a copy waits in the backlog and comes back in `after_days`. */
export interface RepeatInput {
  /** 1..365, counted in local calendar days. */
  after_days: number;
  /** IANA time zone those days are counted in. */
  time_zone: string;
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

// ---- Workers AI -----------------------------------------------------------
export type PickTaste = "quick" | "make" | "tinker" | "easy" | "challenge" | "mindless" | "fun";
export type PickSteer = "easier" | "fun" | "different";

export interface SituationBody {
  situation: string;
  taste?: PickTaste;
  steer?: PickSteer;
  /** Picks to contrast against when steering. */
  from?: string[];
}
export interface SituationResponse {
  ids: string[];
}

export interface InterestsBody {
  ids: string[];
}
export interface InterestsResponse {
  /** Only picks with an interesting angle, keyed by item id. */
  bits: Record<string, string>;
}

export const BARRIERS = ["big", "boring", "mistake", "energy", "stuck", "unsure"] as const;
export type Barrier = (typeof BARRIERS)[number];
export interface ApproachBody {
  item_id: string;
  barrier: Barrier;
  avoid?: string[];
}
export interface ApproachResponse {
  suggestion: string;
}

export interface FirstStepBody {
  item_id: string;
  /** Steps already seen. Sending it, even empty, asks for a different one. */
  avoid?: string[];
}
export interface FirstStepResponse {
  /** Null when the title already says where to start. */
  step: string | null;
}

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
  /** Items whose bring-back day has arrived, each with its `resurface`. */
  returning: Item[];
}

/** Plain counts over the stats window; every one is an event type tally. */
export interface StatsCounts {
  completed: number;
  dropped: number;
  promoted: number;
  demoted: number;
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
}

// ---- prefs keys -----------------------------------------------------------
// Settings live in `users.prefs` (spec §12: no new columns). The
// Worker reads the ones that drive a rule or the digest; the rest are the
// frontend's.

/** Item id pinned at the top of Now as the one thing being done. */
export const FOCUS_ITEM_PREF = "focus_item";
/** Suggested first steps for items in Now, by item id. */
export const FIRST_STEPS_PREF = "first_steps";
/** Where the owner left off, while the item remains in Now. */
export const RESUME_NOTES_PREF = "resume_notes";
/** Local hour (0..23) to send the daily digest; absent or null means off (spec §15). */
export const DIGEST_HOUR_PREF = "digest_hour";
/** IANA time zone the digest hour is in, e.g. "America/Chicago". */
export const DIGEST_TZ_PREF = "digest_tz";

/** What the daily digest would say right now (GET /digest, spec §15). */
export interface DigestResponse {
  /** Null when there is nothing to say: nothing due, nothing back, and Now is empty. */
  body: string | null;
}

// ---- web push (spec §14) --------------------------------------------------
// Push carries only the daily digest.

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
  /** In-app path to open on click. */
  url: string;
  /** A later push with the same tag replaces this one. */
  tag: string;
}

export type ErrorCode =
  | "needs_reason"
  | "needs_found"
  | "now_full"
  | "invalid_transition"
  | "not_found"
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
}
