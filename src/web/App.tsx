import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Me } from "../shared/api";
import { FIRST_STEPS_PREF, FOCUS_ITEM_PREF, RESUME_NOTES_PREF } from "../shared/api";
import { ApiRequestError, getMe, patchMe } from "./api";
import { useMediaQuery } from "./hooks";
import { Nav } from "./components/Nav";
import { ToastProvider, useToast } from "./components/Toast";
import { describeError } from "./format";
import type { ListRoute, Route } from "./router";
import { listPath, RouterProvider, useRouter } from "./router";
import { Backlog } from "./screens/Backlog";
import { Done } from "./screens/Done";
import { Help } from "./screens/Help";
import { ItemDetail } from "./screens/ItemDetail";
import { Now } from "./screens/Now";
import { Pick } from "./screens/Pick";
import { Patterns } from "./screens/Patterns";
import { QuickAdd } from "./screens/QuickAdd";

interface AppContextValue {
  me: Me;
  refreshMe: () => void;
  /**
   * Writes one key of the user's prefs (spec §10: prefs drive layout). The
   * new value shows immediately, then rolls back and surfaces the error if
   * the PATCH fails. The boolean lets flows that pair a preference with an
   * item write distinguish a persisted layout choice from a failed one.
   */
  setPref: (key: string, value: unknown) => Promise<boolean>;
  /** Keeps an item's suggested first step while it is in Now; null forgets it. */
  setFirstStep: (itemId: string, step: string | null) => Promise<void>;
  /**
   * Saves or removes an item's "Where I left off" line and drops focus in one
   * write. Rejects if nothing was saved, so the caller can keep the text.
   */
  stopForNow: (itemId: string, note: string | null) => Promise<void>;
  reportError: (err: unknown) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within App");
  return ctx;
}

const TITLES: Record<Route["name"], string> = {
  now: "Now",
  backlog: "Backlog",
  pick: "Pick",
  done: "Done",
  patterns: "Patterns",
  item: "Item",
  add: "Quick add",
  help: "How this works",
  "not-found": "Not found",
};

/** Every history entry and browser tab said "Tasks" otherwise. */
function useDocumentTitle(route: Route) {
  useEffect(() => {
    document.title = route.name === "now" ? "Tasks" : `${TITLES[route.name]} - Tasks`;
  }, [route]);
}

function listScreen(name: ListRoute, closeDetail: () => void) {
  if (name === "now") return <Now />;
  if (name === "done") return <Done />;
  return <Backlog onSelectedComplete={closeDetail} />;
}

function Screens() {
  const { route, listRoute, navigate } = useRouter();
  const toast = useToast();
  const wide = useMediaQuery("(min-width: 1080px)");
  const [detailDirty, setDetailDirty] = useState(false);
  useDocumentTitle(route);

  // On the two-pane layout the list is also the way out of an item: clicking
  // its empty space, or Escape, puts the list back on its own. Unsaved edits
  // hold it open, since closing would silently lose them.
  const closeDetail = useCallback(() => {
    if (detailDirty) {
      toast.show("This item has unsaved changes. Save them first.");
      return;
    }
    navigate(listPath(listRoute), { replace: true });
  }, [detailDirty, listRoute, navigate, toast]);

  // Saving is the other way out: the edits are safe, so the item closes back
  // onto its list without the dirty check that guards a click or Escape.
  const savedDetail = useCallback(() => {
    setDetailDirty(false);
    navigate(listPath(listRoute), { replace: true });
  }, [listRoute, navigate]);

  // Listeners rather than JSX handlers: the page around the item is a region
  // you click past, not a control, and Escape has to work wherever the focus
  // happens to be. The shell spans the window, so the wide margins either
  // side of the column close the item too.
  const shell = useRef<HTMLDivElement>(null);
  const closable = wide && route.name === "item";
  useEffect(() => {
    const pane = shell.current;
    if (!closable || !pane) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // The item's own pane is not a way out of itself, and anything that is
      // a control keeps its own meaning wherever it sits.
      if (target.closest(".two-pane-detail")) return;
      if (target.closest("a, button, input, select, textarea, label, dialog")) return;
      closeDetail();
    };
    const onKey = (e: KeyboardEvent) => {
      // A dialog handles its own Escape; closing the item underneath it too
      // would take two steps at once.
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      closeDetail();
    };
    pane.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      pane.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [closable, closeDetail]);

  if (route.name === "item") {
    if (!wide) return <ItemDetail id={route.id} />;
    return (
      <div className="two-pane-shell" ref={shell}>
        <div className="two-pane">
          <div className="two-pane-list">{listScreen(listRoute, closeDetail)}</div>
          <div className="two-pane-detail">
            <ItemDetail
              id={route.id}
              key={route.id}
              onDirtyChange={setDetailDirty}
              onSaved={savedDetail}
            />
          </div>
        </div>
      </div>
    );
  }

  switch (route.name) {
    case "now":
      return <Now />;
    case "backlog":
      return <Backlog />;
    case "pick":
      return <Pick />;
    case "done":
      return <Done />;
    case "patterns":
      return <Patterns />;
    case "add":
      return <QuickAdd />;
    case "help":
      return <Help />;
    default:
      return <p className="empty-state">Page not found.</p>;
  }
}

