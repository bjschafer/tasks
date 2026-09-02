import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Me } from "../shared/api";
import { ApiRequestError, getMe } from "./api";
import { Nav } from "./components/Nav";
import { ToastProvider, useToast } from "./components/Toast";
import { describeError } from "./format";
import { RouterProvider, useRouter } from "./router";
import { Backlog } from "./screens/Backlog";
import { Help } from "./screens/Help";
import { ItemDetail } from "./screens/ItemDetail";
import { Now } from "./screens/Now";
import { QuickAdd } from "./screens/QuickAdd";
import { Review } from "./screens/Review";

interface AppContextValue {
  me: Me;
  refreshMe: () => void;
  reportError: (err: unknown) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within App");
  return ctx;
}

function Screens() {
  const { route } = useRouter();
  switch (route.name) {
    case "now":
      return <Now />;
    case "backlog":
      return <Backlog />;
    case "review":
      return <Review />;
    case "item":
      return <ItemDetail id={route.id} />;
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

  const loadMe = useCallback(() => {
    getMe()
      .then((m) => {
        setMe(m);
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

  const appContextValue = useMemo<AppContextValue | null>(
    () => (me ? { me, refreshMe: loadMe, reportError } : null),
    [me, loadMe, reportError],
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
      <main className="app-main">
        <Screens />
      </main>
      <Nav />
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
