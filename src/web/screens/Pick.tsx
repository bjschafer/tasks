import { useEffect, useMemo, useRef, useState } from "react";
import type { Item, PickSteer, PickTaste } from "../../shared/api";
import { getItems, matchSituation } from "../api";
import { FirstStep } from "../components/FirstStep";
import { useInterestingBits } from "../components/InterestingBits";
import { useItemActions } from "../components/ItemActions";
import { ItemMeta } from "../components/ItemCard";
import { LapCats } from "../components/LapCats";
import { MoreMenu } from "../components/MoreMenu";
import { ShuffleIcon } from "../components/PickLink";
import { isPutAway } from "../format";
import { usePolling } from "../hooks";
import { useRouter } from "../router";

type Hand = { current: Set<string>; seen: Set<string>; shown: Set<string> };

// Only the IDs survive a poll: edits stay visible without moving the choices around.
// `seen` restarts with every pass or filter; `shown` lasts as long as the screen.
function deal(pool: Item[], seen = new Set<string>(), shown = new Set<string>(), size = 3): Hand {
  const current = new Set<string>();
  const ids = pool.map((item) => item.id);
  while (ids.length && current.size < size) {
    const index = Math.floor(Math.random() * ids.length);
    current.add(ids[index]!);
    ids[index] = ids[ids.length - 1]!;
    ids.pop();
  }
  return {
    current,
    seen: new Set([...seen, ...current]),
    shown: new Set([...shown, ...current]),
  };
}

type Query = { situation: string; taste?: PickTaste; steer?: PickSteer };
type Matches = { query: Query; ids: Set<string> };
/** The last request for matches, while it still has something to say. */
type Check = { query: Query; from?: string[]; status: "pending" | "failed" | "same" };

const TASTES: { label: string; taste: PickTaste }[] = [
  { label: "A quick win", taste: "quick" },
  { label: "Make something", taste: "make" },
  { label: "Tinker", taste: "tinker" },
  { label: "Something easy", taste: "easy" },
  { label: "A challenge", taste: "challenge" },
  { label: "Something mindless", taste: "mindless" },
  { label: "Just have fun", taste: "fun" },
];

const STEERS: { label: string; steer: PickSteer }[] = [
  { label: "Less effort", steer: "easier" },
  { label: "More fun", steer: "fun" },
  { label: "Totally different", steer: "different" },
];

const QUICK = [
  { label: "Cat on my lap", situation: "Cat on my lap" },
  { label: "Desk", situation: "At my desk with my computer" },
  { label: "15 minutes", situation: "I have about 15 minutes" },
  // Being there to use the place keeps out what a phone could do anywhere.
  { label: "Printlab", situation: "In the printlab, here to use what’s in it" },
  { label: "Woodshop", situation: "In the woodshop, here to use what’s in it" },
];

