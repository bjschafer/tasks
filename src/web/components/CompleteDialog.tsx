import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Item, Size } from "../../shared/api";
import { SIZES } from "../../shared/api";
import { sizeLabel } from "../format";

export interface SpawnInput {
  title: string;
  size: Size;
  note?: string;
}

interface Props {
  item: Item | null;
  onSubmit: (found: string | undefined, spawn: SpawnInput | null) => void;
  onClose: () => void;
}

/**
 * Complete-a-look flow (spec §10.1): required `found` textarea for looks,
 * plus an optional follow-up for any item. `found` is only shown for looks;
 * the API (R7) is what actually requires it, this just collects it.
 */
export function CompleteDialog({ item, onSubmit, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [found, setFound] = useState("");
  const [wantSpawn, setWantSpawn] = useState(false);
  const [spawnTitle, setSpawnTitle] = useState("");
  const [spawnSize, setSpawnSize] = useState<Size>("15m");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (item && !dialog.open) dialog.showModal();
    if (!item && dialog.open) dialog.close();
    if (item) {
      setFound("");
      setWantSpawn(false);
      setSpawnTitle("");
      setSpawnSize("15m");
    }
  }, [item]);

  if (!item) return <dialog ref={ref} onClose={onClose} />;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const spawn =
      wantSpawn && spawnTitle.trim() ? { title: spawnTitle.trim(), size: spawnSize } : null;
    onSubmit(item.is_look ? found : undefined, spawn);
  };

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <h2>Complete this item</h2>
        <p className="dialog-item-title">{item.title}</p>
        {item.is_look && (
          <label>
            What did you find
            <textarea value={found} onChange={(e) => setFound(e.target.value)} rows={4} />
          </label>
        )}
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={wantSpawn}
            onChange={(e) => setWantSpawn(e.target.checked)}
          />
          Create a follow-up
        </label>
        {wantSpawn && (
          <div className="spawn-fields">
            <label>
              Title
              <input value={spawnTitle} onChange={(e) => setSpawnTitle(e.target.value)} />
            </label>
            <label>
              Size
              <select value={spawnSize} onChange={(e) => setSpawnSize(e.target.value as Size)}>
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {sizeLabel(s)}
                  </option>
                ))}
              </select>
            </label>
          </div>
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
