import type { DependencyList } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, AttentionResponse, Item, Size } from "../shared/api";
import { ApiRequestError, claimItem, getAttention, patchItem, promoteItem } from "./api";

interface PollingResult<T> {
  data: T | null;
  /** True only until the first result arrives. Background refreshes never set it. */
  loading: boolean;
  error: unknown;
  refetch: () => void;
}

const POLL_INTERVAL = 30_000;

function pollWhileMounted(run: () => void) {
  let lastRun = 0;
  const poll = () => {
    lastRun = Date.now();
    run();
  };
  const onWake = () => {
    if (document.visibilityState === "visible" && Date.now() - lastRun >= 3_000) poll();
  };
  poll();
  const interval = setInterval(poll, POLL_INTERVAL);
  window.addEventListener("visibilitychange", onWake);
  window.addEventListener("focus", onWake);
  return () => {
    clearInterval(interval);
    window.removeEventListener("visibilitychange", onWake);
    window.removeEventListener("focus", onWake);
  };
}

/**
 * Fetches on mount/dep change, every 30s, and on tab focus/visibility
 * (spec §10 polling). `deps` should include everything the fetcher closes
 * over, same as useEffect.
 *
 * Background refreshes keep the previous data on screen and never flip
 * `loading`, so a poll does not flash the list or empty state. Overlapping
 * runs are dropped, and focus/visibility (which fire together) are throttled.
 */
export function usePolling<T>(fetcher: () => Promise<T>, deps: DependencyList): PollingResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const inFlight = useRef(false);

  const run = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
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
        inFlight.current = false;
        setLoading(false);
      });
    // fetcherRef always points at the latest fetcher; deps drive re-subscription below.
  }, []);

  useEffect(() => {
    setData(null);
    setLoading(true);
    return pollWhileMounted(run);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, ...deps]);

  return { data, loading, error, refetch: run };
}

// Unlike a list, an old empty result is unsafe to display during a refresh.
export function useAttention() {
  const [dates, setDates] = useState<AttentionResponse | "checking" | "failed">("checking");
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(() => {
    pending.current?.abort();
    if (!navigator.onLine) {
      setDates("failed");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setDates((previous) =>
      typeof previous === "object" && previous.due.length ? previous : "checking",
    );
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    getAttention(signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        const age = Date.now() - Date.parse(result.as_of);
        setDates(age < POLL_INTERVAL ? result : "failed");
      },
      () => {
        if (!controller.signal.aborted) setDates("failed");
      },
    );
  }, []);

  useEffect(() => {
    const stop = pollWhileMounted(refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      stop();
      pending.current?.abort();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [refresh]);

  return { dates, refresh };
}

/**
 * Tracks a media query. Used to decide whether the two-pane list actually
 * mounts: rendering it and hiding it in CSS would leave a second screen
 * polling the API behind a display:none.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

interface PromoteFlowState {
  sizeTarget: Item | null;
  swapTarget: { item: Item; error: ApiError } | null;
}

/**
 * Shared promote logic for Backlog and Review: collect a size first if the
 * item is unsized and not a look (R3), then promote; on now_full (R5) show
 * the swap dialog and retry with swap_out. The frontend never blocks the
 * promote call itself, only collects the input the API needs.
 *
 * needs_claim (R2) is answered the same way: promoting into your own Now can
 * only mean you are taking the item, so claim and retry once rather than
 * making the user press Claim and then Promote again. The claim is a normal
 * event, so it shows in the item's history and Reassign undoes it.
 */
export function usePromoteFlow(reportError: (err: unknown) => void, onDone: () => void) {
  const [state, setState] = useState<PromoteFlowState>({ sizeTarget: null, swapTarget: null });

  const attemptPromote = useCallback(
    async (item: Item, swapOut?: string) => {
      const body = swapOut ? { swap_out: swapOut } : {};
      try {
        try {
          await promoteItem(item.id, body);
        } catch (err) {
          if (!(err instanceof ApiRequestError) || err.code !== "needs_claim") throw err;
          await claimItem(item.id);
          await promoteItem(item.id, body);
        }
        setState({ sizeTarget: null, swapTarget: null });
        onDone();
      } catch (err) {
        if (err instanceof ApiRequestError && err.code === "now_full") {
          setState({ sizeTarget: null, swapTarget: { item, error: err.body } });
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
