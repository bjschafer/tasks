import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoteReason, Item } from "../../shared/api";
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
 * GET /review/next returns stale Now items (R11) first, then untouched
 * backlog items, one at a time; it stops returning an item once it has been
 * kept, demoted, completed, or dropped. There is no client-side "skip" any
 * more, only a safety net: if the API ever repeats the same id back to back,
 * stop rather than loop forever.
 */
export function Review() {
  const { personName, refreshMe, reportError } = useApp();
  const [assignee, setAssigneeState] = useState<Assignee>(lastAssignee);
  const [current, setCurrent] = useState<Item | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [done, setDone] = useState(false);
  // Only the very first fetch shows a loading state; later ones keep the
  // current card on screen until the next one arrives, so nothing flashes.
  const [initialised, setInitialised] = useState(false);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [splitTarget, setSplitTarget] = useState<Item | null>(null);
  const [demoting, setDemoting] = useState(false);
  const lastSeenId = useRef<string | null>(null);

  const fetchNext = useCallback(
    (mode: Assignee) => {
      reviewNext(mode)
        .then((res) => {
          if (res.item && res.item.id === lastSeenId.current) {
            setCurrent(null);
            setDone(true);
            setRemaining(0);
            return;
          }
          lastSeenId.current = res.item?.id ?? null;
          setCurrent(res.item);
          setDone(!res.item);
          setRemaining(res.remaining);
        })
        .catch((err: unknown) => reportError(err))
        .finally(() => setInitialised(true));
    },
    [reportError],
  );

  useEffect(() => {
    fetchNext(assignee);
  }, [assignee, fetchNext]);

  const setAssignee = (mode: Assignee) => {
    lastAssignee = mode;
    lastSeenId.current = null;
    setAssigneeState(mode);
  };

  const promote = usePromoteFlow(reportError, () => {
    refreshMe();
    fetchNext(assignee);
  });

  const handleKeep = async () => {
    if (!current) return;
    try {
      await keepItem(current.id);
      fetchNext(assignee);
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
      if (wasNow) fetchNext(assignee);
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
      fetchNext(assignee);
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
      fetchNext(assignee);
    } catch (err) {
      reportError(err);
    }
  };

  if (!initialised) {
    return (
      <div className="screen">
        <h1>Review</h1>
        <p className="empty-state">Loading…</p>
      </div>
    );
  }

  const isNow = current?.state === "now";

  return (
    <div className="screen review-screen">
      <header className="screen-header">
        <h1>Review</h1>
        <span className="cap-badge">{remaining} left</span>
      </header>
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
      {done || !current ? (
        <p className="empty-state">
          Nothing needs a decision. Stale Now items and backlog items nobody has touched for a week
          show up here. In the meantime, the <Link to="/backlog">backlog</Link> has everything.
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
          {isNow && <p className="review-caption">This has been sitting in Now. Still doing it?</p>}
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
                  Promote
                </button>
                <div className="review-secondary">
                  <button type="button" className="secondary" onClick={() => void handleKeep()}>
                    Keep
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
          fetchNext(assignee);
        }}
        onClose={() => setSplitTarget(null)}
        onError={reportError}
      />
    </div>
  );
}
