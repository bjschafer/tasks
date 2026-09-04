import type { Item, ItemDetailResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import {
  api,
  as,
  calendarCalls,
  setCalendarNetworkError,
  setCalendarResponseStatus,
} from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";

async function createItem(overrides: Record<string, unknown> = {}): Promise<Item> {
  const res = await api("POST", "/items", { title: "item", ...overrides }, await as(BRAXTON));
  return (await res.json()) as Item;
}

async function eventsFor(id: string) {
  const detail = await api("GET", `/items/${id}`, undefined, await as(BRAXTON));
  return ((await detail.json()) as ItemDetailResponse).events;
}

describe("the calendar is opt-in (R9)", () => {
  it("writes nothing for a due_at on its own", async () => {
    const item = await createItem({ title: "trash day", due_at: "2026-09-10" });
    expect(item.due_at).toBe("2026-09-10");
    expect(item.calendar_uid).toBeNull();
    expect(calendarCalls).toHaveLength(0);
  });

  it("PUTs an all-day VEVENT when an item is put on the calendar", async () => {
    const item = await createItem({
      title: "trash day",
      note: "roll the bin out",
      due_at: "2026-09-10",
    });
    const res = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    const onCal = (await res.json()) as Item;
    expect(onCal.calendar_uid).toBe(item.id);

    expect(calendarCalls).toHaveLength(1);
    const call = calendarCalls[0];
    expect(call?.method).toBe("PUT");
    expect(call?.url).toBe(`https://caldav.test/cal/${item.id}.ics`);
    expect(call?.headers.authorization).toBe(`Basic ${btoa("u:p")}`);
    expect(call?.body).toContain(`UID:${item.id}`);
    expect(call?.body).toContain("SUMMARY:trash day");
    expect(call?.body).toContain("DTSTART;VALUE=DATE:20260910");
    expect(call?.body).toContain("DTEND;VALUE=DATE:20260911");

    const events = await eventsFor(item.id);
    expect(events.some((e) => e.type === "calendar_written")).toBe(true);
  });

  it("PUTs a timed VEVENT with a 30-minute window for a full timestamp", async () => {
    const item = await createItem({
      title: "call the plumber",
      due_at: "2026-09-10T15:00:00.000Z",
      calendar: true,
    });
    expect(item.calendar_uid).toBe(item.id);
    const call = calendarCalls[0];
    expect(call?.body).toContain("DTSTART:20260910T150000Z");
    expect(call?.body).toContain("DTEND:20260910T153000Z");
  });

  it("returns needs_due when the item has no date, and writes nothing", async () => {
    const item = await createItem({ title: "someday" });
    const res = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "needs_due" });
    expect(calendarCalls).toHaveLength(0);
  });

  it("rejects POST /items with calendar and no due_at, creating nothing", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "no date", calendar: true },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "needs_due" });
    expect(calendarCalls).toHaveLength(0);

    const list = await api("GET", "/items?view=backlog", undefined, await as(BRAXTON));
    const { items } = (await list.json()) as { items: Item[] };
    expect(items.some((i) => i.title === "no date")).toBe(false);
  });

  it("refuses to put a done or dropped item on the calendar", async () => {
    const item = await createItem({ size: "1h", due_at: "2026-09-10" });
    await api("POST", `/items/${item.id}/drop`, {}, await as(BRAXTON));
    const res = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "invalid_transition" });
  });

  it("DELETEs the event when the item is taken off the calendar", async () => {
    const item = await createItem({ due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;

    const res = await api("DELETE", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Item).calendar_uid).toBeNull();
    expect(calendarCalls).toHaveLength(1);
    expect(calendarCalls[0]?.method).toBe("DELETE");

    const events = await eventsFor(item.id);
    expect(events.some((e) => e.type === "calendar_deleted")).toBe(true);
  });

  it("is a no-op to take an item off the calendar it was never on", async () => {
    const item = await createItem({ due_at: "2026-09-10" });
    const res = await api("DELETE", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Item).calendar_uid).toBeNull();
    expect(calendarCalls).toHaveLength(0);
  });
});

