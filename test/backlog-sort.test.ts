import { describe, expect, it } from "vitest";
import type { Item, Size } from "../src/shared/api";
import { isBacklogSort, sortBacklog } from "../src/web/sort";

/**
 * Ordering is the one piece of backlog behaviour that lives in the frontend
 * (the API returns the whole view in one response), so it is worth pinning
 * here rather than only through the browser.
 */

function item(
  id: string,
  fields: { created_at: string; due_at?: string | null; size?: Size | null },
): Item {
  return {
    id,
    title: id,
    note: "",
    state: "backlog",
    assignee: "a@example.com",
    scope: "household",
    is_look: false,
    size: fields.size ?? null,
    due_at: fields.due_at ?? null,
    calendar_uid: null,
    found: null,
    spawned_from: null,
    created_by: "a@example.com",
    created_at: fields.created_at,
    updated_at: fields.created_at,
    promoted_at: null,
    completed_at: null,
  };
}

const ids = (items: Item[]) => items.map((i) => i.id);

describe("sortBacklog", () => {
  const a = item("a", {
    created_at: "2026-01-01T00:00:00Z",
    due_at: "2026-03-01",
    size: "half_day",
  });
  const b = item("b", { created_at: "2026-02-01T00:00:00Z", due_at: null, size: "15m" });
  const c = item("c", { created_at: "2026-03-01T00:00:00Z", due_at: "2026-02-01", size: null });
  const items = [c, a, b];

  it("defaults to oldest first", () => {
    expect(ids(sortBacklog(items, "oldest"))).toEqual(["a", "b", "c"]);
  });

  it("reverses for newest first", () => {
    expect(ids(sortBacklog(items, "newest"))).toEqual(["c", "b", "a"]);
  });

  it("puts the soonest due date first and undated items last", () => {
    expect(ids(sortBacklog(items, "due"))).toEqual(["c", "a", "b"]);
  });

  it("puts the quickest size first and unsized items last", () => {
    expect(ids(sortBacklog(items, "size"))).toEqual(["b", "a", "c"]);
  });

  it("breaks ties by age, so a poll cannot reshuffle the list", () => {
    const older = item("older", { created_at: "2026-01-01T00:00:00Z", size: "1h" });
    const newer = item("newer", { created_at: "2026-05-01T00:00:00Z", size: "1h" });
    expect(ids(sortBacklog([newer, older], "size"))).toEqual(["older", "newer"]);
    expect(ids(sortBacklog([older, newer], "size"))).toEqual(["older", "newer"]);
  });

  it("does not mutate the array it is given", () => {
    const original = [c, a, b];
    sortBacklog(original, "newest");
    expect(ids(original)).toEqual(["c", "a", "b"]);
  });

  it("only accepts sorts it knows, so a stale pref falls back", () => {
    expect(isBacklogSort("due")).toBe(true);
    expect(isBacklogSort("by_vibes")).toBe(false);
    expect(isBacklogSort(undefined)).toBe(false);
  });
});
