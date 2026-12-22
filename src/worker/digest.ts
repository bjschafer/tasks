import { DIGEST_HOUR_PREF, DIGEST_TZ_PREF } from "../shared/api";
import { attention, homeTimeZone } from "./attention";
import { type AppContext, type RawUserRow, type UserRow, mapUser } from "./db";
import { sendPushTo } from "./push";

const DAY_MS = 24 * 60 * 60 * 1000;
const TITLES_SHOWN = 2;
const TITLE_LENGTH = 60;

/** "Due: Renew passport, Dentist and 3 more", short enough for a notification. */
function titleSegment(label: string, items: { title: string }[]): string | null {
  if (items.length === 0) return null;
  const shown = items
    .slice(0, TITLES_SHOWN)
    .map(({ title }) =>
      title.length > TITLE_LENGTH ? `${title.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : title,
    )
    .join(", ");
  const more = items.length - TITLES_SHOWN;
  return `${label}: ${shown}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * The daily digest's wording (spec §15.1): due, back today, Now, then done
 * this week, joined by ". ". Null when there is nothing to say, whatever was
 * done this week (silence is the signal that nothing is owed).
 */
export async function buildDigest(
  env: Env,
  user: UserRow,
  now: number = Date.now(),
): Promise<string | null> {
  const [dates, nowRow, doneRow] = await Promise.all([
    attention(env, now, homeTimeZone(user)),
    env.DB.prepare("SELECT COUNT(*) as count FROM items WHERE state = 'now'").first<{
      count: number;
    }>(),
    env.DB.prepare("SELECT COUNT(*) as count FROM item_events WHERE type = 'completed' AND at >= ?")
      .bind(new Date(now - 7 * DAY_MS).toISOString())
      .first<{ count: number }>(),
  ]);

  const waiting = [
    titleSegment("Due", dates.due),
    titleSegment("Back", dates.returning),
    nowRow?.count ? `Now: ${nowRow.count}` : null,
  ].filter((s): s is string => s !== null);
  if (waiting.length === 0) return null;

  if (doneRow?.count) waiting.push(`${doneRow.count} done this week`);
  return waiting.join(". ");
}

export async function getDigest(c: AppContext): Promise<Response> {
  const env = c.env;
  const user = c.get("user");
  const body = await buildDigest(env, user);
  return c.json({ body });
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
