import { useEffect, useRef } from "react";
import type { Size } from "../../shared/api";
import { SIZES } from "../../shared/api";
import { sizeLabel } from "../format";

interface Props {
  open: boolean;
  onSelect: (size: Size) => void;
  onClose: () => void;
  title?: string;
}

/** Collects a size; it does not judge whether one is required, the API does (R3). */
export function SizePicker({ open, onSelect, onClose, title = "Pick a size" }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <h2>{title}</h2>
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
