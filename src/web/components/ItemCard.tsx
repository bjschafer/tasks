import type { ReactNode } from "react";
import type { Item } from "../../shared/api";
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
  const owner = item.assignee === me.email ? "Mine" : personName(item.assignee);
  const finished = item.state === "done" || item.state === "dropped";
  const due = item.due_at && !finished ? dueLabel(item.due_at) : null;
  return (
    <li
      className={`item-card${selected ? " selected" : ""}${focused ? " focus" : ""}`}
      data-intent={item.intent}
      aria-current={selected ? "true" : undefined}
    >
      <div className="item-card-main">
        <Link to={`/items/${item.id}`} className="item-title" aria-label={item.title}>
          <span className="item-title-text">{item.title}</span>
          <span className="item-meta">
            <span className="item-owner">{owner}</span>
            {(item.intent !== "idea" || item.size) && <span>{sizeLabel(item.size)}</span>}
            {item.is_look && <span className="badge-look">Look</span>}
            {item.intent === "idea" && <span>Idea</span>}
            {me.role === "member" && item.scope === "all" && <span>Shared</span>}
            {item.calendar_uid && <span>Calendar</span>}
            {due && (
              <span className={`badge-due${due.overdue ? " overdue" : due.soon ? " soon" : ""}`}>
                {due.text}
              </span>
            )}
            {finished && (
              <span>
                {item.state === "done" ? "Completed" : "Dropped"}{" "}
                {relativeTime(item.completed_at ?? item.updated_at)}
              </span>
            )}
          </span>
        </Link>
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
