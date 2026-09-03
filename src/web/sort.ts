/**
 * Client-side ordering for the backlog. The API returns a whole view in one
 * response (spec §7.1), so ordering is a display choice the screen makes,
 * not a rule the server enforces. Oldest first stays the default (spec §10.2).
 */
import type { Item, Size } from "../shared/api";

export type BacklogSort = "oldest" | "newest" | "due" | "size";

export const DEFAULT_BACKLOG_SORT: BacklogSort = "oldest";

export const BACKLOG_SORTS: { value: BacklogSort; label: string }[] = [
  { value: "oldest", label: "Oldest first" },
  { value: "newest", label: "Newest first" },
  { value: "due", label: "Due soonest" },
  { value: "size", label: "Quickest first" },
];

export function isBacklogSort(value: unknown): value is BacklogSort {
  return BACKLOG_SORTS.some((s) => s.value === value);
}

const SIZE_RANK: Record<Size, number> = { "15m": 0, "1h": 1, half_day: 2, multi_day: 3 };

/** Items with nothing to sort on sink to the bottom rather than to the top. */
function missingLast(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/**
 * `due_at` is either a plain YYYY-MM-DD or a full timestamp; comparing the
 * strings puts an all-day item ahead of a timed one on the same day, which is
 * how a day without a time reads.
 */
function byDue(a: Item, b: Item): number {
  if (a.due_at === b.due_at) return 0;
  if (a.due_at === null) return 1;
  if (b.due_at === null) return -1;
  return a.due_at < b.due_at ? -1 : 1;
}

export function sortBacklog(items: Item[], sort: BacklogSort): Item[] {
  const oldest = (a: Item, b: Item) => a.created_at.localeCompare(b.created_at);
  const compare = (a: Item, b: Item): number => {
    switch (sort) {
      case "newest":
        return -oldest(a, b);
      case "due":
        return byDue(a, b);
      case "size":
        return missingLast(
          a.size === null ? null : SIZE_RANK[a.size],
          b.size === null ? null : SIZE_RANK[b.size],
        );
      default:
        return 0;
    }
  };
  // Oldest-first is the tiebreak everywhere, so a poll never reshuffles rows
  // that the chosen sort considers equal.
  return [...items].sort((a, b) => compare(a, b) || oldest(a, b) || a.id.localeCompare(b.id));
}
