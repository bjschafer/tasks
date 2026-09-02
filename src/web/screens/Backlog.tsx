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
import { ReassignDialog } from "../components/ReassignDialog";
import { SizePicker } from "../components/SizePicker";
import { SwapDialog } from "../components/SwapDialog";
import { usePolling, usePromoteFlow } from "../hooks";

/**
 * "default" = mine + anyone, the base backlog view (spec §10.2), shown
 * before any chip is picked. Picking a chip narrows to exactly that filter.
 */
type Filter = "default" | "mine" | "anyone" | string;

export function Backlog() {
  const { me, refreshMe, reportError } = useApp();
  const { data, refetch } = usePolling(() => getItems({ view: "backlog" }), []);
  const allItems = useMemo(() => data?.items ?? [], [data]);

  const [filter, setFilter] = useState<Filter>("default");
  const [reassignTarget, setReassignTarget] = useState<Item | null>(null);
  const [dropTarget, setDropTarget] = useState<Item | null>(null);
  const [addTitle, setAddTitle] = useState("");
  const [adding, setAdding] = useState(false);

  const promote = usePromoteFlow(reportError, () => {
    refetch();
    refreshMe();
  });

  // Derived from what's loaded, not hard-coded (spec: derive people from items' assignees + /me).
  const people = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      if (item.assignee !== ANYONE) set.add(item.assignee);
    }
    set.delete(me.email);
    return Array.from(set).sort();
  }, [allItems, me.email]);

  const visible = useMemo(() => {
    let items: Item[];
    if (filter === "default")
      items = allItems.filter((i) => i.assignee === me.email || i.assignee === ANYONE);
    else if (filter === "mine") items = allItems.filter((i) => i.assignee === me.email);
    else if (filter === ANYONE) items = allItems.filter((i) => i.assignee === ANYONE);
    else items = allItems.filter((i) => i.assignee === filter);
    return [...items].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [allItems, filter, me.email]);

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
      <header className="screen-header">
        <h1>Backlog</h1>
      </header>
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
      <div className="chip-row">
        <button
          type="button"
          className={filter === "mine" ? "chip active" : "chip"}
          onClick={() => setFilter("mine")}
        >
          Mine
        </button>
        <button
          type="button"
          className={filter === ANYONE ? "chip active" : "chip"}
          onClick={() => setFilter(ANYONE)}
        >
          Anyone
        </button>
        {people.map((email) => (
          <button
            key={email}
            type="button"
            className={filter === email ? "chip active" : "chip"}
            onClick={() => setFilter(email)}
          >
            {email}
          </button>
        ))}
      </div>
      {visible.length === 0 && <p className="empty-state">Nothing here.</p>}
      <ul className="item-list">
        {visible.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            actions={
              <>
                <button type="button" onClick={() => promote.start(item)}>
                  Promote
                </button>
                <button type="button" className="secondary" onClick={() => handleToggleLook(item)}>
                  {item.is_look ? "Unmark look" : "Mark look"}
                </button>
                {item.assignee === ANYONE && (
                  <button type="button" className="secondary" onClick={() => handleClaim(item)}>
                    Claim
                  </button>
                )}
                <button type="button" className="secondary" onClick={() => setReassignTarget(item)}>
                  Reassign
                </button>
                <button type="button" className="danger" onClick={() => setDropTarget(item)}>
                  Drop
                </button>
              </>
            }
          />
        ))}
      </ul>
      <SizePicker
        open={promote.sizeTarget !== null}
        onSelect={promote.chooseSize}
        onClose={promote.cancel}
        title="Pick a size to promote"
      />
      <SwapDialog
        now={promote.swapTarget?.now ?? null}
        onSelect={promote.chooseSwap}
        onClose={promote.cancel}
      />
      <ReassignDialog
        open={reassignTarget !== null}
        meEmail={me.email}
        people={people}
        onSelect={handleReassign}
        onClose={() => setReassignTarget(null)}
      />
      <DropDialog item={dropTarget} onSubmit={handleDrop} onClose={() => setDropTarget(null)} />
    </div>
  );
}
