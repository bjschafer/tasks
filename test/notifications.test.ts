import type { Item, NotificationsResponse, SeenResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";
const ANTHONY = "anthony@tmaggio.net"; // seeded guest

async function createItem(overrides: Record<string, unknown> = {}, actor = BRAXTON): Promise<Item> {
  const res = await api("POST", "/items", { title: "item", ...overrides }, await as(actor));
  return (await res.json()) as Item;
}

async function inboxFor(email: string): Promise<NotificationsResponse> {
  const res = await api("GET", "/notifications", undefined, await as(email));
  expect(res.status).toBe(200);
  return (await res.json()) as NotificationsResponse;
}

describe("notifications inbox (spec §14.1, §14.7)", () => {
  it("a reassignment shows in the recipient's inbox as assigned, not the actor's", async () => {
    const item = await createItem({}, JACKIE);
    await api("POST", `/items/${item.id}/reassign`, { to: BRAXTON }, await as(JACKIE));

    const braxton = await inboxFor(BRAXTON);
    expect(braxton.notifications).toHaveLength(1);
    expect(braxton.notifications[0]).toMatchObject({ reason: "assigned" });
    expect(braxton.notifications[0]?.event.type).toBe("reassigned");
    expect(braxton.notifications[0]?.item.id).toBe(item.id);

    const jackie = await inboxFor(JACKIE);
    expect(jackie.notifications).toHaveLength(0);
  });

  it("reassigning to yourself notifies nobody", async () => {
    const item = await createItem({}, BRAXTON);
    await api("POST", `/items/${item.id}/reassign`, { to: BRAXTON }, await as(BRAXTON));
    expect((await inboxFor(BRAXTON)).notifications).toHaveLength(0);
  });

  it("reassigning to anyone notifies nobody", async () => {
    const item = await createItem({}, JACKIE);
    await api("POST", `/items/${item.id}/reassign`, { to: "anyone" }, await as(JACKIE));
    expect((await inboxFor(BRAXTON)).notifications).toHaveLength(0);
  });

  it("completing an item notifies whoever created it, unless they completed it themselves", async () => {
    const item = await createItem({ assignee: JACKIE }, BRAXTON);
    await api("POST", `/items/${item.id}/complete`, {}, await as(JACKIE));

    const braxton = await inboxFor(BRAXTON);
    const forItem = braxton.notifications.filter((n) => n.item.id === item.id);
    expect(forItem).toHaveLength(1);
    expect(forItem[0]).toMatchObject({ reason: "finished" });
    expect(forItem[0]?.event.type).toBe("completed");

    const own = await createItem({}, BRAXTON);
    await api("POST", `/items/${own.id}/complete`, {}, await as(BRAXTON));
    const braxtonAfter = await inboxFor(BRAXTON);
    expect(braxtonAfter.notifications.map((n) => n.item.id)).not.toContain(own.id);
  });

  it("dropping an item notifies whoever created it, unless they dropped it themselves", async () => {
    const item = await createItem({ assignee: JACKIE }, BRAXTON);
    await api("POST", `/items/${item.id}/drop`, {}, await as(JACKIE));

    const forItem = (await inboxFor(BRAXTON)).notifications.filter((n) => n.item.id === item.id);
    expect(forItem).toHaveLength(1);
    expect(forItem[0]?.event.type).toBe("dropped");
    expect(forItem[0]?.reason).toBe("finished");
  });

  it("an item created for anyone and later reassigned shows one notification, not its creation", async () => {
    const item = await createItem({ assignee: "anyone" }, JACKIE);
    await api("POST", `/items/${item.id}/reassign`, { to: BRAXTON }, await as(JACKIE));

    const forItem = (await inboxFor(BRAXTON)).notifications.filter((n) => n.item.id === item.id);
    expect(forItem).toHaveLength(1);
    expect(forItem[0]?.event.type).toBe("reassigned");
  });

  it("an item created directly for someone else notifies them", async () => {
    const item = await createItem({ assignee: BRAXTON }, JACKIE);
    const forItem = (await inboxFor(BRAXTON)).notifications.filter((n) => n.item.id === item.id);
    expect(forItem).toHaveLength(1);
    expect(forItem[0]?.event.type).toBe("created");
    expect(forItem[0]?.reason).toBe("assigned");
  });

  it("an item created for yourself does not notify you", async () => {
    const item = await createItem({ assignee: BRAXTON }, BRAXTON);
    const forItem = (await inboxFor(BRAXTON)).notifications.filter((n) => n.item.id === item.id);
    expect(forItem).toHaveLength(0);
  });

  it("the housemate's inbox contains no scope='household' item", async () => {
    await createItem({ assignee: ANTHONY }, BRAXTON); // default scope: household
    const shared = await createItem({ scope: "all", assignee: ANTHONY }, BRAXTON);

    const guest = await inboxFor(ANTHONY);
    expect(guest.notifications.map((n) => n.item.id)).toEqual([shared.id]);
  });

  it("unread counts the whole window and seen resets it", async () => {
    const item = await createItem({}, JACKIE);
    await api("POST", `/items/${item.id}/reassign`, { to: BRAXTON }, await as(JACKIE));

    const before = await inboxFor(BRAXTON);
    expect(before.unread).toBe(1);
    expect(before.notifications[0]?.unread).toBe(true);
    expect(before.seen_at).toBeNull();

    const seenRes = await api("POST", "/notifications/seen", {}, await as(BRAXTON));
    expect(seenRes.status).toBe(200);

    const after = await inboxFor(BRAXTON);
    expect(after.unread).toBe(0);
    expect(after.notifications[0]?.unread).toBe(false);
    expect(after.seen_at).not.toBeNull();
  });

  it("limit is clamped rather than rejected", async () => {
    const res = await api("GET", "/notifications?limit=500", undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
  });
});

describe("POST /notifications/seen", () => {
  it("never moves the mark backwards", async () => {
    const first = await api(
      "POST",
      "/notifications/seen",
      { at: "2026-01-05T00:00:00.000Z" },
      await as(BRAXTON),
    );
    expect(first.status).toBe(200);
    expect(((await first.json()) as SeenResponse).seen_at).toBe("2026-01-05T00:00:00.000Z");

    const second = await api(
      "POST",
      "/notifications/seen",
      { at: "2026-01-01T00:00:00.000Z" },
      await as(BRAXTON),
    );
    expect(second.status).toBe(200);
    expect(((await second.json()) as SeenResponse).seen_at).toBe("2026-01-05T00:00:00.000Z");
  });

  it("defaults to now and rejects an invalid timestamp", async () => {
    const bad = await api("POST", "/notifications/seen", { at: "not-a-date" }, await as(BRAXTON));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "bad_request" });

    const ok = await api("POST", "/notifications/seen", {}, await as(BRAXTON));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as SeenResponse;
    expect(typeof body.seen_at).toBe("string");
    expect(Number.isNaN(Date.parse(body.seen_at))).toBe(false);
  });
});
