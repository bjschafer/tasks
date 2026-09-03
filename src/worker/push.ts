import { SignJWT } from "jose";
import type {
  PushKeyResponse,
  PushPayload,
  PushSubscribeBody,
  PushUnsubscribeBody,
} from "../shared/api";
import { type AppContext, parseJsonBody } from "./db";
import { badRequest } from "./errors";

interface PushSubscriptionRow {
  endpoint: string;
  email: string;
  p256dh: string;
  auth: string;
  user_agent: string;
  created_at: string;
}

/** The one thing sendPushTo needs from an execution context. Typed narrowly
 * (rather than as Workers' `ExecutionContext`) because Hono's `c.executionCtx`
 * and the workers-types global don't structurally line up in this project's
 * installed versions; both satisfy this. */
interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

const USER_AGENT_MAX = 200;
// Comfortably under the ~4KB push message size limit once title/body are
// capped; the fields around them (url, tag) are always short.
const TITLE_MAX = 200;
const BODY_MAX = 200;

export async function getPushKey(c: AppContext): Promise<Response> {
  const env = c.env;
  const body: PushKeyResponse = { key: env.VAPID_PUBLIC_KEY ?? null };
  return c.json(body);
}

export async function subscribe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await parseJsonBody<PushSubscribeBody>(c);

  if (typeof body.endpoint !== "string" || !body.endpoint) {
    throw badRequest("endpoint is required");
  }
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(body.endpoint);
  } catch {
    throw badRequest("endpoint must be a valid URL");
  }
  if (endpointUrl.protocol !== "https:") throw badRequest("endpoint must be https");

  const p256dh = body.keys?.p256dh;
  const auth = body.keys?.auth;
  if (typeof p256dh !== "string" || !p256dh) throw badRequest("keys.p256dh is required");
  if (typeof auth !== "string" || !auth) throw badRequest("keys.auth is required");

  const userAgent = (c.req.header("User-Agent") ?? "").slice(0, USER_AGENT_MAX);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO push_subscriptions (endpoint, email, p256dh, auth, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       email = excluded.email,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       created_at = excluded.created_at`,
  )
    .bind(body.endpoint, user.email, p256dh, auth, userAgent, now)
    .run();

  return c.body(null, 201);
}

export async function unsubscribe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await parseJsonBody<PushUnsubscribeBody>(c);

  if (typeof body.endpoint !== "string" || !body.endpoint) {
    throw badRequest("endpoint is required");
  }

  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND email = ?")
    .bind(body.endpoint, user.email)
    .run();

  return c.body(null, 204);
}

// ---- sending (spec §14.3, §14.4) ------------------------------------------

/**
 * Best-effort push to every subscription of `email`. Returns immediately;
 * the actual send happens in `ctx.waitUntil`, per spec §14.3 (the deliberate
 * opposite of the calendar's synchronous write-through). Never throws: a
 * push failure must never fail the transition that triggered it.
 */
export function sendPushTo(env: Env, ctx: WaitUntil, email: string, payload: PushPayload): void {
  try {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return;
    ctx.waitUntil(
      sendToSubscriptions(env, email, payload).catch((err) => {
        console.error("push send failed", err);
      }),
    );
  } catch (err) {
    console.error("push send failed", err);
  }
}

async function sendToSubscriptions(env: Env, email: string, payload: PushPayload): Promise<void> {
  const { results } = await env.DB.prepare("SELECT * FROM push_subscriptions WHERE email = ?")
    .bind(email)
    .all<PushSubscriptionRow>();
  await Promise.all(results.map((sub) => sendOne(env, sub, payload)));
}

async function sendOne(env: Env, sub: PushSubscriptionRow, payload: PushPayload): Promise<void> {
  try {
    const body = await encryptPayload(sub.p256dh, sub.auth, payload);
    const aud = new URL(sub.endpoint).origin;
    const jwt = await signVapidJwt(env, aud);

    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "normal",
        Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
      },
      body,
    });

    if (res.status === 404 || res.status === 410) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
        .bind(sub.endpoint)
        .run();
      return;
    }
    if (!res.ok) console.error(`push send failed: ${res.status}`);
  } catch (err) {
    console.error("push send failed", err);
  }
}

// ---- VAPID (RFC 8292) -------------------------------------------------

async function signVapidJwt(env: Env, aud: string): Promise<string> {
  const privateKeyBytes = base64urlDecode(env.VAPID_PRIVATE_KEY as string);
  const publicKeyBytes = base64urlDecode(env.VAPID_PUBLIC_KEY as string);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: base64urlEncode(privateKeyBytes),
    x: base64urlEncode(publicKeyBytes.slice(1, 33)),
    y: base64urlEncode(publicKeyBytes.slice(33, 65)),
    ext: true,
  };
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .setAudience(aud)
    .setSubject(env.VAPID_SUBJECT as string)
    .setExpirationTime("12h")
    .sign(key);
}

// ---- payload encryption (RFC 8291, aes128gcm per RFC 8188) ----------------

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

/** Encrypts one push payload for one subscription. Exposed for tests only. */
export async function encryptPayload(
  p256dhB64: string,
  authB64: string,
  payload: PushPayload,
): Promise<Uint8Array> {
  const uaPublicBytes = base64urlDecode(p256dhB64);
  const authSecret = base64urlDecode(authB64);

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  // workers-types' generateKey() isn't overloaded per-algorithm, so it
  // returns the CryptoKey | CryptoKeyPair union; ECDH always yields a pair.
  const asKeyPair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const asPublicBytes = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeyPair.publicKey)) as ArrayBuffer,
  );

  // workers-types' SubtleCryptoDeriveKeyAlgorithm calls this field "$public",
  // but workerd's actual runtime rejects that and wants the spec's "public".
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256,
    ),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const encoder = new TextEncoder();

  const keyInfo = concatBytes(encoder.encode("WebPush: info\0"), uaPublicBytes, asPublicBytes);
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);

  const cek = await hkdf(ikm, salt, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, encoder.encode("Content-Encoding: nonce\0"), 12);

  const truncated: PushPayload = {
    ...payload,
    title: payload.title.slice(0, TITLE_MAX),
    body: payload.body.slice(0, BODY_MAX),
  };
  const plaintext = concatBytes(encoder.encode(JSON.stringify(truncated)), new Uint8Array([0x02]));

  const cekKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, cekKey, plaintext),
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const idLen = new Uint8Array([asPublicBytes.length]);

  return concatBytes(salt, recordSize, idLen, asPublicBytes, ciphertext);
}

function base64urlDecode(s: string): Uint8Array {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const raw = atob(padded + pad);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function base64urlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
