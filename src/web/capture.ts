import type { Size } from "../shared/api";
import { SIZES } from "../shared/api";

export interface CaptureDraft {
  text: string;
  note: string;
  idea: boolean;
  assignee: string;
  size: Size | "";
  dueDate: string;
  shared: boolean;
  onCalendar: boolean;
  source: "web" | "share";
}

const STORAGE_PREFIX = "tasks:capture-draft:v1:";

export function emptyCaptureDraft(email: string): CaptureDraft {
  return {
    text: "",
    note: "",
    idea: false,
    assignee: email,
    size: "",
    dueDate: "",
    shared: false,
    onCalendar: false,
    source: "web",
  };
}

export function captureDraftKey(email: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(email.toLowerCase())}`;
}

export function hasCaptureDraft(draft: CaptureDraft, email: string): boolean {
  return (
    draft.text.trim().length > 0 ||
    draft.idea ||
    draft.note.trim().length > 0 ||
    draft.assignee !== email ||
    draft.size !== "" ||
    draft.dueDate !== "" ||
    draft.shared ||
    draft.onCalendar
  );
}

export function loadCaptureDraft(email: string): CaptureDraft {
  const empty = emptyCaptureDraft(email);
  try {
    const raw = window.localStorage.getItem(captureDraftKey(email));
    if (!raw) return empty;
    const value = JSON.parse(raw) as Partial<CaptureDraft>;
    return {
      text: typeof value.text === "string" ? value.text : "",
      note: typeof value.note === "string" ? value.note : "",
      idea: value.idea === true,
      assignee:
        typeof value.assignee === "string" && value.assignee.trim() ? value.assignee : email,
      size: SIZES.includes(value.size as Size) ? (value.size as Size) : "",
      dueDate: typeof value.dueDate === "string" ? value.dueDate : "",
      shared: value.shared === true,
      onCalendar: value.onCalendar === true,
      source: value.source === "share" ? "share" : "web",
    };
  } catch {
    return empty;
  }
}

export function saveCaptureDraft(email: string, draft: CaptureDraft): void {
  try {
    if (hasCaptureDraft(draft, email)) {
      window.localStorage.setItem(captureDraftKey(email), JSON.stringify(draft));
    } else {
      window.localStorage.removeItem(captureDraftKey(email));
    }
  } catch {
    // A blocked or full localStorage must not make capture itself unusable.
  }
}

export function clearCaptureDraft(email: string): void {
  try {
    window.localStorage.removeItem(captureDraftKey(email));
  } catch {
    // See saveCaptureDraft: server capture still works without local storage.
  }
}

export function removeShareParams(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("title");
  url.searchParams.delete("text");
  url.searchParams.delete("url");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}
