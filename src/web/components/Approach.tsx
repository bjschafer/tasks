import { useEffect, useRef, useState } from "react";
import { type Barrier, BARRIERS } from "../../shared/api";
import { suggestApproach } from "../api";

/** Matches the API's limit on how many earlier suggestions it will steer away from. */
const REMEMBERED = 20;

const LABELS: Record<Barrier, string> = {
  big: "Feels like a lot",
  boring: "Boring",
  mistake: "Might screw up",
  energy: "Low energy",
  stuck: "Keep getting stuck",
  unsure: "No idea",
};

type Answer = { barrier: Barrier; suggestion: string | null; failed: boolean };

/**
 * A way around not wanting to, asked for by naming what is in the way. Nothing
 * is kept: closing it, or leaving the card, forgets the lot.
 */
export function Approach({ itemId }: { itemId: string }) {
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const seen = useRef<string[]>([]);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function ask(barrier: Barrier) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (barrier !== answer?.barrier) seen.current = [];
    setAnswer({ barrier, suggestion: null, failed: false });
    const avoid = seen.current.slice(-REMEMBERED);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const body = { item_id: itemId, barrier, avoid: avoid.length ? avoid : undefined };
      const { suggestion } = await suggestApproach(body, signal);
      if (controller.signal.aborted) return;
      seen.current = [...seen.current, suggestion];
      setAnswer({ barrier, suggestion, failed: false });
    } catch {
      if (!controller.signal.aborted) setAnswer({ barrier, suggestion: null, failed: true });
    }
  }

  function close() {
    request.current?.abort();
    seen.current = [];
    setAnswer(null);
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className="secondary pick-text"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        I don’t wanna
      </button>
      {open && (
        <fieldset className="approach" aria-label="What’s in the way?">
          <div className="approach-barriers">
            {BARRIERS.map((barrier) => (
              <button
                key={barrier}
                type="button"
                className={answer?.barrier === barrier ? "chip active" : "chip"}
                aria-pressed={answer?.barrier === barrier}
                onClick={() => void ask(barrier)}
              >
                {LABELS[barrier]}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            {answer && (
              <p>
                {answer.failed
                  ? "Couldn’t get a suggestion. Try again in a moment."
                  : (answer.suggestion ?? "Thinking…")}
              </p>
            )}
          </div>
          {answer && (answer.failed || answer.suggestion) && (
            <button
              type="button"
              className="secondary pick-text"
              onClick={() => void ask(answer.barrier)}
            >
              {answer.failed ? "Try again" : "Try another"}
            </button>
          )}
          <button type="button" className="secondary pick-text" onClick={close}>
            Close
          </button>
        </fieldset>
      )}
    </>
  );
}
