import type { Size, SpawnInput } from "../../shared/api";
import { SIZES } from "../../shared/api";
import { sizeLabel } from "../format";

export interface DraftRow {
  id: string;
  include: boolean;
  title: string;
  size: Size | null;
  note: string;
}

/** A new row, included by default. */
export function draftRow(partial: Partial<Omit<DraftRow, "id">> = {}): DraftRow {
  return {
    id: crypto.randomUUID(),
    include: true,
    title: "",
    size: null,
    note: "",
    ...partial,
  };
}

interface Props {
  rows: DraftRow[];
  onChange: (rows: DraftRow[]) => void;
}

/**
 * Editable list of proposed follow-up/split items (spawn or split). Nothing
 * here writes anything; it just shapes the SpawnInput[] the submit button sends.
 */
export function DraftList({ rows, onChange }: Props) {
  const update = (id: string, patch: Partial<DraftRow>) => {
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };
  const remove = (id: string) => {
    onChange(rows.filter((r) => r.id !== id));
  };
  const add = () => {
    onChange([...rows, draftRow()]);
  };

  return (
    <div className="draft-list">
      {rows.map((row) => (
        <div className="draft-row" key={row.id}>
          <div className="draft-row-main">
            <input
              type="checkbox"
              checked={row.include}
              onChange={(e) => update(row.id, { include: e.target.checked })}
              aria-label="Include this item"
            />
            <input
              className="draft-row-title"
              value={row.title}
              placeholder="Title"
              onChange={(e) => update(row.id, { title: e.target.value })}
            />
            <select
              aria-label="Size"
              value={row.size ?? ""}
              onChange={(e) => update(row.id, { size: (e.target.value || null) as Size | null })}
            >
              <option value="">No size</option>
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {sizeLabel(s)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary draft-row-remove"
              onClick={() => remove(row.id)}
            >
              Remove
            </button>
          </div>
          <input
            className="draft-row-note"
            value={row.note}
            placeholder="Note (optional)"
            onChange={(e) => update(row.id, { note: e.target.value })}
          />
        </div>
      ))}
      <button type="button" className="secondary" onClick={add}>
        Add another
      </button>
    </div>
  );
}

export function toSpawnInputs(rows: DraftRow[]): SpawnInput[] {
  return rows
    .filter((r) => r.include && r.title.trim().length > 0)
    .map((r) => ({
      title: r.title.trim(),
      size: r.size,
      note: r.note.trim() ? r.note.trim() : undefined,
    }));
}
