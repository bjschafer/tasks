import type { Item, ItemDetailResponse, SplitResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as, OWNER } from "./helpers";

async function createItem(overrides: Record<string, unknown> = {}): Promise<Item> {
  const res = await api("POST", "/items", { title: "blob", ...overrides }, await as(OWNER));
  return (await res.json()) as Item;
}

async function eventsFor(id: string) {
  const detail = await api("GET", `/items/${id}`, undefined, await as(OWNER));
  return ((await detail.json()) as ItemDetailResponse).events;
}

describe("split", () => {
  it("keeps the original active, records the split, and lands new items in backlog", async () => {
    const item = await createItem({
      title: "big captured blob",
      note: "keep this context",
      size: "1h",
      due_at: "2026-09-10",
    });
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      {
        items: [
          { title: "task one", size: "15m", note: "first" },
          { title: "task two", size: "1h" },
        ],
      },
      await as(OWNER),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SplitResponse;

    expect(body.item.id).toBe(item.id);
    expect(body.item).toMatchObject({
      state: "backlog",
      title: "big captured blob",
      note: "keep this context",
      size: "1h",
      due_at: "2026-09-10",
      completed_at: null,
    });

    expect(body.items).toHaveLength(2);
    const titles = body.items.map((i) => i.title).sort();
    expect(titles).toEqual(["task one", "task two"]);
    for (const child of body.items) {
      expect(child.state).toBe("backlog");
      expect(child.spawned_from).toBe(item.id);
    }
    const withNote = body.items.find((i) => i.title === "task one");
    expect(withNote?.note).toBe("first");

    const originalEvents = await eventsFor(item.id);
    const split = originalEvents.find((e) => e.type === "split");
    expect(split?.payload.into).toEqual(expect.arrayContaining(body.items.map((i) => i.id)));
    expect(originalEvents.some((e) => e.type === "dropped")).toBe(false);

    for (const child of body.items) {
      const childEvents = await eventsFor(child.id);
      const created = childEvents.find((e) => e.type === "created");
      expect(created?.payload.source).toBe("split");
    }
  });

  it("400 on an empty items array", async () => {
    const item = await createItem();
    const res = await api("POST", `/items/${item.id}/split`, { items: [] }, await as(OWNER));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });

  it("keeps a Now item in Now", async () => {
    const item = await createItem({ size: "15m" });
    await api("POST", `/items/${item.id}/promote`, {}, await as(OWNER));

    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "separate work", size: "15m" }] },
      await as(OWNER),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SplitResponse;
    expect(body.item.state).toBe("now");
    expect(body.item.promoted_at).not.toBeNull();
  });

  it("400 on a bad size", async () => {
    const item = await createItem();
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "eventually" }] },
      await as(OWNER),
    );
    expect(res.status).toBe(400);
  });

  it("409 invalid_transition on a done item", async () => {
    const item = await createItem();
    await api("POST", `/items/${item.id}/complete`, {}, await as(OWNER));
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "15m" }] },
      await as(OWNER),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });
});
