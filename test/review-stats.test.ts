import { env } from "cloudflare:test";
import type { Item, ReviewNextResponse, StatsResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as, OWNER, serviceHeaders } from "./helpers";

describe("GET /review/next", () => {
  it("returns null/0 when nothing is untouched for 7 days", async () => {
    const create = await api("POST", "/items", { title: "fresh" }, await as(OWNER));
    const item = (await create.json()) as Item;
    void item;

    const res = await api("GET", "/review/next", undefined, await as(OWNER));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body).toEqual({ mode: "aging", item: null, remaining: 0 });
  });

  it("surfaces the oldest backlog item last touched 7+ days ago", async () => {
    const create = await api("POST", "/items", { title: "stale" }, await as(OWNER));
    const item = (await create.json()) as Item;

    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(eightDaysAgo, item.id)
      .run();

    // A second, freshly-touched item should not show up.
    await api("POST", "/items", { title: "fresh" }, await as(OWNER));

    const res = await api("GET", "/review/next", undefined, await as(OWNER));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body.item?.id).toBe(item.id);
    expect(body.remaining).toBe(1);
  });

  it("returns a stale Now item before a stale backlog item (R11), and keep moves on", async () => {
    const nowCreate = await api(
      "POST",
      "/items",
      { title: "stale now", size: "15m" },
      await as(OWNER),
    );
    const nowItem = (await nowCreate.json()) as Item;
    await api("POST", `/items/${nowItem.id}/promote`, undefined, await as(OWNER));
    // The owner's default now_stale_days is 3.
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(fourDaysAgo, nowItem.id)
      .run();

    const backlogCreate = await api("POST", "/items", { title: "stale backlog" }, await as(OWNER));
    const backlogItem = (await backlogCreate.json()) as Item;
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(eightDaysAgo, backlogItem.id)
      .run();

    const res = await api("GET", "/review/next", undefined, await as(OWNER));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body.item?.id).toBe(nowItem.id);
    expect(body.item?.stale).toBe(true);
    expect(body.remaining).toBe(2);

    const keep = await api("POST", `/items/${nowItem.id}/keep`, undefined, await as(OWNER));
    expect(keep.status).toBe(200);

    const res2 = await api("GET", "/review/next", undefined, await as(OWNER));
    const body2 = (await res2.json()) as ReviewNextResponse;
    expect(body2.item?.id).toBe(backlogItem.id);
    expect(body2.remaining).toBe(1);
  });
});

describe("GET /review/next?mode=recent", () => {
  it("immediately includes direct web, share, and Shortcut captures with their count", async () => {
    await api("GET", "/me", undefined, await as(OWNER));
    const web = await api(
      "POST",
      "/items",
      { title: "web capture", size: "15m", source: "web" },
      await as(OWNER),
    );
    const webItem = (await web.json()) as Item;
    await api("POST", "/items", { title: "shared capture", source: "share" }, await as(OWNER));
    await api("POST", "/items", { title: "shortcut capture" }, await serviceHeaders());

    const res = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    const body = (await res.json()) as ReviewNextResponse;
    expect(body.mode).toBe("recent");
    expect(body.item?.id).toBe(webItem.id);
    expect(body.remaining).toBe(3);
    const eventCount = await env.DB.prepare("SELECT COUNT(*) AS count FROM item_events").first<{
      count: number;
    }>();
    expect(eventCount?.count).toBe(3); // fetching/opening records no decision
  });

  it("Keep is a durable decision but leaves the capture eligible for aging review later", async () => {
    const create = await api("POST", "/items", { title: "keep me" }, await as(OWNER));
    const item = (await create.json()) as Item;

    await api("POST", `/items/${item.id}/keep`, undefined, await as(OWNER));
    const recent = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    expect((await recent.json()) as ReviewNextResponse).toEqual({
      mode: "recent",
      item: null,
      remaining: 0,
    });

    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(eightDaysAgo, item.id)
      .run();
    const aging = await api("GET", "/review/next?mode=aging", undefined, await as(OWNER));
    expect(((await aging.json()) as ReviewNextResponse).item?.id).toBe(item.id);
  });

  it("edits and sizing do not decide a capture; promotion and split do", async () => {
    const editCreate = await api("POST", "/items", { title: "edit me" }, await as(OWNER));
    const editItem = (await editCreate.json()) as Item;
    await api("PATCH", `/items/${editItem.id}`, { title: "edited", size: "15m" }, await as(OWNER));

    let recent = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    expect(((await recent.json()) as ReviewNextResponse).item?.id).toBe(editItem.id);

    await api("POST", `/items/${editItem.id}/promote`, {}, await as(OWNER));
    const splitCreate = await api("POST", "/items", { title: "split me" }, await as(OWNER));
    const splitItem = (await splitCreate.json()) as Item;
    await api(
      "POST",
      `/items/${splitItem.id}/split`,
      { items: [{ title: "automatic child", size: "15m" }] },
      await as(OWNER),
    );

    recent = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    expect((await recent.json()) as ReviewNextResponse).toEqual({
      mode: "recent",
      item: null,
      remaining: 0,
    });
  });

  it("does not turn spawned follow-ups or repeated copies into capture sorting chores", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "source task", size: "15m" },
      await as(OWNER),
    );
    const item = (await create.json()) as Item;
    await api(
      "POST",
      `/items/${item.id}/complete`,
      {
        spawn: { title: "spawned follow-up", size: "15m" },
        repeat: { after_days: 7 },
      },
      await as(OWNER),
    );

    const recent = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    expect((await recent.json()) as ReviewNextResponse).toEqual({
      mode: "recent",
      item: null,
      remaining: 0,
    });
  });

  it("bounds historical access to seven days without marking older items processed", async () => {
    const create = await api("POST", "/items", { title: "old capture" }, await as(OWNER));
    const item = (await create.json()) as Item;
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("UPDATE items SET created_at = ?, updated_at = ? WHERE id = ?")
      .bind(eightDaysAgo, eightDaysAgo, item.id)
      .run();
    await env.DB.prepare("UPDATE item_events SET at = ? WHERE item_id = ?")
      .bind(eightDaysAgo, item.id)
      .run();

    const recent = await api("GET", "/review/next?mode=recent", undefined, await as(OWNER));
    expect((await recent.json()) as ReviewNextResponse).toEqual({
      mode: "recent",
      item: null,
      remaining: 0,
    });
    const aging = await api("GET", "/review/next?mode=aging", undefined, await as(OWNER));
    expect(((await aging.json()) as ReviewNextResponse).item?.id).toBe(item.id);
  });

  it("rejects an unknown mode", async () => {
    const res = await api("GET", "/review/next?mode=tomorrow", undefined, await as(OWNER));
    expect(res.status).toBe(400);
  });
});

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
    await api("POST", `/items/${items[2]?.id}/keep`, undefined, await as(OWNER));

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
      reviewed: 1,
      looks_completed: 1,
    });
  });
});
