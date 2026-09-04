import {
  DIGEST_HOUR_PREF,
  DIGEST_TZ_PREF,
  NOW_STALE_DAYS_PREF,
  type PatchMeBody,
  type Role,
  type UserSummary,
} from "../shared/api";
import { type AppContext, getUserRow, parseJsonBody } from "./db";
import { badRequest, forbidden } from "./errors";

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

async function nowCount(env: Env, email: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM items WHERE state = 'now' AND assignee = ?",
  )
    .bind(email)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function getMe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const count = await nowCount(env, user.email);
  return c.json({
    email: user.email,
    name: user.name,
    role: user.role,
    now_cap: user.now_cap,
    prefs: user.prefs,
    now_count: count,
  });
}

export async function patchMe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await parseJsonBody<PatchMeBody>(c);

  const sets: string[] = [];
  const params: unknown[] = [];

  if (body.now_cap !== undefined) {
    if (user.role === "guest") throw forbidden();
    if (!Number.isInteger(body.now_cap) || body.now_cap < 1 || body.now_cap > 20) {
      throw badRequest("now_cap must be an integer between 1 and 20");
    }
    sets.push("now_cap = ?");
    params.push(body.now_cap);
  }

  if (body.prefs !== undefined) {
    if (typeof body.prefs !== "object" || body.prefs === null || Array.isArray(body.prefs)) {
      throw badRequest("prefs must be a JSON object");
    }
    const prefs = body.prefs as Record<string, unknown>;

    if (NOW_STALE_DAYS_PREF in prefs) {
      const v = prefs[NOW_STALE_DAYS_PREF];
      if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 30) {
        throw badRequest("prefs.now_stale_days must be an integer between 1 and 30");
      }
    }
    if (DIGEST_HOUR_PREF in prefs) {
      const v = prefs[DIGEST_HOUR_PREF];
      if (v !== null && (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 23)) {
        throw badRequest("prefs.digest_hour must be null or an integer between 0 and 23");
      }
    }
    if (DIGEST_TZ_PREF in prefs) {
      const v = prefs[DIGEST_TZ_PREF];
      if (typeof v !== "string" || !isValidTimeZone(v)) {
        throw badRequest("prefs.digest_tz must be a valid IANA time zone");
      }
    }

    sets.push("prefs = ?");
    params.push(JSON.stringify(body.prefs));
  }

  if (sets.length > 0) {
    params.push(user.email);
    await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE email = ?`)
      .bind(...params)
      .run();
  }

  const updated = await getUserRow(env, user.email);
  const count = await nowCount(env, user.email);
  return c.json({
    email: updated?.email ?? user.email,
    name: updated?.name ?? user.name,
    role: updated?.role ?? user.role,
    now_cap: updated?.now_cap ?? user.now_cap,
    prefs: updated?.prefs ?? user.prefs,
    now_count: count,
  });
}

/**
 * Everyone an item can be assigned to. Members see all users, including
 * seeded ones who have not signed in yet (so a name is available before its
 * owner's first visit); guests see only themselves, since they can only
 * reassign to themselves or 'anyone' (spec §3).
 */
export async function listUsers(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  if (user.role === "guest") {
    const self: UserSummary = { email: user.email, name: user.name, role: user.role };
    return c.json({ users: [self] });
  }

  const byEmail = new Map<string, UserSummary>();
  try {
    const seed = JSON.parse(env.USERS_SEED) as { email: string; name: string; role: Role }[];
    for (const u of seed) {
      const email = u.email.toLowerCase();
      byEmail.set(email, { email, name: u.name, role: u.role });
    }
  } catch {
    // An unparseable seed is already tolerated by auth; the DB rows still list.
  }
  const { results } = await env.DB.prepare("SELECT email, name, role FROM users").all<{
    email: string;
    name: string;
    role: Role;
  }>();
  for (const row of results)
    byEmail.set(row.email, { email: row.email, name: row.name, role: row.role });

  const users = Array.from(byEmail.values()).sort((a, b) => a.name.localeCompare(b.name));
  return c.json({ users });
}
