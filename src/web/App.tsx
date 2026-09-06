import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ANYONE } from "../shared/api";
import type { Me, UserSummary } from "../shared/api";
import { ApiRequestError, getMe, getNotifications, getUsers, patchMe } from "./api";
import { useMediaQuery, usePolling } from "./hooks";
import { Nav } from "./components/Nav";
import { ToastProvider, useToast } from "./components/Toast";
import { describeError } from "./format";
import type { ListRoute, Route } from "./router";
import { listPath, RouterProvider, useRouter } from "./router";
import { Backlog } from "./screens/Backlog";
import { Done } from "./screens/Done";
import { Help } from "./screens/Help";
import { Inbox } from "./screens/Inbox";
import { ItemDetail } from "./screens/ItemDetail";
import { Now } from "./screens/Now";
import { Patterns } from "./screens/Patterns";
import { QuickAdd } from "./screens/QuickAdd";
import { Review } from "./screens/Review";

interface AppContextValue {
  me: Me;
  /** Everyone the API says this user may assign to (members: all, guests: self). */
  users: UserSummary[];
  /** Display name for an assignee email, or "Anyone". Falls back to the email. */
  personName: (email: string) => string;
  refreshMe: () => void;
  /**
   * Writes one key of the user's prefs (spec §10: prefs drive layout). The
   * new value shows immediately, then rolls back and surfaces the error if
   * the PATCH fails. The boolean lets flows that pair a preference with an
   * item write distinguish a persisted layout choice from a failed one.
   */
  setPref: (key: string, value: unknown) => Promise<boolean>;
  reportError: (err: unknown) => void;
  /** Unread notification count, polled every 30s and on focus (spec §10). */
  unread: number;
  /** Zeroes the badge immediately after the Inbox screen posts /notifications/seen. */
  zeroUnread: () => void;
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
  review: "Review",
  done: "Done",
  patterns: "Patterns",
  item: "Item",
  add: "Quick add",
  inbox: "Inbox",
  help: "How this works",
  "not-found": "Not found",
};

/** Every history entry and browser tab said "Tasks" otherwise. */
function useDocumentTitle(route: Route) {
  useEffect(() => {
    document.title = route.name === "now" ? "Tasks" : `${TITLES[route.name]} - Tasks`;
  }, [route]);
}

function listScreen(name: ListRoute) {
  if (name === "now") return <Now />;
  if (name === "done") return <Done />;
  return <Backlog />;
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
      if (target.closest("a, button, input, select, textarea, label")) return;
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
          <div className="two-pane-list">{listScreen(listRoute)}</div>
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
    case "review":
      return <Review key={route.mode} mode={route.mode} />;
    case "done":
      return <Done />;
    case "patterns":
      return <Patterns />;
    case "add":
      return <QuickAdd />;
    case "inbox":
      return <Inbox />;
    case "help":
      return <Help />;
    default:
      return <p className="empty-state">Page not found.</p>;
  }
}

function Shell() {
  const toast = useToast();
  const [me, setMe] = useState<Me | null>(null);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [unauthorized, setUnauthorized] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadMe = useCallback(() => {
    Promise.all([getMe(), getUsers()])
      .then(([m, u]) => {
        setMe(m);
        setUsers(u.users);
        setUnauthorized(false);
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
          setUnauthorized(true);
        } else {
          setLoadError(true);
        }
      });
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  // Polled once here rather than per-screen, so the nav badge stays live no
  // matter which screen is on top (spec §14.5). `unread` is a copy of the
  // poll's count rather than the poll data itself, so the Inbox screen can
  // zero it locally the moment it posts /notifications/seen instead of
  // waiting up to 30s for the next poll to confirm it.
  const { data: notifData } = usePolling(
    () => (me ? getNotifications(1) : Promise.resolve(null)),
    [me?.email],
  );
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (notifData) setUnread(notifData.unread);
  }, [notifData]);
  const zeroUnread = useCallback(() => setUnread(0), []);

  const reportError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiRequestError) {
        if (err.status === 401 || err.status === 403) {
          setUnauthorized(true);
          return;
        }
        // The item write already succeeded; the calendar side just failed. Not a blocking error.
        if (err.code === "calendar_failed") {
          toast.show(`Saved, but the calendar update failed: ${err.message}`);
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
      const previous = me;
      const prefs = { ...me.prefs, [key]: value };
      setMe({ ...me, prefs });
      try {
        const saved = await patchMe({ prefs });
        setMe(saved);
        return true;
      } catch (err) {
        setMe((current) => {
          if (!current || current.email !== previous.email) return current;
          return Object.is(current.prefs[key], value) ? previous : current;
        });
        reportError(err);
        return false;
      }
    },
    [me, reportError],
  );

  const personName = useCallback(
    (email: string) => {
      if (email === ANYONE) return "Anyone";
      return users.find((u) => u.email === email)?.name ?? email;
    },
    [users],
  );

  const appContextValue = useMemo<AppContextValue | null>(
    () =>
      me
        ? { me, users, personName, refreshMe: loadMe, setPref, reportError, unread, zeroUnread }
        : null,
    [me, users, personName, loadMe, setPref, reportError, unread, zeroUnread],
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
        <button type="button" onClick={loadMe}>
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
