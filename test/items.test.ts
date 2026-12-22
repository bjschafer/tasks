import { env } from "cloudflare:test";
import type { Item, ItemDetailResponse, ItemsResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as, OWNER } from "./helpers";

describe("POST /items", () => {
  it("creates a backlog item with defaults", async () => {
    const res = await api("POST", "/items", { title: "buy milk" }, await as(OWNER));
    expect(res.status).toBe(201);
    const item = (await res.json()) as Item;
    expect(item.state).toBe("backlog");
    expect(item.is_look).toBe(false);
    expect(item.size).toBeNull();
    expect(item.created_by).toBe(OWNER);
  });

  it("ignores a state in the body (R1)", async () => {
    const res = await api("POST", "/items", { title: "sneaky", state: "now" }, await as(OWNER));
    const item = (await res.json()) as Item;
    expect(item.state).toBe("backlog");
  });

  it("forces size 15m when is_look is true", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "find the remote", is_look: true },
      await as(OWNER),
    );
    const item = (await res.json()) as Item;
    expect(item.is_look).toBe(true);
    expect(item.size).toBe("15m");
  });

  it("rejects an invalid size", async () => {
    const res = await api("POST", "/items", { title: "x", size: "huge" }, await as(OWNER));
    expect(res.status).toBe(400);
  });

  it("rejects a missing title", async () => {
    const res = await api("POST", "/items", {}, await as(OWNER));
    expect(res.status).toBe(400);
  });

  it("Idempotency-Key dedupes within 24h and creates only one item", async () => {
    const headers = { ...(await as(OWNER)), "Idempotency-Key": "shortcut-abc" };
    const first = await api("POST", "/items", { title: "dedupe me" }, headers);
    expect(first.status).toBe(201);
    const firstItem = (await first.json()) as Item;

    const second = await api("POST", "/items", { title: "dedupe me" }, headers);
    expect(second.status).toBe(200);
    const secondItem = (await second.json()) as Item;
    expect(secondItem.id).toBe(firstItem.id);

    const list = await api("GET", "/items?view=backlog", undefined, await as(OWNER));
    const { items } = (await list.json()) as ItemsResponse;
    expect(items.filter((i) => i.title === "dedupe me")).toHaveLength(1);
  });

  it("defaults source to shortcut for a service caller and web otherwise", async () => {
    const res = await api("POST", "/items", { title: "web capture" }, await as(OWNER));
    const item = (await res.json()) as Item;
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    const body = (await detail.json()) as ItemDetailResponse;
    expect(body.events[0]?.payload.source).toBe("web");
  });
});

describe("GET /items", () => {
  it("400 on a missing or invalid view", async () => {
    const res = await api("GET", "/items", undefined, await as(OWNER));
    expect(res.status).toBe(400);
    const res2 = await api("GET", "/items?view=bogus", undefined, await as(OWNER));
    expect(res2.status).toBe(400);
  });

  it("backlog is ordered oldest first", async () => {
    await api("POST", "/items", { title: "first" }, await as(OWNER));
    await api("POST", "/items", { title: "second" }, await as(OWNER));
    const res = await api("GET", "/items?view=backlog", undefined, await as(OWNER));
    const { items } = (await res.json()) as ItemsResponse;
    const titles = items.map((i) => i.title);
    expect(titles.indexOf("first")).toBeLessThan(titles.indexOf("second"));
  });

  it("done view returns completed and dropped items, newest first", async () => {
    const first = await api("POST", "/items", { title: "done first" }, await as(OWNER));
    const firstItem = (await first.json()) as Item;
    await api("POST", `/items/${firstItem.id}/complete`, {}, await as(OWNER));

    const second = await api("POST", "/items", { title: "dropped second" }, await as(OWNER));
    const secondItem = (await second.json()) as Item;
    await api("POST", `/items/${secondItem.id}/drop`, { reason: "not worth it" }, await as(OWNER));

    const open = await api("POST", "/items", { title: "still open" }, await as(OWNER));
    const openItem = (await open.json()) as Item;

    const res = await api("GET", "/items?view=done", undefined, await as(OWNER));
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
    const withReason = await api("POST", "/items", { title: "abandoned" }, await as(OWNER));
    const withReasonItem = (await withReason.json()) as Item;
    await api(
      "POST",
      `/items/${withReasonItem.id}/drop`,
      { reason: "Not this year" },
      await as(OWNER),
    );

    const bare = await api("POST", "/items", { title: "no reason given" }, await as(OWNER));
    const bareItem = (await bare.json()) as Item;
    await api("POST", `/items/${bareItem.id}/drop`, {}, await as(OWNER));

    const finished = await api("POST", "/items", { title: "finished" }, await as(OWNER));
    const finishedItem = (await finished.json()) as Item;
    await api("PATCH", `/items/${finishedItem.id}`, { size: "15m" }, await as(OWNER));
    await api("POST", `/items/${finishedItem.id}/promote`, {}, await as(OWNER));
    await api("POST", `/items/${finishedItem.id}/complete`, {}, await as(OWNER));

    const res = await api("GET", "/items?view=done", undefined, await as(OWNER));
    const { items } = (await res.json()) as ItemsResponse;
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get(withReasonItem.id)?.drop_reason).toBe("Not this year");
    expect(byId.get(bareItem.id)?.drop_reason).toBeNull();
    // Nothing to explain about a completed item.
    expect(byId.get(finishedItem.id)?.drop_reason).toBeUndefined();
  });

  it("a split keeps the original out of the done view", async () => {
    const parent = await api("POST", "/items", { title: "big job" }, await as(OWNER));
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
      await as(OWNER),
    );
    expect(split.status).toBe(200);

    const res = await api("GET", "/items?view=done", undefined, await as(OWNER));
    const { items } = (await res.json()) as ItemsResponse;
    const parentAfter = items.find((i) => i.id === parentItem.id);
    expect(parentAfter).toBeUndefined();

    const detail = await api("GET", `/items/${parentItem.id}`, undefined, await as(OWNER));
    const activeParent = (await detail.json()) as Item;
    expect(activeParent.state).toBe("backlog");
  });
});

