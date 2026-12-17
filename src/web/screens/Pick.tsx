import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "../../shared/api";
import { useApp } from "../App";
import { getItems, matchSituation } from "../api";
import { ItemMeta } from "../components/ItemCard";
import { LapCats } from "../components/LapCats";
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

type Matches = { situation: string; ids: Set<string> };

function SituationForm({
  initial,
  onApply,
  onCancel,
}: {
  initial: string;
  onApply: (matches: Matches) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    field.current?.focus();
    return () => request.current?.abort();
  }, []);

  async function submit() {
    const situation = text.trim();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setFailed(false);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const { ids } = await matchSituation({ situation }, signal);
      if (!controller.signal.aborted) onApply({ situation, ids: new Set(ids) });
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        setPending(false);
      }
    }
  }

  return (
    <form
      className="pick-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor="situation">What’s your situation?</label>
      <textarea
        id="situation"
        ref={field}
        value={text}
        maxLength={500}
        placeholder="I’ve got my phone, 20 minutes and very little energy."
        onChange={(event) => setText(event.target.value)}
        disabled={pending}
      />
      {!text.trim() && (
        <button
          type="button"
          className="secondary pick-text"
          onClick={() => {
            setText("Cat on my lap");
            field.current?.focus();
          }}
        >
          Cat on my lap
        </button>
      )}
      <LapCats situation={text} />
      <p className="pick-caption">
        Workers AI checks your situation against backlog titles, note excerpts and sizes. Nothing is
        saved.
      </p>
      {failed && <p role="alert">Couldn’t check what fits. Try again or cancel to go back.</p>}
      <button type="submit" disabled={!text.trim() || pending}>
        {pending ? "Checking…" : "Find matches"}
      </button>
      <button type="button" className="secondary pick-text" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

function Choices({ items: backlog }: { items: Item[] }) {
  const { reportError, refreshMe } = useApp();
  const { navigate } = useRouter();
  const [editing, setEditing] = useState(false);
  const [matches, setMatches] = useState<Matches | null>(null);
  const items = useMemo(
    () => (matches ? backlog.filter((item) => matches.ids.has(item.id)) : backlog),
    [backlog, matches],
  );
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

  function apply(filter: Matches | null) {
    setMatches(filter);
    setHand(draw(filter ? backlog.filter((item) => filter.ids.has(item.id)) : backlog));
    setExpanded(null);
    setEditing(false);
  }

  if (editing) {
    return (
      <SituationForm
        initial={matches?.situation ?? ""}
        onApply={apply}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <>
      {matches ? (
        <>
          <LapCats situation={matches.situation} />
          <p className="pick-caption">“{matches.situation}”</p>
          <button
            type="button"
            className="secondary pick-text"
            disabled={promote.pending}
            onClick={() => setEditing(true)}
          >
            Change
          </button>
          <button
            type="button"
            className="secondary pick-text"
            disabled={promote.pending}
            onClick={() => apply(null)}
          >
            Clear
          </button>
        </>
      ) : (
        <>
          <p className="pick-caption">A random draw from your backlog.</p>
          <button
            type="button"
            className="secondary pick-text"
            disabled={promote.pending}
            onClick={() => setEditing(true)}
          >
            Pick for my situation
          </button>
        </>
      )}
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
      {!choices.length && (
        <output>
          {items.length
            ? "Those picks are no longer in Backlog."
            : "Nothing seems to fit. Try changing or clearing your situation."}
        </output>
      )}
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
