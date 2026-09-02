import type {
  CompleteResponse,
  Item,
  ItemDetailResponse,
  PromoteResponse,
} from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";

async function createItem(overrides: Record<string, unknown> = {}, actor = BRAXTON): Promise<Item> {
  const res = await api("POST", "/items", { title: "item", ...overrides }, await as(actor));
  return (await res.json()) as Item;
}

async function eventsFor(id: string, actor = BRAXTON) {
  const detail = await api("GET", `/items/${id}`, undefined, await as(actor));
  return ((await detail.json()) as ItemDetailResponse).events;
}

describe("claim", () => {
  it("claims an unassigned item", async () => {
    const item = await createItem({ assignee: "anyone" });
    const res = await api("POST", `/items/${item.id}/claim`, undefined, await as(JACKIE));
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.assignee).toBe(JACKIE);

    const events = await eventsFor(item.id, JACKIE);
    expect(events[0]).toMatchObject({ type: "claimed", payload: { from: "anyone" } });
  });

  it("409 when already assigned", async () => {
    const item = await createItem();
    const res = await api("POST", `/items/${item.id}/claim`, undefined, await as(JACKIE));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });
});

describe("promote", () => {
  it("needs_size for an unsized non-look, then works after mark-look", async () => {
    const item = await createItem();
    const bad = await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    expect(bad.status).toBe(409);
    expect(await bad.json()).toMatchObject({ error: "needs_size" });

    await api("POST", `/items/${item.id}/mark-look`, undefined, await as(BRAXTON));
    const ok = await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as PromoteResponse;
    expect(body.item.state).toBe("now");
    expect(body.item.promoted_at).not.toBeNull();
    expect(body.now.map((i) => i.id)).toContain(item.id);
  });

  it("needs_claim when assignee is anyone", async () => {
    const item = await createItem({ assignee: "anyone", size: "15m" });
    const res = await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "needs_claim" });
  });

  it("409 invalid_transition when not in backlog", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    const res = await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });

  it("now_full at 5, swap_out succeeds and logs demoted{reason:'swapped'}", async () => {
    const items: Item[] = [];
    for (let i = 0; i < 5; i++) {
      const item = await createItem({ size: "15m", title: `now-${i}` });
      const res = await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
      expect(res.status).toBe(200);
      items.push(item);
    }

    const sixth = await createItem({ size: "15m", title: "sixth" });
    const full = await api("POST", `/items/${sixth.id}/promote`, undefined, await as(BRAXTON));
    expect(full.status).toBe(409);
    const fullBody = (await full.json()) as { error: string; now: Item[] };
    expect(fullBody.error).toBe("now_full");
    expect(fullBody.now).toHaveLength(5);

    const swap = await api(
      "POST",
      `/items/${sixth.id}/promote`,
      { swap_out: items[0]?.id },
      await as(BRAXTON),
    );
    expect(swap.status).toBe(200);
    const swapBody = (await swap.json()) as PromoteResponse;
    expect(swapBody.item.state).toBe("now");
    expect(swapBody.now.map((i) => i.id)).toContain(sixth.id);
    expect(swapBody.now.map((i) => i.id)).not.toContain(items[0]?.id);

    const swappedEvents = await eventsFor(items[0]?.id as string);
    expect(swappedEvents[0]).toMatchObject({ type: "demoted", payload: { reason: "swapped" } });
  });
});

