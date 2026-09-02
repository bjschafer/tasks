import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("scaffold", () => {
  it("answers health", async () => {
    const res = await SELF.fetch("https://tasks.test/api/v1/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("has the schema applied", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(
      expect.arrayContaining(["users", "items", "item_events", "idempotency"]),
    );
  });
});
