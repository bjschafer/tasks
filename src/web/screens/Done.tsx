import { useMemo, useState } from "react";
import type { Item } from "../../shared/api";
import { getItems } from "../api";
import { ItemCard } from "../components/ItemCard";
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
  const [filter, setFilter] = useState<Filter>("all");

  const allItems = useMemo<Item[]>(() => data?.items ?? [], [data]);
  const visible = useMemo(
    () => (filter === "all" ? allItems : allItems.filter((i) => i.state === filter)),
    [allItems, filter],
  );

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Done</h1>
        <Link to="/patterns" className="patterns-link">
          Patterns
        </Link>
      </header>
      <p className="screen-caption">Finished and dropped items from the last 30 days.</p>
      <div className="chip-row">
        {FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            className={filter === key ? "chip active" : "chip"}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {loading && allItems.length === 0 && <p className="empty-state">Loading…</p>}
      {!loading && visible.length === 0 && <p className="empty-state">Nothing here.</p>}
      <ul className="item-list">
        {visible.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            selected={route.name === "item" && route.id === item.id}
          />
        ))}
      </ul>
    </div>
  );
}
