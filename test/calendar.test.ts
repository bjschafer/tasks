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

describe("calendar write-through (spec §8)", () => {
  it("PUTs an all-day VEVENT when due_at is a bare date", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "trash day", note: "roll the bin out", due_at: "2026-09-10" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(201);
    const item = (await res.json()) as Item;
    expect(item.calendar_uid).toBe(item.id);

    expect(calendarCalls).toHaveLength(1);
    const call = calendarCalls[0];
    expect(call?.method).toBe("PUT");
    expect(call?.url).toBe(`https://caldav.test/cal/${item.id}.ics`);
    expect(call?.headers.authorization).toBe(`Basic ${btoa("u:p")}`);
    expect(call?.body).toContain(`UID:${item.id}`);
    expect(call?.body).toContain("SUMMARY:trash day");
    expect(call?.body).toContain("DTSTART;VALUE=DATE:20260910");
    expect(call?.body).toContain("DTEND;VALUE=DATE:20260911");

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    const body = (await detail.json()) as ItemDetailResponse;
    expect(body.events.some((e) => e.type === "calendar_written")).toBe(true);
  });

  it("PUTs a timed VEVENT with a 30-minute window for a full timestamp", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "call the plumber", due_at: "2026-09-10T15:00:00.000Z" },
      await as(BRAXTON),
    );
    const item = (await res.json()) as Item;
    const call = calendarCalls[0];
    expect(call?.body).toContain("DTSTART:20260910T150000Z");
    expect(call?.body).toContain("DTEND:20260910T153000Z");
    void item;
  });

  it("DELETEs the event when due_at is cleared via PATCH", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "reschedule me", due_at: "2026-09-10" },
      await as(BRAXTON),
    );
    const item = (await create.json()) as Item;
    calendarCalls.length = 0;

    const res = await api("PATCH", `/items/${item.id}`, { due_at: null }, await as(BRAXTON));
    expect(res.status).toBe(200);
    const updated = (await res.json()) as Item;
    expect(updated.calendar_uid).toBeNull();

    expect(calendarCalls).toHaveLength(1);
    expect(calendarCalls[0]?.method).toBe("DELETE");
  });

  it("DELETEs the event when the item is dropped", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "drop with cal", due_at: "2026-09-10" },
      await as(BRAXTON),
    );
    const item = (await create.json()) as Item;
    calendarCalls.length = 0;

    const res = await api("POST", `/items/${item.id}/drop`, {}, await as(BRAXTON));
    expect(res.status).toBe(200);
    const dropped = (await res.json()) as Item;
    expect(dropped.calendar_uid).toBeNull();
    expect(calendarCalls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("returns calendar_failed with the saved item on a non-2xx response", async () => {
    setCalendarResponseStatus(500);
    const res = await api(
      "POST",
      "/items",
      { title: "will fail", due_at: "2026-09-10" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; item: Item };
    expect(body.error).toBe("calendar_failed");
    expect(body.item.title).toBe("will fail");
    expect(body.item.calendar_uid).toBeNull();

    const detail = await api("GET", `/items/${body.item.id}`, undefined, await as(BRAXTON));
    const detailBody = (await detail.json()) as ItemDetailResponse;
    expect(detailBody.events.some((e) => e.type === "calendar_error")).toBe(true);
  });

  it("returns calendar_failed on a network error", async () => {
    setCalendarNetworkError("boom");
    const res = await api(
      "POST",
      "/items",
      { title: "network down", due_at: "2026-09-10" },
      await as(BRAXTON),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "calendar_failed" });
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
