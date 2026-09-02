import { describe, expect, it } from "vitest";
import { api, as, emptyClaimHeaders, serviceHeaders } from "./helpers";

describe("auth", () => {
  it("401 without any credentials", async () => {
    const res = await api("GET", "/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthorized" });
  });

  it("401 for a JWT with neither email nor common_name", async () => {
    const res = await api("GET", "/me", undefined, await emptyClaimHeaders());
    expect(res.status).toBe(401);
  });

  it("provisions an unseeded email as a guest on first sight", async () => {
    const res = await api("GET", "/me", undefined, await as("newperson@example.com"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { role: string; email: string };
    expect(body.role).toBe("guest");
    expect(body.email).toBe("newperson@example.com");
  });

  it("service token can POST /items with X-Actor", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "capture from shortcut" },
      await serviceHeaders("braxton@cmdcentral.xyz"),
    );
    expect(res.status).toBe(201);
  });

  it("service token gets 403 on GET /items", async () => {
    const res = await api(
      "GET",
      "/items?view=backlog",
      undefined,
      await serviceHeaders("braxton@cmdcentral.xyz"),
    );
    expect(res.status).toBe(403);
  });

  it("service token with unknown X-Actor gets 403", async () => {
    const res = await api(
      "POST",
      "/items",
      { title: "nope" },
      await serviceHeaders("unknown@nowhere.example"),
    );
    expect(res.status).toBe(403);
  });

  it("service token without X-Actor gets 403", async () => {
    const headers = await serviceHeaders("braxton@cmdcentral.xyz");
    delete (headers as Record<string, string>)["X-Actor"];
    const res = await api("POST", "/items", { title: "nope" }, headers);
    expect(res.status).toBe(403);
  });

  it("unknown /api route is 404 not_found", async () => {
    const res = await api("GET", "/nope", undefined, await as("braxton@cmdcentral.xyz"));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "not_found" });
  });

  it("malformed JSON body is 400 bad_request", async () => {
    const headers = await as("braxton@cmdcentral.xyz");
    const res = await SELF_fetch("/items", "{not json", headers);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "bad_request" });
  });
});

// Raw fetch helper for sending a deliberately malformed JSON body (api()
// always calls JSON.stringify, which can't produce invalid JSON).
async function SELF_fetch(path: string, rawBody: string, headers: Record<string, string>) {
  const { SELF } = await import("cloudflare:test");
  return SELF.fetch(`https://tasks.test/api/v1${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: rawBody,
  });
}
