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
}

/**
 * Compact row used by Now, Backlog and Done. Looks get a badge and the
 * 15-minute rule; ownership is colour-coded so a mixed list reads at a
 * glance: mine carries an accent stripe, "Anyone" is amber with a dashed
 * border, and someone else's shows their name. A finished item shows how it
 * ended and when, instead of its age and the rule it no longer has to follow.
 * Due dates ride along quietly until they are close or past.
 */
export function ItemCard({ item, actions, selected }: Props) {
  const { me, personName } = useApp();
  const owner = item.assignee === ANYONE ? "anyone" : item.assignee === me.email ? "me" : "other";
  const finished = item.state === "done" || item.state === "dropped";
  const due = item.due_at && !finished ? dueLabel(item.due_at) : null;
  return (
    <li
      className={`item-card assignee-${owner}${selected ? " selected" : ""}`}
      aria-current={selected ? "true" : undefined}
    >
      <div className="item-card-main">
        <Link to={`/items/${item.id}`} className="item-title">
          {item.title}
        </Link>
        <div className="item-meta">
          {item.state === "done" && <span className="badge badge-done">Done</span>}
          {item.state === "dropped" && <span className="badge badge-dropped">Dropped</span>}
          {item.is_look && <span className="badge badge-look">Look</span>}
          {due && (
            <span
              className={`badge badge-due${due.overdue ? " overdue" : due.soon ? " soon" : ""}`}
            >
              {due.text}
            </span>
          )}
          <span className="item-size">{sizeLabel(item.size)}</span>
          {owner === "anyone" && <span className="badge badge-anyone">Anyone</span>}
          {owner === "other" && <span className="badge">{personName(item.assignee)}</span>}
          {me.role === "member" && item.scope === "all" && <span className="badge">Shared</span>}
          <span className="item-age">
            {finished
              ? `${item.state === "done" ? "Completed" : "Dropped"} ${relativeTime(
                  item.completed_at ?? item.updated_at,
                )}`
              : `Added ${relativeTime(item.created_at)}`}
          </span>
        </div>
        {item.is_look && !finished && (
          <p className="look-rule">15 minutes, then write down what you found.</p>
        )}
        {finished && item.found && <p className="item-found">Found: {item.found}</p>}
        {item.state === "dropped" && item.drop_reason && (
          <p className="item-found">Dropped because: {item.drop_reason}</p>
        )}
      </div>
      {actions && <div className="item-card-actions">{actions}</div>}
    </li>
  );
}
