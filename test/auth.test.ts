import { SELF } from "cloudflare:test";
import type { Item, Me } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { api, as, emptyJwtHeaders, OWNER, serviceHeaders } from "./helpers";

describe("auth", () => {
  it("401 without any credentials", async () => {
    const res = await api("GET", "/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });

  it("401 for a JWT with neither email nor common_name", async () => {
    const res = await api("GET", "/me", undefined, await emptyJwtHeaders());
    expect(res.status).toBe(401);
  });

  it("provisions the owner on first sight", async () => {
    const res = await api("GET", "/me", undefined, await as(OWNER));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Me;
    expect(body).toEqual({ email: OWNER, now_cap: 5, prefs: {}, now_count: 0 });
  });

  it("rejects any other email with 403 forbidden", async () => {
    const res = await api("GET", "/me", undefined, await as("newperson@example.com"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "forbidden" });
  });

  it("service token POST /items works with or without X-Actor, creating as the owner", async () => {
    const without = await api(
      "POST",
      "/items",
      { title: "capture from shortcut" },
      await serviceHeaders(),
    );
    expect(without.status).toBe(201);
    expect(((await without.json()) as Item).created_by).toBe(OWNER);

    const withStray = await api(
      "POST",
      "/items",
      { title: "capture with stray actor" },
      { ...(await serviceHeaders()), "X-Actor": "unknown@nowhere.example" },
    );
    expect(withStray.status).toBe(201);
    expect(((await withStray.json()) as Item).created_by).toBe(OWNER);
  });

  it("service token gets 403 on GET /items", async () => {
    const res = await api("GET", "/items?view=backlog", undefined, await serviceHeaders());
    expect(res.status).toBe(403);
  });

  it("the Hermes token can search, read, reschedule and finish", async () => {
    const hermes = await serviceHeaders("hermes-client");
    const created = await api("POST", "/items", { title: "replace filter" }, hermes);
    const { id } = (await created.json()) as Item;

    const calls: [string, string, unknown?][] = [
      ["GET", "/items?q=filter"],
      ["GET", "/items?view=backlog"],
      ["GET", `/items/${id}`],
      ["GET", "/attention"],
      ["PATCH", `/items/${id}`, { due_at: "2027-01-05" }],
      ["POST", `/items/${id}/resurface`, { date: "2027-01-05", time_zone: "America/Chicago" }],
      ["POST", `/items/${id}/complete`, {}],
    ];
    for (const [method, path, body] of calls) {
      const res = await api(method, path, body, hermes);
      expect(res.status, `${method} ${path}`).toBe(200);
    }
  });

  it("the Hermes token cannot drop, rearrange or edit anything else", async () => {
    const hermes = await serviceHeaders("hermes-client");
    const created = await api("POST", "/items", { title: "keep me" }, hermes);
    const { id } = (await created.json()) as Item;

    const calls: [string, string, unknown?][] = [
      ["POST", `/items/${id}/drop`, {}],
      ["POST", `/items/${id}/promote`, {}],
      ["DELETE", `/items/${id}/resurface`],
      ["PATCH", `/items/${id}`, { due_at: "2027-01-05", title: "renamed" }],
      ["PATCH", `/items/${id}`, ["title"]],
      ["POST", `/items/${id}/complete`, { spawn: { title: "extra" } }],
      ["POST", `/items/${id}/complete`, { repeat: { after_days: 1, time_zone: "UTC" } }],
      ["GET", "/me"],
    ];
    for (const [method, path, body] of calls) {
      const res = await api(method, path, body, hermes);
      expect(res.status, `${method} ${path}`).toBe(403);
    }

    const after = await api("GET", `/items/${id}`, undefined, hermes);
    expect(await after.json()).toMatchObject({ title: "keep me", state: "backlog", due_at: null });
  });

  it("capture tokens cannot finish or reschedule", async () => {
    const capture = await serviceHeaders();
    const created = await api("POST", "/items", { title: "captured" }, capture);
    const { id } = (await created.json()) as Item;

    expect((await api("POST", `/items/${id}/complete`, {}, capture)).status).toBe(403);
    const patch = await api("PATCH", `/items/${id}`, { due_at: "2027-01-05" }, capture);
    expect(patch.status).toBe(403);
  });

  it("unknown /api route is 404 not_found", async () => {
    const res = await api("GET", "/nope", undefined, await as(OWNER));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "not_found" });
  });

  it("malformed JSON body is 400 bad_request", async () => {
    const headers = await as(OWNER);
    const res = await SELF_fetch("/items", "{not json", headers);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });
});

describe("removed routes", () => {
  it("return 404 not_found", async () => {
    const headers = await as(OWNER);
    const created = await api("POST", "/items", { title: "route check" }, headers);
    const item = (await created.json()) as Item;
    const calls: [string, string, unknown?][] = [
      ["GET", "/users"],
      ["POST", `/items/${item.id}/claim`],
      ["POST", `/items/${item.id}/reassign`, { to: "someone@example.com" }],
      ["POST", `/items/${item.id}/calendar`],
      ["DELETE", `/items/${item.id}/calendar`],
      ["GET", "/notifications"],
      ["POST", "/notifications/seen", { at: "2026-01-01T00:00:00.000Z" }],
    ];

    await Promise.all(
      calls.map(async ([method, path, body]) => {
        const res = await api(method, path, body, headers);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(await res.json(), `${method} ${path}`).toMatchObject({ error: "not_found" });
      }),
    );
  });
});

// Raw fetch helper for sending a deliberately malformed JSON body (api()
// always calls JSON.stringify, which can't produce invalid JSON).
async function SELF_fetch(path: string, rawBody: string, headers: Record<string, string>) {
  return SELF.fetch(`https://tasks.test/api/v1${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: rawBody,
  });
}
