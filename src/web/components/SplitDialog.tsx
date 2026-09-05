import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Item, SplitResponse } from "../../shared/api";
import { draftItems, splitItem } from "../api";
import { DraftList, draftRow, toSpawnInputs, type DraftRow } from "./DraftList";

interface Props {
  item: Item | null;
  onDone: (res: SplitResponse) => void;
  onClose: () => void;
  onError: (err: unknown) => void;
}

/**
 * Split additional work off an item into new backlog items
 * (POST /items/:id/split). The original stays active. The model may propose
 * additions from the title + note; nothing is created until the user confirms.
 */
export function SplitDialog({ item, onDone, onClose, onError }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionStatus, setSuggestionStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (item && !dialog.open) dialog.showModal();
    if (!item && dialog.open) dialog.close();
    if (item) {
      setRows([]);
      setSuggesting(false);
      setSuggestionStatus(null);
      setSaving(false);
    }
  }, [item]);

  if (!item) return <dialog ref={ref} onClose={onClose} />;

  const handleSuggest = async () => {
    setSuggesting(true);
    setSuggestionStatus(null);
    try {
      const res = await draftItems({
        purpose: "split",
        text: `${item.title}\n\n${item.note}`,
      });
      const suggested = res.items.map((d) =>
        draftRow({ title: d.title, note: d.note, size: d.size ?? "15m" }),
      );
      // Keep suggestions at the top, where they are visible without scrolling
      // past any manual rows the user already added.
      setRows((prev) => [...suggested, ...prev]);
      setSuggestionStatus(
        suggested.length > 0
          ? `Added ${suggested.length} suggestion${suggested.length === 1 ? "" : "s"}.`
          : "No suggestions found. Add items manually or try again.",
      );
    } catch (err) {
      setSuggestionStatus("Suggestions failed. Add items manually or try again.");
      onError(err);
    } finally {
      setSuggesting(false);
    }
  };

  const spawns = toSpawnInputs(rows);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (spawns.length === 0) return;
    setSaving(true);
    try {
      const res = await splitItem(item.id, { items: spawns });
      onDone(res);
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={ref} className="picker-dialog draft-dialog" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <h2>Split this item</h2>
        <p className="dialog-item-title">{item.title}</p>
        {item.note && <p className="review-note">{item.note}</p>}
        <p className="picker-hint">
          The original item will stay as-is. Add the work you want to split off.
        </p>
        <button
          type="button"
          className="secondary"
          disabled={suggesting}
          onClick={() => void handleSuggest()}
        >
          {suggesting ? "Thinking…" : "Suggest a split"}
        </button>
        {suggestionStatus && (
          <output className="picker-hint suggestion-status">{suggestionStatus}</output>
        )}
        <DraftList rows={rows} onChange={setRows} />
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={spawns.length === 0 || saving}>
            Split off {spawns.length} item{spawns.length === 1 ? "" : "s"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
