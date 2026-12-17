import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoteReason, Item, ReviewMode } from "../../shared/api";
import { useApp } from "../App";
import {
  cancelResurface,
  demoteItem,
  dropItem,
  keepItem,
  markLook,
  reviewNext,
  scheduleResurface,
} from "../api";
import { DropDialog } from "../components/DropDialog";
import { ReasonPicker } from "../components/ReasonPicker";
import { ResurfaceDialog } from "../components/ResurfaceDialog";
import { SizePicker } from "../components/SizePicker";
import { SplitDialog } from "../components/SplitDialog";
import { SwapDialog } from "../components/SwapDialog";
import { ageDays, dueLabel, timeSince } from "../format";
import { usePromoteFlow } from "../hooks";
import { Link } from "../router";

type Assignee = "me" | "anyone";

const REVIEW_BATCH_SIZE = 3;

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
  const [done, setDone] = useState(false);
  const [decisions, setDecisions] = useState(0);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [splitTarget, setSplitTarget] = useState<Item | null>(null);
  const [demoting, setDemoting] = useState(false);
  const [resurfaceTarget, setResurfaceTarget] = useState<Item | null>(null);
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
    setDecisions(0);
    setPaused(false);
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

  /**
   * A batch is only client-side pacing. Every successful action still makes
   * its normal server decision; after three, stop before fetching an unseen
   * item. Failed and canceled actions never call this function.
   */
  const recordDecision = () => {
    const next = decisions + 1;
    setDecisions(next);
    if (next >= REVIEW_BATCH_SIZE) {
      setCurrent(null);
      setLoading(false);
      setLoadError(false);
      setPaused(true);
      return;
    }
    advance();
  };

  const reviewMore = () => {
    setDecisions(0);
    setPaused(false);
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
    recordDecision();
  });

  const handleKeep = async () => {
    if (!current) return;
    try {
      await keepItem(current.id);
      recordDecision();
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
      if (wasNow) recordDecision();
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
      recordDecision();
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
      recordDecision();
    } catch (err) {
      reportError(err);
    }
  };

  const handleResurface = async (date: string, timeZone: string) => {
    if (!resurfaceTarget) return false;
    try {
      await scheduleResurface(resurfaceTarget.id, { date, time_zone: timeZone });
      setResurfaceTarget(null);
      recordDecision();
      return true;
    } catch (err) {
      reportError(err);
      return false;
    }
  };

  const isNow = current?.state === "now";
  const isRecent = mode === "recent";
  const due = current?.due_at ? dueLabel(current.due_at) : null;

  return (
    <div className="screen review-screen">
      <header className="screen-header">
        <h1>Review</h1>
        <span className="cap-badge" aria-live="polite">
          {done ? `${decisions} decided` : `${decisions} of ${REVIEW_BATCH_SIZE}`}
        </span>
      </header>
      <div className="chip-row review-mode-row" aria-label="Review mode">
        <Link to="/review/recent" className={isRecent ? "chip active" : "chip"} current={isRecent}>
          Recent captures
        </Link>
        <Link to="/review" className={!isRecent ? "chip active" : "chip"} current={!isRecent}>
          Check-ins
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
      {paused ? (
        <section className="review-break" aria-labelledby="review-break-title">
          <h2 id="review-break-title">That's enough for now</h2>
          <p>You made three decisions. Everything else is still waiting when you want it.</p>
          <div className="review-break-actions">
            <Link to="/" className="review-now-link">
              Go to Now
            </Link>
            <button type="button" className="secondary" onClick={reviewMore}>
              Review more
            </button>
          </div>
        </section>
      ) : loading && !current ? (
        <p className="empty-state">Loading…</p>
      ) : loadError ? (
        <div className="empty-state">
          <p>Could not load the next item. Nothing was marked as decided.</p>
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        </div>
      ) : done || !current ? (
        <div className="empty-state">
          <p>
            {isRecent
              ? "No recent captures need sorting. "
              : "Nothing needs a check-in. Now items ready to revisit and backlog items waiting a week show up here. "}
            The <Link to="/backlog">backlog</Link> still has everything.
          </p>
          <Link to="/">Go to Now</Link>
        </div>
      ) : (
        <>
          <div className="review-card">
            <h2>{current.title}</h2>
            {current.note && <p className="review-note">{current.note}</p>}
            {due && (
              <p className={`review-due${due.overdue ? " overdue" : due.soon ? " soon" : ""}`}>
                {due.text}
              </p>
            )}
            {isNow ? (
              <p className="review-meta">
                In Now for {timeSince(current.promoted_at ?? current.created_at)}. Last activity{" "}
                {timeSince(current.touched_at ?? current.updated_at)} ago.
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
          {!isRecent && isNow && <p className="review-caption">Still relevant?</p>}
          {/* Add-to-Now/Keep-in-Now is the decision, so it is the only loud one;
              the rest are the ways of not deciding yet. */}
          <div className="review-actions">
            {isNow ? (
              <>
                <button type="button" className="review-primary" onClick={() => void handleKeep()}>
                  Keep in Now
                </button>
                <div className="review-secondary">
                  <button type="button" className="secondary" onClick={() => setDemoting(true)}>
                    Put aside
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
                  Add to Now
                </button>
                <div className="review-secondary">
                  <button type="button" className="secondary" onClick={() => void handleKeep()}>
                    Keep for later
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setResurfaceTarget(current)}
                  >
                    {current.resurface ? "Reschedule" : "Bring back…"}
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
        title="Pick a size to add to Now"
      />
      <SwapDialog
        error={promote.swapTarget?.error ?? null}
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
      <ResurfaceDialog
        item={resurfaceTarget}
        onSubmit={handleResurface}
        onCancelSchedule={async () => {
          if (!resurfaceTarget) return false;
          try {
            await cancelResurface(resurfaceTarget.id);
            setResurfaceTarget(null);
            recordDecision();
            return true;
          } catch (err) {
            reportError(err);
            return false;
          }
        }}
        onClose={() => setResurfaceTarget(null)}
      />
      <SplitDialog
        item={splitTarget}
        onDone={() => {
          setSplitTarget(null);
          recordDecision();
        }}
        onClose={() => setSplitTarget(null)}
        onError={reportError}
      />
    </div>
  );
}
