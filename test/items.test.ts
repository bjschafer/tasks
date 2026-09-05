import { env } from "cloudflare:test";
import type { Item, ItemDetailResponse, ItemsResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";

describe("POST /items", () => {
  it("creates a backlog item with member defaults", async () => {
    const res = await api("POST", "/items", { title: "buy milk" }, await as(BRAXTON));
    expect(res.status).toBe(201);
    const item = (await res.json()) as Item;
    expect(item.state).toBe("backlog");
    expect(item.assignee).toBe(BRAXTON);
    expect(item.scope).toBe("household");
    expect(item.is_look).toBe(false);
    expect(item.size).toBeNull();
    expect(item.created_by).toBe(BRAXTON);
  });

  it("ignores a state in the body (R1)", async () => {
    const res = await api("POST", "/items", { title: "sneaky", state: "now" }, await as(BRAXTON));
    const item = (await res.json()) as Item;
    expect(item.state).toBe("backlog");
  });

  it("forces size 15m when is_look is true", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "find the remote", is_look: true },
      await as(BRAXTON),
    );
    const item = (await res.json()) as Item;
    expect(item.is_look).toBe(true);
    expect(item.size).toBe("15m");
  });

  it("rejects an invalid size", async () => {
    const res = await api("POST", "/items", { title: "x", size: "huge" }, await as(BRAXTON));
    expect(res.status).toBe(400);
  });

  it("rejects a missing title", async () => {
    const res = await api("POST", "/items", {}, await as(BRAXTON));
    expect(res.status).toBe(400);
  });

  it("Idempotency-Key dedupes within 24h and creates only one item", async () => {
    const headers = { ...(await as(BRAXTON)), "Idempotency-Key": "shortcut-abc" };
    const first = await api("POST", "/items", { title: "dedupe me" }, headers);
    expect(first.status).toBe(201);
    const firstItem = (await first.json()) as Item;

    const second = await api("POST", "/items", { title: "dedupe me" }, headers);
    expect(second.status).toBe(200);
    const secondItem = (await second.json()) as Item;
    expect(secondItem.id).toBe(firstItem.id);

    const list = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
    const { items } = (await list.json()) as ItemsResponse;
    expect(items.filter((i) => i.title === "dedupe me")).toHaveLength(1);
  });

  it("defaults source to shortcut for a service caller and web otherwise", async () => {
    const res = await api("POST", "/items", { title: "web capture" }, await as(BRAXTON));
    const item = (await res.json()) as Item;
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    const body = (await detail.json()) as ItemDetailResponse;
    expect(body.events[0]?.payload.source).toBe("web");
  });
});

