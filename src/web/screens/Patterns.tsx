import { useMemo, useState } from "react";
import type { DemoteReason, StatsBucket, StatsCounts, StatsResponse } from "../../shared/api";
import { DEMOTE_REASONS } from "../../shared/api";
import { useApp } from "../App";
import { getStats } from "../api";
import { minutesLabel, reasonLabel } from "../format";
import { usePolling } from "../hooks";

type StatsWindow = 7 | 30;

const EMPTY_COUNTS: StatsCounts = {
  completed: 0,
  dropped: 0,
  promoted: 0,
  demoted: 0,
  reviewed: 0,
  looks_completed: 0,
};

function emptyDemoteReasons(): Record<DemoteReason, number> {
  const reasons = {} as Record<DemoteReason, number>;
  for (const reason of DEMOTE_REASONS) reasons[reason] = 0;
  return reasons;
}

/**
 * The backend that fills `counts` is being built concurrently, so a local
 * run may return a bucket without it (or no bucket at all). Fill zeros so
 * this screen never crashes mid-development.
 */
function normaliseBucket(bucket: StatsBucket | undefined): StatsBucket {
  return {
    backlog_age_median_days: bucket?.backlog_age_median_days ?? null,
    cap_hit_rate: bucket?.cap_hit_rate ?? null,
    demote_reasons: { ...emptyDemoteReasons(), ...bucket?.demote_reasons },
    look_conversion_rate: bucket?.look_conversion_rate ?? null,
    median_minutes_in_now: bucket?.median_minutes_in_now ?? null,
    counts: bucket?.counts ?? EMPTY_COUNTS,
  };
}

function countTotal(counts: StatsCounts): number {
  return (
    counts.completed +
    counts.dropped +
    counts.promoted +
    counts.demoted +
    counts.reviewed +
    counts.looks_completed
  );
}

function pct(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/** Whose bucket is selected: the household total, or one person's. */
type Who = "everyone" | string;

export function Patterns() {
  const { me, users, personName } = useApp();
  const [days, setDays] = useState<StatsWindow>(30);
  const [who, setWho] = useState<Who>("everyone");
  const isMember = me.role === "member";

  const { data, loading } = usePolling(
    () => Promise.all([getStats(7), getStats(30)]).then(([seven, thirty]) => ({ seven, thirty })),
    [],
  );

  const response: StatsResponse | undefined = days === 7 ? data?.seven : data?.thirty;

  // Guests only ever see their own numbers; a member can pick anyone via the chip row.
  const selectedEmail = isMember ? (who === "everyone" ? null : who) : me.email;
  const rawBucket = selectedEmail ? response?.per_user[selectedEmail] : response;
  const bucket = useMemo(() => normaliseBucket(rawBucket), [rawBucket]);
  const total = countTotal(bucket.counts);

  const maxReason = Math.max(1, ...DEMOTE_REASONS.map((r) => bucket.demote_reasons[r]));

  return (
    <div className="screen patterns">
      <header className="screen-header">
        <h1>Patterns</h1>
      </header>
      <p className="screen-caption">What the log says. Worth a look after a month, not a day.</p>

      <div className="chip-row">
        {([7, 30] as const).map((w) => (
          <button
            key={w}
            type="button"
            className={days === w ? "chip active" : "chip"}
            aria-pressed={days === w}
            onClick={() => setDays(w)}
          >
            {w} days
          </button>
        ))}
      </div>

      {isMember && (
        <div className="chip-row">
          <button
            type="button"
            className={who === "everyone" ? "chip active" : "chip"}
            aria-pressed={who === "everyone"}
            onClick={() => setWho("everyone")}
          >
            Everyone
          </button>
          {users.map((u) => (
            <button
              key={u.email}
              type="button"
              className={who === u.email ? "chip active" : "chip"}
              aria-pressed={who === u.email}
              onClick={() => setWho(u.email)}
            >
              {personName(u.email)}
            </button>
          ))}
        </div>
      )}

      {loading && !data && <p className="empty-state">Loading…</p>}

      {!loading && total === 0 && (
        <p className="empty-state">Nothing recorded in this window yet.</p>
      )}

      {total > 0 && (
        <>
          <ul className="patterns-stats">
            <li className="stat-tile">
              <span className="stat-value">{bucket.counts.completed}</span>
              <span className="stat-label">done</span>
            </li>
            <li className="stat-tile">
              <span className="stat-value">{bucket.counts.dropped}</span>
              <span className="stat-label">dropped</span>
            </li>
            <li className="stat-tile">
              <span className="stat-value">{bucket.counts.promoted}</span>
              <span className="stat-label">added to Now</span>
            </li>
            <li className="stat-tile">
              <span className="stat-value">{bucket.counts.demoted}</span>
              <span className="stat-label">sent back</span>
            </li>
            <li className="stat-tile">
              <span className="stat-value">{bucket.counts.reviewed}</span>
              <span className="stat-label">reviewed</span>
            </li>
            <li className="stat-tile">
              <span className="stat-value">{bucket.counts.looks_completed}</span>
              <span className="stat-label">looks finished</span>
            </li>
          </ul>

          <ul className="patterns-facts">
            <li>
              {bucket.median_minutes_in_now === null
                ? "Nothing has finished out of Now in this window."
                : `Things sat in Now for a median of ${minutesLabel(
                    bucket.median_minutes_in_now,
                  )} before they were finished.`}
            </li>
            <li>
              {bucket.cap_hit_rate === null
                ? "Nothing added to Now yet."
                : bucket.cap_hit_rate === 0
                  ? "Now never filled up."
                  : `Now was full on ${pct(bucket.cap_hit_rate)} of attempts to add something.`}
            </li>
            <li>
              {bucket.counts.looks_completed === 0
                ? "No looks finished yet."
                : bucket.look_conversion_rate === null
                  ? `Looks: ${bucket.counts.looks_completed} finished.`
                  : `Looks: ${bucket.counts.looks_completed} finished, ${pct(
                      bucket.look_conversion_rate,
                    )} led to a follow-up.`}
            </li>
            <li>
              {bucket.backlog_age_median_days === null
                ? "No backlog items yet."
                : Math.round(bucket.backlog_age_median_days) === 0
                  ? "The median backlog item is less than a day old."
                  : `The median backlog item is ${Math.round(bucket.backlog_age_median_days)} days old.`}
            </li>
          </ul>

          <h2 className="patterns-subhead">Why things got sent back</h2>
          <ul className="patterns-bars">
            {DEMOTE_REASONS.map((reason) => {
              const count = bucket.demote_reasons[reason];
              const width = (count / maxReason) * 100;
              return (
                <li key={reason} className="patterns-bar-row">
                  <span className="patterns-bar-label">{reasonLabel(reason)}</span>
                  <span className="patterns-bar-track">
                    <span className="patterns-bar-fill" style={{ width: `${width}%` }} />
                  </span>
                  <span className="patterns-bar-count">{count}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
