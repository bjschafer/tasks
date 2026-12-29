/**
 * Thin fetch wrapper over the API (spec §7). Every call is credentialed
 * (Cloudflare Access cookie) and JSON in/out. Non-2xx responses throw
 * ApiRequestError carrying the parsed ApiError body so callers can read
 * `now` (now_full) without a second request.
 */
import type {
  ApiError,
  ApproachBody,
  ApproachResponse,
  AttentionResponse,
  CompleteBody,
  CompleteResponse,
  CreateItemBody,
  DemoteBody,
  DigestResponse,
  DraftItemsBody,
  DraftItemsResponse,
  DropBody,
  FirstStepBody,
  FirstStepResponse,
  InterestsBody,
  InterestsResponse,
  Item,
  ItemDetailResponse,
  ItemsResponse,
  ItemsView,
  Me,
  PatchItemBody,
  PatchMeBody,
  PromoteBody,
  PromoteResponse,
  PushKeyResponse,
  PushSubscribeBody,
  PushUnsubscribeBody,
  ScheduleResurfaceBody,
  SituationBody,
  SituationResponse,
  SplitBody,
  SplitResponse,
  StatsResponse,
} from "../shared/api";
import { localTimeZone } from "./format";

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

  // 201 and 204 both come back without a body; res.json() would throw.
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export function getMe(): Promise<Me> {
  return request<Me>("/me");
}

export function patchMe(body: PatchMeBody): Promise<Me> {
  return request<Me>("/me", { method: "PATCH", body: JSON.stringify(body) });
}

/**
 * A save whose response never arrived may still have landed. Repeating the
 * same save reuses its key, so the API answers with the item it already made.
 */
let unconfirmedCreate: { body: string; key: string } | null = null;

export async function createItem(input: CreateItemBody): Promise<Item> {
  const body = JSON.stringify(input);
  const attempt =
    unconfirmedCreate?.body === body ? unconfirmedCreate : { body, key: crypto.randomUUID() };
  unconfirmedCreate = attempt;
  const item = await request<Item>("/items", {
    method: "POST",
    headers: { "Idempotency-Key": attempt.key },
    body,
  });
  if (unconfirmedCreate === attempt) unconfirmedCreate = null;
  return item;
}

export interface ListItemsParams {
  view: ItemsView;
  since?: string;
}

export function getItems(params: ListItemsParams): Promise<ItemsResponse> {
  const qs = new URLSearchParams({ view: params.view });
  if (params.since) qs.set("since", params.since);
  return request<ItemsResponse>(`/items?${qs.toString()}`);
}

/** Titles, notes and findings across every state, with no age limit. */
export function searchItems(query: string, signal: AbortSignal): Promise<ItemsResponse> {
  return request<ItemsResponse>(`/items?${new URLSearchParams({ q: query }).toString()}`, {
    signal,
  });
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

export function matchSituation(
  body: SituationBody,
  signal: AbortSignal,
): Promise<SituationResponse> {
  return request<SituationResponse>("/ai/match-situation", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export function suggestInterests(
  body: InterestsBody,
  signal: AbortSignal,
): Promise<InterestsResponse> {
  return request<InterestsResponse>("/ai/interests", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export function suggestApproach(
  body: ApproachBody,
  signal: AbortSignal,
): Promise<ApproachResponse> {
  return request<ApproachResponse>("/ai/approach", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export function suggestFirstStep(
  body: FirstStepBody,
  signal: AbortSignal,
): Promise<FirstStepResponse> {
  return request<FirstStepResponse>("/ai/first-step", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export function getAttention(signal: AbortSignal): Promise<AttentionResponse> {
  const query = new URLSearchParams({ time_zone: localTimeZone() });
  return request<AttentionResponse>(`/attention?${query.toString()}`, {
    cache: "no-store",
    signal,
  });
}

export function getStats(days = 30): Promise<StatsResponse> {
  return request<StatsResponse>(`/stats?days=${days}`);
}

export function getDigest(): Promise<DigestResponse> {
  return request<DigestResponse>("/digest");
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
