/**
 * Thin fetch wrapper over the API (spec §7). Every call is credentialed
 * (Cloudflare Access cookie) and JSON in/out. Non-2xx responses throw
 * ApiRequestError carrying the parsed ApiError body so callers can read
 * `now` (now_full) or `item` (calendar_failed) without a second request.
 */
import type {
  ApiError,
  AttentionResponse,
  CompleteBody,
  CompleteResponse,
  CreateItemBody,
  DemoteBody,
  DigestResponse,
  DraftItemsBody,
  DraftItemsResponse,
  DropBody,
  EventsResponse,
  Item,
  ItemDetailResponse,
  ItemsResponse,
  ItemsView,
  Me,
  NotificationsResponse,
  PatchItemBody,
  PatchMeBody,
  PromoteBody,
  PromoteResponse,
  PushKeyResponse,
  PushSubscribeBody,
  PushUnsubscribeBody,
  ReassignBody,
  ReviewNextResponse,
  ReviewMode,
  ScheduleResurfaceBody,
  SeenBody,
  SeenResponse,
  SplitBody,
  SplitResponse,
  StatsResponse,
  UsersResponse,
} from "../shared/api";

const BASE = "/api/v1";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ApiError["error"];
  readonly body: ApiError;

  constructor(status: number, body: ApiError) {
    super(body.message);
    this.status = status;
    this.code = body.error;
    this.body = body;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "same-origin",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init.headers,
    },
  });

  if (!res.ok) {
    let body: ApiError;
    try {
      body = (await res.json()) as ApiError;
    } catch {
      body = { error: "internal", message: `Request failed (${res.status})` };
    }
    throw new ApiRequestError(res.status, body);
  }

  // 201 and 204 both come back without a body (spec 14.5); res.json() would throw.
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export function getMe(): Promise<Me> {
  return request<Me>("/me");
}

export function getUsers(): Promise<UsersResponse> {
  return request<UsersResponse>("/users");
}

export function patchMe(body: PatchMeBody): Promise<Me> {
  return request<Me>("/me", { method: "PATCH", body: JSON.stringify(body) });
}

export function createItem(body: CreateItemBody): Promise<Item> {
  return request<Item>("/items", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(body),
  });
}

export interface ListItemsParams {
  view: ItemsView;
  assignee?: string;
  since?: string;
}

export function getItems(params: ListItemsParams): Promise<ItemsResponse> {
  const qs = new URLSearchParams({ view: params.view });
  if (params.assignee) qs.set("assignee", params.assignee);
  if (params.since) qs.set("since", params.since);
  return request<ItemsResponse>(`/items?${qs.toString()}`);
}

export function getItem(id: string): Promise<ItemDetailResponse> {
  return request<ItemDetailResponse>(`/items/${encodeURIComponent(id)}`);
}

export function patchItem(id: string, body: PatchItemBody): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function addToCalendar(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/calendar`, { method: "POST" });
}

export function removeFromCalendar(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/calendar`, { method: "DELETE" });
}

export function claimItem(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/claim`, { method: "POST" });
}

export function reassignItem(id: string, body: ReassignBody): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/reassign`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function markLook(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/mark-look`, { method: "POST" });
}

export function unmarkLook(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/unmark-look`, { method: "POST" });
}

export function promoteItem(id: string, body: PromoteBody = {}): Promise<PromoteResponse> {
  return request<PromoteResponse>(`/items/${encodeURIComponent(id)}/promote`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function demoteItem(id: string, body: DemoteBody): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/demote`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Review's "keep" / "still on it": writes a `reviewed` event, changes no state. */
export function keepItem(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/keep`, { method: "POST" });
}

export function scheduleResurface(id: string, body: ScheduleResurfaceBody): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/resurface`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function cancelResurface(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/resurface`, { method: "DELETE" });
}

/** Records beginning ordinary work or (re)starts a Look clock on a Now item. */
export function startItem(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/start`, { method: "POST" });
}

export function completeItem(id: string, body: CompleteBody = {}): Promise<CompleteResponse> {
  return request<CompleteResponse>(`/items/${encodeURIComponent(id)}/complete`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function dropItem(id: string, body: DropBody = {}): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/drop`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function restoreItem(id: string): Promise<Item> {
  return request<Item>(`/items/${encodeURIComponent(id)}/restore`, { method: "POST" });
}

export function splitItem(id: string, body: SplitBody): Promise<SplitResponse> {
  return request<SplitResponse>(`/items/${encodeURIComponent(id)}/split`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function draftItems(body: DraftItemsBody): Promise<DraftItemsResponse> {
  return request<DraftItemsResponse>("/ai/draft-items", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getAttention(signal: AbortSignal): Promise<AttentionResponse> {
  return request<AttentionResponse>("/attention", { cache: "no-store", signal });
}

export function reviewNext(
  assignee: "me" | "anyone",
  mode: ReviewMode = "aging",
): Promise<ReviewNextResponse> {
  return request<ReviewNextResponse>(`/review/next?assignee=${assignee}&mode=${mode}`);
}

export function getEvents(params: {
  item?: string;
  since?: string;
  limit?: number;
}): Promise<EventsResponse> {
  const qs = new URLSearchParams();
  if (params.item) qs.set("item", params.item);
  if (params.since) qs.set("since", params.since);
  if (params.limit) qs.set("limit", String(params.limit));
  return request<EventsResponse>(`/events?${qs.toString()}`);
}

export function getStats(days = 30): Promise<StatsResponse> {
  return request<StatsResponse>(`/stats?days=${days}`);
}

export function getDigest(): Promise<DigestResponse> {
  return request<DigestResponse>("/digest");
}

export function getNotifications(limit?: number): Promise<NotificationsResponse> {
  const qs = limit ? `?limit=${limit}` : "";
  return request<NotificationsResponse>(`/notifications${qs}`);
}

export function markNotificationsSeen(body: SeenBody = {}): Promise<SeenResponse> {
  return request<SeenResponse>("/notifications/seen", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getPushKey(): Promise<PushKeyResponse> {
  return request<PushKeyResponse>("/push/key");
}

export function subscribePush(body: PushSubscribeBody): Promise<void> {
  return request<void>("/push/subscriptions", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function unsubscribePush(body: PushUnsubscribeBody): Promise<void> {
  return request<void>("/push/subscriptions", {
    method: "DELETE",
    body: JSON.stringify(body),
  });
}
