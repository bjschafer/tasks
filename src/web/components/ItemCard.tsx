import type { ReactNode } from "react";
import type { Item } from "../../shared/api";
import { ANYONE } from "../../shared/api";
import { dueLabel, relativeTime, sizeLabel, timeSince } from "../format";
import { useApp } from "../App";
import { Link } from "../router";

interface Props {
  item: Item;
  actions?: ReactNode;
  /** Marks the row whose detail is open beside it in the two-pane layout. */
  selected?: boolean;
  /** True for the item pinned as prefs.focus_item (Now only, spec §10). */
  focused?: boolean;
  /** Show the stale badge and "untouched" line when item.stale is true (Now only). */
  showStale?: boolean;
  /** Screen-specific content under the meta row, e.g. Now's look timer. */
  extra?: ReactNode;
}

/**
 * Compact row used by Now, Backlog and Done. Looks get a badge and the
 * 15-minute rule; every row names its assignee in the same leading slot, so
 * "whose is this" is answered without reading the card, and the colour
 * backs it up: mine is the accent, "Anyone" is amber and dashed. A finished
 * item shows how it ended and when, instead of its age and the rule it no
 * longer has to follow. Due dates ride along quietly until they are close
 * or past.
 */
export function ItemCard({ item, actions, selected, focused, showStale, extra }: Props) {
  const { me, personName } = useApp();
  const owner = item.assignee === ANYONE ? "anyone" : item.assignee === me.email ? "me" : "other";
  const finished = item.state === "done" || item.state === "dropped";
  const due = item.due_at && !finished ? dueLabel(item.due_at) : null;
  const ownerLabel = owner === "me" ? "Mine" : personName(item.assignee);
  const stale = showStale === true && item.stale === true;
  return (
    <li
      className={`item-card assignee-${owner}${selected ? " selected" : ""}${
        focused ? " focus" : ""
      }`}
      aria-current={selected ? "true" : undefined}
    >
      <div className="item-card-main">
        <Link to={`/items/${item.id}`} className="item-title">
          {item.title}
        </Link>
        <div className="item-meta">
          {focused && <span className="badge badge-focus">Doing</span>}
          <span className={`badge badge-owner owner-${owner}`}>{ownerLabel}</span>
          {item.state === "done" && <span className="badge badge-done">Done</span>}
          {item.state === "dropped" && <span className="badge badge-dropped">Dropped</span>}
          {item.is_look && <span className="badge badge-look">Look</span>}
          {stale && <span className="badge badge-stale">Check in</span>}
          {due && (
            <span
              className={`badge badge-due${due.overdue ? " overdue" : due.soon ? " soon" : ""}`}
            >
              {due.text}
            </span>
          )}
          {item.calendar_uid && <span className="badge badge-calendar">Calendar</span>}
          {me.role === "member" && item.scope === "all" && <span className="badge">Shared</span>}
          <span className="item-facts">
            <span className="item-size">{sizeLabel(item.size)}</span>
            <span className="item-age">
              {finished
                ? `${item.state === "done" ? "Completed" : "Dropped"} ${relativeTime(
                    item.completed_at ?? item.updated_at,
                  )}`
                : item.state === "now" && item.promoted_at
                  ? `In Now for ${timeSince(item.promoted_at)}`
                  : `Added ${relativeTime(item.created_at)}`}
            </span>
          </span>
        </div>
        {item.is_look && !finished && !item.started_at && (
          <p className="look-rule">15 minutes, then write down what you found.</p>
        )}
        {stale && item.touched_at && (
          <p className="item-stale-line">
            Last activity {timeSince(item.touched_at)} ago.{" "}
            <Link to="/review">Still relevant?</Link>
          </p>
        )}
        {finished && item.found && <p className="item-found">Found: {item.found}</p>}
        {item.state === "dropped" && item.drop_reason && (
          <p className="item-found">Dropped because: {item.drop_reason}</p>
        )}
        {extra}
      </div>
      {actions && <div className="item-card-actions">{actions}</div>}
    </li>
  );
}
