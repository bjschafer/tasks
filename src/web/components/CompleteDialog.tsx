import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import type { Item, SpawnInput } from "../../shared/api";
import { draftItems } from "../api";
import { DraftList, draftRow, toSpawnInputs, type DraftRow } from "./DraftList";
import { useDialog } from "./useDialog";

interface Props {
  item: Item | null;
  onSubmit: (found: string | undefined, spawns: SpawnInput[]) => void;
  onClose: () => void;
  onError: (err: unknown) => void;
}

/**
 * Complete-a-look flow (spec §10.1): required `found` textarea for looks,
 * plus optional follow-ups for any item. `found` is only shown for looks;
 * the API (R7) is what actually requires it, this just collects it.
 * Follow-ups can be typed by hand or drafted by the model (spec §9); either
 * way nothing is created until Complete is submitted.
 */
export function CompleteDialog({ item, onSubmit, onClose, onError }: Props) {
  const ref = useDialog(item !== null, onClose);
  const [found, setFound] = useState("");
  const [wantSpawn, setWantSpawn] = useState(false);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [suggesting, setSuggesting] = useState(false);

  useEffect(() => {
    if (item) {
      setFound("");
      setWantSpawn(false);
      setRows([]);
      setSuggesting(false);
    }
  }, [item]);

  if (!item) return <dialog ref={ref} onClose={onClose} />;

  const handleSuggest = async () => {
    setSuggesting(true);
    try {
      const res = await draftItems({
        purpose: "look_followups",
        text: found,
        context: { title: item.title },
      });
      setRows((prev) => [
        ...prev,
        ...res.items.map((d) => draftRow({ title: d.title, note: d.note, size: d.size ?? "15m" })),
      ]);
    } catch (err) {
      onError(err);
    } finally {
      setSuggesting(false);
    }
  };

  const handleWantSpawn = (checked: boolean) => {
    setWantSpawn(checked);
    if (checked && rows.length === 0) setRows([draftRow()]);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(item.is_look ? found : undefined, toSpawnInputs(rows));
  };

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <h2>Complete this item</h2>
        <p className="dialog-item-title">{item.title}</p>
        {item.is_look && (
          <>
            <label>
              What did you find (required)
              <textarea value={found} onChange={(e) => setFound(e.target.value)} rows={4} />
            </label>
            <button
              type="button"
              className="secondary"
              disabled={!found.trim() || suggesting}
              title={found.trim() ? undefined : "Write what you found first"}
              onClick={() => void handleSuggest()}
            >
              {suggesting ? "Thinking…" : "Suggest follow-ups"}
            </button>
            {!found.trim() && (
              <p className="picker-hint">Write what you found to get follow-up suggestions.</p>
            )}
            <DraftList rows={rows} onChange={setRows} />
          </>
        )}
        {!item.is_look && (
          <>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={wantSpawn}
                onChange={(e) => handleWantSpawn(e.target.checked)}
              />
              Create a follow-up
            </label>
            {wantSpawn && <DraftList rows={rows} onChange={setRows} />}
          </>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit">Complete</button>
        </div>
      </form>
    </dialog>
  );
}
