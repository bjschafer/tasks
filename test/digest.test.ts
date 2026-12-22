import { env } from "cloudflare:test";
import type { Item } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { getUserRow, type UserRow } from "../src/worker/db";
import { buildDigest, runDigest } from "../src/worker/digest";
import { api, as, OWNER } from "./helpers";

/** Provisions the owner row (auth middleware does this lazily on any request)
 * and returns it, for callers that need a UserRow to hand to buildDigest. */
async function ensureUser(): Promise<UserRow> {
  await api("GET", "/me", undefined, await as(OWNER));
  const row = await getUserRow(env, OWNER);
  if (!row) throw new Error(`no user row for ${OWNER}`);
  return row;
}

describe("buildDigest wording (spec §15.1)", () => {
  it("is null when Now is empty and nothing is waiting", async () => {
    const user = await ensureUser();
    expect(await buildDigest(env, user)).toBeNull();
  });

  it("stays silent about untouched backlog items, however old", async () => {
    const user = await ensureUser();
    await api("POST", "/items", { title: "old backlog" }, await as(OWNER));
    await env.DB.prepare("UPDATE item_events SET at = '2000-01-01T00:00:00.000Z'").run();
    expect(await buildDigest(env, user)).toBeNull();
  });

  it("names what is due even when Now is empty, on the user's own calendar", async () => {
    await ensureUser();
    const headers = await as(OWNER);
    await api("PATCH", "/me", { prefs: { digest_tz: "America/Chicago" } }, headers);
    const user = await ensureUser();
    await Promise.all(
      ["Mail the cards", "Renew the passport", "Pay the plumber"].map((title) =>
        api("POST", "/items", { title, due_at: "2026-12-23" }, headers),
      ),
    );

    // 9pm on the 21st at home, then 9pm on the 22nd.
    expect(await buildDigest(env, user, Date.parse("2026-12-22T03:00:00Z"))).toBeNull();
    expect(await buildDigest(env, user, Date.parse("2026-12-23T03:00:00Z"))).toMatch(
      /^Due: .+, .+ and 1 more$/,
    );
  });

  it("shortens a long title", async () => {
    const user = await ensureUser();
    await api(
      "POST",
      "/items",
      { title: "word ".repeat(40).trim(), due_at: "2026-12-01" },
      await as(OWNER),
    );
    const body = await buildDigest(env, user, Date.parse("2026-12-02T00:00:00Z"));
    expect(body).toMatch(/^Due: (word )+word…$/);
    expect(body?.length).toBeLessThanOrEqual("Due: ".length + 60);
  });

  it("Now only", async () => {
    const user = await ensureUser();
    const create = await api("POST", "/items", { title: "in now", size: "15m" }, await as(OWNER));
    const item = (await create.json()) as Item;
    await api("POST", `/items/${item.id}/promote`, undefined, await as(OWNER));

    expect(await buildDigest(env, user)).toBe("Now: 1");
  });

  it("names a scheduled item only once its bring-back instant arrives", async () => {
    const user = await ensureUser();
    const create = await api("POST", "/items", { title: "later" }, await as(OWNER));
    const item = (await create.json()) as Item;
    await api(
      "POST",
      `/items/${item.id}/resurface`,
      { date: "2099-06-12", time_zone: "America/Chicago" },
      await as(OWNER),
    );
    expect(await buildDigest(env, user)).toBeNull();

    await env.DB.prepare(
      `UPDATE item_events SET payload = json_set(payload, '$.resurface_at', ?)
       WHERE item_id = ? AND type = 'resurface_scheduled'`,
    )
      .bind("2000-01-01T06:00:00.000Z", item.id)
      .run();
    expect(await buildDigest(env, user)).toBe("Back: later");
  });

  it("appends done this week after Now", async () => {
    const user = await ensureUser();
    const nowCreate = await api(
      "POST",
      "/items",
      { title: "in now", size: "15m" },
      await as(OWNER),
    );
    const nowItem = (await nowCreate.json()) as Item;
    await api("POST", `/items/${nowItem.id}/promote`, undefined, await as(OWNER));

    const doneCreate = await api("POST", "/items", { title: "finished" }, await as(OWNER));
    const doneItem = (await doneCreate.json()) as Item;
    await api("POST", `/items/${doneItem.id}/complete`, {}, await as(OWNER));

    expect(await buildDigest(env, user)).toBe("Now: 1. 1 done this week");
  });
});

