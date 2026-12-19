import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import type { Item } from "../../shared/api";
import { useApp } from "../App";
import { createItem, dropItem, getItems, markLook, unmarkLook } from "../api";
import { CompleteDialog } from "../components/CompleteDialog";
import { DropDialog } from "../components/DropDialog";
import { ItemCard } from "../components/ItemCard";
import { MoreMenu } from "../components/MoreMenu";
import { PickLink } from "../components/PickLink";
import { SizePicker } from "../components/SizePicker";
import { SwapDialog } from "../components/SwapDialog";
import { usePolling, usePromoteFlow } from "../hooks";
import { useRouter } from "../router";
import type { BacklogSort } from "../sort";
import { BACKLOG_SORTS, DEFAULT_BACKLOG_SORT, isBacklogSort, sortBacklog } from "../sort";

/**
 * "all" is the base backlog view, shown before any chip is picked. Picking a
 * chip narrows to exactly that filter.
 */
type Filter = "all" | "tasks" | "ideas";

const SORT_PREF = "backlog_sort";

/**
 * The chosen chip outlives the screen. Opening an item unmounts this one, and
 * on wide screens remounts it beside the detail, so without this you come
 * back to a filter you did not clear. Deliberately not a pref like the sort:
 * a fresh session should still open on the base view (spec §10.2).
 */
let lastFilter: Filter = "all";

export function Backlog({ onSelectedComplete }: { onSelectedComplete?: () => void }) {
  const { me, refreshMe, setPref, reportError } = useApp();
  const { route } = useRouter();
  const { data, refetch } = usePolling(() => getItems({ view: "backlog" }), []);
  const allItems = useMemo(() => data?.items ?? [], [data]);

  const [filter, setFilterState] = useState<Filter>(lastFilter);
  const setFilter = (next: Filter) => {
    lastFilter = next;
    setFilterState(next);
  };
  const sort: BacklogSort = isBacklogSort(me.prefs[SORT_PREF])
    ? me.prefs[SORT_PREF]
    : DEFAULT_BACKLOG_SORT;
  const [completeTarget, setCompleteTarget] = useState<Item | null>(null);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [addTitle, setAddTitle] = useState("");
  const [ideaSearch, setIdeaSearch] = useState("");
  const [adding, setAdding] = useState(false);

  const promote = usePromoteFlow(reportError, () => {
    refetch();
    refreshMe();
  });

  const visible = useMemo(() => {
    let items: Item[];
    if (filter === "ideas") {
      const query = ideaSearch.trim().toLowerCase();
      items = allItems.filter(
        (item) =>
          item.intent === "idea" &&
          (!query ||
            item.title.toLowerCase().includes(query) ||
            item.note.toLowerCase().includes(query)),
      );
    } else if (filter === "tasks") {
      items = allItems.filter((item) => item.intent !== "idea");
    } else {
      items = allItems;
    }
    return sortBacklog(items, sort);
  }, [allItems, filter, ideaSearch, sort]);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const title = addTitle.trim();
    if (!title) return;
    setAdding(true);
    try {
      await createItem({ title, source: "web" });
      setAddTitle("");
      refetch();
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
      refetch();
    } catch (err) {
      reportError(err);
    }
  };

  const handleDrop = async (reason: string | undefined) => {
    if (!dropTarget) return;
    const target = dropTarget;
    setDropTarget(null);
    try {
      await dropItem(target.id, { reason });
      refetch();
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <div className="screen">
      <header className="screen-header backlog-header">
        <h1>Backlog</h1>
        <PickLink />
        {filter === "ideas" ? (
          <div className="add-form">
            <input
              type="search"
              aria-label="Search backlog"
              placeholder="Search ideas and notes"
              value={ideaSearch}
              onChange={(e) => setIdeaSearch(e.target.value)}
            />
          </div>
        ) : (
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
        )}
      </header>
      <div className="chip-row">
        <button
          type="button"
          className={filter === "all" ? "chip active" : "chip"}
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
        >
          All
        </button>
        <button
          type="button"
          className={filter === "tasks" ? "chip active" : "chip"}
          aria-pressed={filter === "tasks"}
          onClick={() => setFilter("tasks")}
        >
          Tasks
        </button>
        <button
          type="button"
          className={filter === "ideas" ? "chip active" : "chip"}
          aria-pressed={filter === "ideas"}
          onClick={() => setFilter("ideas")}
        >
          Ideas
        </button>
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
      </div>
      {visible.length === 0 && (
        <p className="empty-state">
          {allItems.length === 0 ? "The backlog is empty." : "Nothing matches this filter."}
        </p>
      )}
      <ul className="item-list backlog-list">
        {visible.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            showIntent={filter !== "ideas"}
            selected={route.name === "item" && route.id === item.id}
            actions={
              <MoreMenu
                label={item.title}
                actions={[
                  { label: "Add to Now", onSelect: () => promote.start(item) },
                  { label: "Complete", onSelect: () => setCompleteTarget(item) },
                  {
                    label: item.is_look ? "Unmark look" : "Mark look",
                    onSelect: () => void handleToggleLook(item),
                  },
                  { label: "Drop", onSelect: () => setDropTarget(item), danger: true },
                ]}
              />
            }
          />
        ))}
      </ul>
      <SizePicker
        open={promote.sizeTarget !== null}
        item={promote.sizeTarget}
        onSelect={promote.chooseSize}
        onClose={promote.cancel}
        title="Pick a size to add to Now"
      />
      <SwapDialog
        error={promote.swapTarget?.error ?? null}
        onSelect={promote.chooseSwap}
        onClose={promote.cancel}
      />
      <CompleteDialog
        item={completeTarget}
        onDone={() => {
          if (route.name === "item" && route.id === completeTarget?.id && onSelectedComplete) {
            onSelectedComplete();
          } else {
            refetch();
          }
        }}
        onClose={() => setCompleteTarget(null)}
        onError={reportError}
      />
      <DropDialog item={dropTarget} onSubmit={handleDrop} onClose={() => setDropTarget(null)} />
    </div>
  );
}
