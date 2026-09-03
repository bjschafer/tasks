import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

interface Action {
  label: string;
  onSelect: () => void;
  /** Renders in the danger colour and sits last, under a rule. */
  danger?: boolean;
}

interface Props {
  /** Names the item, so the button says what it is more of. */
  label: string;
  actions: Action[];
}

/**
 * The rest of a card's actions. It says "More" rather than showing a bare
 * glyph: this is where Drop lives, and a menu you have to guess at is worse
 * than the wall of buttons it replaces.
 *
 * Closes on Escape, on a click anywhere else, and after any choice.
 */
export function MoreMenu({ label, actions }: Props): ReactNode {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="more-menu" ref={wrapRef}>
      <button
        type="button"
        className="secondary more-menu-trigger"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`More actions for ${label}`}
        onClick={() => setOpen((v) => !v)}
      >
        More
        {/* Drawn rather than typed: the ▾ glyph renders far smaller than the
            label at any size, and this one matches the text stroke and turns
            over when the menu is open. */}
        <svg
          className="more-menu-caret"
          viewBox="0 0 12 12"
          width="12"
          height="12"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M3 4.75 6 7.75 9 4.75"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && (
        <div className="more-menu-list" id={menuId} role="menu">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              className={action.danger ? "more-menu-item danger" : "more-menu-item"}
              onClick={() => {
                setOpen(false);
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