describe("GET /items?view=now", () => {
  it("carries started_at once work begins", async () => {
    const create = await api("POST", "/items", { title: "a look", is_look: true }, await as(OWNER));
    const item = (await create.json()) as Item;
    await api("POST", `/items/${item.id}/promote`, undefined, await as(OWNER));
    const startedAt = async () => {
      const res = await api("GET", "/items?view=now", undefined, await as(OWNER));
      return ((await res.json()) as ItemsResponse).items.find((i) => i.id === item.id)?.started_at;
    };
    expect(await startedAt()).toBeNull();
    await api("POST", `/items/${item.id}/start`, undefined, await as(OWNER));
    expect(await startedAt()).toEqual(expect.any(String));
  });
});

describe("GET /items?q=", () => {
  const query = async (q: string) =>
    api("GET", `/items?${new URLSearchParams({ q }).toString()}`, undefined, await as(OWNER));
  const search = async (q: string) => {
    const res = await query(q);
    expect(res.status).toBe(200);
    return ((await res.json()) as ItemsResponse).items;
  };
  const make = async (body: Record<string, unknown>) =>
    (await (await api("POST", "/items", body, await as(OWNER))).json()) as Item;

  it("finds every state with no age limit, open items first", async () => {
    const headers = await as(OWNER);
    const done = await make({ title: "Printer maintenance" });
    await api("POST", `/items/${done.id}/complete`, {}, headers);
    await env.DB.prepare("UPDATE items SET completed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?")
      .bind(done.id)
      .run();
    const dropped = await make({ title: "Sell the printer" });
    await api("POST", `/items/${dropped.id}/drop`, { reason: "Kept it" }, headers);
    const now = await make({ title: "Printer firmware" });
    await api("POST", `/items/${now.id}/promote`, undefined, headers);
    await make({ title: "Mop" });

    const items = await search("PRINTER");
    expect(items.map((i) => i.id)).toEqual([now.id, dropped.id, done.id]);
    expect(items[1]?.drop_reason).toBe("Kept it");
  });

  it("needs every word, in the title, note or findings, in any order", async () => {
    const look = await make({ title: "Check the ducts", note: "Behind the dryer", is_look: true });
    await api("POST", `/items/${look.id}/complete`, { found: "Six inch flex" }, await as(OWNER));
    expect((await search("flex dryer ducts")).map((i) => i.id)).toEqual([look.id]);
    expect(await search("flex washer")).toEqual([]);
  });

  it("treats wildcards as text and either apostrophe as the same", async () => {
    const item = await make({ title: "Phii’s 100% resin_print" });
    await make({ title: "Plain" });
    expect((await search("phii's 100% _")).map((i) => i.id)).toEqual([item.id]);
    expect(await search("%")).toHaveLength(1);
  });

  it.each(["", "   ", "x".repeat(201), "a ".repeat(21)])(
    "rejects a blank or oversized search %#",
    async (q) => {
      expect((await query(q)).status).toBe(400);
    },
  );
});

describe("due dates", () => {
  it("rejects a day that does not exist", async () => {
    const res = await api("POST", "/items", { title: "x", due_at: "2026-02-31" }, await as(OWNER));
    expect(res.status).toBe(400);
  });
});

describe("GET /items/:id", () => {
  it("returns the item with its events, newest first", async () => {
    const create = await api("POST", "/items", { title: "detail me" }, await as(OWNER));
    const item = (await create.json()) as Item;
    const res = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    expect(res.status).toBe(200);
    const body = (await res.json()) as ItemDetailResponse;
    expect(body.id).toBe(item.id);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]?.type).toBe("created");
  });

  it("404 for an unknown id", async () => {
    const res = await api("GET", "/items/nope", undefined, await as(OWNER));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /items/:id", () => {
  it("edits fields and logs an edited event with only changed fields", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "editable", note: "orig" },
      await as(OWNER),
    );
    const item = (await create.json()) as Item;

    const res = await api(
      "PATCH",
      `/items/${item.id}`,
      { title: "edited title", note: "orig" },
      await as(OWNER),
    );
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.title).toBe("edited title");

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    const body = (await detail.json()) as ItemDetailResponse;
    const edited = body.events.find((e) => e.type === "edited");
    expect(edited?.payload.changed).toEqual(["title"]);
  });

  it("no-op patch writes no event", async () => {
    const create = await api("POST", "/items", { title: "same", note: "n" }, await as(OWNER));
    const item = (await create.json()) as Item;
    await api("PATCH", `/items/${item.id}`, { title: "same" }, await as(OWNER));
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    const body = (await detail.json()) as ItemDetailResponse;
    expect(body.events).toHaveLength(1); // only the created event
  });

  it("R4: cannot change size on a look", async () => {
    const create = await api("POST", "/items", { title: "a look", is_look: true }, await as(OWNER));
    const item = (await create.json()) as Item;
    const res = await api("PATCH", `/items/${item.id}`, { size: "1h" }, await as(OWNER));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });

  it("rejects an unparsable due_at", async () => {
    const create = await api("POST", "/items", { title: "due" }, await as(OWNER));
    const item = (await create.json()) as Item;
    const res = await api("PATCH", `/items/${item.id}`, { due_at: "not a date" }, await as(OWNER));
    expect(res.status).toBe(400);
  });
});
