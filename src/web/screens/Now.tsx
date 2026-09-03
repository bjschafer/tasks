import { useState } from "react";
import type { DemoteReason, Item, SpawnInput } from "../../shared/api";
import { useApp } from "../App";
import { completeItem, demoteItem, getItems } from "../api";
import { CompleteDialog } from "../components/CompleteDialog";
import { ItemCard } from "../components/ItemCard";
import { ReasonPicker } from "../components/ReasonPicker";
import { usePolling } from "../hooks";
import { Link, useRouter } from "../router";

export function Now() {
  const { me, refreshMe, reportError } = useApp();
  const { route } = useRouter();
  const { data, loading, refetch } = usePolling(() => getItems({ view: "now" }), []);
  const [demoteTarget, setDemoteTarget] = useState<Item | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Item | null>(null);

  const items = data?.items ?? [];

  const handleDemote = async (reason: DemoteReason) => {
    if (!demoteTarget) return;
    const target = demoteTarget;
    setDemoteTarget(null);
    try {
      await demoteItem(target.id, { reason });
      refetch();
      refreshMe();
    } catch (err) {
      reportError(err);
    }
  };

  const handleComplete = async (found: string | undefined, spawns: SpawnInput[]) => {
    if (!completeTarget) return;
    const target = completeTarget;
    setCompleteTarget(null);
    try {
      await completeItem(target.id, { found, spawn: spawns.length ? spawns : undefined });
      refetch();
      refreshMe();
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Now</h1>
        <span className="cap-badge">
          {me.now_count}/{me.now_cap}
        </span>
      </header>
      {loading && items.length === 0 && <p className="empty-state">Loading…</p>}
      {!loading && items.length === 0 && (
        <p className="empty-state">
          Nothing in Now. Promote something from the <Link to="/backlog">backlog</Link>, or read{" "}
          <Link to="/help">how this works</Link>.
        </p>
      )}
      <ul className="item-list">
        {items.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            selected={route.name === "item" && route.id === item.id}
            actions={
              <>
                <button type="button" onClick={() => setCompleteTarget(item)}>
                  Complete
                </button>
                <button type="button" className="secondary" onClick={() => setDemoteTarget(item)}>
                  Demote
                </button>
              </>
            }
          />
        ))}
      </ul>
      <ReasonPicker
        open={demoteTarget !== null}
        item={demoteTarget}
        onSelect={handleDemote}
        onClose={() => setDemoteTarget(null)}
      />
      <CompleteDialog
        item={completeTarget}
        onSubmit={handleComplete}
        onClose={() => setCompleteTarget(null)}
        onError={reportError}
      />
    </div>
  );
}
