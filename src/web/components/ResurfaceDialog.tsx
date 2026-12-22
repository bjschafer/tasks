import type { FormEvent } from "react";
import { useState } from "react";
import type { Item } from "../../shared/api";
import { localTimeZone } from "../format";
import { useDialog } from "./useDialog";

interface Props {
  item: Item | null;
  onSubmit: (date: string, timeZone: string) => Promise<boolean>;
  onCancelSchedule: () => Promise<boolean>;
  onClose: () => void;
}

function localDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function tomorrow(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return localDate(date);
}

function dueDateForComparison(dueAt: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dueAt)) return dueAt;
  const date = new Date(dueAt);
  return Number.isNaN(date.getTime()) ? null : localDate(date);
}

function readableDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

/** Collects a local calendar day without turning it into a due date. */
export function ResurfaceDialog({ item, onSubmit, onCancelSchedule, onClose }: Props) {
  const ref = useDialog(item !== null, onClose);
  const [selection, setSelection] = useState({ itemId: "", date: "" });
  const [busy, setBusy] = useState(false);

  if (!item) return <dialog ref={ref} onClose={onClose} />;

  const today = localDate(new Date());
  // A schedule that has already arrived is no starting point for the next one.
  const scheduled = item.resurface?.date;
  const initial = scheduled && scheduled > today ? scheduled : tomorrow();
  const date = selection.itemId === item.id ? selection.date : initial;
  const dueDate = item.due_at ? dueDateForComparison(item.due_at) : null;
  const deadlineSooner = dueDate !== null && date !== "" && dueDate < date;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!date || busy) return;
    setBusy(true);
    await onSubmit(date, localTimeZone());
    setBusy(false);
  };

  const cancelSchedule = async () => {
    if (busy) return;
    setBusy(true);
    await onCancelSchedule();
    setBusy(false);
  };

  return (
    <dialog ref={ref} className="picker-dialog resurface-dialog" onClose={onClose}>
      <form onSubmit={submit}>
        <h2>Bring this back</h2>
        <p className="dialog-item-title">{item.title}</p>
        <label>
          Date
          <input
            type="date"
            required
            min={today}
            value={date}
            onChange={(event) => setSelection({ itemId: item.id, date: event.target.value })}
          />
        </label>
        <p className="picker-hint">
          It shows up on Now that day, and Pick leaves it out until then. Its due date will not
          change.
        </p>
        {deadlineSooner && dueDate && (
          <p className="resurface-warning">
            This item is due {readableDate(dueDate)}, before it comes back. That deadline will stay
            visible.
          </p>
        )}
        <div className="dialog-actions">
          {item.resurface && (
            <button
              type="button"
              className="danger resurface-cancel"
              disabled={busy}
              onClick={() => void cancelSchedule()}
            >
              Cancel schedule
            </button>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Close
          </button>
          <button type="submit" disabled={busy || !date}>
            {busy ? "Saving…" : item.resurface ? "Reschedule" : "Bring back"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
