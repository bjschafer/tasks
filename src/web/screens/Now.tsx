import { useEffect, useRef, useState } from "react";
import type { DemoteReason, Item, RepeatInput, SpawnInput } from "../../shared/api";
import { FOCUS_ITEM_PREF } from "../../shared/api";
import { useApp } from "../App";
import { completeItem, demoteItem, getItems, reviewNext } from "../api";
import { CaptureForm } from "../components/CaptureForm";
import { CompleteDialog } from "../components/CompleteDialog";
import { ItemCard } from "../components/ItemCard";
import { LookTimer } from "../components/LookTimer";
import { MoreMenu } from "../components/MoreMenu";
import { NowSettingsDialog } from "../components/NowSettingsDialog";
import { ReasonPicker } from "../components/ReasonPicker";
import { usePolling } from "../hooks";
import { Link, useRouter } from "../router";

export function Now() {
  const { me, refreshMe, reportError, setPref } = useApp();
  const { route } = useRouter();
  const { data, loading, refetch } = usePolling(() => getItems({ view: "now" }), []);
  const { data: recentReview } = usePolling(() => reviewNext("me", "recent"), []);
  const [demoteTarget, setDemoteTarget] = useState<Item | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Item | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);

  const items = data?.items ?? [];
  const focusId =
    typeof me.prefs[FOCUS_ITEM_PREF] === "string" ? (me.prefs[FOCUS_ITEM_PREF] as string) : null;
  const focused = focusId ? (items.find((i) => i.id === focusId) ?? null) : null;
  const rest = focused ? items.filter((i) => i.id !== focused.id) : items;

  // The pin clears itself once the item it names has left Now (spec §10
  // item 1): completed, demoted, or reassigned. Guarded against every poll
  // re-firing the write, and against writing before the first load lands.
  const clearedFocus = useRef<string | null>(null);
  useEffect(() => {
    if (loading || !focusId || !data) return;
    if (data.items.some((i) => i.id === focusId)) return;
    if (clearedFocus.current === focusId) return;
    clearedFocus.current = focusId;
    setPref(FOCUS_ITEM_PREF, null);
  }, [loading, focusId, data, setPref]);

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

  const handleComplete = async (
    found: string | undefined,
    spawns: SpawnInput[],
    repeat?: RepeatInput,
  ) => {
    if (!completeTarget) return;
    const target = completeTarget;
    setCompleteTarget(null);
    try {
      await completeItem(target.id, { found, spawn: spawns.length ? spawns : undefined, repeat });
      refetch();
      refreshMe();
    } catch (err) {
      reportError(err);
    }
  };

  const renderCard = (item: Item, isFocused: boolean) => (
    <ItemCard
      key={item.id}
      item={item}
      selected={route.name === "item" && route.id === item.id}
      focused={isFocused}
      showStale
      extra={
        item.is_look ? (
          <LookTimer
            item={item}
            onStarted={refetch}
            onComplete={() => setCompleteTarget(item)}
            onError={reportError}
          />
        ) : undefined
      }
      actions={
        <>
          <button type="button" onClick={() => setCompleteTarget(item)}>
            Complete
          </button>
          <button type="button" className="secondary" onClick={() => setDemoteTarget(item)}>
            Demote
          </button>
          <MoreMenu
            label={item.title}
            actions={
              isFocused
                ? [{ label: "Unfocus", onSelect: () => setPref(FOCUS_ITEM_PREF, null) }]
                : [{ label: "Focus", onSelect: () => setPref(FOCUS_ITEM_PREF, item.id) }]
            }
          />
        </>
      }
    />
  );

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Now</h1>
        <div className="now-header-actions">
          <button
            type="button"
            className="secondary"
            aria-expanded={captureOpen}
            onClick={() => setCaptureOpen((open) => !open)}
          >
            Capture
          </button>
          <button
            type="button"
            className="cap-badge secondary"
            aria-label="Now settings"
            onClick={() => setSettingsOpen(true)}
          >
            {me.now_count}/{me.now_cap}
          </button>
        </div>
      </header>
      <Link to="/review/recent" className="recent-review-entry">
        <span>Sort recent captures</span>
        {recentReview && <span className="cap-badge">{recentReview.remaining}</span>}
      </Link>
      {captureOpen && (
        <section className="now-capture" aria-label="Capture a thought">
          <CaptureForm key={me.email} />
        </section>
      )}
      {loading && items.length === 0 && <p className="empty-state">Loading…</p>}
      {!loading && items.length === 0 && (
        <p className="empty-state">
          Nothing in Now. Promote something from the <Link to="/backlog">backlog</Link>, or read{" "}
          <Link to="/help">how this works</Link>.
        </p>
      )}
      {focused && (
        <>
          <h2 className="now-section-heading">Doing</h2>
          <ul className="item-list">{renderCard(focused, true)}</ul>
        </>
      )}
      {rest.length > 0 && (
        <>
          {focused && <h2 className="now-section-heading">Also in Now</h2>}
          <ul className="item-list">{rest.map((item) => renderCard(item, false))}</ul>
        </>
      )}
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
      <NowSettingsDialog
        open={settingsOpen}
        me={me}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => {
          setSettingsOpen(false);
          refreshMe();
        }}
        onError={reportError}
      />
    </div>
  );
}
