import type { Item, ItemsResponse, Me, StatsResponse } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";
const ANTHONY = "anthony@tmaggio.net"; // seeded guest

describe("guest scope isolation (R10)", () => {
  it("guest sees only scope=all items, not household ones", async () => {
    await api("POST", "/items", { title: "household chore" }, await as(BRAXTON));
    await api("POST", "/items", { title: "shared chore", scope: "all" }, await as(BRAXTON));

    const res = await api("GET", "/items?view=backlog", undefined, await as(ANTHONY));
    const { items } = (await res.json()) as ItemsResponse;
    expect(items.every((i) => i.scope === "all")).toBe(true);
    expect(items.some((i) => i.title === "shared chore")).toBe(true);
    expect(items.some((i) => i.title === "household chore")).toBe(false);
  });

  it("guest-created items are forced to scope=all", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "guest task", scope: "household" },
      await as(ANTHONY),
    );
    const item = (await res.json()) as Item;
    expect(item.scope).toBe("all");
  });

  it("guest gets 404 (not 403) touching a household-scoped item by id", async () => {
    const create = await api("POST", "/items", { title: "private" }, await as(BRAXTON));
    const item = (await create.json()) as Item;
    const res = await api("GET", `/items/${item.id}`, undefined, await as(ANTHONY));
    expect(res.status).toBe(404);
  });

  it("guest can reassign to self or anyone, but not to another member", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "guest reassign", scope: "all" },
      await as(ANTHONY),
    );
    const item = (await create.json()) as Item;

    const toOther = await api(
      "POST",
      `/items/${item.id}/reassign`,
      { to: BRAXTON },
      await as(ANTHONY),
    );
    expect(toOther.status).toBe(403);
    expect(await toOther.json()).toMatchObject({ error: "forbidden_scope" });

    const toAnyone = await api(
      "POST",
      `/items/${item.id}/reassign`,
      { to: "anyone" },
      await as(ANTHONY),
    );
    expect(toAnyone.status).toBe(200);

    const toSelf = await api(
      "POST",
      `/items/${item.id}/reassign`,
      { to: ANTHONY },
      await as(ANTHONY),
    );
    expect(toSelf.status).toBe(200);
  });

  it("guest cannot change scope away from all", async () => {
    const create = await api(
      "POST",
      "/items",
      { title: "guest item", scope: "all" },
      await as(ANTHONY),
    );
    const item = (await create.json()) as Item;
    const res = await api("PATCH", `/items/${item.id}`, { scope: "household" }, await as(ANTHONY));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "forbidden_scope" });
  });

  it("guest cannot set now_cap on /me", async () => {
    const res = await api("PATCH", "/me", { now_cap: 8 }, await as(ANTHONY));
    expect(res.status).toBe(403);
  });

  it("guest stats per_user contains only their own email", async () => {
    await api("POST", "/items", { title: "shared chore", scope: "all" }, await as(BRAXTON));
    await api("POST", "/items", { title: "household chore" }, await as(BRAXTON));

    const res = await api("GET", "/stats?days=30", undefined, await as(ANTHONY));
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;
    expect(Object.keys(body.per_user)).toEqual([ANTHONY]);
  });

  it("member sees per_user for everyone", async () => {
    // Users are only provisioned into the `users` table on first auth; make
    // sure both members exist before asserting per_user has more than one.
    await api("GET", "/me", undefined, await as(JACKIE));
    const res = await api("GET", "/stats?days=30", undefined, await as(BRAXTON));
    const body = (await res.json()) as StatsResponse;
    expect(Object.keys(body.per_user).length).toBeGreaterThan(1);
  });

  it("member /me still works normally", async () => {
    const res = await api("GET", "/me", undefined, await as(JACKIE));
    const me = (await res.json()) as Me;
    expect(me.role).toBe("member");
  });
});
