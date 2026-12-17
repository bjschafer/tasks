import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

interface Action {
  label: string;
  onSelect: () => void;
  /** Renders in the danger colour. */
  danger?: boolean;
}

interface Props {
  /** Names the item, so the button says what it is more of. */
  label: string;
  actions: Action[];
}

/** Actions expand into the row so they cannot be clipped by a scrolling pane. */
export function MoreMenu({ label, actions }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    panel.current?.scrollIntoView({ block: "nearest" });
    const onClickAway = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("click", onClickAway);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClickAway);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="more-menu" ref={wrapRef}>
      <button
        ref={trigger}
        type="button"
        className="secondary more-menu-trigger"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`More actions for ${label}`}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <circle cx="4" cy="10" r="1.5" />
          <circle cx="10" cy="10" r="1.5" />
          <circle cx="16" cy="10" r="1.5" />
        </svg>
      </button>
      {open && (
        <div
          className="more-menu-list"
          id={menuId}
          role="group"
          aria-label="Item actions"
          ref={panel}
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={action.danger ? "more-menu-item danger" : "more-menu-item"}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus({ preventScroll: true });
                action.onSelect();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
