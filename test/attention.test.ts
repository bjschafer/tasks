import { env } from "cloudflare:test";
import type { AttentionResponse, CreateItemBody, Item } from "../src/shared/api";
import { attention as attentionAt } from "../src/worker/attention";
import { describe, expect, it } from "vitest";
import { api, as, OWNER } from "./helpers";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const CUTOFF = "2026-12-17T12:00:00.000Z";
const HOUR = 60 * 60 * 1000;

async function create(overrides: Partial<CreateItemBody> = {}): Promise<Item> {
  const response = await api("POST", "/items", { title: "thing", ...overrides }, await as(OWNER));
  expect(response.status).toBe(201);
  return (await response.json()) as Item;
}

function withDue(due_at: string, overrides: Partial<CreateItemBody> = {}) {
  return create({ ...overrides, due_at });
}

async function schedule(id: string, date: string, timeZone = "America/Chicago"): Promise<void> {
  const response = await api(
    "POST",
    `/items/${id}/resurface`,
    { date, time_zone: timeZone },
    await as(OWNER),
  );
  expect(response.status).toBe(200);
}

async function attention(now = NOW, timeZone = "UTC"): Promise<AttentionResponse> {
  return attentionAt(env, now, timeZone);
}

const dueIds = (r: AttentionResponse) => r.due.map((row) => row.id);
const returningIds = (r: AttentionResponse) => r.returning.map((row) => row.id);
const arrivals = (r: AttentionResponse) =>
  r.returning.map((row) => ({ title: row.title, resurface_at: row.resurface?.resurface_at }));

describe("GET /attention", () => {
  it("returns the authenticated actor's rows with a server timestamp", async () => {
    const item = await create({ title: "soon", due_at: new Date(Date.now() + HOUR).toISOString() });
    const before = Date.now();
    const response = await api("GET", "/attention", undefined, await as(OWNER));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as AttentionResponse;
    expect(Date.parse(body.as_of)).toBeGreaterThanOrEqual(before);
    expect(body.as_of).toMatch(/Z$/);
    expect(body.due).toEqual([{ id: item.id, title: "soon", due_at: item.due_at }]);
    expect(body.returning).toEqual([]);
  });

  it("requires authentication", async () => {
    expect((await api("GET", "/attention")).status).toBe(401);
  });

  it("reads all-day dates in the caller's zone, and rejects one that does not exist", async () => {
    const headers = await as(OWNER);
    expect(
      (await api("GET", "/attention?time_zone=America%2FChicago", undefined, headers)).status,
    ).toBe(200);
    expect((await api("GET", "/attention?time_zone=Not%2FAZone", undefined, headers)).status).toBe(
      400,
    );
  });
});

describe("due window", () => {
  it("includes the exact +24h instant and excludes 1ms beyond, in UTC and with offsets", async () => {
    const utc = await withDue(CUTOFF, { title: "utc edge" });
    await withDue("2026-12-17T12:00:00.001Z", { title: "utc late" });
    const minus = await withDue("2026-12-17T06:00:00-06:00", { title: "minus edge" });
    await withDue("2026-12-17T06:00:00.001-06:00", { title: "minus late" });
    const plus = await withDue("2026-12-17T17:30:00+05:30", { title: "plus edge" });
    await withDue("2026-12-17T17:30:00.001+05:30", { title: "plus late" });

    const result = await attention();
    expect(dueIds(result)).toEqual([utc.id, minus.id, plus.id].sort());
    expect(result.as_of).toBe("2026-12-16T12:00:00.000Z");
  });

  it("includes overdue items, earliest first, using parsed instants rather than strings", async () => {
    const week = await withDue("2026-12-09T00:00:00Z", { title: "week ago" });
    const offset = await withDue("2026-12-16T17:00:00+06:00", { title: "earlier by offset" });
    const hour = await withDue("2026-12-16T11:30:00Z", { title: "half hour ago" });
    const later = await withDue("2026-12-17T00:00:00Z", { title: "tonight" });

    const result = await attention();
    expect(dueIds(result)).toEqual([week.id, offset.id, hour.id, later.id]);
    expect(result.due[1]).toEqual({
      id: offset.id,
      title: "earlier by offset",
      due_at: "2026-12-16T17:00:00+06:00",
    });
  });

  it("counts a date without a time from the start of that day where the user is", async () => {
    const wednesday = await withDue("2026-12-23", { title: "all day" });
    const zone = "America/Chicago"; // UTC-6: the day starts at 2026-12-23T06:00Z.

    // Monday evening at home is already Tuesday in UTC, but not yet a day away.
    expect(dueIds(await attention(Date.parse("2026-12-22T03:00:00Z"), zone))).toEqual([]);
    expect(dueIds(await attention(Date.parse("2026-12-22T05:59:59Z"), zone))).toEqual([]);
    expect(dueIds(await attention(Date.parse("2026-12-22T06:00:00Z"), zone))).toEqual([
      wednesday.id,
    ]);
  });

  it("covers backlog and focused Now items", async () => {
    const backlog = await withDue("2026-12-16T13:00:00Z", { title: "backlog" });
    const now = await withDue("2026-12-16T14:00:00Z", { title: "now", size: "1h" });
    const headers = await as(OWNER);
    expect((await api("POST", `/items/${now.id}/promote`, {}, headers)).status).toBe(200);
    expect((await api("PATCH", "/me", { prefs: { focus_item: now.id } }, headers)).status).toBe(
      200,
    );

    expect(dueIds(await attention())).toEqual([backlog.id, now.id]);
  });

  it("keeps a due item visible through a future resurface deferral", async () => {
    const item = await withDue("2026-12-16T20:00:00Z", { title: "deferred but due" });
    await schedule(item.id, "2099-01-01");

    const result = await attention();
    expect(dueIds(result)).toEqual([item.id]);
    expect(returningIds(result)).toEqual([]);
  });
});

