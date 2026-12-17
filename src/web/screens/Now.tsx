import { useEffect, useRef, useState } from "react";
import type { DemoteReason, Item, RepeatInput, SpawnInput } from "../../shared/api";
import { FOCUS_ITEM_PREF } from "../../shared/api";
import { useApp } from "../App";
import { completeItem, demoteItem, getItems, startItem } from "../api";
import { Attention } from "../components/Attention";
import { CaptureForm } from "../components/CaptureForm";
import { CompleteDialog } from "../components/CompleteDialog";
import { ItemCard } from "../components/ItemCard";
import { LookTimer } from "../components/LookTimer";
import { NowSettingsDialog } from "../components/NowSettingsDialog";
import { PickLink } from "../components/PickLink";
import { ReasonPicker } from "../components/ReasonPicker";
import { useAttention, usePolling } from "../hooks";
import { useRouter } from "../router";

export function Now() {
  const { me, refreshMe, reportError, setPref } = useApp();
  const { route } = useRouter();
  const { data, loading, error, refetch } = usePolling(() => getItems({ view: "now" }), []);
  const { dates, refresh: refreshDates } = useAttention();
  const [demoteTarget, setDemoteTarget] = useState<Item | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Item | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [othersState, setOthersState] = useState<{ focusId: string | null; open: boolean }>({
    focusId: null,
    open: false,
  });
  const [focusPending, setFocusPending] = useState<string | null>(null);
  const [localStarts, setLocalStarts] = useState<
    Record<string, { promotedAt: string | null; startedAt: string }>
  >({});

  const items = data?.items ?? [];
  const focusId =
    typeof me.prefs[FOCUS_ITEM_PREF] === "string" ? (me.prefs[FOCUS_ITEM_PREF] as string) : null;
  const focused = focusId ? (items.find((i) => i.id === focusId) ?? null) : null;
  const rest = focused ? items.filter((i) => i.id !== focused.id) : items;
  const othersOpen = othersState.focusId === focusId && othersState.open;

  // The pin clears itself once the item it names has left Now (spec §10
  // item 1): completed, demoted, or otherwise gone. Guarded against every
  // poll re-firing the write, and against writing before the first load lands.
  const clearedFocus = useRef<string | null>(null);
  useEffect(() => {
    if (loading || !focusId || !data) return;
    if (data.items.some((i) => i.id === focusId)) return;
    if (clearedFocus.current === focusId) return;
    clearedFocus.current = focusId;
    void setPref(FOCUS_ITEM_PREF, null).then((saved) => {
      if (!saved) clearedFocus.current = null;
    });
  }, [loading, focusId, data, setPref]);

  const rememberStart = (item: Item) => {
    const startedAt = item.started_at;
    if (!startedAt) return;
    setLocalStarts((current) => ({
      ...current,
      [item.id]: { promotedAt: item.promoted_at, startedAt },
    }));
  };

  /**
   * An ordinary task's first visible Work action records `started`, then pins
   * it. Returning to anything already started only changes the pin, so merely
   * focusing, rendering, polling, or expanding the list cannot add events or
   * restart a Look clock.
   */
  const handleWork = async (item: Item) => {
    if (focusPending) return;
    setFocusPending(item.id);
    try {
      if (!item.is_look && !item.started_at) {
        const started = await startItem(item.id);
        rememberStart(started);
        refetch();
      }
      await setPref(FOCUS_ITEM_PREF, item.id);
    } catch (err) {
      reportError(err);
    } finally {
      setFocusPending(null);
    }
  };

  const leaveFocus = async () => {
    if (focusPending) return;
    setFocusPending(focused?.id ?? null);
    await setPref(FOCUS_ITEM_PREF, null);
    setFocusPending(null);
  };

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
      refreshDates();
      refreshMe();
    } catch (err) {
      reportError(err);
    }
  };

  const renderCard = (item: Item, isFocused: boolean) => {
    const localStart = localStarts[item.id];
    const displayItem =
      !item.started_at && localStart?.promotedAt === item.promoted_at
        ? { ...item, started_at: localStart.startedAt }
        : item;

    return (
      <ItemCard
        key={item.id}
        item={displayItem}
        selected={route.name === "item" && route.id === item.id}
        focused={isFocused}
        extra={
          displayItem.is_look ? (
            <LookTimer
              item={displayItem}
              onStarted={async (started) => {
                rememberStart(started);
                refetch();
                setFocusPending(item.id);
                await setPref(FOCUS_ITEM_PREF, item.id);
                setFocusPending(null);
              }}
              onComplete={() => setCompleteTarget(item)}
              onError={reportError}
            />
          ) : undefined
        }
        actions={
          <>
            {!isFocused && (!displayItem.is_look || displayItem.started_at) && (
              <button
                type="button"
                disabled={focusPending !== null}
                onClick={() => void handleWork(displayItem)}
              >
                {focusPending === item.id
                  ? displayItem.started_at
                    ? "Returning…"
                    : "Starting…"
                  : displayItem.started_at
                    ? "Return to this"
                    : "Work on this"}
              </button>
            )}
            <button
              type="button"
              className={isFocused ? undefined : "secondary"}
              onClick={() => setCompleteTarget(item)}
            >
              Complete
            </button>
            <button type="button" className="secondary" onClick={() => setDemoteTarget(item)}>
              Put aside
            </button>
            {isFocused && (
              <button
                type="button"
                className="secondary"
                disabled={focusPending !== null}
                onClick={() => void leaveFocus()}
              >
                {focusPending === item.id ? "Leaving…" : "Leave focus"}
              </button>
            )}
          </>
        }
      />
    );
  };

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Now</h1>
        <div className="now-header-actions">
          <button
            type="button"
            aria-expanded={captureOpen}
            onClick={() => setCaptureOpen((open) => !open)}
          >
            Capture
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Now settings"
            onClick={() => setSettingsOpen(true)}
          >
            Settings
          </button>
        </div>
      </header>
      {captureOpen && (
        <section className="now-capture" aria-label="Capture a thought">
          <CaptureForm
            key={me.email}
            onSaved={(item) => {
              if (item?.due_at) refreshDates();
            }}
          />
        </section>
      )}
      <Attention
        key={focused?.id}
        dates={dates}
        compact={focused !== null}
        onRetry={refreshDates}
      />
      {loading && items.length === 0 && <p className="empty-state">Loading…</p>}
      {!loading &&
        items.length === 0 &&
        (error ? (
          <div className="empty-state">
            <p>Could not load Now.</p>
            <button type="button" className="secondary" onClick={refetch}>
              Retry
            </button>
          </div>
        ) : (
          <div className="now-empty">
            <svg
              width="112"
              height="52"
              viewBox="0 0 112 52"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <circle cx="70" cy="18" r="10" fill="var(--tint)" stroke="var(--accent)" />
              <path d="M4 33q18-17 44-3t60-3M12 41q15-12 37-3t48 1M45 47h22" />
            </svg>
            <p>Nothing picked.</p>
            <PickLink />
          </div>
        ))}
      {focused && (
        <>
          <h2 className="now-section-heading">Doing</h2>
          <ul className="item-list">{renderCard(focused, true)}</ul>
        </>
      )}
      {!focused && rest.length > 0 && (
        <>
          <h2 className="now-section-heading">I chose to work on</h2>
          <ul className="item-list">{rest.map((item) => renderCard(item, false))}</ul>
        </>
      )}
      {focused && rest.length > 0 && (
        <>
          <button
            type="button"
            className="now-others-toggle secondary"
            aria-expanded={othersOpen}
            aria-controls="other-now-items"
            onClick={() => setOthersState({ focusId, open: !othersOpen })}
          >
            <span>{othersOpen ? "Hide other Now items" : "Show other Now items"}</span>
            <span className="cap-badge">{rest.length}</span>
          </button>
          <section id="other-now-items" hidden={!othersOpen} aria-label="Other Now items">
            <ul className="item-list">{rest.map((item) => renderCard(item, false))}</ul>
          </section>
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
