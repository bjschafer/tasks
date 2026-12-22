import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import type { DemoteReason, ItemDetailResponse, ItemState, Size } from "../../shared/api";
import { SIZES } from "../../shared/api";
import { useApp } from "../App";
import { demoteItem, getItem, patchItem, restoreItem } from "../api";
import { useItemActions } from "../components/ItemActions";
import { ReasonPicker } from "../components/ReasonPicker";
import { SplitDialog } from "../components/SplitDialog";
import { describeEvent, relativeTime, sizeLabel } from "../format";
import { Link, useRouter } from "../router";

interface Props {
  id: string;
  /**
   * Lets the two-pane layout know whether closing this item would throw away
   * edits. Only the form knows that, so it reports it upward.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Given by the two-pane layout, where a saved item has no reason to stay
   * open beside the list. On its own screen there is nothing to close, so
   * the save just reloads.
   */
  onSaved?: () => void;
}

const STATE_LABELS: Record<ItemState, string> = {
  backlog: "In the backlog",
  now: "In Now",
  done: "Done",
  dropped: "Dropped",
};

function splitDueAt(dueAt: string | null): { date: string; time: string; hasTime: boolean } {
  if (!dueAt) return { date: "", time: "", hasTime: false };
  if (/^\d{4}-\d{2}-\d{2}$/.test(dueAt)) return { date: dueAt, time: "", hasTime: false };
  const d = new Date(dueAt);
  if (Number.isNaN(d.getTime())) return { date: "", time: "", hasTime: false };
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { date, time, hasTime: true };
}

