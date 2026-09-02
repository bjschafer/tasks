import { useEffect, useRef } from "react";
import { ANYONE } from "../../shared/api";

interface Props {
  open: boolean;
  meEmail: string;
  people: string[];
  onSelect: (to: string) => void;
  onClose: () => void;
}

/** Reassign target picker: me, anyone, or another known email. */
export function ReassignDialog({ open, meEmail, people, onSelect, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const others = people.filter((p) => p !== meEmail && p !== ANYONE);

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <h2>Reassign to</h2>
      <div className="picker-grid">
        <button type="button" onClick={() => onSelect(meEmail)}>
          Me
        </button>
        <button type="button" onClick={() => onSelect(ANYONE)}>
          Anyone
        </button>
        {others.map((email) => (
          <button key={email} type="button" onClick={() => onSelect(email)}>
            {email}
          </button>
        ))}
      </div>
      <button type="button" className="picker-cancel" onClick={onClose}>
        Cancel
      </button>
    </dialog>
  );
}