describe("GET /items", () => {
  it("400 on a missing or invalid view", async () => {
    const res = await api("GET", "/items", undefined, await as(BRAXTON));
    expect(res.status).toBe(400);
    const res2 = await api("GET", "/items?view=bogus", undefined, await as(BRAXTON));
    expect(res2.status).toBe(400);
  });

  it("backlog is ordered oldest first", async () => {
    await api("POST", "/items", { title: "first" }, await as(BRAXTON));
    await api("POST", "/items", { title: "second" }, await as(BRAXTON));
    const res = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
    const { items } = (await res.json()) as ItemsResponse;
    const titles = items.map((i) => i.title);
    expect(titles.indexOf("first")).toBeLessThan(titles.indexOf("second"));
  });

  it("now view defaults assignee to me", async () => {
    const res = await api("GET", "/items?view=now", undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as ItemsResponse;
    expect(items.every((i) => i.assignee === BRAXTON)).toBe(true);
  });

  it("does not default assignee for backlog view", async () => {
    await api("POST", "/items", { title: "jackies", assignee: JACKIE }, await as(BRAXTON));
    const res = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
    const { items } = (await res.json()) as ItemsResponse;
    expect(items.some((i) => i.assignee === JACKIE)).toBe(true);
  });

  it("done view returns completed and dropped items, newest first", async () => {
    const first = await api("POST", "/items", { title: "done first" }, await as(BRAXTON));
    const firstItem = (await first.json()) as Item;
    await api("POST", `/items/${firstItem.id}/complete`, {}, await as(BRAXTON));

    const second = await api("POST", "/items", { title: "dropped second" }, await as(BRAXTON));
    const secondItem = (await second.json()) as Item;
    await api(
      "POST",
      `/items/${secondItem.id}/drop`,
      { reason: "not worth it" },
      await as(BRAXTON),
    );

    const open = await api("POST", "/items", { title: "still open" }, await as(BRAXTON));
    const openItem = (await open.json()) as Item;

    const res = await api("GET", "/items?view=done", undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as ItemsResponse;
    const ids = items.map((i) => i.id);
    expect(ids).toContain(firstItem.id);
    expect(ids).toContain(secondItem.id);
    expect(ids).not.toContain(openItem.id);
    expect(ids.indexOf(secondItem.id)).toBeLessThan(ids.indexOf(firstItem.id));
    expect(items.every((i) => i.state === "done" || i.state === "dropped")).toBe(true);
    expect(items.every((i) => i.completed_at !== null)).toBe(true);
  });

  it("done view carries the drop reason from the event", async () => {
    const withReason = await api("POST", "/items", { title: "abandoned" }, await as(BRAXTON));
    const withReasonItem = (await withReason.json()) as Item;
    await api(
      "POST",
      `/items/${withReasonItem.id}/drop`,
      { reason: "Not this year" },
      await as(BRAXTON),
    );

    const bare = await api("POST", "/items", { title: "no reason given" }, await as(BRAXTON));
    const bareItem = (await bare.json()) as Item;
    await api("POST", `/items/${bareItem.id}/drop`, {}, await as(BRAXTON));

    const finished = await api("POST", "/items", { title: "finished" }, await as(BRAXTON));
    const finishedItem = (await finished.json()) as Item;
    await api("PATCH", `/items/${finishedItem.id}`, { size: "15m" }, await as(BRAXTON));
    await api("POST", `/items/${finishedItem.id}/promote`, {}, await as(BRAXTON));
    await api("POST", `/items/${finishedItem.id}/complete`, {}, await as(BRAXTON));

    const res = await api("GET", "/items?view=done", undefined, await as(BRAXTON));
    const { items } = (await res.json()) as ItemsResponse;
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get(withReasonItem.id)?.drop_reason).toBe("Not this year");
    expect(byId.get(bareItem.id)?.drop_reason).toBeNull();
    // Nothing to explain about a completed item.
    expect(byId.get(finishedItem.id)?.drop_reason).toBeUndefined();
  });

  it("a split keeps the original out of the done view", async () => {
    const parent = await api("POST", "/items", { title: "big job" }, await as(BRAXTON));
    const parentItem = (await parent.json()) as Item;
    const split = await api(
      "POST",
      `/items/${parentItem.id}/split`,
      {
        items: [
          { title: "part one", size: "15m" },
          { title: "part two", size: "15m" },
        ],
      },
      await as(BRAXTON),
    );
    expect(split.status).toBe(200);

    const res = await api("GET", "/items?view=done", undefined, await as(BRAXTON));
    const { items } = (await res.json()) as ItemsResponse;
    const parentAfter = items.find((i) => i.id === parentItem.id);
    expect(parentAfter).toBeUndefined();

    const detail = await api("GET", `/items/${parentItem.id}`, undefined, await as(BRAXTON));
    const activeParent = (await detail.json()) as Item;
    expect(activeParent.state).toBe("backlog");
  });

  it("done view can be narrowed to one assignee", async () => {
    const mine = await api("POST", "/items", { title: "my finished" }, await as(BRAXTON));
    const mineItem = (await mine.json()) as Item;
    await api("POST", `/items/${mineItem.id}/drop`, {}, await as(BRAXTON));

    const hers = await api(
      "POST",
      "/items",
      { title: "her finished", assignee: JACKIE },
      await as(BRAXTON),
    );
    const hersItem = (await hers.json()) as Item;
    await api("POST", `/items/${hersItem.id}/drop`, {}, await as(BRAXTON));

    const res = await api("GET", "/items?view=done&assignee=me", undefined, await as(BRAXTON));
    const { items } = (await res.json()) as ItemsResponse;
    expect(items.every((i) => i.assignee === BRAXTON)).toBe(true);
    expect(items.map((i) => i.id)).toContain(mineItem.id);
    expect(items.map((i) => i.id)).not.toContain(hersItem.id);
  });
});

describe("GET /items?view=now: derived fields (R11)", () => {
  it("carries touched_at, started_at, and stale (using now_stale_days)", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "a look", is_look: true },
      await as(BRAXTON),
    );
    const item = (await create.json()) as Item;
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));

    const fresh = await api("GET", "/items?view=now", undefined, await as(BRAXTON));
    const { items: freshItems } = (await fresh.json()) as ItemsResponse;
    const freshItem = freshItems.find((i) => i.id === item.id);
    expect(freshItem?.touched_at).toBeDefined();
    expect(freshItem?.stale).toBe(false);
    expect(freshItem?.started_at).toBeNull();

    await api("POST", `/items/${item.id}/start`, undefined, await as(BRAXTON));
    const started = await api("GET", "/items?view=now", undefined, await as(BRAXTON));
    const { items: startedItems } = (await started.json()) as ItemsResponse;
    expect(startedItems.find((i) => i.id === item.id)?.started_at).not.toBeNull();

    // Braxton's default now_stale_days is 3; backdate every event on the
    // item past that so it reads as stale.
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(fourDaysAgo, item.id)
      .run();

    const stale = await api("GET", "/items?view=now", undefined, await as(BRAXTON));
    const { items: staleItems } = (await stale.json()) as ItemsResponse;
    expect(staleItems.find((i) => i.id === item.id)?.stale).toBe(true);
  });

  it("honours a per-user now_stale_days pref", async () => {
    await api("PATCH", "/me", { prefs: { now_stale_days: 1 } }, await as(BRAXTON));
    const create = await api(
      "POST",
      "/items",
      { title: "quick to stale", size: "15m" },
      await as(BRAXTON),
    );
    const item = (await create.json()) as Item;
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));

    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(twoDaysAgo, item.id)
      .run();

    const res = await api("GET", "/items?view=now", undefined, await as(BRAXTON));
    const { items } = (await res.json()) as ItemsResponse;
    expect(items.find((i) => i.id === item.id)?.stale).toBe(true);
  });
});

