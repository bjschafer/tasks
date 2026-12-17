import {
  DIGEST_HOUR_PREF,
  DIGEST_TZ_PREF,
  NOW_STALE_DAYS_PREF,
  type Me,
  type PatchMeBody,
} from "../shared/api";
import { type AppContext, type UserRow, getUserRow, parseJsonBody } from "./db";
import { badRequest } from "./errors";

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

async function toMe(env: Env, user: UserRow): Promise<Me> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM items WHERE state = 'now'",
  ).first<{
    count: number;
  }>();
  return {
    email: user.email,
    now_cap: user.now_cap,
    prefs: user.prefs,
    now_count: row?.count ?? 0,
  };
}

export async function getMe(c: AppContext): Promise<Response> {
  return c.json(await toMe(c.env, c.get("user")));
}

export async function patchMe(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await parseJsonBody<PatchMeBody>(c);

  const sets: string[] = [];
  const params: unknown[] = [];

  if (body.now_cap !== undefined) {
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

  return c.json(await toMe(env, (await getUserRow(env, user.email)) ?? user));
}
