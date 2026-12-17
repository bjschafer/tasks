import { env } from "cloudflare:test";
import type {
  Item,
  ItemDetailResponse,
  ItemsResponse,
  PromoteResponse,
  ReviewNextResponse,
} from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { getUserRow } from "../src/worker/db";
import { buildDigest } from "../src/worker/digest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const ANTHONY = "anthony@tmaggio.net"; // seeded guest

const MONTH_AGO = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();

async function create(
  overrides: Record<string, unknown> = {},
  actor = BRAXTON,
  headers: Record<string, string> = {},
): Promise<Response> {
  return api(
    "POST",
    "/items",
    { title: "something", ...overrides },
    { ...(await as(actor)), ...headers },
  );
}

async function createItem(overrides: Record<string, unknown> = {}, actor = BRAXTON): Promise<Item> {
  const res = await create(overrides, actor);
  expect(res.status).toBe(201);
  return (await res.json()) as Item;
}

async function patch(id: string, body: Record<string, unknown>, actor = BRAXTON) {
  return api("PATCH", `/items/${id}`, body, await as(actor));
}

async function detail(id: string, actor = BRAXTON): Promise<ItemDetailResponse> {
  const res = await api("GET", `/items/${id}`, undefined, await as(actor));
  return (await res.json()) as ItemDetailResponse;
}

async function review(actor = BRAXTON, mode = "aging"): Promise<ReviewNextResponse> {
  const res = await api("GET", `/review/next?assignee=me&mode=${mode}`, undefined, await as(actor));
  return (await res.json()) as ReviewNextResponse;
}

async function age(id: string): Promise<void> {
  await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?").bind(MONTH_AGO, id).run();
  await env.DB.prepare("UPDATE items SET created_at = ?, updated_at = ? WHERE id = ?")
    .bind(MONTH_AGO, MONTH_AGO, id)
    .run();
}

const intentOf = (item: Item) => item.intent ?? "task";

describe("creation", () => {
  it("records intent on the created event and projects it", async () => {
    const item = await createItem({ title: "try the sample", intent: "idea" });
    expect(item.intent).toBe("idea");
    expect(item.state).toBe("backlog");

    const fetched = await detail(item.id);
    const { events } = fetched;
    expect(fetched.intent).toBe("idea");
    expect(events.find((e) => e.type === "created")?.payload).toMatchObject({ intent: "idea" });
  });

  it("an old client's plain item is an ordinary task", async () => {
    const item = await createItem({ title: "plain", size: "15m" });
    expect(intentOf(item)).toBe("task");
    const { events } = await detail(item.id);
    expect(events.some((e) => e.type === "intent_changed")).toBe(false);
  });

  it("rejects an unknown intent", async () => {
    const res = await create({ intent: "wish" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });

  it.each([{ due_at: "2099-05-01" }, { calendar: true }, { state: "now" }])(
    "rejects an idea with %o without saving anything",
    async (fields) => {
      const res = await create({ intent: "idea", ...fields });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        error: "invalid_transition",
        message: expect.stringMatching(/task/),
      });
      const items = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
      expect(await items.json()).toEqual({ items: [] });
    },
  );

  it("a retried idea creation returns the same item with one created event", async () => {
    const headers = { "Idempotency-Key": "idea-retry-1" };
    const first = await create({ title: "retry me", intent: "idea" }, BRAXTON, headers);
    const second = await create({ title: "retry me", intent: "idea" }, BRAXTON, headers);
    const a = (await first.json()) as Item;
    const b = (await second.json()) as Item;
    expect(b.id).toBe(a.id);
    expect(b.intent).toBe("idea");

    const { events } = await detail(a.id);
    expect(events.filter((e) => e.type === "created")).toHaveLength(1);
  });

  it("a guest creates shared ideas but cannot read or convert household ideas", async () => {
    const idea = await createItem(
      { title: "guest idea", intent: "idea", scope: "household" },
      ANTHONY,
    );
    expect(idea.scope).toBe("all");
    expect(idea.intent).toBe("idea");

    const household = await createItem({ title: "household idea", intent: "idea" });
    const res = await api("GET", "/items?view=backlog", undefined, await as(ANTHONY));
    const { items } = (await res.json()) as ItemsResponse;
    expect(items.map((i) => i.id)).toContain(idea.id);
    expect(items.map((i) => i.id)).not.toContain(household.id);
    const direct = await api("GET", `/items/${household.id}`, undefined, await as(ANTHONY));
    expect(direct.status).toBe(404);
    expect((await patch(household.id, { intent: "task" }, ANTHONY)).status).toBe(404);
  });
});

