import type { Item, Me } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";

describe("GET /me", () => {
  it("reports now_count for items currently in now", async () => {
    const create = await api("POST", "/items", { title: "in now", size: "15m" }, await as(BRAXTON));
    const item = (await create.json()) as Item;
    await api("POST", `/items/${item.id}/promote`, undefined, await as(BRAXTON));

    const res = await api("GET", "/me", undefined, await as(BRAXTON));
    const me = (await res.json()) as Me;
    expect(me.email).toBe(BRAXTON);
    expect(me.role).toBe("member");
    expect(me.now_count).toBe(1);
  });
});

describe("PATCH /me", () => {
  it("updates now_cap for a member", async () => {
    const res = await api("PATCH", "/me", { now_cap: 3 }, await as(BRAXTON));
    expect(res.status).toBe(200);
    const me = (await res.json()) as Me;
    expect(me.now_cap).toBe(3);
  });

  it("rejects an out-of-range now_cap", async () => {
    const res = await api("PATCH", "/me", { now_cap: 0 }, await as(BRAXTON));
    expect(res.status).toBe(400);
    const res2 = await api("PATCH", "/me", { now_cap: 21 }, await as(BRAXTON));
    expect(res2.status).toBe(400);
  });

  it("replaces prefs wholesale", async () => {
    await api("PATCH", "/me", { prefs: { theme: "dark" } }, await as(BRAXTON));
    const res = await api("PATCH", "/me", { prefs: { layout: "compact" } }, await as(BRAXTON));
    const me = (await res.json()) as Me;
    expect(me.prefs).toEqual({ layout: "compact" });
  });

  it("rejects a non-object prefs value", async () => {
    const res = await api("PATCH", "/me", { prefs: "not an object" }, await as(BRAXTON));
    expect(res.status).toBe(400);
  });
});
