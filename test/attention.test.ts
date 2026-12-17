import { env } from "cloudflare:test";
import type { AttentionResponse, CreateItemBody, Item, ItemsResponse } from "../src/shared/api";
import { attentionForUser } from "../src/worker/attention";
import { getUserRow } from "../src/worker/db";
import { describe, expect, it } from "vitest";
import { api, as, calendarCalls } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";
const ANTHONY = "anthony@tmaggio.net"; // seeded guest

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const CUTOFF = "2026-12-17T12:00:00.000Z";
const HOUR = 60 * 60 * 1000;

async function create(overrides: Partial<CreateItemBody> = {}): Promise<Item> {
  const response = await api("POST", "/items", { title: "thing", ...overrides }, await as(BRAXTON));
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
    await as(BRAXTON),
  );
  expect(response.status).toBe(200);
}

async function attention(email = BRAXTON, now = NOW): Promise<AttentionResponse> {
  // Users are seeded on first authenticated sight.
  await api("GET", "/me", undefined, await as(email));
  const user = await getUserRow(env, email);
  if (!user) throw new Error(`no user ${email}`);
  return attentionForUser(env, user, now);
}

const dueIds = (r: AttentionResponse) => r.due.map((row) => row.id);
const returningIds = (r: AttentionResponse) => r.returning.map((row) => row.id);

