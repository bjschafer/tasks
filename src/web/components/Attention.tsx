import { type ReactNode, useState } from "react";
import type { Item } from "../../shared/api";
import { dueLabel } from "../format";
import type { Dates } from "../hooks";
import { Link } from "../router";

interface Props {
  dates: Dates;
  compact: boolean;
  onRetry: () => void;
  /** What can be done about an item that has come back, shown on its row. */
  returnActions: (item: Item) => ReactNode;
}

const PREVIEW = 2;

export function Attention({ dates, compact, onRetry, returnActions }: Props) {
  const [expanded, setExpanded] = useState(false);
  if (typeof dates === "string") {
    return (
      <section className="attention attention-heading" aria-label="Dates">
        {dates === "checking" ? (
          <p>Checking dates…</p>
        ) : (
          <p>
            Couldn’t check dates ·{" "}
            <button type="button" className="secondary" onClick={onRetry}>
              Retry
            </button>
          </p>
        )}
      </section>
    );
  }

  const { due, returning } = dates;
  const asOf = Date.parse(dates.as_of);
  const collapsed = compact && !expanded;
  const more = due.length > PREVIEW || returning.length > PREVIEW;
  const action =
    collapsed && (due.length || returning.length)
      ? "Show dates"
      : more
        ? "Show all"
        : "About dates";
  return (
    <section className="attention" aria-label="Dates">
      <div className="attention-heading">
        {due.length ? (
          <h2>{collapsed ? `${due.length} due` : "Due"} in the next 24 hours or overdue</h2>
        ) : dates.checking ? (
          <p>Checking dates…</p>
        ) : (
          <p>Nothing due in the next 24 hours or overdue.</p>
        )}
        <button
          type="button"
          className="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : action}
        </button>
      </div>
      {!collapsed && due.length > 0 && (
        <ul>
          {(expanded || due.length <= PREVIEW ? due : due.slice(0, PREVIEW)).map((item) => {
            const label = dueLabel(item.due_at);
            const pastTime =
              !label.overdue && item.due_at.includes("T") && Date.parse(item.due_at) < asOf;
            return (
              <li key={item.id}>
                <Link to={`/items/${item.id}`}>
                  <span>{item.title}</span>
                  <time
                    dateTime={item.due_at}
                    className={label.overdue || pastTime ? "overdue" : undefined}
                  >
                    {pastTime
                      ? `Overdue · ${new Date(item.due_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
                      : label.text}
                  </time>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {returning.length > 0 && (
        <>
          <h2 className="attention-returns">
            You asked to see this again{collapsed ? ` (${returning.length})` : "."}
          </h2>
          {!collapsed && (
            <ul>
              {(expanded || returning.length <= PREVIEW
                ? returning
                : returning.slice(0, PREVIEW)
              ).map((item) => (
                <li key={item.id}>
                  <Link to={`/items/${item.id}`}>{item.title}</Link>
                  {returnActions(item)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {expanded && (
        <p className="attention-caption">
          Open items across Now and <Link to="/backlog">Backlog</Link>.
        </p>
      )}
    </section>
  );
}