describe("PATCH intent", () => {
  it("round-trips task to idea and back with an event each way", async () => {
    const item = await createItem({ title: "maybe" });

    const toIdea = await patch(item.id, { intent: "idea" });
    expect(toIdea.status).toBe(200);
    expect(((await toIdea.json()) as Item).intent).toBe("idea");
    expect((await review(BRAXTON, "recent")).item).toBeNull();
    await patch(item.id, { intent: "idea" });

    const toTask = await patch(item.id, { intent: "task" });
    expect(toTask.status).toBe(200);
    expect(intentOf((await toTask.json()) as Item)).toBe("task");
    expect((await review(BRAXTON, "recent")).item?.id).toBe(item.id);

    const changes = (await detail(item.id)).events
      .filter((e) => e.type === "intent_changed")
      .map((e) => e.payload.intent);
    expect(changes).toEqual(expect.arrayContaining(["idea", "task"]));
    expect(changes).toHaveLength(2);
  });

  it("reads intent beyond the last 20 events, even when timestamps tie", async () => {
    const item = await createItem();
    await patch(item.id, { note: "first", intent: "idea" });
    await Promise.all(Array.from({ length: 20 }, (_, n) => patch(item.id, { note: `edit ${n}` })));
    await age(item.id);
    const current = await detail(item.id);
    expect(current.events.map((e) => e.type)).not.toContain("intent_changed");
    expect(current.intent).toBe("idea");
    expect((await review()).remaining).toBe(0);
    const dated = await patch(item.id, { intent: "task", due_at: "2000-01-01" });
    expect(await dated.json()).toMatchObject({ intent: "task", due_at: "2000-01-01" });
    const attention = await api("GET", "/attention", undefined, await as(BRAXTON));
    expect(await attention.json()).toMatchObject({ due: [{ id: item.id }] });
  });

  it("refuses to turn a dated or calendar item into an idea", async () => {
    const dated = await createItem({ title: "dated", due_at: "2099-05-01" });
    const res = await patch(dated.id, { intent: "idea" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
    expect(intentOf(await detail(dated.id))).toBe("task");

    await api("POST", `/items/${dated.id}/calendar`, undefined, await as(BRAXTON));
    const clearedDue = await patch(dated.id, { due_at: null, intent: "idea" });
    expect(clearedDue.status).toBe(409);
  });

  it("refuses to give an idea a due date, and a bad intent is a bad request", async () => {
    const idea = await createItem({ intent: "idea" });
    const dated = await patch(idea.id, { due_at: "2099-05-01" });
    expect(dated.status).toBe(409);
    expect(await dated.json()).toMatchObject({ error: "invalid_transition" });
    expect((await detail(idea.id)).due_at).toBeNull();
    const calendar = await api("POST", `/items/${idea.id}/calendar`, undefined, await as(BRAXTON));
    expect(await calendar.json()).toMatchObject({ error: "invalid_transition" });

    const bad = await patch(idea.id, { intent: "dream" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "bad_request" });
  });

  it("only edits intent while the item is in the backlog", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    const res = await patch(item.id, { intent: "idea" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });
});

describe("promotion", () => {
  it("a failed claim, size, or cap check leaves it an idea; success converts it", async () => {
    const unclaimed = await createItem({ intent: "idea", assignee: "anyone", size: "15m" });
    const noClaim = await api(
      "POST",
      `/items/${unclaimed.id}/promote`,
      undefined,
      await as(BRAXTON),
    );
    expect(noClaim.status).toBe(409);
    expect(await noClaim.json()).toMatchObject({ error: "needs_claim" });
    expect(intentOf(await detail(unclaimed.id))).toBe("idea");

    const unsized = await createItem({ intent: "idea" });
    const noSize = await api("POST", `/items/${unsized.id}/promote`, undefined, await as(BRAXTON));
    expect(noSize.status).toBe(409);
    expect(await noSize.json()).toMatchObject({ error: "needs_size" });
    expect(intentOf(await detail(unsized.id))).toBe("idea");

    // Fill a cap of one, then try to promote a sized idea.
    await api("PATCH", "/me", { now_cap: 1 }, await as(BRAXTON));
    const filler = await createItem({ title: "filler", size: "15m" });
    await api("POST", `/items/${filler.id}/promote`, undefined, await as(BRAXTON));
    const sized = await createItem({ title: "sized idea", intent: "idea", size: "15m" });
    const full = await api("POST", `/items/${sized.id}/promote`, undefined, await as(BRAXTON));
    expect(full.status).toBe(409);
    expect(await full.json()).toMatchObject({ error: "now_full" });
    const stillIdea = await detail(sized.id);
    expect(stillIdea.state).toBe("backlog");
    expect(stillIdea.intent).toBe("idea");

    const ok = await api(
      "POST",
      `/items/${sized.id}/promote`,
      { swap_out: filler.id },
      await as(BRAXTON),
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as PromoteResponse;
    expect(body.item.state).toBe("now");
    expect(intentOf(body.item)).toBe("task");

    const types = (await detail(sized.id)).events.map((e) => e.type);
    expect(types).toContain("promoted");
    expect(types).toContain("intent_changed");

    // Demotion keeps it an ordinary task.
    await api("POST", `/items/${sized.id}/demote`, { reason: "not_today" }, await as(BRAXTON));
    const demoted = await detail(sized.id);
    expect(demoted.state).toBe("backlog");
    expect(intentOf(demoted)).toBe("task");
    const direct = await createItem({ intent: "idea", size: "1h" });
    const promoted = await api("POST", `/items/${direct.id}/promote`, {}, await as(BRAXTON));
    expect(await promoted.json()).toMatchObject({ item: { intent: "task", state: "now" } });
    expect((await detail(direct.id)).intent).toBe("task");
  });
});

describe("review attention", () => {
  it("an old idea stays listed but is never an automatic review or digest item", async () => {
    const idea = await createItem({ title: "month-old idea", intent: "idea" });
    await age(idea.id);

    expect((await review()).item).toBeNull();
    expect((await review(BRAXTON, "recent")).item).toBeNull();
    const user = await getUserRow(env, BRAXTON);
    expect(await buildDigest(env, user!)).toBeNull();

    const listed = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
    expect(((await listed.json()) as ItemsResponse).items.map((i) => i.id)).toContain(idea.id);

    // A legacy plain task of the same age is still reviewed and counted.
    const task = await createItem({ title: "old chore" });
    await age(task.id);
    const next = await review();
    expect(next).toMatchObject({ remaining: 1 });
    expect(next.item?.id).toBe(task.id);
    expect(await buildDigest(env, user!)).toBe("1 waiting for a decision");
  });

  it("a fresh idea is not offered for recent-capture sorting, a plain capture is", async () => {
    const idea = await createItem({ title: "fresh idea", intent: "idea" });
    expect((await review(BRAXTON, "recent")).item).toBeNull();

    const task = await createItem({ title: "fresh task" });
    const recent = await review(BRAXTON, "recent");
    expect(recent.item?.id).toBe(task.id);
    expect(recent.remaining).toBe(1);
    expect(recent.item?.id).not.toBe(idea.id);
  });

  it("an explicit Bring back still surfaces an idea when due", async () => {
    const idea = await createItem({ title: "later idea", intent: "idea" });
    const scheduled = await api(
      "POST",
      `/items/${idea.id}/resurface`,
      { date: "2099-06-12", time_zone: "America/Chicago" },
      await as(BRAXTON),
    );
    expect(scheduled.status).toBe(200);
    await age(idea.id);
    expect((await review()).item).toBeNull();

    await api(
      "POST",
      `/items/${idea.id}/resurface`,
      { date: "2000-01-01", time_zone: "America/Chicago" },
      await as(BRAXTON),
    );
    const due = await review();
    expect(due.item).toMatchObject({ id: idea.id, intent: "idea" });
    expect(due.remaining).toBe(1);
    const attention = await api("GET", "/attention", undefined, await as(BRAXTON));
    expect(await attention.json()).toMatchObject({ due: [], returning: [{ id: idea.id }] });
    await api("POST", `/items/${idea.id}/keep`, {}, await as(BRAXTON));
    await age(idea.id);
    expect((await review()).remaining).toBe(0);
  });

  it("guests' old ideas stay out of their review queue too", async () => {
    const idea = await createItem({ intent: "idea" }, ANTHONY);
    const task = await createItem({ title: "guest chore" }, ANTHONY);
    await age(idea.id);
    await age(task.id);
    const next = await review(ANTHONY);
    expect(next.item?.id).toBe(task.id);
    expect(next.remaining).toBe(1);
  });

  it("41 old ideas produce no review work", async () => {
    await createItem({ title: "first idea", intent: "idea" });
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => createItem({ title: `idea ${i}`, intent: "idea" })),
    );
    expect(await review(BRAXTON, "recent")).toMatchObject({ item: null, remaining: 0 });
    await env.DB.prepare("UPDATE item_events SET at = ?").bind(MONTH_AGO).run();
    await env.DB.prepare("UPDATE items SET created_at = ?, updated_at = ?")
      .bind(MONTH_AGO, MONTH_AGO)
      .run();
    expect(await review()).toMatchObject({ item: null, remaining: 0 });
    expect(await review(BRAXTON, "recent")).toMatchObject({ item: null, remaining: 0 });
    const user = await getUserRow(env, BRAXTON);
    expect(await buildDigest(env, user!)).toBeNull();
  });
});
