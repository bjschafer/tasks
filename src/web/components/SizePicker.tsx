import type { Item, Size } from "../../shared/api";
import { SIZES } from "../../shared/api";
import { sizeLabel } from "../format";
import { useDialog } from "./useDialog";

interface Props {
  open: boolean;
  /** Shown so a modal opened from a long list still says what it is about. */
  item?: Item | null;
  onSelect: (size: Size) => void;
  onClose: () => void;
  title?: string;
}

/** Collects a size; it does not judge whether one is required, the API does (R3). */
export function SizePicker({ open, item, onSelect, onClose, title = "Pick a size" }: Props) {
  const ref = useDialog(open, onClose);

  return (
    <dialog ref={ref} className="picker-dialog" onCancel={onClose}>
      <h2>{title}</h2>
      {item && <p className="dialog-item-title">{item.title}</p>}
      <div className="picker-grid">
        {SIZES.map((size) => (
          <button key={size} type="button" onClick={() => onSelect(size)}>
            {sizeLabel(size)}
          </button>
        ))}
      </div>
      <button type="button" className="picker-cancel" onClick={onClose}>
        Cancel
      </button>
    </dialog>
  );
}
