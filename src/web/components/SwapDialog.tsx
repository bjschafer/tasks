import { useEffect, useRef } from "react";
import type { Item } from "../../shared/api";
import { sizeLabel } from "../format";

interface Props {
  now: Item[] | null;
  onSelect: (itemId: string) => void;
  onClose: () => void;
}

/** Shown on a now_full error (R5): pick one of the current Now items to swap out. */
export function SwapDialog({ now, onSelect, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (now && !dialog.open) dialog.showModal();
    if (!now && dialog.open) dialog.close();
  }, [now]);

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <h2>Now is full</h2>
      <p>Swap out one of these to make room.</p>
      <div className="picker-list">
        {(now ?? []).map((item) => (
          <button
            key={item.id}
            type="button"
            className="picker-list-item"
            onClick={() => onSelect(item.id)}
          >
            <span>{item.title}</span>
            <span className="picker-hint">{sizeLabel(item.size)}</span>
          </button>
        ))}
      </div>
      <button type="button" className="picker-cancel" onClick={onClose}>
        Cancel
      </button>
    </dialog>
  );
}
