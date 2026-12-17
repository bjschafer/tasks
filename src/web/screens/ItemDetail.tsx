import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import type {
  DemoteReason,
  ItemDetailResponse,
  ItemState,
  RepeatInput,
  Size,
  SpawnInput,
} from "../../shared/api";
import { ANYONE, SIZES } from "../../shared/api";
import { useApp } from "../App";
import {
  ApiRequestError,
  addToCalendar,
  cancelResurface,
  completeItem,
  demoteItem,
  dropItem,
  getItem,
  getItems,
  patchItem,
  removeFromCalendar,
  restoreItem,
  scheduleResurface,
} from "../api";
import { CompleteDialog } from "../components/CompleteDialog";
import { DropDialog } from "../components/DropDialog";
import { ReasonPicker } from "../components/ReasonPicker";
import { ResurfaceDialog } from "../components/ResurfaceDialog";
import { SizePicker } from "../components/SizePicker";
import { SplitDialog } from "../components/SplitDialog";
import { SwapDialog } from "../components/SwapDialog";
import { describeEvent, relativeTime, sizeLabel } from "../format";
import { usePromoteFlow } from "../hooks";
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
  const { me, personName, refreshMe, reportError } = useApp();
  const { navigate, back } = useRouter();
  const [detail, setDetail] = useState<ItemDetailResponse | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [size, setSize] = useState<Size | "">("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [hasTime, setHasTime] = useState(false);
  const [shared, setShared] = useState(false);
  const [saving, setSaving] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [demoting, setDemoting] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [calendarError, setCalendarError] = useState("");
  const [resurfacing, setResurfacing] = useState(false);

  const load = useCallback(() => {
    getItem(id)
      .then(async (d) => {
        setDetail(d);
        setTitle(d.title);
        setNote(d.note);
        setSize(d.size ?? "");
        const split = splitDueAt(d.due_at);
        setDueDate(split.date);
        setDueTime(split.time);
        setHasTime(split.hasTime);
        setShared(d.scope === "all");

        // Only the assignee's Now view carries the server's check-in status.
        if (d.state !== "now") return;
        const { items } = await getItems({ view: "now", assignee: d.assignee });
        const item = items.find((i) => i.id === d.id);
        if (item?.stale) {
          setDetail((current) =>
            current === d ? { ...d, stale: true, touched_at: item.touched_at } : current,
          );
        }
      })
      .catch((err: unknown) => reportError(err));
  }, [id, reportError]);

  useEffect(() => {
    load();
  }, [load]);

  // R9: the calendar is opt-in and acts on the saved item, not the form, so
  // it reads the persisted due date rather than whatever is typed.
  const onCalendar = detail?.calendar_uid !== null && detail?.calendar_uid !== undefined;
  const canGoOnCalendar = Boolean(detail?.due_at);

  const toggleCalendar = async () => {
    if (!detail) return;
    setCalendarBusy(true);
    setCalendarError("");
    try {
      await (onCalendar ? removeFromCalendar(id) : addToCalendar(id));
      load();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "calendar_failed") {
        setCalendarError(
          onCalendar
            ? "The calendar would not remove it, so the event is still there."
            : "The calendar would not take it, so it is not on there. Try again.",
        );
      } else {
        reportError(err);
      }
    } finally {
      setCalendarBusy(false);
    }
  };

  const savedDue = splitDueAt(detail?.due_at ?? null);
  const dirty =
    detail !== null &&
    (title !== detail.title ||
      note !== detail.note ||
      (size === "" ? null : size) !== detail.size ||
      shared !== (detail.scope === "all") ||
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
    let due_at: string | null | undefined;
    if (!dueDate) {
      due_at = detail.intent === "idea" ? undefined : null;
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
        scope: shared ? "all" : "household",
      });
      saved = true;
    } catch (err) {
      reportError(err);
      // calendar_failed means the item was saved and only the VEVENT missed
      // (spec §7.3), so the edit itself is done.
      saved = err instanceof ApiRequestError && err.code === "calendar_failed";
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

  const promote = usePromoteFlow(reportError, afterTransition);

  const handleComplete = async (
    found: string | undefined,
    spawns: SpawnInput[],
    repeat?: RepeatInput,
  ) => {
    setCompleting(false);
    try {
      await completeItem(id, { found, spawn: spawns.length ? spawns : undefined, repeat });
      afterTransition();
    } catch (err) {
      reportError(err);
    }
  };

  const handleDemote = async (reason: DemoteReason) => {
    setDemoting(false);
    try {
      await demoteItem(id, { reason });
      afterTransition();
    } catch (err) {
      reportError(err);
    }
  };

  const handleDrop = async (reason: string | undefined) => {
    setDropping(false);
    try {
      await dropItem(id, { reason });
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

  const handleConvert = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      await patchItem(id, { intent: detail.intent === "idea" ? "task" : "idea" });
      load();
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  };

  if (!detail) {
    return (
      <div className="screen">
        <p className="empty-state">Loading…</p>
      </div>
    );
  }

  const owner =
    detail.assignee === ANYONE ? "anyone" : detail.assignee === me.email ? "me" : "other";
  const isIdea = detail.intent === "idea";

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
          <dt>Assigned to</dt>
          <dd className={`owner-value owner-${owner}`}>{personName(detail.assignee)}</dd>
        </div>
        <div>
          <dt>State</dt>
          <dd>
            {isIdea && detail.state === "backlog" ? "Idea in Backlog" : STATE_LABELS[detail.state]}
          </dd>
        </div>
        <div>
          <dt>Visible to</dt>
          <dd>{detail.scope === "all" ? "Tony too" : "The household"}</dd>
        </div>
        {detail.stale && (
          <div className="wide">
            <dt>Ready for a check-in</dt>
            <dd>Last activity {relativeTime(detail.touched_at ?? detail.updated_at)}</dd>
          </div>
        )}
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
            <>
              <button type="button" onClick={() => promote.start(detail)}>
                Add to Now
              </button>
              <button type="button" className="secondary" onClick={() => setResurfacing(true)}>
                {detail.resurface ? "Reschedule" : "Bring back…"}
              </button>
            </>
          )}
          {detail.state === "now" && (
            <>
              <button type="button" onClick={() => setCompleting(true)}>
                Complete
              </button>
              <button type="button" className="secondary" onClick={() => setDemoting(true)}>
                Put aside
              </button>
            </>
          )}
          <button type="button" className="secondary" onClick={() => setSplitting(true)}>
            Split
          </button>
          <button type="button" className="danger" onClick={() => setDropping(true)}>
            Drop
          </button>
        </div>
      )}
      {detail.state === "dropped" && (
        <div className="detail-actions">
          <button type="button" onClick={() => void handleRestore()}>
            Restore to backlog
          </button>
        </div>
      )}
      {detail.state === "backlog" && (
        <div className="detail-actions">
          <button
            type="button"
            className="secondary"
            disabled={saving || dirty}
            onClick={() => void handleConvert()}
          >
            {isIdea ? "Make it a task" : "Keep as an idea"}
          </button>
          <p className="picker-hint">
            {dirty
              ? "Save your edits first."
              : isIdea
                ? "Only Bring back puts an idea in Review. Make it a task to set a due date, or add it to Now to convert it automatically."
                : "Ideas skip automatic check-ins. Bring back still works."}
          </p>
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
        {!isIdea && (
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
            <div className="calendar-row">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={onCalendar}
                  disabled={!canGoOnCalendar || calendarBusy}
                  onChange={toggleCalendar}
                />
                On the household calendar
              </label>
              <p className="picker-hint">
                {canGoOnCalendar
                  ? "Most items do not need to be here. Put it on the calendar when someone else needs to see it."
                  : "Save a date first, then this can go on the calendar."}
              </p>
              {calendarError && <p className="calendar-error">{calendarError}</p>}
            </div>
          </fieldset>
        )}
        {me.role === "member" && (
          <label className="checkbox-row">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share with Tony
          </label>
        )}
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
                <span className="timeline-actor">{personName(evt.actor)}</span>
                <span className="timeline-desc">{describeEvent(evt)}</span>
              </li>
            ))}
        </ul>
      </section>
      <SizePicker
        open={promote.sizeTarget !== null}
        item={promote.sizeTarget}
        onSelect={promote.chooseSize}
        onClose={promote.cancel}
        title="Pick a size to add to Now"
      />
      <SwapDialog
        error={promote.swapTarget?.error ?? null}
        onSelect={promote.chooseSwap}
        onClose={promote.cancel}
      />
      <CompleteDialog
        item={completing ? detail : null}
        onSubmit={handleComplete}
        onClose={() => setCompleting(false)}
        onError={reportError}
      />
      <ReasonPicker
        open={demoting}
        item={detail}
        onSelect={handleDemote}
        onClose={() => setDemoting(false)}
      />
      <DropDialog
        item={dropping ? detail : null}
        onSubmit={handleDrop}
        onClose={() => setDropping(false)}
      />
      <ResurfaceDialog
        item={resurfacing ? detail : null}
        onSubmit={async (date, timeZone) => {
          try {
            await scheduleResurface(id, { date, time_zone: timeZone });
            setResurfacing(false);
            load();
            return true;
          } catch (err) {
            reportError(err);
            return false;
          }
        }}
        onCancelSchedule={async () => {
          try {
            await cancelResurface(id);
            setResurfacing(false);
            load();
            return true;
          } catch (err) {
            reportError(err);
            return false;
          }
        }}
        onClose={() => setResurfacing(false)}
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