describe("GET /attention", () => {
  it("returns the authenticated actor's rows with a server timestamp", async () => {
    const item = await create({ title: "soon", due_at: new Date(Date.now() + HOUR).toISOString() });
    const before = Date.now();
    const response = await api("GET", "/attention", undefined, await as(BRAXTON));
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

  it("treats a date-only due date as UTC midnight and needs no calendar event", async () => {
    const today = await withDue("2026-12-17", { title: "tomorrow" });
    const beyond = await withDue("2026-12-18", { title: "day after" });
    const past = await withDue("2026-12-15", { title: "yesterday" });

    const result = await attention();
    expect(dueIds(result)).toEqual([past.id, today.id]);
    expect(dueIds(result)).not.toContain(beyond.id);
    expect(result.due.map((row) => row.due_at)).toEqual(["2026-12-15", "2026-12-17"]);
    expect(calendarCalls).toHaveLength(0);
  });

  it("covers backlog and focused Now items even after a check-in", async () => {
    const backlog = await withDue("2026-12-16T13:00:00Z", { title: "backlog" });
    const now = await withDue("2026-12-16T14:00:00Z", { title: "now", size: "1h" });
    const headers = await as(BRAXTON);
    expect((await api("POST", `/items/${now.id}/promote`, {}, headers)).status).toBe(200);
    expect((await api("PATCH", "/me", { prefs: { focus_item: now.id } }, headers)).status).toBe(
      200,
    );
    expect((await api("POST", `/items/${now.id}/keep`, {}, headers)).status).toBe(200);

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
    expect(result.returning).toEqual([
      { id: earlier.id, title: "earlier", resurface_at: "2026-12-10T06:00:00.000Z" },
      { id: later.id, title: "later", resurface_at: "2026-12-16T11:00:00.000Z" },
      { id: exact.id, title: "exact", resurface_at: "2026-12-16T12:00:00.000Z" },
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
    expect(returningIds(await attention(BRAXTON, NOW))).toEqual([]);
    const arrived = await attention(BRAXTON, Date.parse("2026-12-16T15:00:00.000Z"));
    expect(arrived.returning).toEqual([
      { id: item.id, title: "moved zone", resurface_at: "2026-12-16T15:00:00.000Z" },
    ]);
    expect(returningIds(await attention(BRAXTON, Date.parse("2026-12-16T14:59:59.999Z")))).toEqual(
      [],
    );
  });

  it("drops a canceled schedule", async () => {
    const item = await create({ title: "canceled" });
    await schedule(item.id, "2026-12-01");
    expect(returningIds(await attention())).toEqual([item.id]);

    const canceled = await api(
      "DELETE",
      `/items/${item.id}/resurface`,
      undefined,
      await as(BRAXTON),
    );
    expect(canceled.status).toBe(200);
    expect(returningIds(await attention())).toEqual([]);
  });

  it("is consumed by a decision on the item", async () => {
    const item = await create({ title: "decided" });
    await schedule(item.id, "2026-12-01");
    await api("POST", `/items/${item.id}/keep`, undefined, await as(BRAXTON));
    expect(returningIds(await attention())).toEqual([]);
  });
});

describe("eligibility", () => {
  it("excludes other people's items and unclaimed Anyone items", async () => {
    const hers = await withDue("2026-12-16T18:00:00Z", { title: "hers", assignee: JACKIE });
    const anyone = await withDue("2026-12-16T18:00:00Z", {
      title: "up for grabs",
      assignee: "anyone",
    });
    const herReturn = await create({ title: "her return", assignee: JACKIE });
    const anyoneReturn = await create({ title: "anyone return", assignee: "anyone" });
    await schedule(herReturn.id, "2026-12-01");
    await schedule(anyoneReturn.id, "2026-12-01");

    const mine = await attention(BRAXTON);
    expect(mine).toMatchObject({ due: [], returning: [] });
    expect(dueIds(await attention(JACKIE))).toEqual([hers.id]);
    expect(returningIds(await attention(JACKIE))).toEqual([herReturn.id]);

    // Still discoverable in the shared backlog.
    const backlog = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
    const titles = ((await backlog.json()) as ItemsResponse).items.map((i) => i.title);
    expect(titles).toContain(anyone.title);

    // Claiming makes it personal.
    await api("POST", `/items/${anyone.id}/claim`, undefined, await as(BRAXTON));
    expect(dueIds(await attention(BRAXTON))).toEqual([anyone.id]);
  });

  it("follows reassignment in both directions", async () => {
    const item = await withDue("2026-12-16T18:00:00Z", { title: "handed over" });
    const returning = await create({ title: "handed return" });
    await schedule(returning.id, "2026-12-01");
    expect(dueIds(await attention(BRAXTON))).toEqual([item.id]);

    const headers = await as(BRAXTON);
    const responses = await Promise.all(
      [item, returning].map(({ id }) =>
        api("POST", `/items/${id}/reassign`, { to: JACKIE }, headers),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(await attention(BRAXTON)).toMatchObject({ due: [], returning: [] });
    expect(dueIds(await attention(JACKIE))).toEqual([item.id]);
    expect(returningIds(await attention(JACKIE))).toEqual([returning.id]);
  });

  it("hides household items from a guest even when assigned to them", async () => {
    const hidden = await withDue("2026-12-16T18:00:00Z", {
      title: "household for guest",
      assignee: ANTHONY,
    });
    const hiddenReturn = await create({ title: "hidden return", assignee: ANTHONY });
    await schedule(hiddenReturn.id, "2026-12-01");
    const visible = await withDue("2026-12-16T19:00:00Z", {
      title: "shared for guest",
      assignee: ANTHONY,
      scope: "all",
    });

    const guest = await attention(ANTHONY);
    expect(dueIds(guest)).toEqual([visible.id]);
    expect(dueIds(guest)).not.toContain(hidden.id);
    expect(guest.returning).toEqual([]);
  });

  it("excludes completed and dropped items, due or returning", async () => {
    const done = await withDue("2026-12-16T18:00:00Z", { title: "finished" });
    const dropped = await withDue("2026-12-16T18:00:00Z", { title: "abandoned" });
    const doneReturn = await create({ title: "done return" });
    const droppedReturn = await create({ title: "dropped return" });
    await schedule(doneReturn.id, "2026-12-01");
    await schedule(droppedReturn.id, "2026-12-01");

    const headers = await as(BRAXTON);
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
    const promoted = await api("POST", `/items/${stale.id}/promote`, {}, await as(BRAXTON));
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

    const response = await api("GET", "/attention", undefined, await as(BRAXTON));
    expect(response.status).toBe(200);
    expect(await attention()).toMatchObject({
      due: [{ id: due.id }],
      returning: [{ id: back.id }],
    });
    expect(await snapshot()).toEqual(before);
    expect(calendarCalls).toHaveLength(0);
  });
});
