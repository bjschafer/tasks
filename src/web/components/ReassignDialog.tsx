import { ANYONE, type UserSummary } from "../../shared/api";
import { useDialog } from "./useDialog";

interface Props {
  open: boolean;
  meEmail: string;
  users: UserSummary[];
  onSelect: (to: string) => void;
  onClose: () => void;
}

/** Reassign target picker: me, anyone, or another known user by name. */
export function ReassignDialog({ open, meEmail, users, onSelect, onClose }: Props) {
  const ref = useDialog(open, onClose);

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
