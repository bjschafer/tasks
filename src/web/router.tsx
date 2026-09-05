/**
 * Tiny history-based router. No library: the Worker serves the SPA
 * fallback for every non-/api path, so plain pushState routes work fine
 * and are shareable/bookmarkable, unlike hash routes.
 */
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

export type Route =
  | { name: "now" }
  | { name: "backlog" }
  | { name: "review"; mode: "aging" | "recent" }
  | { name: "done" }
  | { name: "patterns" }
  | { name: "item"; id: string }
  | { name: "add" }
  | { name: "inbox" }
  | { name: "help" }
  | { name: "not-found" };

function parse(pathname: string): Route {
  if (pathname === "/") return { name: "now" };
  if (pathname === "/backlog") return { name: "backlog" };
  if (pathname === "/review") return { name: "review", mode: "aging" };
  if (pathname === "/review/recent") return { name: "review", mode: "recent" };
  if (pathname === "/done") return { name: "done" };
  if (pathname === "/patterns") return { name: "patterns" };
  if (pathname === "/add") return { name: "add" };
  if (pathname === "/inbox") return { name: "inbox" };
  if (pathname === "/help") return { name: "help" };
  const match = /^\/items\/([^/]+)$/.exec(pathname);
  if (match?.[1]) return { name: "item", id: decodeURIComponent(match[1]) };
  return { name: "not-found" };
}

/** The screens that are a list of items; an item detail belongs beside one. */
export type ListRoute = Extract<Route, { name: "now" | "backlog" | "done" }>["name"];

const LIST_ROUTES = new Set<string>(["now", "backlog", "done"]);

const LIST_PATHS: Record<ListRoute, string> = { now: "/", backlog: "/backlog", done: "/done" };

/** Where a list route lives, for closing an item back onto its list. */
export function listPath(name: ListRoute): string {
  return LIST_PATHS[name];
}

interface RouterState {
  route: Route;
  /**
   * The last list you were on. On wide screens an item renders beside it, so
   * opening one keeps its list in view instead of replacing it.
   */
  listRoute: ListRoute;
  navigate: (path: string, opts?: { replace?: boolean }) => void;
  /** Step back if we got here in-app, else go to `fallback`. */
  back: (fallback: string) => void;
}

const APP_ENTRY = { appNav: true };

const RouterContext = createContext<RouterState | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parse(window.location.pathname));
  const [listRoute, setListRoute] = useState<ListRoute>(() => {
    const initial = parse(window.location.pathname);
    return LIST_ROUTES.has(initial.name) ? (initial.name as ListRoute) : "backlog";
  });

  // Both are set wherever the route changes, rather than syncing one from the
  // other in an effect.
  const applyRoute = (next: Route) => {
    setRoute(next);
    if (LIST_ROUTES.has(next.name)) setListRoute(next.name as ListRoute);
  };

  useEffect(() => {
    const onPopState = () => {
      const next = parse(window.location.pathname);
      setRoute(next);
      if (LIST_ROUTES.has(next.name)) setListRoute(next.name as ListRoute);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = (path: string, opts?: { replace?: boolean }) => {
    // The marker says the entry is ours, so history.back() lands on another
    // app screen rather than whatever was open before the PWA.
    if (opts?.replace) window.history.replaceState(APP_ENTRY, "", path);
    else window.history.pushState(APP_ENTRY, "", path);
    applyRoute(parse(path));
  };

  const back = (fallback: string) => {
    const state = window.history.state as { appNav?: boolean } | null;
    if (state?.appNav) window.history.back();
    else navigate(fallback, { replace: true });
  };

  const value = useMemo(() => ({ route, listRoute, navigate, back }), [route, listRoute]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterState {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error("useRouter must be used within RouterProvider");
  return ctx;
}

interface LinkProps {
  to: string;
  children: ReactNode;
  className?: string;
  /** Marks the tab for the screen you are on; the active colour alone is not enough. */
  current?: boolean;
  "aria-label"?: string;
}

export function Link({ to, children, className, current, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  return (
    <a
      href={to}
      className={className}
      aria-current={current ? "page" : undefined}
      {...rest}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
