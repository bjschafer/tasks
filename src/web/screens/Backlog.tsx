import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import type { Item } from "../../shared/api";
import { useApp } from "../App";
import { createItem, getItems, markLook, unmarkLook } from "../api";
import { useItemActions } from "../components/ItemActions";
import { ItemCard } from "../components/ItemCard";
import { MoreMenu } from "../components/MoreMenu";
import { PickLink } from "../components/PickLink";
import { SearchField, SearchStatus, useItemSearch } from "../components/Search";
import { usePolling } from "../hooks";
import { useRouter } from "../router";
import type { BacklogSort } from "../sort";
import { BACKLOG_SORTS, DEFAULT_BACKLOG_SORT, isBacklogSort, sortBacklog } from "../sort";

const SORT_PREF = "backlog_sort";

export function Backlog({ onSelectedComplete }: { onSelectedComplete?: () => void }) {
  const { me, setPref, reportError } = useApp();
  const { route } = useRouter();
  const { data, loading, error, refetch } = usePolling(() => getItems({ view: "backlog" }), []);
  const search = useItemSearch("backlog");
  const sort: BacklogSort = isBacklogSort(me.prefs[SORT_PREF])
    ? me.prefs[SORT_PREF]
    : DEFAULT_BACKLOG_SORT;
  const [addTitle, setAddTitle] = useState("");
  const [adding, setAdding] = useState(false);

  const refresh = () => {
    refetch();
    search.refetch();
  };
  const actions = useItemActions((item, change) => {
    if (
      change === "completed" &&
      onSelectedComplete &&
      route.name === "item" &&
      route.id === item.id
    ) {
      onSelectedComplete();
    } else {
      refresh();
    }
  });

  const backlog = useMemo(() => sortBacklog(data?.items ?? [], sort), [data, sort]);
  const visible = search.active ? search.items : backlog;

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const title = addTitle.trim();
    if (!title) return;
    setAdding(true);
    try {
      await createItem({ title, source: "web" });
      setAddTitle("");
      refresh();
    } catch (err) {
      reportError(err);
    } finally {
      setAdding(false);
    }
  };

  const handleToggleLook = async (item: Item) => {
    try {
      if (item.is_look) await unmarkLook(item.id);
      else await markLook(item.id);
      refresh();
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <div className="screen">
      <header className="screen-header backlog-header">
        <h1>Backlog</h1>
        <PickLink />
        <form className="add-form" onSubmit={handleAdd}>
          <input
            value={addTitle}
            onChange={(e) => setAddTitle(e.target.value)}
            placeholder="Add an item"
            aria-label="New item title"
          />
          <button type="submit" disabled={adding}>
            Add
          </button>
        </form>
      </header>
      <div className="search-row">
        <SearchField search={search} />
        {!search.active && (
          <select
            className="sort-select"
            aria-label="Sort the backlog"
            value={sort}
            onChange={(e) => void setPref(SORT_PREF, e.target.value)}
          >
            {BACKLOG_SORTS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </div>
      {search.active ? (
        <SearchStatus search={search} />
      ) : (
        backlog.length === 0 && (
          <p className="empty-state">
            {loading ? "Loading…" : error ? "Could not load the backlog." : "The backlog is empty."}
          </p>
        )
      )}
      <ul className="item-list backlog-list">
        {visible.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            showState={search.active}
            selected={route.name === "item" && route.id === item.id}
            actions={
              item.state === "backlog" ? (
                <MoreMenu
                  label={item.title}
                  actions={[
                    { label: "Add to Now", onSelect: () => actions.addToNow(item) },
                    { label: "Complete", onSelect: () => actions.complete(item) },
                    {
                      label: item.resurface ? "Reschedule" : "Bring back…",
                      onSelect: () => actions.bringBack(item),
                    },
                    {
                      label: item.is_look ? "Unmark look" : "Mark look",
                      onSelect: () => void handleToggleLook(item),
                    },
                    { label: "Drop", onSelect: () => actions.drop(item), danger: true },
                  ]}
                />
              ) : undefined
            }
          />
        ))}
      </ul>
      {actions.dialogs}
    </div>
  );
}
