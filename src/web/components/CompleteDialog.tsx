import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import type { Item, RepeatInput } from "../../shared/api";
import { completeItem, draftItems } from "../api";
import { localTimeZone } from "../format";
import { DraftList, draftRow, toSpawnInputs, type DraftRow } from "./DraftList";
import { useDialog } from "./useDialog";

interface Props {
  item: Item | null;
  onDone: () => void;
  onClose: () => void;
  onError: (err: unknown) => void;
}

/** Presets for "do this again in"; "custom" reveals a free number of days. */
const REPEAT_PRESETS = [
  { value: "1", label: "1 day" },
  { value: "3", label: "3 days" },
  { value: "7", label: "a week" },
  { value: "14", label: "2 weeks" },
  { value: "30", label: "a month" },
  { value: "90", label: "3 months" },
  { value: "180", label: "6 months" },
  { value: "365", label: "a year" },
  { value: "custom", label: "custom" },
] as const;
type RepeatPreset = (typeof REPEAT_PRESETS)[number]["value"];

/**
 * Complete-a-look flow (spec §10.1): required `found` textarea for looks,
 * plus optional follow-ups for any item. `found` is only shown for looks;
 * the API (R7) is what actually requires it, this just collects it.
 * Follow-ups can be typed by hand or drafted by the model (spec §9); either
 * way nothing is created until Complete is submitted.
 *
 * Complete-and-repeat (spec §10, §7.2): an optional "do this again" copy,
 * offered alongside follow-ups regardless of whether the item is a look.
 */
export function CompleteDialog({ item, onDone, onClose, onError }: Props) {
  const ref = useDialog(item !== null, onClose);
  const [found, setFound] = useState("");
  const [wantSpawn, setWantSpawn] = useState(false);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [wantRepeat, setWantRepeat] = useState(false);
  const [repeatPreset, setRepeatPreset] = useState<RepeatPreset>("7");
  const [customDays, setCustomDays] = useState("7");

  useEffect(() => {
    if (item) {
      setFound("");
      setWantSpawn(false);
      setRows([]);
      setSuggesting(false);
      setWantRepeat(false);
      setRepeatPreset("7");
      setCustomDays("7");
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
      setRows((prev) => [...prev, ...res.items.map((d) => draftRow(d))]);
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

  const customDaysNum = Number(customDays);
  const repeatValid =
    !wantRepeat ||
    repeatPreset !== "custom" ||
    (Number.isInteger(customDaysNum) && customDaysNum >= 1 && customDaysNum <= 365);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    let repeat: RepeatInput | undefined;
    if (wantRepeat) {
      const days = repeatPreset === "custom" ? customDaysNum : Number(repeatPreset);
      if (Number.isInteger(days) && days >= 1 && days <= 365) {
        repeat = { after_days: days, time_zone: localTimeZone() };
      }
    }
    const spawns = toSpawnInputs(rows);
    onClose();
    try {
      await completeItem(item.id, {
        found: item.is_look ? found : undefined,
        spawn: spawns.length ? spawns : undefined,
        repeat,
      });
      onDone();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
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
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={wantRepeat}
            onChange={(e) => setWantRepeat(e.target.checked)}
          />
          Do this again
        </label>
        {wantRepeat && (
          <>
            <label>
              in
              <select
                value={repeatPreset}
                onChange={(e) => setRepeatPreset(e.target.value as RepeatPreset)}
              >
                {REPEAT_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {repeatPreset === "custom" && (
              <label>
                Days
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                />
              </label>
            )}
            <p className="picker-hint">
              A copy waits in the backlog and shows up on Now that day. It has no due date.
            </p>
          </>
        )}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!repeatValid}>
            Complete
          </button>
        </div>
      </form>
    </dialog>
  );
}
