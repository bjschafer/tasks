import { env } from "cloudflare:test";
import type { PushPayload } from "../src/shared/api";
import { describe, expect, it } from "vitest";
import { encryptPayload, sendPushTo } from "../src/worker/push";
import { api, as } from "./helpers";

const BRAXTON = "braxton@cmdcentral.xyz";
const JACKIE = "jacqueline.schafer@cmdcentral.xyz";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hkdf(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  lengthBytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

describe("push payload encryption (RFC 8291 round trip)", () => {
  it("a subscriber can decrypt what encryptPayload produces", async () => {
    // workers-types' generateKey() isn't overloaded per-algorithm, so it
    // returns the CryptoKey | CryptoKeyPair union; ECDH always yields a pair.
    const subscriberKeyPair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;
    const uaPublicBytes = new Uint8Array(
      (await crypto.subtle.exportKey("raw", subscriberKeyPair.publicKey)) as ArrayBuffer,
    );
    const authSecret = crypto.getRandomValues(new Uint8Array(16));

    const payload: PushPayload = {
      title: "Jackie",
      body: "vacuum the hallway",
      url: "/items/abc123",
      tag: "abc123",
    };
    const encrypted = await encryptPayload(
      base64url(uaPublicBytes),
      base64url(authSecret),
      payload,
    );

    // RFC 8188 aes128gcm record: salt(16) | rs(4) | idlen(1) | keyid(idlen) | ciphertext
    const salt = encrypted.slice(0, 16);
    const idLen = encrypted[20] as number;
    const asPublicBytes = encrypted.slice(21, 21 + idLen);
    const ciphertext = encrypted.slice(21 + idLen);

    const asPublicKey = await crypto.subtle.importKey(
      "raw",
      asPublicBytes,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    // workers-types' SubtleCryptoDeriveKeyAlgorithm calls this field "$public",
    // but workerd's actual runtime rejects that and wants the spec's "public".
    const ecdhSecret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "ECDH", public: asPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
        subscriberKeyPair.privateKey,
        256,
      ),
    );

    const encoder = new TextEncoder();
    const keyInfo = concatBytes(encoder.encode("WebPush: info\0"), uaPublicBytes, asPublicBytes);
    const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);
    const cek = await hkdf(ikm, salt, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(ikm, salt, encoder.encode("Content-Encoding: nonce\0"), 12);

    const cekKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, cekKey, ciphertext),
    );

    // Last-record delimiter (RFC 8188 §2): a single trailing 0x02 byte.
    expect(plaintext[plaintext.length - 1]).toBe(0x02);
    const json = new TextDecoder().decode(plaintext.slice(0, -1));
    expect(JSON.parse(json)).toEqual(payload);
  });
});

// ---- outbound send: headers, VAPID auth, and 410 cleanup ------------------

const PUSH_HOST = "push.example.test";
const ENDPOINT = `https://${PUSH_HOST}/subscription/xyz`;

interface CapturedPush {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

let pushCalls: CapturedPush[] = [];
let pushResponseStatus = 201;

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.hostname === PUSH_HOST) {
    const body = new Uint8Array(await req.arrayBuffer());
    pushCalls.push({
      url: req.url,
      method: req.method,
      headers: Object.fromEntries(req.headers),
      body,
    });
    return new Response(null, { status: pushResponseStatus });
  }
  return originalFetch(input, init);
}) as typeof fetch;

function fakeExecutionCtx(): {
  ctx: { waitUntil(p: Promise<unknown>): void };
  tasks: Promise<unknown>[];
  flush: () => Promise<unknown>;
} {
  const tasks: Promise<unknown>[] = [];
  return {
    ctx: { waitUntil: (p: Promise<unknown>) => tasks.push(p) },
    tasks,
    flush: () => Promise.all(tasks),
  };
}

async function insertSubscription(p256dh: string, auth: string): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO users (email, name, role, now_cap, prefs, created_at) VALUES (?, ?, 'member', 5, '{}', ?) ON CONFLICT(email) DO NOTHING",
  )
    .bind(BRAXTON, "Braxton", now)
    .run();
  await env.DB.prepare(
    "INSERT INTO push_subscriptions (endpoint, email, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(ENDPOINT, BRAXTON, p256dh, auth, "test-agent", now)
    .run();
}

