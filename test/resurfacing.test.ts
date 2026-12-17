import { env } from "cloudflare:test";
import type { Item, ItemDetailResponse, ReviewNextResponse } from "../src/shared/api";
import { startOfLocalDate } from "../src/worker/resurfacing";
import { describe, expect, it } from "vitest";
import { api, as, OWNER } from "./helpers";

async function create(overrides: Record<string, unknown> = {}): Promise<Item> {
  const response = await api(
    "POST",
    "/items",
    { title: "remember this", ...overrides },
    await as(OWNER),
  );
  return (await response.json()) as Item;
}

async function schedule(id: string, date = "2099-06-12"): Promise<Response> {
  return api(
    "POST",
    `/items/${id}/resurface`,
    { date, time_zone: "America/Chicago" },
    await as(OWNER),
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

async function review(): Promise<ReviewNextResponse> {
  const response = await api("GET", "/review/next?mode=aging", undefined, await as(OWNER));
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
      resurface: { date: "2099-06-12", time_zone: "America/Chicago" },
    });

    const old = "2000-01-01T00:00:00.000Z";
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(old, item.id)
      .run();
    expect((await review()).item).toBeNull();
    const recent = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    expect(((await recent.json()) as ReviewNextResponse).item).toBeNull();

    await makeScheduleDue(item.id);
    expect((await review()).item).toMatchObject({
      id: item.id,
      resurface: { date: "2099-06-12" },
    });
    expect((await review()).item?.id).toBe(item.id);

    await api("POST", `/items/${item.id}/keep`, undefined, await as(OWNER));
    expect((await review()).item).toBeNull();
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    expect(((await detail.json()) as ItemDetailResponse).resurface).toBeNull();
  });

  it("reschedules and cancels durably without changing the due date", async () => {
    const item = await create({ due_at: "2099-05-01" });

    await schedule(item.id, "2099-04-01");
    const rescheduled = await schedule(item.id, "2099-04-15");
    const body = (await rescheduled.json()) as Item;
    expect(body.due_at).toBe("2099-05-01");
    expect(body.resurface?.date).toBe("2099-04-15");

    const canceled = await api("DELETE", `/items/${item.id}/resurface`, undefined, await as(OWNER));
    expect((await canceled.json()) as Item).toMatchObject({
      due_at: "2099-05-01",
      resurface: null,
    });
    const detail = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    expect(((await detail.json()) as ItemDetailResponse).resurface).toBeNull();
  });

  it("derives metadata beyond the detail endpoint's last 20 events", async () => {
    const item = await create();
    await schedule(item.id);
    await Promise.all(
      Array.from({ length: 25 }, async (_, index) =>
        api("PATCH", `/items/${item.id}`, { note: `edit ${index}` }, await as(OWNER)),
      ),
    );

    const response = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    const detail = (await response.json()) as ItemDetailResponse;
    expect(detail.events).toHaveLength(20);
    expect(detail.events.some((event) => event.type === "resurface_scheduled")).toBe(false);
    expect(detail.resurface?.date).toBe("2099-06-12");
  });

  it("does not revive a consumed schedule after drop and restore", async () => {
    const item = await create();
    await schedule(item.id);
    await makeScheduleDue(item.id);
    await api("POST", `/items/${item.id}/drop`, {}, await as(OWNER));
    expect((await review()).item).toBeNull();
    await api("POST", `/items/${item.id}/restore`, undefined, await as(OWNER));

    const detail = await api("GET", `/items/${item.id}`, undefined, await as(OWNER));
    expect(((await detail.json()) as ItemDetailResponse).resurface).toBeNull();
    expect((await review()).item).toBeNull();
  });

  it("enforces backlog state and validation", async () => {
    const nowItem = await create({ size: "15m" });
    await api("POST", `/items/${nowItem.id}/promote`, {}, await as(OWNER));
    expect((await schedule(nowItem.id)).status).toBe(409);

    const backlog = await create();
    const invalidDate = await api(
      "POST",
      `/items/${backlog.id}/resurface`,
      { date: "2026-02-30", time_zone: "America/Chicago" },
      await as(OWNER),
    );
    expect(invalidDate.status).toBe(400);
    const invalidZone = await api(
      "POST",
      `/items/${backlog.id}/resurface`,
      { date: "2026-10-01", time_zone: "Somewhere/Imaginary" },
      await as(OWNER),
    );
    expect(invalidZone.status).toBe(400);
  });
});
