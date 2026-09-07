import { DIGEST_HOUR_PREF, DIGEST_TZ_PREF } from "../shared/api";
import { type AppContext, type ItemRow, type UserRow, mapItem, mapUser } from "./db";
import { attachNowMeta, staleDaysFor } from "./now-meta";
import { sendPushTo } from "./push";
import { reviewQueueForMe } from "./review";

const DAY_MS = 24 * 60 * 60 * 1000;

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * The daily digest's wording (spec §15.1): Now, then review, then done this
 * week, joined by ". ". Null when there is nothing to say, whatever was done
 * this week (silence is the signal that nothing is owed).
 */
export async function buildDigest(
  env: Env,
  user: UserRow,
  now: number = Date.now(),
): Promise<string | null> {
  const staleDays = staleDaysFor(user);

  const nowSql =
    user.role === "guest"
      ? "SELECT * FROM items WHERE state = 'now' AND assignee = ? AND scope = 'all'"
      : "SELECT * FROM items WHERE state = 'now' AND assignee = ?";
  const { results: nowRows } = await env.DB.prepare(nowSql).bind(user.email).all<ItemRow>();
  const nowItems = nowRows.map(mapItem);
  await attachNowMeta(env, nowItems, staleDays, now);
  const staleItems = nowItems.filter((i) => i.stale);

  let nowSegment: string | null = null;
  if (nowItems.length > 0) {
    nowSegment = `Now: ${nowItems.length}`;
    if (staleItems.length > 0) {
      const oldestTouched = staleItems.reduce<string | undefined>((oldest, i) => {
        if (!i.touched_at) return oldest;
        return !oldest || i.touched_at < oldest ? i.touched_at : oldest;
      }, undefined);
      const daysSinceActivity = oldestTouched
        ? Math.floor((now - Date.parse(oldestTouched)) / DAY_MS)
        : 0;
      nowSegment += `, ${staleItems.length} ready for a check-in after ${plural(daysSinceActivity, "day")}`;
    }
  }

  const reviewRows = await reviewQueueForMe(env, user, now);
  const reviewSegment =
    reviewRows.length > 0 ? `${reviewRows.length} waiting for a decision` : null;

  const sevenDaysAgo = new Date(now - 7 * DAY_MS).toISOString();
  const doneConditions = ["e.type = 'completed'", "e.at >= ?", "i.assignee = ?"];
  const doneParams: unknown[] = [sevenDaysAgo, user.email];
  if (user.role === "guest") doneConditions.push("i.scope = 'all'");
  const doneRow = await env.DB.prepare(
    `SELECT COUNT(*) as count FROM item_events e JOIN items i ON i.id = e.item_id WHERE ${doneConditions.join(" AND ")}`,
  )
    .bind(...doneParams)
    .first<{ count: number }>();
  const doneCount = doneRow?.count ?? 0;
  const doneSegment = doneCount > 0 ? `${doneCount} done this week` : null;

  if (!nowSegment && !reviewSegment) return null;

  return [nowSegment, reviewSegment, doneSegment].filter((s): s is string => s !== null).join(". ");
}

export async function getDigest(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await buildDigest(env, user);
  return c.json({ body });
}

interface RawUserRow {
  email: string;
  name: string;
  role: string;
  now_cap: number;
  prefs: string;
  created_at: string;
}

/**
 * Hourly cron (spec §15.2): every user with a numeric digest_hour whose
 * digest_tz-local hour matches `at` gets pushed today's digest, if there is
 * one. `sendPushTo` is called through a wrapper that also forwards to the
 * real `ctx.waitUntil` (so the scheduled handler's own waitUntil still
 * covers delivery), but its promise is collected here too so the sends are
 * awaited before runDigest returns, which is what makes it testable without
 * a separate flush step.
 */
export async function runDigest(
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void },
  at: Date,
): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const recordingCtx = {
    waitUntil(p: Promise<unknown>) {
      ctx.waitUntil(p);
      pending.push(p);
    },
  };

  const { results } = await env.DB.prepare("SELECT * FROM users").all<RawUserRow>();

  for (const raw of results) {
    try {
      const user = mapUser(raw);
      const hourPref = user.prefs[DIGEST_HOUR_PREF];
      if (typeof hourPref !== "number" || !Number.isInteger(hourPref)) continue;

      const tz = user.prefs[DIGEST_TZ_PREF];
      if (typeof tz !== "string" || !tz) continue;

      let localHour: number;
      try {
        const formatted = new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          hourCycle: "h23",
          timeZone: tz,
        }).format(at);
        localHour = Number(formatted);
      } catch {
        continue; // invalid IANA zone; skip this user rather than fail the run
      }
      if (localHour !== hourPref) continue;

      const body = await buildDigest(env, user, at.getTime());
      if (!body) continue;

      sendPushTo(env, recordingCtx, user.email, { title: "Tasks", body, url: "/", tag: "digest" });
    } catch (err) {
      console.error("digest failed for a user", err);
    }
  }

  await Promise.all(pending);
}