export function ItemDetail({ id, onDirtyChange, onSaved }: Props) {
  const { refreshMe, reportError } = useApp();
  const { navigate, back } = useRouter();
  const [detail, setDetail] = useState<ItemDetailResponse | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [size, setSize] = useState<Size | "">("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [hasTime, setHasTime] = useState(false);
  const [saving, setSaving] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [demoting, setDemoting] = useState(false);

  const load = useCallback(() => {
    getItem(id)
      .then((d) => {
        setDetail(d);
        setTitle(d.title);
        setNote(d.note);
        setSize(d.size ?? "");
        const split = splitDueAt(d.due_at);
        setDueDate(split.date);
        setDueTime(split.time);
        setHasTime(split.hasTime);
      })
      .catch((err: unknown) => reportError(err));
  }, [id, reportError]);

  useEffect(() => {
    load();
  }, [load]);

  const savedDue = splitDueAt(detail?.due_at ?? null);
  const dirty =
    detail !== null &&
    (title !== detail.title ||
      note !== detail.note ||
      (size === "" ? null : size) !== detail.size ||
      dueDate !== savedDue.date ||
      hasTime !== savedDue.hasTime ||
      (hasTime && dueTime !== savedDue.time));

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    let due_at: string | null;
    if (!dueDate) {
      due_at = null;
    } else if (hasTime && dueTime) {
      due_at = new Date(`${dueDate}T${dueTime}`).toISOString();
    } else {
      due_at = dueDate;
    }
    let saved = false;
    try {
      await patchItem(id, {
        title,
        note,
        size: detail.is_look ? undefined : size || null,
        due_at,
      });
      saved = true;
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
    if (saved) {
      if (onSaved) onSaved();
      else load();
    }
  };

  const afterTransition = () => {
    load();
    refreshMe();
  };

  const actions = useItemActions((item, change) => {
    if (change === "completed" && item.state === "backlog" && onSaved) onSaved();
    else load();
  });

  const handleDemote = async (reason: DemoteReason) => {
    setDemoting(false);
    try {
      await demoteItem(id, { reason });
      afterTransition();
    } catch (err) {
      reportError(err);
    }
  };

  const handleRestore = async () => {
    try {
      await restoreItem(id);
      afterTransition();
    } catch (err) {
      reportError(err);
    }
  };

  if (!detail) {
    return (
      <div className="screen">
        <p className="empty-state">Loading…</p>
      </div>
    );
  }

  return (
    <div className="screen">
      <button type="button" className="back-link" onClick={() => back("/backlog")}>
        <span aria-hidden="true">&#8249;</span> Back
      </button>
      <header className="screen-header">
        <h1>{detail.title}</h1>
      </header>
      <dl className="detail-summary">
        <div>
          <dt>State</dt>
          <dd>{STATE_LABELS[detail.state]}</dd>
        </div>
        {detail.is_look && (
          <div className="wide">
            <dt>Type</dt>
            <dd>A look. 15 minutes, then write down what you found.</dd>
          </div>
        )}
        {detail.found && (
          <div className="wide">
            <dt>Found</dt>
            <dd>{detail.found}</dd>
          </div>
        )}
        {detail.spawned_from && (
          <div className="wide">
            <dt>Came from</dt>
            <dd>
              <Link to={`/items/${detail.spawned_from}`}>The item this was split off</Link>
            </dd>
          </div>
        )}
        {detail.resurface && (
          <div className="wide">
            <dt>Comes back</dt>
            <dd>
              {new Date(`${detail.resurface.date}T00:00:00`).toLocaleDateString(undefined, {
                weekday: "long",
                month: "short",
                day: "numeric",
              })}
            </dd>
          </div>
        )}
      </dl>
      {(detail.state === "backlog" || detail.state === "now") && (
        <div className="detail-actions">
          {detail.state === "backlog" && (
            <button
              type="button"
              disabled={actions.pending}
              onClick={() => actions.addToNow(detail)}
            >
              Add to Now
            </button>
          )}
          <button
            type="button"
            className={detail.state === "backlog" ? "secondary" : undefined}
            disabled={saving || dirty}
            onClick={() => actions.complete(detail)}
          >
            Complete
          </button>
          {detail.state === "backlog" ? (
            <button type="button" className="secondary" onClick={() => actions.bringBack(detail)}>
              {detail.resurface ? "Reschedule" : "Bring back…"}
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => setDemoting(true)}>
              Put aside
            </button>
          )}
          <button type="button" className="secondary" onClick={() => setSplitting(true)}>
            Split
          </button>
          <button type="button" className="danger" onClick={() => actions.drop(detail)}>
            Drop
          </button>
          {dirty && <p className="picker-hint">Save your edits before completing.</p>}
        </div>
      )}
      {detail.state === "dropped" && (
        <div className="detail-actions">
          <button type="button" onClick={() => void handleRestore()}>
            Restore to backlog
          </button>
        </div>
      )}
      <form className="detail-form" onSubmit={handleSave}>
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Note
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} />
        </label>
        <label>
          Size
          <select
            disabled={detail.is_look}
            value={size}
            onChange={(e) => setSize(e.target.value as Size | "")}
          >
            <option value="">No size</option>
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {sizeLabel(s)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="due-fields">
          <legend>Due date</legend>
          <label>
            Date
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={hasTime}
              onChange={(e) => setHasTime(e.target.checked)}
            />
            Add a time
          </label>
          {hasTime && (
            <label>
              Time
              <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
            </label>
          )}
        </fieldset>
        <div className="dialog-actions">
          <button type="submit" disabled={saving}>
            Save
          </button>
        </div>
      </form>
      <section className="timeline">
        <h2>History</h2>
        <ul>
          {[...detail.events]
            .sort((a, b) => b.at.localeCompare(a.at))
            .map((evt) => (
              <li key={evt.id} className="timeline-item">
                <span className="timeline-time">{relativeTime(evt.at)}</span>
                <span className="timeline-desc">{describeEvent(evt)}</span>
              </li>
            ))}
        </ul>
      </section>
      {actions.dialogs}
      <ReasonPicker
        open={demoting}
        item={detail}
        onSelect={handleDemote}
        onClose={() => setDemoting(false)}
      />
      <SplitDialog
        item={splitting ? detail : null}
        onDone={() => {
          setSplitting(false);
          navigate("/backlog");
        }}
        onClose={() => setSplitting(false)}
        onError={reportError}
      />
    </div>
  );
}
