import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Item } from "../../shared/api";

interface Props {
  item: Item | null;
  onSubmit: (reason: string | undefined) => void;
  onClose: () => void;
}

/** Drop reason is always optional (DropBody.reason?); this just collects it. */
export function DropDialog({ item, onSubmit, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (item && !dialog.open) dialog.showModal();
    if (!item && dialog.open) dialog.close();
    if (item) setReason("");
  }, [item]);

  if (!item) return <dialog ref={ref} onClose={onClose} />;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(reason.trim() ? reason.trim() : undefined);
  };

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <h2>Drop this item</h2>
        <p className="dialog-item-title">{item.title}</p>
        <label>
          Reason (optional)
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="danger">
            Drop
          </button>
        </div>
      </form>
    </dialog>
  );
}
