import { useCallback, useEffect, useState } from "react";
import type { Item } from "../../shared/api";
import { searchItems } from "../api";

/**
 * Each screen's search outlives it: opening a result unmounts the list, and
 * coming back should find the same results.
 */
const lastQuery = { backlog: "", done: "" };

export interface ItemSearch {
  query: string;
  setQuery: (next: string) => void;
  /** True once there is something to look for. */
  active: boolean;
  items: Item[];
  failed: boolean;
  /** No answer yet for the first query. */
  searching: boolean;
  refetch: () => void;
}

/** Searches everything, whatever state it is in. */
export function useItemSearch(screen: keyof typeof lastQuery): ItemSearch {
  const [query, setQueryState] = useState(lastQuery[screen]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const text = query.trim();

  useEffect(() => {
    if (!text) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchItems(text, controller.signal).then(
        (result) => {
          if (controller.signal.aborted) return;
          setItems(result.items);
          setFailed(false);
        },
        () => {
          if (!controller.signal.aborted) setFailed(true);
        },
      );
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, version]);

  return {
    query,
    setQuery: (next: string) => {
      lastQuery[screen] = next;
      setQueryState(next);
      if (!next.trim()) {
        setItems(null);
        setFailed(false);
      }
    },
    active: text !== "",
    items: failed ? [] : (items ?? []),
    failed,
    searching: items === null && !failed,
    refetch: useCallback(() => setVersion((v) => v + 1), []),
  };
}

export function SearchField({ search }: { search: ItemSearch }) {
  return (
    <input
      type="search"
      className="search-field"
      aria-label="Search everything"
      placeholder="Search"
      autoComplete="off"
      maxLength={200}
      value={search.query}
      onChange={(e) => search.setQuery(e.target.value)}
    />
  );
}

/** Why the list under an active search is empty. */
export function SearchStatus({ search }: { search: ItemSearch }) {
  if (search.failed) {
    return (
      <div className="empty-state" role="alert">
        <p>Couldn’t search.</p>
        <button type="button" className="secondary" onClick={search.refetch}>
          Retry
        </button>
      </div>
    );
  }
  if (search.items.length > 0) return null;
  return (
    <output className="empty-state">
      {search.searching ? "Searching…" : "Nothing matches, open or finished."}
    </output>
  );
}
