import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Next } from "hono";
import { type AppContext, type UserRow, getUserRow, parseJsonBody } from "./db";
import { forbidden, unauthorized } from "./errors";

/** What the Hermes token may do besides capture. `fields` is all its body may name. */
const HERMES_ROUTES: { method: string; path: RegExp; fields?: readonly string[] }[] = [
  { method: "GET", path: /^\/api\/v1\/items(\/[^/]+)?$/ },
  { method: "GET", path: /^\/api\/v1\/attention$/ },
  { method: "PATCH", path: /^\/api\/v1\/items\/[^/]+$/, fields: ["due_at"] },
  { method: "POST", path: /^\/api\/v1\/items\/[^/]+\/complete$/, fields: ["found"] },
  { method: "POST", path: /^\/api\/v1\/items\/[^/]+\/resurface$/, fields: ["date", "time_zone"] },
];

/** Service tokens may only capture, except Hermes, which also has the routes above. */
async function serviceMay(c: AppContext, clientId: string): Promise<boolean> {
  const { method, path } = c.req;
  if (method === "POST" && path === "/api/v1/items") return true;
  if (clientId !== c.env.HERMES_CLIENT_ID) return false;

  const route = HERMES_ROUTES.find((r) => r.method === method && r.path.test(path));
  if (!route) return false;
  const { fields } = route;
  if (!fields) return true;
  const body = await parseJsonBody<unknown>(c);
  return (
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).every((key) => fields.includes(key))
  );
}

// Cached per isolate, keyed by team domain, per spec §7.1 (avoid refetching
// the JWKS on every request).
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(teamDomain: string): ReturnType<typeof createRemoteJWKSet> {
  let jwks = jwksCache.get(teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    jwksCache.set(teamDomain, jwks);
  }
  return jwks;
}

async function loadOrProvisionOwner(env: Env, email: string): Promise<UserRow> {
  const existing = await getUserRow(env, email);
  if (existing) return existing;

  const created_at = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO users (email, now_cap, prefs, created_at) VALUES (?, 5, '{}', ?)",
  )
    .bind(email, created_at)
    .run();
  return { email, now_cap: 5, prefs: {}, created_at };
}

export async function authMiddleware(c: AppContext, next: Next): Promise<Response | void> {
  const env = c.env;
  const owner = env.OWNER_EMAIL.trim().toLowerCase();
  let actorEmail: string;
  // The client ID of a service token; empty for a person.
  let clientId = "";

  if (env.DEV_ACTOR) {
    // Local-dev bypass, only ever set from .dev.vars; production vars never
    // set it, so this branch is unreachable in production.
    actorEmail = env.DEV_ACTOR.trim().toLowerCase();
  } else {
    const token = c.req.header("Cf-Access-Jwt-Assertion");
    if (!token) throw unauthorized();

    const jwks = getJwks(env.ACCESS_TEAM_DOMAIN);
    const { payload } = await jwtVerify(token, jwks, {
      audience: env.ACCESS_AUD,
      issuer: `https://${env.ACCESS_TEAM_DOMAIN}`,
    }).catch(() => {
      throw unauthorized();
    });

    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const commonName = typeof payload.common_name === "string" ? payload.common_name : "";

    if (email) {
      actorEmail = email;
    } else if (commonName) {
      // Service-token identity: Access carries no email, only common_name,
      // which is the token's client ID. It acts for the owner.
      clientId = commonName;
      actorEmail = owner;
    } else {
      throw unauthorized();
    }
  }

  if (!owner || actorEmail !== owner) throw forbidden();

  if (clientId && !(await serviceMay(c, clientId))) throw forbidden();

  c.set("user", await loadOrProvisionOwner(env, owner));
  c.set("kind", clientId ? "service" : "user");
  await next();
}
