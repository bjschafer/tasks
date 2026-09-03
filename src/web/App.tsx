import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ANYONE } from "../shared/api";
import type { Me, UserSummary } from "../shared/api";
import { ApiRequestError, getMe, getUsers, patchMe } from "./api";
import { useMediaQuery } from "./hooks";
import { Nav } from "./components/Nav";
import { ToastProvider, useToast } from "./components/Toast";
import { describeError } from "./format";
import type { ListRoute, Route } from "./router";
import { RouterProvider, useRouter } from "./router";
import { Backlog } from "./screens/Backlog";
import { Done } from "./screens/Done";
import { Help } from "./screens/Help";
import { ItemDetail } from "./screens/ItemDetail";
import { Now } from "./screens/Now";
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
   * new value shows immediately; the PATCH follows and only surfaces if it
   * fails, since a layout choice is not worth blocking a screen on.
   */
  setPref: (key: string, value: unknown) => void;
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
  review: "Review",
  done: "Done",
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

function listScreen(name: ListRoute) {
  if (name === "now") return <Now />;
  if (name === "done") return <Done />;
  return <Backlog />;
}

function Screens() {
  const { route, listRoute } = useRouter();
  const wide = useMediaQuery("(min-width: 1080px)");
  useDocumentTitle(route);

  // Wide screens keep the list you came from beside the item, so opening one
  // does not throw the list away. Phones get the detail on its own.
  if (route.name === "item") {
    if (!wide) return <ItemDetail id={route.id} />;
    return (
      <div className="two-pane">
        <div className="two-pane-list">{listScreen(listRoute)}</div>
        <div className="two-pane-detail">
          <ItemDetail id={route.id} />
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
      return <Review />;
    case "done":
      return <Done />;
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
    (key: string, value: unknown) => {
      if (!me) return;
      const prefs = { ...me.prefs, [key]: value };
      setMe({ ...me, prefs });
      patchMe({ prefs }).catch(reportError);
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
    () => (me ? { me, users, personName, refreshMe: loadMe, setPref, reportError } : null),
    [me, users, personName, loadMe, setPref, reportError],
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
