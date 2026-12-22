import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "../../shared/api";
import { getItems, matchSituation } from "../api";
import { FirstStep } from "../components/FirstStep";
import { useItemActions } from "../components/ItemActions";
import { ItemMeta } from "../components/ItemCard";
import { LapCats } from "../components/LapCats";
import { MoreMenu } from "../components/MoreMenu";
import { ShuffleIcon } from "../components/PickLink";
import { isPutAway } from "../format";
import { usePolling } from "../hooks";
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

const QUICK = [
  { label: "Cat on my lap", situation: "Cat on my lap" },
  { label: "Desk", situation: "At my desk with my computer" },
  { label: "15 minutes", situation: "I have about 15 minutes" },
  // Being there to use the place keeps out what a phone could do anywhere.
  { label: "Printlab", situation: "In the printlab, here to use what’s in it" },
  { label: "Woodshop", situation: "In the woodshop, here to use what’s in it" },
];

function SituationForm({
  matches,
  onApply,
  disabled,
}: {
  matches: Matches | null;
  onApply: (matches: Matches | null) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function submit(situation: string) {
    const controller = new AbortController();
    request.current = controller;
    setText(situation);
    setPending(true);
    setFailed(false);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const { ids } = await matchSituation({ situation }, signal);
      if (!controller.signal.aborted) onApply({ situation, ids: new Set(ids) });
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const busy = pending || disabled;
  return (
    <form
      className="pick-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(text.trim());
      }}
    >
      <label htmlFor="situation">What’s your situation?</label>
      <div className="pick-situation">
        <input
          id="situation"
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          value={text}
          maxLength={500}
          placeholder="Phone, tired"
          onChange={(event) => setText(event.target.value)}
          disabled={pending}
        />
        <button type="submit" disabled={!text.trim() || busy}>
          {pending ? "Checking…" : "Find matches"}
        </button>
      </div>
      <div className="pick-quick" aria-label="Quick situations">
        {QUICK.map(({ label, situation }) => (
          <button
            key={label}
            type="button"
            className="chip"
            disabled={busy}
            onClick={() => void submit(situation)}
          >
            {label}
          </button>
        ))}
      </div>
      <LapCats situation={text} />
      {failed && (
        <p role="alert">Couldn’t check what fits. Try again, or shuffle everything below.</p>
      )}
      {matches ? (
        <p className="pick-caption">
          Things that fit “{matches.situation}”.{" "}
          <button
            type="button"
            className="secondary pick-text"
            disabled={busy}
            onClick={() => {
              setText("");
              onApply(null);
            }}
          >
            Clear
          </button>
        </p>
      ) : (
        <p className="pick-caption">
          Or just take a random draw below. Matching asks Workers AI and saves nothing.
        </p>
      )}
    </form>
  );
}

function Choices({ items: backlog, onChanged }: { items: Item[]; onChanged: () => void }) {
  const { navigate } = useRouter();
  const [matches, setMatches] = useState<Matches | null>(null);
  const items = useMemo(
    () => (matches ? backlog.filter((item) => matches.ids.has(item.id)) : backlog),
    [backlog, matches],
  );
  const [hand, setHand] = useState(() => draw(items));
  const [expanded, setExpanded] = useState<string | null>(null);
  const choices = useMemo(() => items.filter((item) => hand.current.has(item.id)), [items, hand]);
  const hasMore = items.some((item) => !hand.seen.has(item.id));
  const [steps, setSteps] = useState<Record<string, string | null>>({});
  const actions = useItemActions((_, change) => {
    if (change === "promoted") navigate("/", { replace: true });
    else onChanged();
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
  }

  return (
    <>
      <SituationForm matches={matches} onApply={apply} disabled={actions.pending} />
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
                  <FirstStep
                    item={item}
                    step={steps[item.id] ?? null}
                    onStep={(step) => setSteps((current) => ({ ...current, [item.id]: step }))}
                  />
                  <div className="pick-actions">
                    <button
                      type="button"
                      disabled={actions.pending}
                      onClick={() => actions.doNow(item, steps[item.id] ?? undefined)}
                    >
                      Do this now
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={actions.pending}
                      onClick={() => actions.addToNow(item, steps[item.id] ?? undefined)}
                    >
                      Add to Now
                    </button>
                    <MoreMenu
                      label={item.title}
                      actions={[
                        { label: "Already did it", onSelect: () => actions.complete(item) },
                        { label: "Bring back…", onSelect: () => actions.bringBack(item) },
                        { label: "Drop", onSelect: () => actions.drop(item), danger: true },
                      ]}
                    />
                  </div>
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
          disabled={actions.pending}
        >
          <ShuffleIcon />
          {hasMore ? "Show me others" : "Shuffle again"}
        </button>
      )}
      {actions.dialogs}
    </>
  );
}

export function Pick() {
  const { back } = useRouter();
  const { data, loading, error, refetch } = usePolling(() => getItems({ view: "backlog" }), []);
  const available = useMemo(() => data?.items.filter((item) => !isPutAway(item)), [data]);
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
      {available && available.length > 0 && <Choices items={available} onChanged={refetch} />}
      {!error && available?.length === 0 && (
        <p>There’s nothing in your backlog to pick from right now.</p>
      )}
      <button type="button" className="secondary pick-leave" onClick={() => back("/")}>
        Never mind
      </button>
    </div>
  );
}
