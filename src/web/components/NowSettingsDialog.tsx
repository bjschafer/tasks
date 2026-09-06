import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import type { Me } from "../../shared/api";
import { DEFAULT_NOW_STALE_DAYS, NOW_STALE_DAYS_PREF } from "../../shared/api";
import { patchMe } from "../api";
import { useDialog } from "./useDialog";

interface Props {
  open: boolean;
  me: Me;
  onClose: () => void;
  onSaved: () => void;
  onError: (err: unknown) => void;
}

/**
 * Tapping the Now cap badge opens this (spec §10 item 1): now_cap and
 * now_stale_days in one dialog, saved in one PATCH /me. now_cap is the
 * API's to guard (guests cannot set it, R-adjacent to now_cap validation),
 * so it is simply not offered to a guest rather than sent and rejected.
 */
export function NowSettingsDialog({ open, me, onClose, onSaved, onError }: Props) {
  const ref = useDialog(open, onClose);
  const [nowCap, setNowCap] = useState(String(me.now_cap));
  const [staleDays, setStaleDays] = useState(
    String(me.prefs[NOW_STALE_DAYS_PREF] ?? DEFAULT_NOW_STALE_DAYS),
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNowCap(String(me.now_cap));
      setStaleDays(String(me.prefs[NOW_STALE_DAYS_PREF] ?? DEFAULT_NOW_STALE_DAYS));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const capNum = Number(nowCap);
  const staleNum = Number(staleDays);
  const capValid = me.role === "guest" || (Number.isInteger(capNum) && capNum >= 1 && capNum <= 20);
  const staleValid = Number.isInteger(staleNum) && staleNum >= 1 && staleNum <= 30;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!capValid || !staleValid) return;
    setSaving(true);
    try {
      await patchMe({
        ...(me.role === "guest" ? {} : { now_cap: capNum }),
        prefs: { ...me.prefs, [NOW_STALE_DAYS_PREF]: staleNum },
      });
      onSaved();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <h2>Now settings</h2>
        {me.role !== "guest" && (
          <label>
            Items that fit in Now
            <input
              type="number"
              min={1}
              max={20}
              value={nowCap}
              onChange={(e) => setNowCap(e.target.value)}
            />
          </label>
        )}
        <label>
          Days before a Now item is ready for a check-in
          <input
            type="number"
            min={1}
            max={30}
            value={staleDays}
            onChange={(e) => setStaleDays(e.target.value)}
          />
        </label>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!capValid || !staleValid || saving}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
