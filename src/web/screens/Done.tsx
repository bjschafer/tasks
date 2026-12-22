import { useMemo, useState } from "react";
import type { Item } from "../../shared/api";
import { getItems } from "../api";
import { ItemCard } from "../components/ItemCard";
import { SearchField, SearchStatus, useItemSearch } from "../components/Search";
import { usePolling } from "../hooks";
import { Link, useRouter } from "../router";

/** The API returns done and dropped together (view=done, last 30 days). */
type Filter = "all" | "done" | "dropped";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "done", label: "Completed" },
  { key: "dropped", label: "Dropped" },
];

export function Done() {
  const { route } = useRouter();
  const { data, loading } = usePolling(() => getItems({ view: "done" }), []);
  const search = useItemSearch("done");
  const [filter, setFilter] = useState<Filter>("all");

  const recent = useMemo<Item[]>(() => {
    const items = data?.items ?? [];
    return filter === "all" ? items : items.filter((i) => i.state === filter);
  }, [data, filter]);

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Done</h1>
        <Link to="/patterns" className="patterns-link">
          Patterns
        </Link>
      </header>
      <div className="search-row">
        <SearchField search={search} />
      </div>
      {search.active ? (
        <SearchStatus search={search} />
      ) : (
        <>
          <div className="chip-row">
            {FILTERS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className={filter === key ? "chip active" : "chip"}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="screen-caption">The last 30 days. Search goes back further.</p>
          {recent.length === 0 && (
            <p className="empty-state">{loading ? "Loading…" : "Nothing here."}</p>
          )}
        </>
      )}
      <ul className="item-list">
        {(search.active ? search.items : recent).map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            showState={search.active}
            selected={route.name === "item" && route.id === item.id}
          />
        ))}
      </ul>
    </div>
  );
}
