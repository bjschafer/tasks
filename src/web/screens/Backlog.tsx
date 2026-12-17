import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import type { Item } from "../../shared/api";
import { ANYONE } from "../../shared/api";
import { useApp } from "../App";
import {
  claimItem,
  createItem,
  dropItem,
  getItems,
  markLook,
  reassignItem,
  unmarkLook,
} from "../api";
import { DropDialog } from "../components/DropDialog";
import { ItemCard } from "../components/ItemCard";
import { MoreMenu } from "../components/MoreMenu";
import { ReassignDialog } from "../components/ReassignDialog";
import { SizePicker } from "../components/SizePicker";
import { SwapDialog } from "../components/SwapDialog";
import { usePolling, usePromoteFlow } from "../hooks";
import { useRouter } from "../router";
import type { BacklogSort } from "../sort";
import { BACKLOG_SORTS, DEFAULT_BACKLOG_SORT, isBacklogSort, sortBacklog } from "../sort";

/**
 * "default" = mine + anyone, the base backlog view (spec §10.2), shown
 * before any chip is picked. Picking a chip narrows to exactly that filter.
 */
type Filter = "default" | "mine" | "anyone" | string;

const SORT_PREF = "backlog_sort";

/**
 * The chosen chip outlives the screen. Opening an item unmounts this one, and
 * on wide screens remounts it beside the detail, so without this you come
 * back to a filter you did not clear. Deliberately not a pref like the sort:
 * a fresh session should still open on the base view (spec §10.2).
 */
let lastFilter: Filter = "default";

export function Backlog() {
  const { me, users, refreshMe, setPref, reportError } = useApp();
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
  const [reassignTarget, setReassignTarget] = useState<Item | null>(null);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [addTitle, setAddTitle] = useState("");
  const [ideaSearch, setIdeaSearch] = useState("");
  const [adding, setAdding] = useState(false);

  const promote = usePromoteFlow(reportError, () => {
    refetch();
    refreshMe();
  });

  const others = useMemo(() => users.filter((u) => u.email !== me.email), [users, me.email]);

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
    } else if (filter === "default")
      items = allItems.filter((i) => i.assignee === me.email || i.assignee === ANYONE);
    else if (filter === "mine") items = allItems.filter((i) => i.assignee === me.email);
    else if (filter === ANYONE) items = allItems.filter((i) => i.assignee === ANYONE);
    else items = allItems.filter((i) => i.assignee === filter);
    return sortBacklog(items, sort);
  }, [allItems, filter, ideaSearch, me.email, sort]);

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

  const handleClaim = async (item: Item) => {
    try {
      await claimItem(item.id);
      refetch();
    } catch (err) {
      reportError(err);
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

  const handleReassign = async (to: string) => {
    if (!reassignTarget) return;
    const target = reassignTarget;
    setReassignTarget(null);
    try {
      await reassignItem(target.id, { to });
      refetch();
      refreshMe();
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
          className={filter === "default" ? "chip active" : "chip"}
          aria-pressed={filter === "default"}
          onClick={() => setFilter("default")}
        >
          Mine + Anyone
        </button>
        <button
          type="button"
          className={filter === "ideas" ? "chip active" : "chip"}
          aria-pressed={filter === "ideas"}
          onClick={() => setFilter("ideas")}
        >
          Ideas
        </button>
        <button
          type="button"
          className={filter === "mine" ? "chip active" : "chip"}
          aria-pressed={filter === "mine"}
          onClick={() => setFilter("mine")}
        >
          Mine
        </button>
        <button
          type="button"
          className={filter === ANYONE ? "chip active" : "chip"}
          aria-pressed={filter === ANYONE}
          onClick={() => setFilter(ANYONE)}
        >
          Anyone
        </button>
        {others.map(({ email, name }) => (
          <button
            key={email}
            type="button"
            className={filter === email ? "chip active" : "chip"}
            aria-pressed={filter === email}
            onClick={() => setFilter(email)}
          >
            {name}
          </button>
        ))}
      </div>
      {visible.length === 0 && (
        <p className="empty-state">
          {allItems.length === 0 ? "The backlog is empty." : "Nothing matches this filter."}
        </p>
      )}
      <ul className="item-list">
        {visible.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            selected={route.name === "item" && route.id === item.id}
            actions={
              <>
                {item.intent !== "idea" && (
                  <button type="button" onClick={() => promote.start(item)}>
                    Add to Now
                  </button>
                )}
                {item.assignee === ANYONE ? (
                  <button type="button" className="secondary" onClick={() => handleClaim(item)}>
                    Claim
                  </button>
                ) : (
                  item.intent !== "idea" && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setReassignTarget(item)}
                    >
                      Reassign
                    </button>
                  )
                )}
                <MoreMenu
                  label={item.title}
                  actions={[
                    ...(item.intent === "idea"
                      ? [{ label: "Add to Now", onSelect: () => promote.start(item) }]
                      : []),
                    {
                      label: item.is_look ? "Unmark look" : "Mark look",
                      onSelect: () => void handleToggleLook(item),
                    },
                    ...(item.intent === "idea" || item.assignee === ANYONE
                      ? [{ label: "Reassign", onSelect: () => setReassignTarget(item) }]
                      : []),
                    { label: "Drop", onSelect: () => setDropTarget(item), danger: true },
                  ]}
                />
              </>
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
      <ReassignDialog
        open={reassignTarget !== null}
        meEmail={me.email}
        users={users}
        onSelect={handleReassign}
        onClose={() => setReassignTarget(null)}
      />
      <DropDialog item={dropTarget} onSubmit={handleDrop} onClose={() => setDropTarget(null)} />
    </div>
  );
}