function Shell() {
  const toast = useToast();
  const [me, setMe] = useState<Me | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadMe = useCallback((background = false) => {
    getMe()
      .then((m) => {
        setMe(m);
        setUnauthorized(false);
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
          setUnauthorized(true);
        } else if (!background) {
          setLoadError(true);
        }
      });
  }, []);
  const refreshMe = useCallback(() => loadMe(true), [loadMe]);

  // An installed app can sit open for days, so settings and the focus pin
  // changed on another device are picked up whenever it comes back into view.
  useEffect(() => {
    loadMe();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshMe();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadMe, refreshMe]);

  const reportError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiRequestError) {
        if (err.status === 401 || err.status === 403) {
          setUnauthorized(true);
          return;
        }
        toast.show(describeError(err.code, err.message));
        return;
      }
      toast.show("Something went wrong. Check your connection and try again.");
    },
    [toast],
  );

  const setPref = useCallback(
    async (key: string, value: unknown) => {
      if (!me) return false;
      const previous = me.prefs[key];
      const withPref = (current: Me, next: unknown): Me => ({
        ...current,
        prefs: { ...current.prefs, [key]: next },
      });
      setMe((current) => current && withPref(current, value));
      try {
        setMe(await patchMe({ prefs: { [key]: value } }));
        return true;
      } catch (err) {
        setMe((current) =>
          current && Object.is(current.prefs[key], value) ? withPref(current, previous) : current,
        );
        reportError(err);
        return false;
      }
    },
    [me, reportError],
  );

  // Sends one item's step, which the API merges in, so it cannot undo another's.
  const setFirstStep = useCallback(
    async (itemId: string, step: string | null) => {
      try {
        setMe(await patchMe({ prefs: { [FIRST_STEPS_PREF]: { [itemId]: step } } }));
      } catch (err) {
        reportError(err);
      }
    },
    [reportError],
  );

  const stopForNow = useCallback(async (itemId: string, note: string | null) => {
    try {
      setMe(
        await patchMe({
          prefs: { [RESUME_NOTES_PREF]: { [itemId]: note }, [FOCUS_ITEM_PREF]: null },
        }),
      );
    } catch (err) {
      // Anything else is shown by the caller, where a toast would be hidden.
      if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
        setUnauthorized(true);
      }
      throw err;
    }
  }, []);

  const appContextValue = useMemo<AppContextValue | null>(
    () => (me ? { me, refreshMe, setPref, setFirstStep, stopForNow, reportError } : null),
    [me, refreshMe, setPref, setFirstStep, stopForNow, reportError],
  );

  if (unauthorized) {
    return (
      <div className="full-screen-message">
        <p>Not signed in. Reload to sign in through Cloudflare Access.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="full-screen-message">
        <p>Could not reach the server.</p>
        <button type="button" onClick={() => loadMe()}>
          Retry
        </button>
      </div>
    );
  }

  if (!me || !appContextValue) {
    return <div className="full-screen-message">Loading…</div>;
  }

  return (
    <AppContext.Provider value={appContextValue}>
      <Nav />
      <main className="app-main">
        <Screens />
      </main>
    </AppContext.Provider>
  );
}

export function App() {
  return (
    <RouterProvider>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </RouterProvider>
  );
}