describe("GET /items/:id", () => {
  it("returns the item with its events, newest first", async () => {
    const create = await api("POST", "/items", { title: "detail me" }, await as(BRAXTON));
    const item = (await create.json()) as Item;
    const res = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    const body = (await res.json()) as ItemDetailResponse;
    expect(body.id).toBe(item.id);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]?.type).toBe("created");
  });

  it("404 for an unknown id", async () => {
    const res = await api("GET", "/items/nope", undefined, await as(BRAXTON));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /items/:id", () => {
  it("edits fields and logs an edited event with only changed fields", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "editable", note: "orig" },
      await as(BRAXTON),
    );
    const item = (await create.json()) as Item;

    const res = await api(
      "PATCH",
      `/items/${item.id}`,
      { title: "edited title", note: "orig" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.title).toBe("edited title");

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    const body = (await detail.json()) as ItemDetailResponse;
    const edited = body.events.find((e) => e.type === "edited");
    expect(edited?.payload.changed).toEqual(["title"]);
  });

  it("no-op patch writes no event", async () => {
    const create = await api("POST", "/items", { title: "same", note: "n" }, await as(BRAXTON));
    const item = (await create.json()) as Item;
    await api("PATCH", `/items/${item.id}`, { title: "same" }, await as(BRAXTON));
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    const body = (await detail.json()) as ItemDetailResponse;
    expect(body.events).toHaveLength(1); // only the created event
  });

  it("R4: cannot change size on a look", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "a look", is_look: true },
      await as(BRAXTON),
    );
    const item = (await create.json()) as Item;
    const res = await api("PATCH", `/items/${item.id}`, { size: "1h" }, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });

  it("rejects an unparsable due_at", async () => {
    const create = await api("POST", "/items", { title: "due" }, await as(BRAXTON));
    const item = (await create.json()) as Item;
    const res = await api(
      "PATCH",
      `/items/${item.id}`,
      { due_at: "not a date" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(400);
  });
});
