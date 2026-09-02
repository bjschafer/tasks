import { SELF } from "cloudflare:test";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

/**
 * `cloudflare:test`'s `fetchMock` export (undici MockAgent) is not present
 * in this installed vitest-pool-workers version, so outbound fetches are
 * mocked by patching `globalThis.fetch` instead. The worker under test runs
 * in the same isolate as the test file (see the SELF doc comment in
 * cloudflare-test.d.ts), so this patch is visible to it too.
 */

const ISSUER = "https://test.cloudflareaccess.com";
const AUDIENCE = "test-aud";
const KID = "test-key";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: KID, alg: "RS256", use: "sig" };

async function signToken(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
}

/** Headers for a normal Access-authenticated user request. */
export async function as(email: string): Promise<Record<string, string>> {
  return { "Cf-Access-Jwt-Assertion": await signToken({ email }) };
}

/** Headers for a service-token request (no email claim, common_name only),
 * with the required X-Actor header. */
export async function serviceHeaders(actor: string): Promise<Record<string, string>> {
  return {
    "Cf-Access-Jwt-Assertion": await signToken({ common_name: "capture-client" }),
    "X-Actor": actor,
  };
}

/** Headers for a JWT with neither email nor common_name (should 401). */
export async function emptyClaimHeaders(): Promise<Record<string, string>> {
  return { "Cf-Access-Jwt-Assertion": await signToken({}) };
}

export async function api(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  const init: RequestInit = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  return SELF.fetch(`https://tasks.test/api/v1${path}`, init);
}

// ---- calendar fetch mock -------------------------------------------------

export interface CalendarCall {
  method: string;
  url: string;
  body: string;
  headers: Record<string, string>;
}

export const calendarCalls: CalendarCall[] = [];
let calendarStatus = 200;
let calendarErrorMessage: string | null = null;

export function setCalendarResponseStatus(status: number): void {
  calendarStatus = status;
  calendarErrorMessage = null;
}

export function setCalendarNetworkError(message = "network down"): void {
  calendarErrorMessage = message;
}

export function resetCalendarMock(): void {
  calendarCalls.length = 0;
  calendarStatus = 200;
  calendarErrorMessage = null;
}

let installed = false;

export function installFetchMock(): void {
  if (installed) return;
  installed = true;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);

    if (url.hostname === "test.cloudflareaccess.com" && url.pathname === "/cdn-cgi/access/certs") {
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.hostname === "caldav.test") {
      const body = req.method === "PUT" ? await req.text() : "";
      calendarCalls.push({
        method: req.method,
        url: req.url,
        body,
        headers: Object.fromEntries(req.headers),
      });
      if (calendarErrorMessage) throw new Error(calendarErrorMessage);
      return new Response(null, { status: calendarStatus });
    }

    throw new Error(`unmocked fetch to ${req.url}`);
  }) as typeof fetch;
}
