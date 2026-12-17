import type { ReactNode } from "react";
import type { Item } from "../../shared/api";
import { ANYONE } from "../../shared/api";
import { dueLabel, relativeTime, sizeLabel } from "../format";
import { useApp } from "../App";
import { Link } from "../router";

interface Props {
  item: Item;
  actions?: ReactNode;
  /** Marks the row whose detail is open beside it in the two-pane layout. */
  selected?: boolean;
  /** True for the item pinned as prefs.focus_item (Now only, spec §10). */
  focused?: boolean;
  /** Screen-specific content under the meta row, e.g. Now's look timer. */
  extra?: ReactNode;
}

export function ItemCard({ item, actions, selected, focused, extra }: Props) {
  const { me, personName } = useApp();
  const owner = item.assignee === ANYONE ? "anyone" : item.assignee === me.email ? "me" : "other";
  const finished = item.state === "done" || item.state === "dropped";
  const due = item.due_at && !finished ? dueLabel(item.due_at) : null;
  const ownerLabel = owner === "me" ? "Mine" : personName(item.assignee);
  return (
    <li
      className={`item-card assignee-${owner}${selected ? " selected" : ""}${
        focused ? " focus" : ""
      }`}
      data-intent={item.intent}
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
          {item.intent === "idea" && <span className="badge">Idea</span>}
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
            {(item.intent !== "idea" || item.size) && (
              <span className="item-size">{sizeLabel(item.size)}</span>
            )}
            {finished && (
              <span className="item-age">
                {item.state === "done" ? "Completed" : "Dropped"}{" "}
                {relativeTime(item.completed_at ?? item.updated_at)}
              </span>
            )}
          </span>
        </div>
        {item.is_look && !finished && !item.started_at && (
          <p className="look-rule">15 minutes, then write down what you found.</p>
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