describe("changes to an item already on the calendar (spec §8)", () => {
  it("rewrites the VEVENT when due_at moves", async () => {
    const item = await createItem({ due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;

    const res = await api(
      "PATCH",
      `/items/${item.id}`,
      { due_at: "2026-09-12" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    expect(calendarCalls).toHaveLength(1);
    expect(calendarCalls[0]?.method).toBe("PUT");
    expect(calendarCalls[0]?.body).toContain("DTSTART;VALUE=DATE:20260912");
  });

  it("takes it off the calendar when due_at is cleared", async () => {
    const item = await createItem({ due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;

    const res = await api("PATCH", `/items/${item.id}`, { due_at: null }, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Item).calendar_uid).toBeNull();
    expect(calendarCalls).toHaveLength(1);
    expect(calendarCalls[0]?.method).toBe("DELETE");
  });

  it("rewrites the VEVENT when the title or note changes", async () => {
    const item = await createItem({ title: "old name", due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;

    const res = await api(
      "PATCH",
      `/items/${item.id}`,
      { title: "new name", note: "and a note" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    expect(calendarCalls).toHaveLength(1);
    expect(calendarCalls[0]?.method).toBe("PUT");
    expect(calendarCalls[0]?.body).toContain("SUMMARY:new name");
    expect(calendarCalls[0]?.body).toContain("DESCRIPTION:and a note");
  });

  it("leaves the calendar alone for an edit the VEVENT does not carry", async () => {
    const item = await createItem({ due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;

    const res = await api("PATCH", `/items/${item.id}`, { size: "half_day" }, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(calendarCalls).toHaveLength(0);
  });

  it("saves the edit even when rewriting the VEVENT fails", async () => {
    const item = await createItem({ title: "old name", due_at: "2026-09-10", calendar: true });
    setCalendarResponseStatus(500);

    const res = await api("PATCH", `/items/${item.id}`, { title: "new name" }, await as(BRAXTON));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; item: Item };
    expect(body.error).toBe("calendar_failed");
    expect(body.item.title).toBe("new name");

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    expect(((await detail.json()) as ItemDetailResponse).title).toBe("new name");
  });

  it("leaves the calendar alone when a title changes on an item that is not on it", async () => {
    const item = await createItem({ due_at: "2026-09-10" });
    const res = await api("PATCH", `/items/${item.id}`, { title: "renamed" }, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(calendarCalls).toHaveLength(0);
  });

  it("leaves the calendar alone when due_at moves on an item that is not on it", async () => {
    const item = await createItem({ due_at: "2026-09-10" });
    const res = await api(
      "PATCH",
      `/items/${item.id}`,
      { due_at: "2026-09-12" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    expect(calendarCalls).toHaveLength(0);
  });

  it("DELETEs the event when the item is dropped", async () => {
    const item = await createItem({ due_at: "2026-09-10", calendar: true });
    calendarCalls.length = 0;

    const res = await api("POST", `/items/${item.id}/drop`, {}, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Item).calendar_uid).toBeNull();
    expect(calendarCalls.some((c) => c.method === "DELETE")).toBe(true);
  });
});

describe("calendar failure (spec §7.3)", () => {
  it("returns calendar_failed with the saved item on a non-2xx response", async () => {
    setCalendarResponseStatus(500);
    const res = await api(
      "POST",
      "/items",
      { title: "will fail", due_at: "2026-09-10", calendar: true },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; item: Item };
    expect(body.error).toBe("calendar_failed");
    expect(body.item.title).toBe("will fail");
    // The item exists and is honestly off the calendar, so the add is retryable.
    expect(body.item.calendar_uid).toBeNull();

    const events = await eventsFor(body.item.id);
    expect(events.some((e) => e.type === "calendar_error")).toBe(true);
  });

  it("returns calendar_failed on a network error", async () => {
    const item = await createItem({ due_at: "2026-09-10" });
    setCalendarNetworkError("boom");
    const res = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "calendar_failed" });

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    expect(((await detail.json()) as ItemDetailResponse).calendar_uid).toBeNull();
  });

  it("a retry after a failure succeeds and sets calendar_uid", async () => {
    setCalendarResponseStatus(500);
    const item = await createItem({ due_at: "2026-09-10" });
    const first = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(first.status).toBe(409);

    setCalendarResponseStatus(200);
    const second = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    expect(second.status).toBe(200);
    expect(((await second.json()) as Item).calendar_uid).toBe(item.id);
  });
});

describe("eventUrl normalisation", () => {
  it("collapses doubled slashes and adds the trailing slash Fastmail omits", async () => {
    const { eventUrlForTest } = await import("../src/worker/calendar");
    expect(
      eventUrlForTest("https://caldav.fastmail.com//dav/calendars/user/u@x.com/abc", "01ID"),
    ).toBe("https://caldav.fastmail.com/dav/calendars/user/u@x.com/abc/01ID.ics");
    expect(eventUrlForTest("https://caldav.test/cal/", "01ID")).toBe(
      "https://caldav.test/cal/01ID.ics",
    );
  });
});
