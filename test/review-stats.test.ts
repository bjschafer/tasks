import { env } from "cloudflare:test";
import type { Item, ReviewNextResponse, StatsResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";

describe("GET /review/next", () => {
  it("returns null/0 when nothing is untouched for 7 days", async () => {
    const create = await api("POST", "/items", { title: "fresh" }, await as(BRAXTON));
    const item = (await create.json()) as Item;
    void item;

    const res = await api("GET", "/review/next?assignee=me", undefined, await as(BRAXTON));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body).toEqual({ item: null, remaining: 0 });
  });

  it("surfaces the oldest backlog item last touched 7+ days ago", async () => {
    const create = await api("POST", "/items", { title: "stale" }, await as(BRAXTON));
    const item = (await create.json()) as Item;

    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(eightDaysAgo, item.id)
      .run();

    // A second, freshly-touched item should not show up.
    await api("POST", "/items", { title: "fresh" }, await as(BRAXTON));

    const res = await api("GET", "/review/next?assignee=me", undefined, await as(BRAXTON));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body.item?.id).toBe(item.id);
    expect(body.remaining).toBe(1);
  });
});

describe("GET /stats", () => {
  it("is non-null after ten transitions", async () => {
    // Ten state-changing transitions: 5 creates, 3 promotes, 1 demote, 1 complete.
    const items: Item[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await api("POST", "/items", { title: `t${i}`, size: "15m" }, await as(BRAXTON));
      items.push((await res.json()) as Item);
    }
    for (let i = 0; i < 3; i++) {
      await api("POST", `/items/${items[i]?.id}/promote`, undefined, await as(BRAXTON));
    }
    await api("POST", `/items/${items[0]?.id}/demote`, { reason: "blocked" }, await as(BRAXTON));
    await api("POST", `/items/${items[1]?.id}/complete`, {}, await as(BRAXTON));

    const res = await api("GET", "/stats?days=30", undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;

    expect(body.days).toBe(30);
    expect(body.backlog_age_median_days).not.toBeNull();
    expect(body.median_minutes_in_now).not.toBeNull();
    expect(body.demote_reasons).toMatchObject({
      blocked: 1,
      not_today: 0,
      wrong_size: 0,
      swapped: 0,
      reassigned: 0,
    });
    expect(body.per_user[BRAXTON]).toBeDefined();
  });

  it("400 for an out-of-range days value", async () => {
    const res = await api("GET", "/stats?days=0", undefined, await as(BRAXTON));
    expect(res.status).toBe(400);
    const res2 = await api("GET", "/stats?days=400", undefined, await as(BRAXTON));
    expect(res2.status).toBe(400);
  });

  it("cap_hit_rate reflects a now_full rejection", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await api(
        "POST",
        "/items",
        { title: `full-${i}`, size: "15m" },
        await as(BRAXTON),
      );
      const item = (await res.json()) as Item;
      await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    }
    const sixthRes = await api(
      "POST",
      "/items",
      { title: "sixth", size: "15m" },
      await as(BRAXTON),
    );
    const sixth = (await sixthRes.json()) as Item;
    const rejected = await api("POST", `/items/${sixth.id}/promote`, undefined, await as(BRAXTON));
    expect(rejected.status).toBe(409);

    const res = await api("GET", "/stats?days=30", undefined, await as(BRAXTON));
    const body = (await res.json()) as StatsResponse;
    expect(body.cap_hit_rate).toBe(0.167); // 1 rejected / (5 promoted + 1 rejected), rounded to 3dp
  });
});