describe("sendPushTo", () => {
  it("POSTs an encrypted, VAPID-authorised request, and a 410 deletes the subscription", async () => {
    const subscriberKeyPair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;
    const uaPublicBytes = new Uint8Array(
      (await crypto.subtle.exportKey("raw", subscriberKeyPair.publicKey)) as ArrayBuffer,
    );
    const authSecret = crypto.getRandomValues(new Uint8Array(16));
    await insertSubscription(base64url(uaPublicBytes), base64url(authSecret));

    pushCalls = [];
    pushResponseStatus = 201;
    const first = fakeExecutionCtx();
    sendPushTo(env, first.ctx, BRAXTON, {
      title: "Jackie",
      body: "clean the bathroom",
      url: "/items/abc",
      tag: "abc",
    });
    await first.flush();

    expect(pushCalls).toHaveLength(1);
    const call = pushCalls[0] as CapturedPush;
    expect(call.method).toBe("POST");
    expect(call.url).toBe(ENDPOINT);
    expect(call.headers["content-encoding"]).toBe("aes128gcm");
    expect(call.headers["content-type"]).toBe("application/octet-stream");
    expect(call.headers.ttl).toBe("86400");
    expect(call.headers.urgency).toBe("normal");
    expect(call.headers.authorization).toMatch(/^vapid t=[^,]+, k=.+$/);
    expect(call.headers.authorization).toContain(`k=${env.VAPID_PUBLIC_KEY}`);
    expect(call.body.length).toBeGreaterThan(0);

    const stillThere = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?")
      .bind(ENDPOINT)
      .first();
    expect(stillThere).not.toBeNull();

    pushCalls = [];
    pushResponseStatus = 410;
    const second = fakeExecutionCtx();
    sendPushTo(env, second.ctx, BRAXTON, { title: "x", body: "y", url: "/items/abc", tag: "abc" });
    await second.flush();

    expect(pushCalls).toHaveLength(1);
    const gone = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?")
      .bind(ENDPOINT)
      .first();
    expect(gone).toBeNull();
  });

  it("is a silent no-op when the VAPID vars are absent", async () => {
    const stubEnv = {
      ...env,
      VAPID_PUBLIC_KEY: undefined,
      VAPID_PRIVATE_KEY: undefined,
      VAPID_SUBJECT: undefined,
    };
    pushCalls = [];
    const { ctx, tasks } = fakeExecutionCtx();

    expect(() =>
      sendPushTo(stubEnv, ctx, BRAXTON, { title: "t", body: "b", url: "/items/x", tag: "x" }),
    ).not.toThrow();

    // No background work should even have been scheduled.
    expect(tasks).toHaveLength(0);
    expect(pushCalls).toHaveLength(0);
  });
});

// ---- subscription CRUD (spec §14.2) ----------------------------------------

describe("push subscription endpoints", () => {
  it("GET /push/key returns the configured VAPID public key", async () => {
    const res = await api("GET", "/push/key", undefined, await as(BRAXTON));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: env.VAPID_PUBLIC_KEY });
  });

  it("rejects a non-https endpoint or missing keys", async () => {
    const insecure = await api(
      "POST",
      "/push/subscriptions",
      { endpoint: "http://insecure.test/x", keys: { p256dh: "a", auth: "b" } },
      await as(BRAXTON),
    );
    expect(insecure.status).toBe(400);

    const missingKeys = await api(
      "POST",
      "/push/subscriptions",
      { endpoint: `https://${PUSH_HOST}/missing-keys` },
      await as(BRAXTON),
    );
    expect(missingKeys.status).toBe(400);
  });

  it("upserts on endpoint, and only the owner can delete it", async () => {
    const endpoint = `https://${PUSH_HOST}/crud`;
    const create = await api(
      "POST",
      "/push/subscriptions",
      { endpoint, keys: { p256dh: "p1", auth: "a1" } },
      await as(BRAXTON),
    );
    expect(create.status).toBe(201);

    const resubscribe = await api(
      "POST",
      "/push/subscriptions",
      { endpoint, keys: { p256dh: "p2", auth: "a2" } },
      await as(BRAXTON),
    );
    expect(resubscribe.status).toBe(201);
    const row = await env.DB.prepare("SELECT p256dh FROM push_subscriptions WHERE endpoint = ?")
      .bind(endpoint)
      .first<{ p256dh: string }>();
    expect(row?.p256dh).toBe("p2");

    const wrongOwner = await api("DELETE", "/push/subscriptions", { endpoint }, await as(JACKIE));
    expect(wrongOwner.status).toBe(204);
    const stillThere = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?")
      .bind(endpoint)
      .first();
    expect(stillThere).not.toBeNull();

    const owner = await api("DELETE", "/push/subscriptions", { endpoint }, await as(BRAXTON));
    expect(owner.status).toBe(204);
    const gone = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?")
      .bind(endpoint)
      .first();
    expect(gone).toBeNull();
  });
});
