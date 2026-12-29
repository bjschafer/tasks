import type { FormEvent } from "react";
import { useState } from "react";
import type { Item } from "../../shared/api";
import { useDialog } from "./useDialog";

interface Props {
  item: Item;
  /** The breadcrumb already saved for this item, offered for editing. */
  initialNote: string;
  /** Rejects if nothing was saved; a null note removes the breadcrumb. */
  onSave: (item: Item, note: string | null) => Promise<void>;
  onClose: () => void;
}

/** Stops work on the focused item, with an optional line to pick it up from. */
export function EnoughDialog({ item, initialNote, onSave, onClose }: Props) {
  const [note, setNote] = useState(initialNote);
  const [status, setStatus] = useState<"idle" | "pending" | "failed">("idle");
  // Dismissing mid-save would lose the text if the save then failed.
  const close = () => {
    if (status !== "pending") onClose();
  };
  const ref = useDialog(true, close);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setStatus("pending");
    try {
      await onSave(item, note.trim() || null);
    } catch {
      setStatus("failed");
    }
  };

  return (
    <dialog
      ref={ref}
      className="picker-dialog"
      aria-labelledby="enough-title"
      onCancel={(e) => {
        if (status === "pending") e.preventDefault();
      }}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)}>
        <h2 id="enough-title">That’s enough for now</h2>
        <p className="dialog-item-title">{item.title}</p>
        <label>
          Where I left off (optional)
          <input
            value={note}
            disabled={status === "pending"}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {status === "failed" && <p role="alert">Couldn’t save. Your text is still here.</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={status === "pending"}
            onClick={close}
          >
            Cancel
          </button>
          <button type="submit" disabled={status === "pending"}>
            {status === "pending" ? "Saving…" : status === "failed" ? "Try again" : "Stop here"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
