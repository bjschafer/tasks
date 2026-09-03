/**
 * The API contract (spec §7), shared by the Worker and the PWA. This is the
 * only file both halves import; keep it free of runtime dependencies.
 */

export type Role = "member" | "guest";
export type ItemState = "backlog" | "now" | "done" | "dropped";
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
}

export type EventType =
  | "created"
  | "edited"
  | "claimed"
  | "reassigned"
  | "marked_look"
  | "unmarked_look"
  | "promoted"
  | "demoted"
  | "completed"
  | "dropped"
  | "calendar_written"
  | "calendar_deleted"
  | "calendar_error"
  | "promote_rejected";

export interface ItemEvent {
  id: string;
  item_id: string;
  type: EventType;
  actor: string;
  at: string;
  payload: Record<string, unknown>;
}

/** `spawn` and `split` are only ever set server-side (complete / split). */
export type CreateSource = "web" | "shortcut" | "share" | "spawn" | "split";

// ---- request bodies -------------------------------------------------------

export interface CreateItemBody {
  title: string;
  note?: string;
  assignee?: string;
  scope?: Scope;
  due_at?: string | null;
  size?: Size | null;
  is_look?: boolean;
  /** Who is capturing: defaults to 'web'. Service-token callers may say 'shortcut' or 'share'. */
  source?: CreateSource;
}

export interface PatchItemBody {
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
/** A follow-up item created alongside a transition (complete, split). */
export interface SpawnInput {
  title: string;
  size: Size;
  note?: string;
}
export interface CompleteBody {
  found?: string;
  /** One or more follow-ups. A bare object is accepted for backward compat. */
  spawn?: SpawnInput | SpawnInput[];
}
/** Replace one item with several: the original is dropped, the children land in backlog. */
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
}
export interface SplitResponse {
  /** The original, now dropped. */
  item: Item;
  items: Item[];
}
export interface EventsResponse {
  events: ItemEvent[];
}
export interface ReviewNextResponse {
  item: Item | null;
  remaining: number;
}

export interface StatsBucket {
  backlog_age_median_days: number | null;
  cap_hit_rate: number | null;
  demote_reasons: Record<DemoteReason, number>;
  look_conversion_rate: number | null;
  median_minutes_in_now: number | null;
}
export interface StatsResponse extends StatsBucket {
  days: number;
  per_user: Record<string, StatsBucket>;
}

export type ErrorCode =
  | "needs_claim"
  | "needs_size"
  | "needs_reason"
  | "needs_found"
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
