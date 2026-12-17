import { useState } from "react";
import type { AttentionResponse } from "../../shared/api";
import { dueLabel } from "../format";
import { Link } from "../router";

interface Props {
  dates: AttentionResponse | "checking" | "failed";
  compact: boolean;
  onRetry: () => void;
}

const PREVIEW = 2;

export function Attention({ dates, compact, onRetry }: Props) {
  const [expanded, setExpanded] = useState(false);
  if (typeof dates === "string") {
    return (
      <section className="attention attention-heading" aria-label="Personal dates">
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
    <section className="attention" aria-label="Personal dates">
      <div className="attention-heading">
        {due.length ? (
          <h2>{collapsed ? `${due.length} due` : "Due"} in the next 24 hours or overdue</h2>
        ) : (
          <p>No personal Tasks due in the next 24 hours or overdue.</p>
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
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {expanded && (
        <p className="attention-scope">
          Open items assigned to you in Now and Backlog. For Anyone and other people’s items, see{" "}
          <Link to="/backlog">Backlog</Link>. This doesn’t check your calendar.
        </p>
      )}
    </section>
  );
}
