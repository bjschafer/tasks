import type { DependencyList } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Item, Size } from "../shared/api";
import { ApiRequestError, patchItem, promoteItem } from "./api";

interface PollingResult<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  refetch: () => void;
}

/**
 * Fetches on mount/dep change, every 30s, and on tab focus/visibility
 * (spec §10 polling). `deps` should include everything the fetcher closes
 * over, same as useEffect.
 */
export function usePolling<T>(fetcher: () => Promise<T>, deps: DependencyList): PollingResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const run = useCallback(() => {
    setLoading(true);
    fetcherRef
      .current()
      .then((result) => {
        setData(result);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(err);
      })
      .finally(() => {
        setLoading(false);
      });
    // fetcherRef always points at the latest fetcher; deps drive re-subscription below.
  }, []);

  useEffect(() => {
    run();
    const interval = setInterval(run, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    window.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", run);
    return () => {
      clearInterval(interval);
      window.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, ...deps]);

  return { data, loading, error, refetch: run };
}

interface PromoteFlowState {
  sizeTarget: Item | null;
  swapTarget: { item: Item; now: Item[] } | null;
}

/**
 * Shared promote logic for Backlog and Review: collect a size first if the
 * item is unsized and not a look (R3), then promote; on now_full (R5) show
 * the swap dialog and retry with swap_out. The frontend never blocks the
 * promote call itself, only collects the input the API needs.
 */
export function usePromoteFlow(reportError: (err: unknown) => void, onDone: () => void) {
  const [state, setState] = useState<PromoteFlowState>({ sizeTarget: null, swapTarget: null });

  const attemptPromote = useCallback(
    async (item: Item, swapOut?: string) => {
      try {
        await promoteItem(item.id, swapOut ? { swap_out: swapOut } : {});
        setState({ sizeTarget: null, swapTarget: null });
        onDone();
      } catch (err) {
        if (err instanceof ApiRequestError && err.code === "now_full") {
          setState({ sizeTarget: null, swapTarget: { item, now: err.body.now ?? [] } });
          return;
        }
        setState({ sizeTarget: null, swapTarget: null });
        reportError(err);
      }
    },
    [onDone, reportError],
  );

  const start = useCallback(
    (item: Item) => {
      if (item.size === null && !item.is_look) {
        setState({ sizeTarget: item, swapTarget: null });
        return;
      }
      void attemptPromote(item);
    },
    [attemptPromote],
  );

  const chooseSize = useCallback(
    async (size: Size) => {
      const item = state.sizeTarget;
      if (!item) return;
      try {
        const updated = await patchItem(item.id, { size });
        setState({ sizeTarget: null, swapTarget: null });
        await attemptPromote(updated);
      } catch (err) {
        setState({ sizeTarget: null, swapTarget: null });
        reportError(err);
      }
    },
    [state.sizeTarget, attemptPromote, reportError],
  );

  const chooseSwap = useCallback(
    (swapOutId: string) => {
      const target = state.swapTarget;
      if (!target) return;
      void attemptPromote(target.item, swapOutId);
    },
    [state.swapTarget, attemptPromote],
  );

  const cancel = useCallback(() => setState({ sizeTarget: null, swapTarget: null }), []);

  return {
    sizeTarget: state.sizeTarget,
    swapTarget: state.swapTarget,
    start,
    chooseSize,
    chooseSwap,
    cancel,
  };
}
