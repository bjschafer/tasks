import { useCallback, useEffect, useState } from "react";
import type { Item } from "../../shared/api";
import { useApp } from "../App";
import { dropItem, markLook, reviewNext } from "../api";
import { DropDialog } from "../components/DropDialog";
import { SizePicker } from "../components/SizePicker";
import { SplitDialog } from "../components/SplitDialog";
import { SwapDialog } from "../components/SwapDialog";
import { ageDays } from "../format";
import { usePromoteFlow } from "../hooks";
import { Link } from "../router";

/**
 * GET /review/next returns the oldest untouched item each call; it has no
 * notion of "skip". "Keep" is implemented client-side: remember the id for
 * this session and stop (show "Review done") if the API starts repeating it.
 */
export function Review() {
  const { personName, refreshMe, reportError } = useApp();
  const [current, setCurrent] = useState<Item | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [done, setDone] = useState(false);
  // Only the very first fetch shows a loading state; later ones keep the
  // current card on screen until the next one arrives, so nothing flashes.
  const [initialised, setInitialised] = useState(false);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [splitTarget, setSplitTarget] = useState<Item | null>(null);
  const [skipped] = useState<Set<string>>(() => new Set());

  const fetchNext = useCallback(() => {
    reviewNext("me")
      .then((res) => {
        if (!res.item || skipped.has(res.item.id)) {
          setCurrent(null);
          setDone(true);
        } else {
          setCurrent(res.item);
          setDone(false);
        }
        setRemaining(res.remaining);
      })
      .catch((err: unknown) => reportError(err))
      .finally(() => setInitialised(true));
  }, [reportError, skipped]);

  useEffect(() => {
    fetchNext();
  }, [fetchNext]);

  const promote = usePromoteFlow(reportError, () => {
    refreshMe();
    fetchNext();
  });

  const handleKeep = () => {
    if (!current) return;
    skipped.add(current.id);
    fetchNext();
  };

  const handleLook = async () => {
    if (!current) return;
    try {
      const updated = await markLook(current.id);
      promote.start(updated);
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
      fetchNext();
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

  if (done || !current) {
    return (
      <div className="screen">
        <h1>Review</h1>
        <p className="empty-state">
          Nothing to review. Items show up here once nobody has touched them for a week, oldest
          first. In the meantime, the <Link to="/backlog">backlog</Link> has everything.
        </p>
      </div>
    );
  }

  return (
    <div className="screen review-screen">
      <header className="screen-header">
        <h1>Review</h1>
        <span className="cap-badge">{remaining} left</span>
      </header>
      <div className="review-card">
        <h2>{current.title}</h2>
        {current.note && <p className="review-note">{current.note}</p>}
        <p className="review-meta">
          {ageDays(current.created_at)} days old, assigned to {personName(current.assignee)}
        </p>
      </div>
      {/* Promote is the decision, so it is the only loud one; the rest are
          the ways of not deciding yet. */}
      <div className="review-actions">
        <button type="button" className="review-primary" onClick={() => promote.start(current)}>
          Promote
        </button>
        <div className="review-secondary">
          <button type="button" className="secondary" onClick={handleKeep}>
            Keep
          </button>
          <button type="button" className="secondary" onClick={() => void handleLook()}>
            Look
          </button>
          <button type="button" className="secondary" onClick={() => setSplitTarget(current)}>
            Split
          </button>
        </div>
        <button type="button" className="danger" onClick={() => setDropTarget(current)}>
          Drop
        </button>
      </div>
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
      <DropDialog item={dropTarget} onSubmit={handleDrop} onClose={() => setDropTarget(null)} />
      <SplitDialog
        item={splitTarget}
        onDone={() => {
          setSplitTarget(null);
          fetchNext();
        }}
        onClose={() => setSplitTarget(null)}
        onError={reportError}
      />
    </div>
  );
}
