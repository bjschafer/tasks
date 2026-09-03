import { useEffect, useRef } from "react";

/**
 * Keeps a <dialog> in step with React state and adds the dismissal a phone
 * expects: Escape comes free from the platform, but there is no Escape on a
 * phone, so a tap outside the dialog closes it too.
 *
 * The backdrop is not an element of its own, so a tap on it lands on the
 * dialog; comparing the point against the content box is what separates
 * "outside" from "inside". The listener is attached to the element rather
 * than passed as an onClick so the dialog keeps its native semantics.
 */
export function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  // Kept in a ref so the listener below attaches once, not on every render:
  // callers pass an inline arrow for onClose.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onClick = (e: MouseEvent) => {
      if (e.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      const inside =
        e.clientX >= box.left &&
        e.clientX <= box.right &&
        e.clientY >= box.top &&
        e.clientY <= box.bottom;
      if (!inside) onCloseRef.current();
    };
    dialog.addEventListener("click", onClick);
    return () => dialog.removeEventListener("click", onClick);
  }, []);

  return ref;
}
