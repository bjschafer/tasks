import { useEffect, useRef } from "react";
import type { DemoteReason } from "../../shared/api";
import { DEMOTE_REASONS } from "../../shared/api";
import { reasonLabel } from "../format";

interface Props {
  open: boolean;
  onSelect: (reason: DemoteReason) => void;
  onClose: () => void;
}

/** The five DEMOTE_REASONS as readable labels (rule R6: demote requires a reason). */
export function ReasonPicker({ open, onSelect, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <h2>Why demote this item</h2>
      <div className="picker-grid">
        {DEMOTE_REASONS.map((reason) => (
          <button key={reason} type="button" onClick={() => onSelect(reason)}>
            {reasonLabel(reason)}
          </button>
        ))}
      </div>
      <button type="button" className="picker-cancel" onClick={onClose}>
        Cancel
      </button>
    </dialog>
  );
}
