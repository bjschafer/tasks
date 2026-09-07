import { env } from "cloudflare:test";
import type { Item, ItemDetailResponse, ReviewNextResponse } from "../src/shared/api";
import { startOfLocalDate } from "../src/worker/resurfacing";
import { describe, expect, it } from "vitest";
import { api, as, calendarCalls } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";
const TONY = "anthony@tmaggio.net";

async function create(overrides: Record<string, unknown> = {}): Promise<Item> {
  const response = await api(
    "POST",
    "/items",
    { title: "remember this", ...overrides },
    await as(BRAXTON),
  );
  return (await response.json()) as Item;
}

async function schedule(id: string, date = "2099-06-12", actor = BRAXTON): Promise<Response> {
  return api(
    "POST",
    `/items/${id}/resurface`,
    { date, time_zone: "America/Chicago" },
    await as(actor),
  );
}

async function makeScheduleDue(id: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE item_events
     SET payload = json_set(payload, '$.resurface_at', ?)
     WHERE item_id = ? AND type = 'resurface_scheduled'`,
  )
    .bind("2000-01-01T06:00:00.000Z", id)
    .run();
}

async function review(actor = BRAXTON, assignee = "me"): Promise<ReviewNextResponse> {
  const response = await api(
    "GET",
    `/review/next?assignee=${assignee}&mode=aging`,
    undefined,
    await as(actor),
  );
  return (await response.json()) as ReviewNextResponse;
}

describe("local resurfacing dates", () => {
  it("uses the start of the intended local day across DST boundaries", () => {
    expect(startOfLocalDate("2026-03-08", "America/Chicago")).toBe("2026-03-08T06:00:00.000Z");
    expect(startOfLocalDate("2026-11-01", "America/Chicago")).toBe("2026-11-01T05:00:00.000Z");
  });
});

describe("item resurfacing", () => {
  it("suppresses review until the chosen day, then stays until a decision", async () => {
    const item = await create();
    const scheduled = await schedule(item.id);
    expect(scheduled.status).toBe(200);
    expect((await scheduled.json()) as Item).toMatchObject({
      due_at: null,
      calendar_uid: null,
      resurface: { date: "2099-06-12", time_zone: "America/Chicago" },
    });

    const old = "2000-01-01T00:00:00.000Z";
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(old, item.id)
      .run();
    expect((await review()).item).toBeNull();
    const recent = await api(
      "GET",
      "/review/next?assignee=me&mode=recent",
      undefined,
      await as(BRAXTON),
    );
    expect(((await recent.json()) as ReviewNextResponse).item).toBeNull();

    await makeScheduleDue(item.id);
    expect((await review()).item).toMatchObject({
      id: item.id,
      resurface: { date: "2099-06-12" },
    });
    expect((await review()).item?.id).toBe(item.id);

    await api("POST", `/items/${item.id}/keep`, undefined, await as(BRAXTON));
    expect((await review()).item).toBeNull();
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    expect(((await detail.json()) as ItemDetailResponse).resurface).toBeNull();
  });

  it("reschedules and cancels durably without changing due date or calendar", async () => {
    const item = await create({ due_at: "2099-05-01" });
    const calendar = await api("POST", `/items/${item.id}/calendar`, undefined, await as(BRAXTON));
    const onCalendar = (await calendar.json()) as Item;
    const callsBefore = calendarCalls.length;

    await schedule(item.id, "2099-04-01");
    const rescheduled = await schedule(item.id, "2099-04-15");
    const body = (await rescheduled.json()) as Item;
    expect(body.due_at).toBe("2099-05-01");
    expect(body.calendar_uid).toBe(onCalendar.calendar_uid);
    expect(body.resurface?.date).toBe("2099-04-15");
    expect(calendarCalls).toHaveLength(callsBefore);

    const canceled = await api(
      "DELETE",
      `/items/${item.id}/resurface`,
      undefined,
      await as(BRAXTON),
    );
    expect((await canceled.json()) as Item).toMatchObject({
      due_at: "2099-05-01",
      calendar_uid: onCalendar.calendar_uid,
      resurface: null,
    });
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    expect(((await detail.json()) as ItemDetailResponse).resurface).toBeNull();
    expect(calendarCalls).toHaveLength(callsBefore);
  });

  it("derives metadata beyond the detail endpoint's last 20 events", async () => {
    const item = await create();
    await schedule(item.id);
    await Promise.all(
      Array.from({ length: 25 }, async (_, index) =>
        api("PATCH", `/items/${item.id}`, { note: `edit ${index}` }, await as(BRAXTON)),
      ),
    );

    const response = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    const detail = (await response.json()) as ItemDetailResponse;
    expect(detail.events).toHaveLength(20);
    expect(detail.events.some((event) => event.type === "resurface_scheduled")).toBe(false);
    expect(detail.resurface?.date).toBe("2099-06-12");
  });

  it("travels with reassignment and appears for the recipient when due", async () => {
    await api("GET", "/me", undefined, await as(JACKIE));
    const item = await create();
    await schedule(item.id);
    await api("POST", `/items/${item.id}/reassign`, { to: JACKIE }, await as(BRAXTON));

    const recipientDetail = await api("GET", `/items/${item.id}`, undefined, await as(JACKIE));
    expect(((await recipientDetail.json()) as ItemDetailResponse).resurface?.date).toBe(
      "2099-06-12",
    );
    const recipientRecent = await api(
      "GET",
      "/review/next?assignee=me&mode=recent",
      undefined,
      await as(JACKIE),
    );
    expect(((await recipientRecent.json()) as ReviewNextResponse).item).toBeNull();

    await makeScheduleDue(item.id);
    expect((await review(JACKIE)).item?.id).toBe(item.id);
    expect((await review(BRAXTON)).item).toBeNull();
  });

  it("does not revive a consumed schedule after drop and restore", async () => {
    const item = await create();
    await schedule(item.id);
    await makeScheduleDue(item.id);
    await api("POST", `/items/${item.id}/drop`, {}, await as(BRAXTON));
    expect((await review()).item).toBeNull();
    await api("POST", `/items/${item.id}/restore`, undefined, await as(BRAXTON));

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(BRAXTON));
    expect(((await detail.json()) as ItemDetailResponse).resurface).toBeNull();
    expect((await review()).item).toBeNull();
  });

  it("enforces backlog state, validation, and guest scope", async () => {
    const nowItem = await create({ size: "15m" });
    await api("POST", `/items/${nowItem.id}/promote`, {}, await as(BRAXTON));
    expect((await schedule(nowItem.id)).status).toBe(409);

    const backlog = await create();
    const invalidDate = await api(
      "POST",
      `/items/${backlog.id}/resurface`,
      { date: "2026-02-30", time_zone: "America/Chicago" },
      await as(BRAXTON),
    );
    expect(invalidDate.status).toBe(400);
    const invalidZone = await api(
      "POST",
      `/items/${backlog.id}/resurface`,
      { date: "2026-10-01", time_zone: "Somewhere/Imaginary" },
      await as(BRAXTON),
    );
    expect(invalidZone.status).toBe(400);

    await api("GET", "/me", undefined, await as(TONY));
    const hidden = await create({ assignee: "anyone", scope: "household" });
    expect((await schedule(hidden.id, "2099-06-12", TONY)).status).toBe(404);
    const shared = await create({ assignee: "anyone", scope: "all" });
    expect((await schedule(shared.id, "2099-06-12", TONY)).status).toBe(200);
    await makeScheduleDue(shared.id);
    expect((await review(TONY, "anyone")).item?.id).toBe(shared.id);
  });
});
