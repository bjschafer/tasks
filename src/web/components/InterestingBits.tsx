import { useEffect, useRef, useState } from "react";
import type { Item } from "../../shared/api";
import { suggestInterests } from "../api";

type Result = {
  hand: string;
  status: "pending" | "failed" | "ready";
  bits: Record<string, string>;
};

export function useInterestingBits(choices: Item[]) {
  // A poll with unchanged items shouldn't discard the answer. An edit should.
  const hand = choices.map((item) => `${item.id}:${item.updated_at}`).join(",");
  const [result, setResult] = useState<Result | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [hand]);
  const current = result?.hand === hand ? result : null;

  async function ask() {
    const controller = new AbortController();
    request.current = controller;
    setResult({ hand, status: "pending", bits: {} });
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const { bits } = await suggestInterests({ ids: choices.map((item) => item.id) }, signal);
      if (!controller.signal.aborted) setResult({ hand, status: "ready", bits });
    } catch {
      if (!controller.signal.aborted) setResult({ hand, status: "failed", bits: {} });
    }
  }

  const ready = current?.status === "ready";
  const pending = current?.status === "pending";
  return {
    bits: current?.bits ?? {},
    control: (
      <div className="pick-interests" aria-live="polite">
        {ready && !Object.keys(current.bits).length && (
          <p className="pick-caption">Nothing to add to these titles.</p>
        )}
        {current?.status === "failed" && (
          <p className="pick-caption">Couldn’t get questions for these picks.</p>
        )}
        <button
          type="button"
          className="secondary pick-text"
          disabled={pending}
          onClick={() => (ready ? setResult(null) : void ask())}
        >
          {pending
            ? "Thinking…"
            : ready
              ? "Back to titles"
              : current?.status === "failed"
                ? "Try questions again"
                : "What’s interesting here?"}
        </button>
      </div>
    ),
  };
}