describe("returning", () => {
  it("lists active schedules once they arrive, inclusive and earliest first", async () => {
    const later = await create({ title: "later" });
    const exact = await create({ title: "exact" });
    const earlier = await create({ title: "earlier" });
    const future = await create({ title: "not yet" });
    await Promise.all([
      schedule(later.id, "2026-12-16", "Pacific/Pago_Pago"),
      schedule(exact.id, "2026-12-16", "Etc/GMT+12"),
      schedule(earlier.id, "2026-12-10"),
      schedule(future.id, "2026-12-17"),
    ]);

    const result = await attention();
    expect(arrivals(result)).toEqual([
      { title: "earlier", resurface_at: "2026-12-10T06:00:00.000Z" },
      { title: "later", resurface_at: "2026-12-16T11:00:00.000Z" },
      { title: "exact", resurface_at: "2026-12-16T12:00:00.000Z" },
    ]);
    expect(result.due).toEqual([]);
  });

  it("shows an item that is both due and returning only under due", async () => {
    const both = await withDue("2026-12-16T18:00:00Z", { title: "both" });
    const returnOnly = await create({ title: "return only" });
    await schedule(both.id, "2026-12-01");
    await schedule(returnOnly.id, "2026-12-01");

    const result = await attention();
    expect(dueIds(result)).toEqual([both.id]);
    expect(returningIds(result)).toEqual([returnOnly.id]);
  });

  it("follows a time zone change by using the latest schedule", async () => {
    const item = await create({ title: "moved zone" });
    await schedule(item.id, "2026-12-16", "America/Chicago"); // 06:00Z
    expect(returningIds(await attention())).toEqual([item.id]);

    await schedule(item.id, "2026-12-17", "Asia/Tokyo"); // 2026-12-16T15:00Z
    expect(returningIds(await attention(NOW))).toEqual([]);
    const arrived = await attention(Date.parse("2026-12-16T15:00:00.000Z"));
    expect(arrivals(arrived)).toEqual([
      { title: "moved zone", resurface_at: "2026-12-16T15:00:00.000Z" },
    ]);
    expect(returningIds(await attention(Date.parse("2026-12-16T14:59:59.999Z")))).toEqual([]);
  });

  it("drops a canceled schedule", async () => {
    const item = await create({ title: "canceled" });
    await schedule(item.id, "2026-12-01");
    expect(returningIds(await attention())).toEqual([item.id]);

    const canceled = await api("DELETE", `/items/${item.id}/resurface`, undefined, await as(OWNER));
    expect(canceled.status).toBe(200);
    expect(returningIds(await attention())).toEqual([]);
  });

  it("is consumed by a decision on the item", async () => {
    const item = await create({ title: "decided" });
    await schedule(item.id, "2026-12-01");
    await api("POST", `/items/${item.id}/promote`, undefined, await as(OWNER));
    expect(returningIds(await attention())).toEqual([]);
  });
});

describe("eligibility", () => {
  it("excludes completed and dropped items, due or returning", async () => {
    const done = await withDue("2026-12-16T18:00:00Z", { title: "finished" });
    const dropped = await withDue("2026-12-16T18:00:00Z", { title: "abandoned" });
    const doneReturn = await create({ title: "done return" });
    const droppedReturn = await create({ title: "dropped return" });
    await schedule(doneReturn.id, "2026-12-01");
    await schedule(droppedReturn.id, "2026-12-01");

    const headers = await as(OWNER);
    const responses = await Promise.all([
      api("POST", `/items/${done.id}/complete`, {}, headers),
      api("POST", `/items/${dropped.id}/drop`, {}, headers),
      api("POST", `/items/${doneReturn.id}/complete`, {}, headers),
      api("POST", `/items/${droppedReturn.id}/drop`, {}, headers),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await attention()).toMatchObject({ due: [], returning: [] });
  });
});

describe("age alone", () => {
  it("produces no rows for 41 untouched items after 30 days", async () => {
    const old = new Date(NOW - 30 * 24 * HOUR).toISOString();
    const stale = await create({ title: "stale now", size: "15m" });
    const promoted = await api("POST", `/items/${stale.id}/promote`, {}, await as(OWNER));
    expect(promoted.status).toBe(200);
    await Promise.all(Array.from({ length: 40 }, (_, i) => create({ title: `backlog ${i}` })));
    await env.DB.batch([
      env.DB.prepare("UPDATE items SET created_at = ?, updated_at = ?").bind(old, old),
      env.DB.prepare("UPDATE items SET promoted_at = ? WHERE promoted_at IS NOT NULL").bind(old),
      env.DB.prepare("UPDATE item_events SET at = ?").bind(old),
    ]);

    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM items").first<{ n: number }>();
    expect(count?.n).toBe(41);
    const result = await attention();
    expect(result.due).toEqual([]);
    expect(result.returning).toEqual([]);
  });
});

describe("reads", () => {
  it("do not mutate items or events", async () => {
    const due = await withDue("2026-12-16T18:00:00Z", { title: "due" });
    const back = await create({ title: "back" });
    await schedule(back.id, "2026-12-01");
    const snapshot = async () => ({
      items: (await env.DB.prepare("SELECT * FROM items ORDER BY id").all()).results,
      events: (await env.DB.prepare("SELECT * FROM item_events ORDER BY id").all()).results,
    });
    const before = await snapshot();

    const response = await api("GET", "/attention", undefined, await as(OWNER));
    expect(response.status).toBe(200);
    expect(await attention()).toMatchObject({
      due: [{ id: due.id }],
      returning: [{ id: back.id }],
    });
    expect(await snapshot()).toEqual(before);
  });
});
