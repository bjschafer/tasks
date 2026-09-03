import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import type {
  DemoteReason,
  ItemDetailResponse,
  ItemState,
  Size,
  SpawnInput,
} from "../../shared/api";
import { SIZES } from "../../shared/api";
import { useApp } from "../App";
import { completeItem, demoteItem, dropItem, getItem, patchItem } from "../api";
import { CompleteDialog } from "../components/CompleteDialog";
import { DropDialog } from "../components/DropDialog";
import { ReasonPicker } from "../components/ReasonPicker";
import { SizePicker } from "../components/SizePicker";
import { SplitDialog } from "../components/SplitDialog";
import { SwapDialog } from "../components/SwapDialog";
import { describeEvent, relativeTime, sizeLabel } from "../format";
import { usePromoteFlow } from "../hooks";
import { Link, useRouter } from "../router";

interface Props {
  id: string;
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

export function ItemDetail({ id }: Props) {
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
        setShared(d.scope === "all");
      })
      .catch((err: unknown) => reportError(err));
  }, [id, reportError]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    let due_at: string | null | undefined;
    if (!dueDate) {
      due_at = null;
    } else if (hasTime && dueTime) {
      due_at = new Date(`${dueDate}T${dueTime}`).toISOString();
    } else {
      due_at = dueDate;
    }
    try {
      await patchItem(id, {
        title,
        note,
        size: size === "" ? null : size,
        due_at,
        scope: shared ? "all" : "household",
      });
      load();
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  };

  const afterTransition = () => {
    load();
    refreshMe();
  };

  const promote = usePromoteFlow(reportError, afterTransition);

  const handleComplete = async (found: string | undefined, spawns: SpawnInput[]) => {
    setCompleting(false);
    try {
      await completeItem(id, { found, spawn: spawns.length ? spawns : undefined });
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
      {(detail.state === "backlog" || detail.state === "now") && (
        <div className="detail-actions">
          {detail.state === "backlog" && (
            <button type="button" onClick={() => promote.start(detail)}>
              Promote
            </button>
          )}
          {detail.state === "now" && (
            <>
              <button type="button" onClick={() => setCompleting(true)}>
                Complete
              </button>
              <button type="button" className="secondary" onClick={() => setDemoting(true)}>
                Demote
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
          <select value={size} onChange={(e) => setSize(e.target.value as Size | "")}>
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
      <section className="detail-facts">
        <p>State: {STATE_LABELS[detail.state]}</p>
        <p>Assignee: {personName(detail.assignee)}</p>
        <p>{detail.scope === "all" ? "Shared with Tony" : "Household only"}</p>
        {detail.is_look && <p>This is a look.</p>}
        {detail.found && <p>Found: {detail.found}</p>}
        {detail.spawned_from && (
          <p>
            <Link to={`/items/${detail.spawned_from}`}>Spawned from</Link>
          </p>
        )}
      </section>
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
        title="Pick a size to promote"
      />
      <SwapDialog
        now={promote.swapTarget?.now ?? null}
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