function SituationForm({
  text,
  onText,
  matches,
  check,
  onChoose,
  onRetry,
  onClear,
  disabled,
}: {
  text: string;
  onText: (text: string) => void;
  matches: Matches | null;
  check: Check | null;
  onChoose: (situation: string, taste?: PickTaste) => void;
  onRetry: () => void;
  onClear: () => void;
  disabled: boolean;
}) {
  const pending = check?.status === "pending";
  // Chips stay live during a check: the latest tap wins.
  const chosen = pending ? check.query : matches?.query;
  const mood =
    matches &&
    (
      TASTES.find(({ taste }) => taste === matches.query.taste) ??
      STEERS.find(({ steer }) => steer === matches.query.steer)
    )?.label;
  return (
    <form
      className="pick-form"
      onSubmit={(event) => {
        event.preventDefault();
        onChoose(text.trim(), chosen?.taste);
      }}
    >
      <fieldset className="chip-row pick-tastes" aria-label="What sounds good?">
        {TASTES.map(({ label, taste }) => {
          const active = chosen?.taste === taste;
          return (
            <button
              key={taste}
              type="button"
              className={active ? "chip active" : "chip"}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChoose(text.trim(), active ? undefined : taste)}
            >
              {label}
            </button>
          );
        })}
      </fieldset>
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
          onChange={(event) => onText(event.target.value)}
          disabled={pending}
        />
        <button type="submit" disabled={!text.trim() || pending || disabled}>
          {pending && !check.query.steer ? "Checking…" : "Find matches"}
        </button>
      </div>
      <fieldset className="pick-quick" aria-label="Quick situations">
        {QUICK.map(({ label, situation }) => {
          const active = chosen?.situation === situation;
          return (
            <button
              key={label}
              type="button"
              className={active ? "chip active" : "chip"}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => {
                const next = active ? "" : situation;
                onText(next);
                onChoose(next, chosen?.taste);
              }}
            >
              {label}
            </button>
          );
        })}
      </fieldset>
      <LapCats situation={text} />
      {check?.status === "failed" && !check.query.steer && (
        <div role="alert">
          <p>Couldn’t check what fits. Try again, or shuffle everything below.</p>
          <button
            type="button"
            className="secondary pick-text"
            disabled={disabled}
            onClick={onRetry}
          >
            Try again
          </button>
        </div>
      )}
      {matches ? (
        <p className="pick-caption">
          {matches.query.situation && <>Things that fit “{matches.query.situation}”. </>}
          {mood && <>Going for: {mood}. </>}
          <button
            type="button"
            className="secondary pick-text"
            disabled={disabled}
            onClick={onClear}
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
  const [text, setText] = useState("");
  const [matches, setMatches] = useState<Matches | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const items = useMemo(
    () => (matches ? backlog.filter((item) => matches.ids.has(item.id)) : backlog),
    [backlog, matches],
  );
  const [hand, setHand] = useState(() => deal(items));
  const [expanded, setExpanded] = useState<string | null>(null);
  const choices = useMemo(() => items.filter((item) => hand.current.has(item.id)), [items, hand]);
  const hasMore = items.some((item) => !hand.seen.has(item.id));
  const interest = useInterestingBits(choices);
  const [steps, setSteps] = useState<Record<string, string | null>>({});
  const actions = useItemActions((_, change) => {
    if (change === "promoted") navigate("/", { replace: true });
    else onChanged();
  });
  const pending = check?.status === "pending";

  // An answer lands after polls and shuffles that happened since the tap.
  const latest = useRef({ backlog, hand });
  useEffect(() => {
    latest.current = { backlog, hand };
  }, [backlog, hand]);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function receive(query: Query, ids: Set<string>, from?: string[]) {
    const { backlog, hand } = latest.current;
    const pool = backlog.filter((item) => ids.has(item.id));
    if (query.steer) {
      const others = pool.filter((item) => !hand.current.has(item.id));
      if (!others.length) {
        setCheck({ query, from, status: "same" });
        return;
      }
      const unshown = others.filter((item) => !hand.shown.has(item.id));
      setHand(
        unshown.length
          ? deal(unshown, hand.shown, hand.shown)
          : deal(others, undefined, hand.shown),
      );
    } else {
      setHand(deal(pool, undefined, hand.shown));
    }
    setMatches({ query, ids });
    setCheck(null);
    setExpanded(null);
  }

  async function ask(query: Query, from?: string[]) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setCheck({ query, from, status: "pending" });
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
      const { ids } = await matchSituation({ ...query, from }, signal);
      if (!controller.signal.aborted) receive(query, new Set(ids), from);
    } catch {
      if (!controller.signal.aborted) setCheck({ query, from, status: "failed" });
    }
  }

  function clear() {
    request.current?.abort();
    setCheck(null);
    setText("");
    if (!matches) return;
    setMatches(null);
    setHand(deal(backlog, undefined, hand.shown));
    setExpanded(null);
  }

  function choose(situation: string, taste?: PickTaste) {
    if (situation || taste) void ask({ situation, taste });
    else clear();
  }

  // A note about steering the last hand says nothing about a new one.
  function settle() {
    setCheck((check) => (check?.query.steer && check.status !== "pending" ? null : check));
  }

  function next() {
    settle();
    setExpanded(null);
    // On a fresh pass, avoid immediately repeating the last group.
    const exclude = hasMore ? hand.seen : hand.current;
    setHand(
      deal(
        items.filter((item) => !exclude.has(item.id)),
        hasMore ? hand.seen : undefined,
        hand.shown,
      ),
    );
  }

  function surprise() {
    settle();
    const unseen = items.filter((item) => !hand.seen.has(item.id));
    const others = items.filter((item) => !hand.current.has(item.id));
    const one = unseen.length
      ? deal(unseen, hand.seen, hand.shown, 1)
      : deal(others.length ? others : items, undefined, hand.shown, 1);
    setHand(one);
    setExpanded([...one.current][0] ?? null);
  }

  return (
    <>
      <SituationForm
        text={text}
        onText={setText}
        matches={matches}
        check={check}
        onChoose={choose}
        onRetry={() => check && void ask(check.query, check.from)}
        onClear={clear}
        disabled={actions.pending}
      />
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
                  {interest.bits[item.id] && (
                    <span className="pick-bit">{interest.bits[item.id]}</span>
                  )}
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
            : "Nothing seems to fit. Try changing or clearing your choices."}
        </output>
      )}
      {choices.length > 0 && (
        <>
          {interest.control}
          <fieldset className="pick-quick" aria-label="Change these suggestions">
            {STEERS.map(({ label, steer }) => (
              <button
                key={steer}
                type="button"
                className="chip"
                disabled={pending || actions.pending}
                onClick={() =>
                  void ask(
                    { situation: matches?.query.situation ?? "", steer },
                    choices.map((item) => item.id),
                  )
                }
              >
                {pending && check.query.steer === steer ? "Checking…" : label}
              </button>
            ))}
          </fieldset>
          {check?.query.steer && check.status === "failed" && (
            <p className="pick-caption" role="alert">
              Couldn’t find others. Try again in a moment.
            </p>
          )}
          {check?.status === "same" && (
            <output>Nothing else fits that. Keeping these picks.</output>
          )}
        </>
      )}
      <div className="pick-quick">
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
        {items.length > 1 && (
          <button
            type="button"
            className="secondary pick-text"
            onClick={surprise}
            disabled={actions.pending}
          >
            Surprise me
          </button>
        )}
      </div>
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
