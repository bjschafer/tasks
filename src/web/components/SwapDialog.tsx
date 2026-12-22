import type { ApiError } from "../../shared/api";
import { sizeLabel } from "../format";
import { useDialog } from "./useDialog";

interface Props {
  error: ApiError | null;
  onSelect: (itemId: string) => void;
  onClose: () => void;
}

/** Shown on a now_full error (R5): pick one of the current Now items to swap out. */
export function SwapDialog({ error, onSelect, onClose }: Props) {
  const ref = useDialog(error !== null, onClose);

  return (
    <dialog ref={ref} className="picker-dialog" onCancel={onClose}>
      <h2>{error?.message}</h2>
      <p>Swap out one of these to make room.</p>
      <div className="picker-list">
        {error?.now?.map((item) => (
          <button
            key={item.id}
            type="button"
            className="picker-list-item"
            onClick={() => onSelect(item.id)}
          >
            <span>{item.title}</span>
            {item.size && <span className="picker-hint">{sizeLabel(item.size)}</span>}
          </button>
        ))}
      </div>
      <button type="button" className="picker-cancel" onClick={onClose}>
        Cancel
      </button>
    </dialog>
  );
}
