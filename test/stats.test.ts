import type { Item, StatsResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as, OWNER } from "./helpers";

describe("GET /stats", () => {
  it("is non-null after ten transitions", async () => {
    // Ten state-changing transitions: 5 creates, 3 promotes, 1 demote, 1 complete.
    const items: Item[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await api("POST", "/items", { title: `t${i}`, size: "15m" }, await as(OWNER));
      items.push((await res.json()) as Item);
    }
    for (let i = 0; i < 3; i++) {
      await api("POST", `/items/${items[i]?.id}/promote`, undefined, await as(OWNER));
    }
    await api("POST", `/items/${items[0]?.id}/demote`, { reason: "blocked" }, await as(OWNER));
    await api("POST", `/items/${items[1]?.id}/complete`, {}, await as(OWNER));

    const res = await api("GET", "/stats?days=30", undefined, await as(OWNER));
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
    });
  });

  it("400 for an out-of-range days value", async () => {
    const res = await api("GET", "/stats?days=0", undefined, await as(OWNER));
    expect(res.status).toBe(400);
    const res2 = await api("GET", "/stats?days=400", undefined, await as(OWNER));
    expect(res2.status).toBe(400);
  });

  it("cap_hit_rate reflects a now_full rejection", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await api("POST", "/items", { title: `full-${i}`, size: "15m" }, await as(OWNER));
      const item = (await res.json()) as Item;
      await api("POST", `/items/${item.id}/promote`, undefined, await as(OWNER));
    }
    const sixthRes = await api("POST", "/items", { title: "sixth", size: "15m" }, await as(OWNER));
    const sixth = (await sixthRes.json()) as Item;
    const rejected = await api("POST", `/items/${sixth.id}/promote`, undefined, await as(OWNER));
    expect(rejected.status).toBe(409);

    const res = await api("GET", "/stats?days=30", undefined, await as(OWNER));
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
        await as(OWNER),
      );
      items.push((await res.json()) as Item);
    }
    for (const item of items) {
      await api("POST", `/items/${item.id}/promote`, undefined, await as(OWNER));
    }
    await api("POST", `/items/${items[0]?.id}/complete`, { found: "found it" }, await as(OWNER));
    await api("POST", `/items/${items[1]?.id}/demote`, { reason: "blocked" }, await as(OWNER));

    const fourth = await api("POST", "/items", { title: "to drop" }, await as(OWNER));
    const fourthItem = (await fourth.json()) as Item;
    await api("POST", `/items/${fourthItem.id}/drop`, undefined, await as(OWNER));

    const res = await api("GET", "/stats?days=30", undefined, await as(OWNER));
    const body = (await res.json()) as StatsResponse;
    expect(body.counts).toEqual({
      completed: 1,
      dropped: 1,
      promoted: 3,
      demoted: 1,
      looks_completed: 1,
    });
  });
});