describe("demote", () => {
  it("needs_reason on a missing/invalid reason", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    const res = await api(
      "POST",
      `/items/${item.id}/demote`,
      { reason: "because" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "needs_reason" });
  });

  it("demotes back to backlog with a valid reason", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    const res = await api(
      "POST",
      `/items/${item.id}/demote`,
      { reason: "blocked" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.state).toBe("backlog");
    const events = await eventsFor(item.id);
    expect(events[0]).toMatchObject({ type: "demoted", payload: { reason: "blocked" } });
  });

  it("409 invalid_transition when not in now", async () => {
    const item = await createItem();
    const res = await api(
      "POST",
      `/items/${item.id}/demote`,
      { reason: "blocked" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });
});

describe("complete", () => {
  it("needs_found for a look with no found text", async () => {
    const item = await createItem({ is_look: true });
    const res = await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "needs_found" });
  });

  it("completes a look with found and a single spawn object (compat), creating a linked item", async () => {
    const item = await createItem({ is_look: true });
    const res = await api(
      "POST",
      `/items/${item.id}/complete`,
      { found: "it was in the drawer", spawn: { title: "buy a replacement", size: "1h" } },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as CompleteResponse;
    expect(body.state).toBe("done");
    expect(body.found).toBe("it was in the drawer");
    expect(body.completed_at).not.toBeNull();
    expect(body.spawned).toHaveLength(1);
    const spawned = body.spawned?.[0];
    expect(spawned?.title).toBe("buy a replacement");
    expect(spawned?.spawned_from).toBe(item.id);
    expect(spawned?.state).toBe("backlog");
    expect(spawned?.assignee).toBe(BRAXTON);

    const events = await eventsFor(item.id);
    const completed = events.find((e) => e.type === "completed");
    expect(completed?.payload.spawned).toEqual([spawned?.id]);
    expect(completed?.payload.minutes_in_now).toBe(0);
  });

  it("completes with multiple spawns, linking and eventing all of them", async () => {
    const item = await createItem({ is_look: true });
    const res = await api(
      "POST",
      `/items/${item.id}/complete`,
      {
        found: "three things needed doing",
        spawn: [
          { title: "one", size: "15m" },
          { title: "two", size: "1h" },
          { title: "three", size: "half_day" },
        ],
      },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as CompleteResponse;
    expect(body.spawned).toHaveLength(3);
    const titles = body.spawned?.map((s) => s.title).sort();
    expect(titles).toEqual(["one", "three", "two"]);
    for (const spawned of body.spawned ?? []) {
      expect(spawned.spawned_from).toBe(item.id);
      expect(spawned.state).toBe("backlog");
    }

    const events = await eventsFor(item.id);
    const completed = events.find((e) => e.type === "completed");
    expect(completed?.payload.spawned).toHaveLength(3);

    for (const spawned of body.spawned ?? []) {
      const spawnedEvents = await eventsFor(spawned.id);
      const created = spawnedEvents.find((e) => e.type === "created");
      expect(created?.payload.source).toBe("spawn");
    }
  });

  it("omits spawned entirely when there is no spawn", async () => {
    const item = await createItem();
    const res = await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    const body = (await res.json()) as CompleteResponse;
    expect(body.spawned).toBeUndefined();
  });

  it("completes from now and records minutes_in_now", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    const res = await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    expect(res.status).toBe(200);
    const events = await eventsFor(item.id);
    const completed = events.find((e) => e.type === "completed");
    expect(typeof completed?.payload.minutes_in_now).toBe("number");
  });

  it("409 invalid_transition once done", async () => {
    const item = await createItem();
    await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    const res = await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    expect(res.status).toBe(409);
  });
});

describe("drop", () => {
  it("drops a backlog item", async () => {
    const item = await createItem();
    const res = await api(
      "POST",
      `/items/${item.id}/drop`,
      { reason: "not needed" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.state).toBe("dropped");
    const events = await eventsFor(item.id);
    expect(events[0]).toMatchObject({ type: "dropped", payload: { reason: "not needed" } });
  });
});

describe("mark-look / unmark-look", () => {
  it("marks and unmarks a look", async () => {
    const item = await createItem({ size: "1h" });
    const marked = await api("POST", `/items/${item.id}/mark-look`, undefined, await as(BRAXTON));
    const markedBody = (await marked.json()) as Item;
    expect(markedBody.is_look).toBe(true);
    expect(markedBody.size).toBe("15m");

    const unmarked = await api(
      "POST",
      `/items/${item.id}/unmark-look`,
      undefined,
      await as(BRAXTON),
    );
    const unmarkedBody = (await unmarked.json()) as Item;
    expect(unmarkedBody.is_look).toBe(false);
    expect(unmarkedBody.size).toBeNull();
  });
});

describe("reassign", () => {
  it("400 on an unknown target", async () => {
    const item = await createItem();
    const res = await api(
      "POST",
      `/items/${item.id}/reassign`,
      { to: "nobody@x.com" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(400);
  });

  it("R8: demotes and logs both events when reassigning from now", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    const res = await api("POST", `/items/${item.id}/reassign`, { to: JACKIE }, await as(BRAXTON));
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.state).toBe("backlog");
    expect(updated.assignee).toBe(JACKIE);

    const events = await eventsFor(item.id, JACKIE);
    const types = events.map((e) => e.type);
    expect(types).toContain("demoted");
    expect(types).toContain("reassigned");
    const demoted = events.find((e) => e.type === "demoted");
    expect(demoted?.payload.reason).toBe("reassigned");
  });

  it("409 invalid_transition for a done item", async () => {
    const item = await createItem();
    await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    const res = await api("POST", `/items/${item.id}/reassign`, { to: JACKIE }, await as(BRAXTON));
    expect(res.status).toBe(409);
  });
});

describe("every transition writes an event row", () => {
  it("claim, promote, demote, complete, drop each append one event", async () => {
    const a = await createItem({ assignee: "anyone", size: "15m" });
    await api("POST", `/items/${a.id}/claim`, undefined, await as(BRAXTON));
    expect((await eventsFor(a.id)).length).toBe(2);

    await api("POST", `/items/${a.id}/promote`, undefined, await as(BRAXTON));
    expect((await eventsFor(a.id)).length).toBe(3);

    await api("POST", `/items/${a.id}/demote`, { reason: "not_today" }, await as(BRAXTON));
    expect((await eventsFor(a.id)).length).toBe(4);

    await api("POST", `/items/${a.id}/drop`, {}, await as(BRAXTON));
    expect((await eventsFor(a.id)).length).toBe(5);
  });
});