// ---- runDigest (spec §15.2, §13) -------------------------------------------

const PUSH_HOST = "digest-push.example.test";
let pushCalls: { url: string }[] = [];
let pushStatus = 201;

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.hostname === PUSH_HOST) {
    pushCalls.push({ url: req.url });
    return new Response(null, { status: pushStatus });
  }
  return originalFetch(input, init);
}) as typeof fetch;

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function insertSubscription(email: string): Promise<void> {
  const keyPair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const publicBytes = new Uint8Array(
    (await crypto.subtle.exportKey("raw", keyPair.publicKey)) as ArrayBuffer,
  );
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO push_subscriptions (endpoint, email, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(
      `https://${PUSH_HOST}/sub/${email}`,
      email,
      base64url(publicBytes),
      base64url(authSecret),
      "test-agent",
      now,
    )
    .run();
}

// A no-op ExecutionContext: runDigest awaits its own sends before returning
// (see its doc comment), so the test doesn't need to flush anything.
const noopCtx = { waitUntil(_p: Promise<unknown>): void {} };

describe("runDigest", () => {
  it("sends nothing when digest_hour is unset", async () => {
    await ensureUser();
    await insertSubscription(OWNER);
    pushCalls = [];

    await runDigest(env, noopCtx, new Date());
    expect(pushCalls).toHaveLength(0);
  });

  it("pushes one digest when the local hour matches digest_tz, none on a mismatch", async () => {
    await ensureUser();
    await insertSubscription(OWNER);
    await api(
      "PATCH",
      "/me",
      { prefs: { digest_hour: 10, digest_tz: "America/Chicago" } },
      await as(OWNER),
    );

    const create = await api("POST", "/items", { title: "in now", size: "15m" }, await as(OWNER));
    const item = (await create.json()) as Item;
    await api("POST", `/items/${item.id}/promote`, undefined, await as(OWNER));

    // 2026-09-03T15:00:00Z is 10:00 in America/Chicago (CDT, UTC-5).
    pushCalls = [];
    await runDigest(env, noopCtx, new Date("2026-09-03T15:00:00.000Z"));
    expect(pushCalls).toHaveLength(1);

    // 2026-09-03T20:00:00Z is 15:00 in America/Chicago: no match.
    pushCalls = [];
    await runDigest(env, noopCtx, new Date("2026-09-03T20:00:00.000Z"));
    expect(pushCalls).toHaveLength(0);
  });

  it("sends nothing when there is nothing to say, even at the matching hour", async () => {
    await ensureUser();
    await insertSubscription(OWNER);
    await api(
      "PATCH",
      "/me",
      { prefs: { digest_hour: 10, digest_tz: "America/Chicago" } },
      await as(OWNER),
    );

    pushCalls = [];
    await runDigest(env, noopCtx, new Date("2026-09-03T15:00:00.000Z"));
    expect(pushCalls).toHaveLength(0);
  });

  it("skips a user with an invalid digest_tz rather than failing the run", async () => {
    await ensureUser();
    await insertSubscription(OWNER);
    await api(
      "PATCH",
      "/me",
      { prefs: { digest_hour: 10, digest_tz: "America/Chicago" } },
      await as(OWNER),
    );
    // Poke an invalid zone straight into the row: PATCH /me itself validates
    // digest_tz, so this simulates data that predates that validation.
    await env.DB.prepare(
      "UPDATE users SET prefs = json_set(prefs, '$.digest_tz', 'Not/AZone') WHERE email = ?",
    )
      .bind(OWNER)
      .run();

    pushCalls = [];
    await expect(
      runDigest(env, noopCtx, new Date("2026-09-03T15:00:00.000Z")),
    ).resolves.toBeUndefined();
    expect(pushCalls).toHaveLength(0);
  });
});
