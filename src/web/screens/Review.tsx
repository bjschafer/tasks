import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoteReason, Item, ReviewMode } from "../../shared/api";
import { useApp } from "../App";
import { demoteItem, dropItem, keepItem, markLook, reviewNext } from "../api";
import { DropDialog } from "../components/DropDialog";
import { ReasonPicker } from "../components/ReasonPicker";
import { SizePicker } from "../components/SizePicker";
import { SplitDialog } from "../components/SplitDialog";
import { SwapDialog } from "../components/SwapDialog";
import { ageDays, timeSince } from "../format";
import { usePromoteFlow } from "../hooks";
import { Link } from "../router";

type Assignee = "me" | "anyone";

/**
 * The chosen chip outlives the screen, same reasoning as Backlog's filter:
 * coming back to Review mid-session should not reset to Mine.
 */
let lastAssignee: Assignee = "me";

/**
 * Both review queues return one item at a time and advance only after an
 * explicit action. There is no client-side "skip", only a safety net: if the
 * API repeats the same id after a successful action, show an error rather
 * than claiming the queue is empty or looping forever.
 */
export function Review({ mode }: { mode: ReviewMode }) {
  const { personName, refreshMe, reportError } = useApp();
  const [assignee, setAssigneeState] = useState<Assignee>(lastAssignee);
  const [current, setCurrent] = useState<Item | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [splitTarget, setSplitTarget] = useState<Item | null>(null);
  const [demoting, setDemoting] = useState(false);
  const lastSeenId = useRef<string | null>(null);
  const requestId = useRef(0);

  const fetchNext = useCallback(
    (owner: Assignee, queue: ReviewMode) => {
      const thisRequest = ++requestId.current;
      reviewNext(owner, queue)
        .then((res) => {
          if (thisRequest !== requestId.current) return;
          if (res.item && res.item.id === lastSeenId.current) {
            setCurrent(null);
            setDone(false);
            setLoadError(true);
            return;
          }
          lastSeenId.current = res.item?.id ?? null;
          setCurrent(res.item);
          setDone(!res.item);
          setRemaining(res.remaining);
        })
        .catch((err: unknown) => {
          if (thisRequest !== requestId.current) return;
          setCurrent(null);
          setDone(false);
          setLoadError(true);
          reportError(err);
        })
        .finally(() => {
          if (thisRequest === requestId.current) setLoading(false);
        });
    },
    [reportError],
  );

  useEffect(() => {
    fetchNext(assignee, mode);
  }, [assignee, mode, fetchNext]);

  const setAssignee = (owner: Assignee) => {
    if (owner === assignee) return;
    requestId.current += 1;
    lastSeenId.current = null;
    setCurrent(null);
    setDone(false);
    setRemaining(0);
    setLoading(true);
    setLoadError(false);
    lastAssignee = owner;
    setAssigneeState(owner);
  };

  const advance = () => {
    setCurrent(null);
    setLoading(true);
    setLoadError(false);
    fetchNext(assignee, mode);
  };

  const retry = () => {
    setLoading(true);
    setLoadError(false);
    fetchNext(assignee, mode);
  };

  const promote = usePromoteFlow(reportError, () => {
    refreshMe();
    advance();
  });

  const handleKeep = async () => {
    if (!current) return;
    try {
      await keepItem(current.id);
      advance();
    } catch (err) {
      reportError(err);
    }
  };

  const handleLook = async () => {
    if (!current) return;
    const wasNow = current.state === "now";
    try {
      const updated = await markLook(current.id);
      // A Now item is already where it needs to be; only a backlog look
      // goes through the promote flow.
      if (wasNow) advance();
      else promote.start(updated);
    } catch (err) {
      reportError(err);
    }
  };

  const handleDemote = async (reason: DemoteReason) => {
    setDemoting(false);
    if (!current) return;
    try {
      await demoteItem(current.id, { reason });
      refreshMe();
      advance();
    } catch (err) {
      reportError(err);
    }
  };

  const handleDrop = async (reason: string | undefined) => {
    if (!dropTarget) return;
    const target = dropTarget;
    setDropTarget(null);
    try {
      await dropItem(target.id, { reason });
      advance();
    } catch (err) {
      reportError(err);
    }
  };

  const isNow = current?.state === "now";
  const isRecent = mode === "recent";

  return (
    <div className="screen review-screen">
      <header className="screen-header">
        <h1>Review</h1>
        <span className="cap-badge">{remaining} left</span>
      </header>
      <div className="chip-row review-mode-row" aria-label="Review mode">
        <Link to="/review/recent" className={isRecent ? "chip active" : "chip"} current={isRecent}>
          Recent captures
        </Link>
        <Link to="/review" className={!isRecent ? "chip active" : "chip"} current={!isRecent}>
          Aging items
        </Link>
      </div>
      {/* Always visible, even on the empty state: nothing for me does not
          mean nothing for anyone. */}
      <div className="chip-row">
        <button
          type="button"
          className={assignee === "me" ? "chip active" : "chip"}
          aria-pressed={assignee === "me"}
          onClick={() => setAssignee("me")}
        >
          Mine
        </button>
        <button
          type="button"
          className={assignee === "anyone" ? "chip active" : "chip"}
          aria-pressed={assignee === "anyone"}
          onClick={() => setAssignee("anyone")}
        >
          Anyone
        </button>
      </div>
      {loading && !current ? (
        <p className="empty-state">Loading…</p>
      ) : loadError ? (
        <div className="empty-state">
          <p>Could not load the next item. Nothing was marked as decided.</p>
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        </div>
      ) : done || !current ? (
        <p className="empty-state">
          {isRecent
            ? "No recent captures need sorting. "
            : "Nothing needs an aging review. Stale Now items and backlog items nobody has touched for a week show up here. "}
          The <Link to="/backlog">backlog</Link> still has everything.
        </p>
      ) : (
        <>
          <div className="review-card">
            <h2>{current.title}</h2>
            {current.note && <p className="review-note">{current.note}</p>}
            {isNow ? (
              <p className="review-meta">
                In Now for {timeSince(current.promoted_at ?? current.created_at)}, untouched for{" "}
                {timeSince(current.touched_at ?? current.updated_at)}
              </p>
            ) : (
              <p className="review-meta">
                {ageDays(current.created_at)} days old, assigned to {personName(current.assignee)}
              </p>
            )}
          </div>
          {isRecent && (
            <p className="review-caption">Recently captured. What should happen next?</p>
          )}
          {!isRecent && isNow && (
            <p className="review-caption">This has been sitting in Now. Still doing it?</p>
          )}
          {/* Promote/Still-on-it is the decision, so it is the only loud one;
              the rest are the ways of not deciding yet. */}
          <div className="review-actions">
            {isNow ? (
              <>
                <button type="button" className="review-primary" onClick={() => void handleKeep()}>
                  Still on it
                </button>
                <div className="review-secondary">
                  <button type="button" className="secondary" onClick={() => setDemoting(true)}>
                    Send back
                  </button>
                  <button type="button" className="secondary" onClick={() => void handleLook()}>
                    Look
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setSplitTarget(current)}
                  >
                    Split
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="review-primary"
                  onClick={() => promote.start(current)}
                >
                  {isRecent ? "Do soon" : "Promote"}
                </button>
                <div className="review-secondary">
                  <button type="button" className="secondary" onClick={() => void handleKeep()}>
                    {isRecent ? "Keep for later" : "Keep"}
                  </button>
                  <button type="button" className="secondary" onClick={() => void handleLook()}>
                    Look
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setSplitTarget(current)}
                  >
                    Split
                  </button>
                </div>
              </>
            )}
            <button type="button" className="danger" onClick={() => setDropTarget(current)}>
              Drop
            </button>
          </div>
        </>
      )}
      <SizePicker
        open={promote.sizeTarget !== null}
        item={promote.sizeTarget}
        onSelect={promote.chooseSize}
        onClose={promote.cancel}
        title="Pick a size to promote"
      />
      <SwapDialog
        now={promote.swapTarget?.now ?? null}
        onSelect={promote.chooseSwap}
        onClose={promote.cancel}
      />
      <ReasonPicker
        open={demoting}
        item={current}
        onSelect={(reason) => void handleDemote(reason)}
        onClose={() => setDemoting(false)}
      />
      <DropDialog item={dropTarget} onSubmit={handleDrop} onClose={() => setDropTarget(null)} />
      <SplitDialog
        item={splitTarget}
        onDone={() => {
          setSplitTarget(null);
          advance();
        }}
        onClose={() => setSplitTarget(null)}
        onError={reportError}
      />
    </div>
  );
}
