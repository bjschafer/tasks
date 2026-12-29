import { useEffect, useRef, useState } from "react";
import type { Item } from "../../shared/api";
import { suggestFirstStep } from "../api";
import { Approach } from "./Approach";

/** Matches the API's limit on how many earlier steps it will steer away from. */
const REMEMBERED = 20;

/**
 * Asks for one small way into an item, only when tapped. The parent holds the
 * step, because where it lives differs: Pick forgets it, Now keeps it.
 */
export function FirstStep({
  item,
  step,
  onStep,
}: {
  item: Item;
  step: string | null;
  onStep: (step: string | null) => void | Promise<unknown>;
}) {
  const [status, setStatus] = useState<"idle" | "pending" | "failed" | "obvious">("idle");
  // Null until the first answer. After one, even "just begin", only a step
  // that is not in here will do.
  const seen = useRef<string[] | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function ask() {
    const controller = new AbortController();
    request.current = controller;
    if (step && !seen.current?.includes(step)) seen.current = [...(seen.current ?? []), step];
    const avoid = seen.current?.slice(-REMEMBERED);
    setStatus("pending");
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const next = (await suggestFirstStep({ item_id: item.id, avoid }, signal)).step;
      if (controller.signal.aborted) return;
      seen.current = [...(seen.current ?? []), ...(next ? [next] : [])];
      if (next) await onStep(next);
      setStatus(next ? "idle" : "obvious");
    } catch {
      if (!controller.signal.aborted) setStatus("failed");
    }
  }

  return (
    <div className="first-step">
      <div aria-live="polite">
        {step && (
          <p>
            <strong>Start here:</strong> {step}
          </p>
        )}
        {status === "obvious" && !step && <p>Nothing to work out here. Just begin.</p>}
        {status === "failed" && <p>Couldn’t get a suggestion. Try again in a moment.</p>}
      </div>
      <button
        type="button"
        className="secondary pick-text"
        disabled={status === "pending"}
        onClick={() => void ask()}
      >
        {status === "pending"
          ? "Thinking…"
          : status === "failed"
            ? "Try again"
            : step
              ? "Try another"
              : status === "obvious"
                ? "Suggest something anyway"
                : "Where would I start?"}
      </button>
      {step && status !== "pending" && (
        <button type="button" className="secondary pick-text" onClick={() => void onStep(null)}>
          Hide
        </button>
      )}
      <Approach key={item.id} itemId={item.id} />
    </div>
  );
}
