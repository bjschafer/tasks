import type { DemoteReason, Item } from "../../shared/api";
import { DEMOTE_REASONS } from "../../shared/api";
import { reasonLabel } from "../format";
import { useDialog } from "./useDialog";

interface Props {
  open: boolean;
  /** Shown so a modal opened from a long list still says what it is about. */
  item?: Item | null;
  onSelect: (reason: DemoteReason) => void;
  onClose: () => void;
}

/** The five DEMOTE_REASONS as readable labels (rule R6: demote requires a reason). */
export function ReasonPicker({ open, item, onSelect, onClose }: Props) {
  const ref = useDialog(open, onClose);

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <h2>Why put this item aside?</h2>
      {item && <p className="dialog-item-title">{item.title}</p>}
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
