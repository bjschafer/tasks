import type { DependencyList } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AttentionResponse } from "../shared/api";
import { getAttention } from "./api";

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

/** `checking` marks a result too old to trust while its refresh is under way. */
export type Dates = (AttentionResponse & { checking?: boolean }) | "checking" | "failed";

// Covers a normal poll, but not waking up after a while in the background.
const DATES_TRUSTED_FOR = 2 * POLL_INTERVAL;

// Refreshes stay silent, except that an old empty result is unsafe to display.
export function useAttention() {
  const [dates, setDates] = useState<Dates>("checking");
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
      typeof previous === "object" && Date.now() - Date.parse(previous.as_of) > DATES_TRUSTED_FOR
        ? { ...previous, checking: true }
        : previous,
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

  const retry = useCallback(() => {
    setDates("checking");
    refresh();
  }, [refresh]);

  return { dates, refresh, retry };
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
