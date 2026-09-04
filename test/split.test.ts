import type { Item, ItemDetailResponse, SplitResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as, calendarCalls } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";
const TONY = "anthony@tmaggio.net";

async function createItem(overrides: Record<string, unknown> = {}, actor = BRAXTON): Promise<Item> {
  const res = await api("POST", "/items", { title: "blob", ...overrides }, await as(actor));
  return (await res.json()) as Item;
}

async function eventsFor(id: string, actor = BRAXTON) {
  const detail = await api("GET", `/items/${id}`, undefined, await as(actor));
  return ((await detail.json()) as ItemDetailResponse).events;
}

describe("split", () => {
  it("drops the original with reason split and into, and lands children in backlog", async () => {
    const item = await createItem({ title: "big captured blob" });
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      {
        items: [
          { title: "task one", size: "15m", note: "first" },
          { title: "task two", size: "1h" },
        ],
      },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SplitResponse;

    expect(body.item.id).toBe(item.id);
    expect(body.item.state).toBe("dropped");
    expect(body.item.completed_at).not.toBeNull();

    expect(body.items).toHaveLength(2);
    const titles = body.items.map((i) => i.title).sort();
    expect(titles).toEqual(["task one", "task two"]);
    for (const child of body.items) {
      expect(child.state).toBe("backlog");
      expect(child.spawned_from).toBe(item.id);
      expect(child.assignee).toBe(item.assignee);
      expect(child.scope).toBe(item.scope);
    }
    const withNote = body.items.find((i) => i.title === "task one");
    expect(withNote?.note).toBe("first");

    const originalEvents = await eventsFor(item.id);
    const dropped = originalEvents.find((e) => e.type === "dropped");
    expect(dropped?.payload.reason).toBe("split");
    expect(dropped?.payload.into).toEqual(expect.arrayContaining(body.items.map((i) => i.id)));

    for (const child of body.items) {
      const childEvents = await eventsFor(child.id);
      const created = childEvents.find((e) => e.type === "created");
      expect(created?.payload.source).toBe("split");
    }
  });

  it("400 on an empty items array", async () => {
    const item = await createItem();
    const res = await api("POST", `/items/${item.id}/split`, { items: [] }, await as(BRAXTON));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });

  it("400 on a bad size", async () => {
    const item = await createItem();
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "eventually" }] },
      await as(BRAXTON),
    );
    expect(res.status).toBe(400);
  });

  it("409 invalid_transition on a done item", async () => {
    const item = await createItem();
    await api("POST", `/items/${item.id}/complete`, {}, await as(BRAXTON));
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "15m" }] },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });

  it("preserves 'anyone' as the assignee of the children when the original was unassigned", async () => {
    const item = await createItem({ assignee: "anyone", scope: "all" });
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "15m" }] },
      await as(BRAXTON),
    );
    const body = (await res.json()) as SplitResponse;
    expect(body.items[0]?.assignee).toBe("anyone");
  });

  it("404 when a guest tries to split a household item", async () => {
    const item = await createItem({ scope: "household" });
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "15m" }] },
      await as(TONY),
    );
    expect(res.status).toBe(404);
  });

  it("guest can split an 'all'-scoped item", async () => {
    const item = await createItem({ scope: "all", assignee: JACKIE });
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "15m" }] },
      await as(TONY),
    );
    expect(res.status).toBe(200);
  });

  it("deletes the calendar event when the original was on the calendar", async () => {
    const item = await createItem({ due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;
    const res = await api(
      "POST",
      `/items/${item.id}/split`,
      { items: [{ title: "x", size: "15m" }] },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SplitResponse;
    expect(body.item.calendar_uid).toBeNull();
    expect(calendarCalls.some((c) => c.method === "DELETE")).toBe(true);
  });
});
