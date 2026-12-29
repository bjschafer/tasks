import { useState } from "react";
import type { DemoteReason, Item } from "../../shared/api";
import { FIRST_STEPS_PREF, FOCUS_ITEM_PREF, RESUME_NOTES_PREF } from "../../shared/api";
import { useApp } from "../App";
import { cancelResurface, demoteItem, getItems, startItem } from "../api";
import { Attention } from "../components/Attention";
import { CaptureForm } from "../components/CaptureForm";
import { EnoughDialog } from "../components/EnoughDialog";
import { FirstStep } from "../components/FirstStep";
import { useItemActions } from "../components/ItemActions";
import { ItemCard } from "../components/ItemCard";
import { LookTimer } from "../components/LookTimer";
import { MoreMenu } from "../components/MoreMenu";
import { NowSettingsDialog } from "../components/NowSettingsDialog";
import { PickLink } from "../components/PickLink";
import { ReasonPicker } from "../components/ReasonPicker";
import { useAttention, usePolling } from "../hooks";
import { useRouter } from "../router";

export function Now() {
  const { me, refreshMe, reportError, setPref, setFirstStep, stopForNow } = useApp();
  const { route } = useRouter();
  const { data, loading, error, refetch } = usePolling(() => getItems({ view: "now" }), []);
  const { dates, refresh: refreshDates, retry: retryDates } = useAttention();
  const [demoteTarget, setDemoteTarget] = useState<Item | null>(null);
  const [stopTarget, setStopTarget] = useState<Item | null>(null);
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

  const actions = useItemActions(() => {
    refetch();
    refreshDates();
  });

  const items = data?.items ?? [];
  // The Worker clears the pin when its item leaves Now (spec §10 item 1); an
  // id that is not in the list is simply a pin this device has yet to drop.
  const focusId =
    typeof me.prefs[FOCUS_ITEM_PREF] === "string" ? (me.prefs[FOCUS_ITEM_PREF] as string) : null;
  const focused = focusId ? (items.find((i) => i.id === focusId) ?? null) : null;
  const rest = focused ? items.filter((i) => i.id !== focused.id) : items;
  const othersOpen = othersState.focusId === focusId && othersState.open;
  const firstSteps = me.prefs[FIRST_STEPS_PREF] as Record<string, string> | undefined;
  const resumeNotes = me.prefs[RESUME_NOTES_PREF] as Record<string, string> | undefined;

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

  const keepInBacklog = async (item: Item) => {
    try {
      await cancelResurface(item.id);
      refreshDates();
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
          <>
            {displayItem.is_look && (
              <LookTimer
                item={displayItem}
                onStarted={async (started) => {
                  rememberStart(started);
                  refetch();
                  setFocusPending(item.id);
                  await setPref(FOCUS_ITEM_PREF, item.id);
                  setFocusPending(null);
                }}
                onComplete={() => actions.complete(item)}
                onError={reportError}
              />
            )}
            {resumeNotes?.[item.id] && (
              <p className="resume-note">
                <strong>Where I left off:</strong> {resumeNotes[item.id]}
              </p>
            )}
            <FirstStep
              item={item}
              step={firstSteps?.[item.id] ?? null}
              onStep={(step) => setFirstStep(item.id, step)}
            />
          </>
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
              onClick={() => actions.complete(item)}
            >
              Complete
            </button>
            {isFocused && (
              <button
                type="button"
                className="secondary"
                disabled={focusPending !== null}
                onClick={() => setStopTarget(item)}
              >
                That’s enough for now
              </button>
            )}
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
        onRetry={retryDates}
        returnActions={(item) => (
          <MoreMenu
            label={item.title}
            actions={[
              { label: "Add to Now", onSelect: () => actions.addToNow(item) },
              { label: "Complete", onSelect: () => actions.complete(item) },
              { label: "Another day…", onSelect: () => actions.bringBack(item) },
              { label: "Leave in Backlog", onSelect: () => void keepInBacklog(item) },
              { label: "Drop", onSelect: () => actions.drop(item), danger: true },
            ]}
          />
        )}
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
      {stopTarget && (
        <EnoughDialog
          item={stopTarget}
          initialNote={resumeNotes?.[stopTarget.id] ?? ""}
          onSave={async (item, note) => {
            await stopForNow(item.id, note);
            setStopTarget(null);
          }}
          onClose={() => setStopTarget(null)}
        />
      )}
      {actions.dialogs}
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
