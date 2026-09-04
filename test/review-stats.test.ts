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

  it("returns a stale Now item before a stale backlog item (R11), and keep moves on", async () => {
    const nowCreate = await api(
      "POST",
      "/items",
      { title: "stale now", size: "15m" },
      await as(BRAXTON),
    );
    const nowItem = (await nowCreate.json()) as Item;
    await api("POST", `/items/${nowItem.id}/promote`, undefined, await as(BRAXTON));
    // Braxton's default now_stale_days is 3.
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(fourDaysAgo, nowItem.id)
      .run();

    const backlogCreate = await api(
      "POST",
      "/items",
      { title: "stale backlog" },
      await as(BRAXTON),
    );
    const backlogItem = (await backlogCreate.json()) as Item;
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(eightDaysAgo, backlogItem.id)
      .run();

    const res = await api("GET", "/review/next?assignee=me", undefined, await as(BRAXTON));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body.item?.id).toBe(nowItem.id);
    expect(body.item?.stale).toBe(true);
    expect(body.remaining).toBe(2);

    const keep = await api("POST", `/items/${nowItem.id}/keep`, undefined, await as(BRAXTON));
    expect(keep.status).toBe(200);

    const res2 = await api("GET", "/review/next?assignee=me", undefined, await as(BRAXTON));
    const body2 = (await res2.json()) as ReviewNextResponse;
    expect(body2.item?.id).toBe(backlogItem.id);
    expect(body2.remaining).toBe(1);
  });

  it("assignee=anyone only ever returns backlog items (Now always has an owner)", async () => {
    const res = await api("GET", "/review/next?assignee=anyone", undefined, await as(BRAXTON));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body).toEqual({ item: null, remaining: 0 });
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

  it("counts plain event tallies over the window", async () => {
    const items: Item[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await api(
        "POST",
        "/items",
        { title: `c${i}`, size: "15m", is_look: i === 0 },
        await as(BRAXTON),
      );
      items.push((await res.json()) as Item);
    }
    for (const item of items) {
      await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));
    }
    await api("POST", `/items/${items[0]?.id}/complete`, { found: "found it" }, await as(BRAXTON));
    await api("POST", `/items/${items[1]?.id}/demote`, { reason: "blocked" }, await as(BRAXTON));
    await api("POST", `/items/${items[2]?.id}/keep`, undefined, await as(BRAXTON));

    const fourth = await api("POST", "/items", { title: "to drop" }, await as(BRAXTON));
    const fourthItem = (await fourth.json()) as Item;
    await api("POST", `/items/${fourthItem.id}/drop`, undefined, await as(BRAXTON));

    const res = await api("GET", "/stats?days=30", undefined, await as(BRAXTON));
    const body = (await res.json()) as StatsResponse;
    expect(body.counts).toEqual({
      completed: 1,
      dropped: 1,
      promoted: 3,
      demoted: 1,
      reviewed: 1,
      looks_completed: 1,
    });
  });
});
