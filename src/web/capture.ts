import type { Size } from "../shared/api";
import { SIZES } from "../shared/api";

export interface CaptureDraft {
  text: string;
  note: string;
  idea: boolean;
  size: Size | "";
  dueDate: string;
  source: "web" | "share";
}

const STORAGE_PREFIX = "tasks:capture-draft:v1:";

export function emptyCaptureDraft(): CaptureDraft {
  return {
    text: "",
    note: "",
    idea: false,
    size: "",
    dueDate: "",
    source: "web",
  };
}

export function captureDraftKey(email: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(email.toLowerCase())}`;
}

export function hasCaptureDraft(draft: CaptureDraft): boolean {
  return (
    draft.text.trim().length > 0 ||
    draft.idea ||
    draft.note.trim().length > 0 ||
    draft.size !== "" ||
    draft.dueDate !== ""
  );
}

export function loadCaptureDraft(email: string): CaptureDraft {
  const empty = emptyCaptureDraft();
  try {
    const raw = window.localStorage.getItem(captureDraftKey(email));
    if (!raw) return empty;
    const value = JSON.parse(raw) as Partial<CaptureDraft>;
    return {
      text: typeof value.text === "string" ? value.text : "",
      note: typeof value.note === "string" ? value.note : "",
      idea: value.idea === true,
      size: SIZES.includes(value.size as Size) ? (value.size as Size) : "",
      dueDate: typeof value.dueDate === "string" ? value.dueDate : "",
      source: value.source === "share" ? "share" : "web",
    };
  } catch {
    return empty;
  }
}

export function saveCaptureDraft(email: string, draft: CaptureDraft): void {
  try {
    if (hasCaptureDraft(draft)) {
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
