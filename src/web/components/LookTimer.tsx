import { useEffect, useState } from "react";
import type { Item } from "../../shared/api";
import { startItem } from "../api";
import { countdown } from "../format";

const LOOK_MINUTES = 15;
const LOOK_MS = LOOK_MINUTES * 60_000;

interface Props {
  item: Item;
  /** Called after /start succeeds, so the parent can refetch view=now. */
  onStarted: (item: Item) => void | Promise<void>;
  /** Opens the same CompleteDialog the card's own Complete button uses. */
  onComplete: () => void;
  onError: (err: unknown) => void;
}

/**
 * The 15-minute clock for a look in Now (spec §10 item 1). Three states:
 * not started (a Start button), running (a live countdown, ticked with
 * setInterval), and up (a prompt to complete). started_at comes from the
 * item itself (view=now attaches it), so a poll refresh is what advances
 * this component from "not started" to "running".
 */
export function LookTimer({ item, onStarted, onComplete, onError }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [localStartedAt, setLocalStartedAt] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const startedAtValue = item.started_at ?? localStartedAt;
  const startedAt = startedAtValue ? new Date(startedAtValue).getTime() : null;
  const elapsed = startedAt !== null ? now - startedAt : null;
  const running = elapsed !== null && elapsed < LOOK_MS;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  const handleStart = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const started = await startItem(item.id);
      setLocalStartedAt(started.started_at ?? new Date().toISOString());
      setNow(Date.now());
      await onStarted(started);
    } catch (err) {
      onError(err);
    } finally {
      setStarting(false);
    }
  };

  if (startedAt === null) {
    return (
      <div className="look-timer">
        <button type="button" disabled={starting} onClick={() => void handleStart()}>
          {starting ? "Starting…" : "Start 15 minutes"}
        </button>
      </div>
    );
  }

  if (running) {
    return (
      <div className="look-timer">
        <span className="look-timer-countdown">
          {countdown(LOOK_MS - (elapsed as number))} left
        </span>
        <button
          type="button"
          className="secondary look-timer-restart"
          disabled={starting}
          onClick={() => void handleStart()}
        >
          {starting ? "Restarting…" : "Restart"}
        </button>
      </div>
    );
  }

  return (
    <div className="look-timer">
      <p className="look-timer-done">Time is up. What did you find?</p>
      <button type="button" onClick={onComplete}>
        Complete
      </button>
    </div>
  );
}
