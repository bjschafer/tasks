import type { Item, Me, UsersResponse } from "../src/shared/api";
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

  it("validates now_stale_days: integer 1..30", async () => {
    const ok = await api("PATCH", "/me", { prefs: { now_stale_days: 5 } }, await as(BRAXTON));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Me).prefs.now_stale_days).toBe(5);

    const tooLow = await api("PATCH", "/me", { prefs: { now_stale_days: 0 } }, await as(BRAXTON));
    expect(tooLow.status).toBe(400);

    const tooHigh = await api("PATCH", "/me", { prefs: { now_stale_days: 31 } }, await as(BRAXTON));
    expect(tooHigh.status).toBe(400);

    const notInt = await api("PATCH", "/me", { prefs: { now_stale_days: 2.5 } }, await as(BRAXTON));
    expect(notInt.status).toBe(400);
  });

  it("validates digest_hour: null or integer 0..23", async () => {
    const ok = await api("PATCH", "/me", { prefs: { digest_hour: 8 } }, await as(BRAXTON));
    expect(ok.status).toBe(200);

    const off = await api("PATCH", "/me", { prefs: { digest_hour: null } }, await as(BRAXTON));
    expect(off.status).toBe(200);

    const tooHigh = await api("PATCH", "/me", { prefs: { digest_hour: 24 } }, await as(BRAXTON));
    expect(tooHigh.status).toBe(400);

    const negative = await api("PATCH", "/me", { prefs: { digest_hour: -1 } }, await as(BRAXTON));
    expect(negative.status).toBe(400);
  });

  it("validates digest_tz: a valid IANA zone", async () => {
    const ok = await api(
      "PATCH",
      "/me",
      { prefs: { digest_tz: "America/Chicago" } },
      await as(BRAXTON),
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Me).prefs.digest_tz).toBe("America/Chicago");

    const bad = await api("PATCH", "/me", { prefs: { digest_tz: "Not/AZone" } }, await as(BRAXTON));
    expect(bad.status).toBe(400);

    const notString = await api("PATCH", "/me", { prefs: { digest_tz: 5 } }, await as(BRAXTON));
    expect(notString.status).toBe(400);
  });

  it("passes other pref keys through untouched", async () => {
    const res = await api(
      "PATCH",
      "/me",
      { prefs: { theme: "dark", focus_item: "abc123" } },
      await as(BRAXTON),
    );
    expect(res.status).toBe(200);
    const me = (await res.json()) as Me;
    expect(me.prefs).toEqual({ theme: "dark", focus_item: "abc123" });
  });
});

describe("GET /users", () => {
  it("lists every seeded user for a member, even before they have signed in", async () => {
    const res = await api("GET", "/users", undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    const { users } = (await res.json()) as UsersResponse;
    expect(users.map((u) => u.email).sort()).toEqual([
      "anthony@tmaggio.net",
      BRAXTON,
      "jacqueline.schafer@cmdcentral.xyz",
    ]);
    expect(users.find((u) => u.email === "jacqueline.schafer@cmdcentral.xyz")?.name).toBe("Jackie");
  });

  it("lists only the guest themself for a guest", async () => {
    const res = await api("GET", "/users", undefined, await as("anthony@tmaggio.net"));
    const { users } = (await res.json()) as UsersResponse;
    expect(users.map((u) => u.email)).toEqual(["anthony@tmaggio.net"]);
  });
});
