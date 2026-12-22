import { useState } from "react";
import type { ApiError, Item } from "../../shared/api";
import { FOCUS_ITEM_PREF } from "../../shared/api";
import { useApp } from "../App";
import {
  ApiRequestError,
  cancelResurface,
  dropItem,
  promoteItem,
  scheduleResurface,
  startItem,
} from "../api";
import { CompleteDialog } from "./CompleteDialog";
import { DropDialog } from "./DropDialog";
import { ResurfaceDialog } from "./ResurfaceDialog";
import { SwapDialog } from "./SwapDialog";

export type ItemChange = "promoted" | "completed" | "dropped" | "scheduled";

interface Promotion {
  item: Item;
  /** Also start it and pin it. */
  begin: boolean;
  /** A suggested first step to bring along. */
  step?: string;
}

/**
 * What can be done to an open item from any screen, with the dialogs those
 * actions need. Render `dialogs` once; `onChanged` runs after the API agrees.
 */
export function useItemActions(onChanged: (item: Item, change: ItemChange) => void) {
  const { refreshMe, reportError, setPref, setFirstStep } = useApp();
  const [pending, setPending] = useState(false);
  const [swap, setSwap] = useState<{ promotion: Promotion; error: ApiError } | null>(null);
  const [completing, setCompleting] = useState<Item | null>(null);
  const [dropping, setDropping] = useState<Item | null>(null);
  const [scheduling, setScheduling] = useState<Item | null>(null);

  const attemptPromote = async (promotion: Promotion, swapOut?: string) => {
    const { item, begin, step } = promotion;
    setPending(true);
    setSwap(null);
    try {
      await promoteItem(item.id, swapOut ? { swap_out: swapOut } : {});
    } catch (err) {
      setPending(false);
      if (err instanceof ApiRequestError && err.code === "now_full") {
        setSwap({ promotion, error: err.body });
      } else {
        reportError(err);
      }
      return;
    }
    if (begin) {
      // It is in Now either way, where Work on this can finish the job.
      try {
        await startItem(item.id);
        await setPref(FOCUS_ITEM_PREF, item.id);
      } catch (err) {
        reportError(err);
      }
    }
    if (step) await setFirstStep(item.id, step);
    setPending(false);
    refreshMe();
    onChanged(item, "promoted");
  };

  const handleDrop = async (reason: string | undefined) => {
    if (!dropping) return;
    const item = dropping;
    setDropping(null);
    try {
      await dropItem(item.id, { reason });
      refreshMe();
      onChanged(item, "dropped");
    } catch (err) {
      reportError(err);
    }
  };

  const changeSchedule = async (write: (id: string) => Promise<Item>) => {
    if (!scheduling) return false;
    try {
      await write(scheduling.id);
      setScheduling(null);
      onChanged(scheduling, "scheduled");
      return true;
    } catch (err) {
      reportError(err);
      return false;
    }
  };

  const dialogs = (
    <>
      <SwapDialog
        error={swap?.error ?? null}
        onSelect={(swapOut) => {
          if (swap) void attemptPromote(swap.promotion, swapOut);
        }}
        onClose={() => setSwap(null)}
      />
      <CompleteDialog
        item={completing}
        onDone={() => {
          refreshMe();
          if (completing) onChanged(completing, "completed");
        }}
        onClose={() => setCompleting(null)}
        onError={reportError}
      />
      <DropDialog item={dropping} onSubmit={handleDrop} onClose={() => setDropping(null)} />
      <ResurfaceDialog
        item={scheduling}
        onSubmit={(date, time_zone) =>
          changeSchedule((id) => scheduleResurface(id, { date, time_zone }))
        }
        onCancelSchedule={() => changeSchedule(cancelResurface)}
        onClose={() => setScheduling(null)}
      />
    </>
  );

  return {
    pending,
    addToNow: (item: Item, step?: string) => void attemptPromote({ item, begin: false, step }),
    /** Add to Now, start it and pin it, in one go. */
    doNow: (item: Item, step?: string) => void attemptPromote({ item, begin: true, step }),
    complete: setCompleting,
    drop: setDropping,
    bringBack: setScheduling,
    dialogs,
  };
}
