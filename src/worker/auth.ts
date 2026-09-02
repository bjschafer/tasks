import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Next } from "hono";
import type { Role } from "../shared/api";
import { type AppContext, type UserRow, getUserRow, isKnownEmail } from "./db";
import { forbidden, unauthorized } from "./errors";

interface SeedUser {
  email: string;
  name: string;
  role: Role;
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

function parseSeed(env: Env): SeedUser[] {
  try {
    return JSON.parse(env.USERS_SEED) as SeedUser[];
  } catch {
    return [];
  }
}

/** Load the user row, provisioning one from USERS_SEED (or a guest default)
 * on first sight, per spec §7.1. */
async function loadOrProvisionUser(env: Env, email: string): Promise<UserRow> {
  const existing = await getUserRow(env, email);
  if (existing) return existing;

  const seeded = parseSeed(env).find((u) => u.email.toLowerCase() === email);
  const name = seeded?.name ?? email.split("@")[0] ?? email;
  const role: Role = seeded?.role ?? "guest";
  const created_at = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO users (email, name, role, now_cap, prefs, created_at) VALUES (?, ?, ?, 5, '{}', ?)",
  )
    .bind(email, name, role, created_at)
    .run();
  return { email, name, role, now_cap: 5, prefs: {}, created_at };
}

export async function authMiddleware(c: AppContext, next: Next): Promise<Response | void> {
  const env = c.env;
  let actorEmail: string | null = null;
  let kind: "user" | "service" = "user";

  if (env.DEV_ACTOR) {
    // Local-dev bypass, only ever set from .dev.vars; production vars never
    // set it, so this branch is unreachable in production.
    actorEmail = env.DEV_ACTOR.toLowerCase();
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
      // Service-token identity: Access carries no email, only common_name.
      kind = "service";
      const xActor = c.req.header("X-Actor");
      if (!xActor) throw forbidden();
      const candidate = xActor.trim().toLowerCase();
      if (!(await isKnownEmail(env, candidate))) throw forbidden();
      actorEmail = candidate;
    } else {
      throw unauthorized();
    }
  }

  if (!actorEmail) throw unauthorized();

  if (kind === "service") {
    // Service callers may only hit POST /api/v1/items (spec §7.1 / §2).
    if (!(c.req.method === "POST" && c.req.path === "/api/v1/items")) {
      throw forbidden();
    }
  }

  const user = await loadOrProvisionUser(env, actorEmail);
  c.set("user", user);
  c.set("kind", kind);
  await next();
}
