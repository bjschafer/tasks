import { useEffect, useRef } from "react";
import { ANYONE, type UserSummary } from "../../shared/api";

interface Props {
  open: boolean;
  meEmail: string;
  users: UserSummary[];
  onSelect: (to: string) => void;
  onClose: () => void;
}

/** Reassign target picker: me, anyone, or another known user by name. */
export function ReassignDialog({ open, meEmail, users, onSelect, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const others = users.filter((u) => u.email !== meEmail);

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
        {others.map((u) => (
          <button key={u.email} type="button" onClick={() => onSelect(u.email)}>
            {u.name}
          </button>
        ))}
      </div>
      <button type="button" className="picker-cancel" onClick={onClose}>
        Cancel
      </button>
    </dialog>
  );
}
