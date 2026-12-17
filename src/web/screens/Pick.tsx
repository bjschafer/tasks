import { useMemo, useState } from "react";
import type { Item } from "../../shared/api";
import { useApp } from "../App";
import { getItems } from "../api";
import { ItemMeta } from "../components/ItemCard";
import { ShuffleIcon } from "../components/PickLink";
import { SizePicker } from "../components/SizePicker";
import { SwapDialog } from "../components/SwapDialog";
import { usePolling, usePromoteFlow } from "../hooks";
import { useRouter } from "../router";

// Only the IDs survive a poll: edits stay visible without moving the choices around.
function draw(pool: Item[], seen = new Set<string>()) {
  const current = new Set<string>();
  const ids = pool.map((item) => item.id);
  while (ids.length && current.size < 3) {
    const index = Math.floor(Math.random() * ids.length);
    current.add(ids[index]!);
    ids[index] = ids[ids.length - 1]!;
    ids.pop();
  }
  return { current, seen: new Set([...seen, ...current]) };
}

function Choices({ items }: { items: Item[] }) {
  const { reportError, refreshMe } = useApp();
  const { navigate } = useRouter();
  const [hand, setHand] = useState(() => draw(items));
  const [expanded, setExpanded] = useState<string | null>(null);
  const choices = useMemo(() => items.filter((item) => hand.current.has(item.id)), [items, hand]);
  const hasMore = items.some((item) => !hand.seen.has(item.id));
  const promote = usePromoteFlow(reportError, () => {
    refreshMe();
    navigate("/", { replace: true });
  });

  function next() {
    setExpanded(null);
    // On a fresh pass, avoid immediately repeating the last group.
    const exclude = hasMore ? hand.seen : hand.current;
    setHand(
      draw(
        items.filter((item) => !exclude.has(item.id)),
        hasMore ? hand.seen : undefined,
      ),
    );
  }

  return (
    <>
      <p className="pick-caption">A random draw from your backlog.</p>
      <ul className="pick-list" aria-live="polite" aria-label="Suggestions">
        {choices.map((item) => {
          const open = expanded === item.id;
          return (
            <li key={item.id}>
              <button
                type="button"
                className="secondary pick-choice"
                aria-expanded={open}
                onClick={() => setExpanded(open ? null : item.id)}
              >
                <span>
                  <span className="pick-title">{item.title}</span>
                  <ItemMeta item={item} />
                </span>
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <path
                    d="m6 4 5 5-5 5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              {open && (
                <div className="pick-details">
                  {item.note && <p>{item.note}</p>}
                  {item.is_look && <p>15 minutes, then write down what you found.</p>}
                  {item.intent === "idea" && <p>Adding this to Now turns it into a task.</p>}
                  <button
                    type="button"
                    disabled={promote.pending}
                    onClick={() => promote.start(item)}
                  >
                    Add to Now
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!choices.length && <output>Those picks are no longer in Backlog.</output>}
      {choices.length < items.length && (
        <button
          type="button"
          className="secondary pick-more"
          onClick={next}
          disabled={promote.pending}
        >
          <ShuffleIcon />
          {hasMore ? "Show me others" : "Shuffle again"}
        </button>
      )}
      <SizePicker
        open={promote.sizeTarget !== null}
        item={promote.sizeTarget}
        onSelect={promote.chooseSize}
        onClose={promote.cancel}
        title="Pick a size to add to Now"
      />
      <SwapDialog
        error={promote.swapTarget?.error ?? null}
        onSelect={promote.chooseSwap}
        onClose={promote.cancel}
      />
    </>
  );
}

export function Pick() {
  const { back } = useRouter();
  const { data, loading, error, refetch } = usePolling(() => getItems({ view: "backlog" }), []);
  return (
    <div className="screen pick-screen">
      <h1>What sounds good?</h1>
      {loading && <output>Loading…</output>}
      {error != null && (
        <div role="alert">
          <p>Couldn’t load the backlog.</p>
          <button type="button" className="secondary" onClick={refetch}>
            Retry
          </button>
        </div>
      )}
      {data && data.items.length > 0 && <Choices items={data.items} />}
      {!error && data?.items.length === 0 && (
        <p>There’s nothing in your backlog to pick from yet.</p>
      )}
      <button type="button" className="secondary pick-leave" onClick={() => back("/")}>
        Never mind
      </button>
    </div>
  );
}
