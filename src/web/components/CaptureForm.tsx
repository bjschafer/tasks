import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { Item, Size } from "../../shared/api";
import { SIZES } from "../../shared/api";
import { useApp } from "../App";
import { createItem } from "../api";
import {
  clearCaptureDraft,
  emptyCaptureDraft,
  hasCaptureDraft,
  loadCaptureDraft,
  removeShareParams,
  saveCaptureDraft,
  type CaptureDraft,
} from "../capture";
import { captureTextFromShare, mergeCaptureNotes, splitCaptureText } from "../capture-text";
import { sizeLabel } from "../format";
import { useToast } from "./Toast";

interface Props {
  onSaved?: (item: Item | undefined) => void;
}

interface InitialState {
  draft: CaptureDraft;
  pendingShare: string | null;
  importedShare: boolean;
}

function initialState(email: string): InitialState {
  const saved = loadCaptureDraft(email);
  const sharedText = captureTextFromShare(window.location.search);
  if (!sharedText) return { draft: saved, pendingShare: null, importedShare: false };
  if (hasCaptureDraft(saved)) {
    return { draft: saved, pendingShare: sharedText, importedShare: false };
  }
  return {
    draft: { ...emptyCaptureDraft(), text: sharedText, source: "share" },
    pendingShare: null,
    importedShare: true,
  };
}

function hasExtraDetails(draft: CaptureDraft): boolean {
  return draft.idea || draft.note.trim().length > 0 || draft.size !== "" || draft.dueDate !== "";
}

export function CaptureForm({ onSaved }: Props) {
  const { me, reportError } = useApp();
  const toast = useToast();
  const [initial] = useState(() => initialState(me.email));
  const [draft, setDraft] = useState(initial.draft);
  const [pendingShare, setPendingShare] = useState(initial.pendingShare);
  const [detailsOpen, setDetailsOpen] = useState(() => hasExtraDetails(initial.draft));
  const [submitting, setSubmitting] = useState(false);
  const textArea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (initial.importedShare) removeShareParams();
  }, [initial.importedShare]);

  useEffect(() => {
    saveCaptureDraft(me.email, draft);
  }, [draft, me.email]);

  const update = <K extends keyof CaptureDraft>(key: K, value: CaptureDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const resolveShare = (choice: "append" | "replace" | "keep") => {
    if (!pendingShare) return;
    if (choice === "append") {
      setDraft((current) => ({
        ...current,
        text: [current.text.trimEnd(), pendingShare].filter(Boolean).join("\n\n"),
        source: "share",
      }));
    } else if (choice === "replace") {
      setDraft({ ...emptyCaptureDraft(), text: pendingShare, source: "share" });
      setDetailsOpen(false);
    }
    setPendingShare(null);
    removeShareParams();
  };

  const discard = () => {
    clearCaptureDraft(me.email);
    setDraft(emptyCaptureDraft());
    setDetailsOpen(false);
    textArea.current?.focus();
  };

  const finishSaved = (item: Item | undefined) => {
    clearCaptureDraft(me.email);
    setDraft(emptyCaptureDraft());
    setDetailsOpen(false);
    toast.show("Saved to the backlog.");
    onSaved?.(item);
    window.setTimeout(() => textArea.current?.focus(), 0);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pendingShare) return;
    const parsed = splitCaptureText(draft.text);
    if (!parsed) {
      textArea.current?.setCustomValidity("Write a title on the first nonblank line.");
      textArea.current?.reportValidity();
      return;
    }
    textArea.current?.setCustomValidity("");
    setSubmitting(true);
    try {
      const item = await createItem({
        intent: draft.idea ? "idea" : undefined,
        title: parsed.title,
        note: mergeCaptureNotes(parsed.note, draft.note),
        size: draft.size === "" ? null : draft.size,
        due_at: draft.dueDate || undefined,
        source: draft.source,
      });
      finishSaved(item);
    } catch (err) {
      reportError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const dirty = hasCaptureDraft(draft);

  return (
    <form className="capture-form" onSubmit={(e) => void handleSubmit(e)}>
      {pendingShare && (
        <section className="capture-share-choice" aria-label="Shared content needs a choice">
          <p>A saved draft is already here. What should happen to the newly shared content?</p>
          <div className="capture-share-actions">
            <button type="button" onClick={() => resolveShare("append")}>
              Add to draft
            </button>
            <button type="button" className="secondary" onClick={() => resolveShare("replace")}>
              Replace draft
            </button>
            <button type="button" className="secondary" onClick={() => resolveShare("keep")}>
              Keep draft
            </button>
          </div>
        </section>
      )}
      <label>
        Thought
        <textarea
          ref={textArea}
          value={draft.text}
          onChange={(e) => {
            e.currentTarget.setCustomValidity("");
            update("text", e.target.value);
          }}
          rows={5}
          placeholder="First line is the title. Keep writing for a note."
          required
          autoFocus
        />
      </label>
      <details
        className="capture-details"
        open={detailsOpen}
        onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
      >
        <summary>Details</summary>
        <div className="capture-detail-fields">
          <label className="checkbox-row">
            <input
              type="checkbox"
              aria-describedby="idea-hint"
              checked={draft.idea}
              onChange={(e) => update("idea", e.target.checked)}
            />
            Just an idea
          </label>
          <p className="picker-hint" id="idea-hint">
            Save a possibility without automatic check-ins. You can still choose Bring back.
          </p>
          <label>
            Additional note
            <textarea
              value={draft.note}
              onChange={(e) => update("note", e.target.value)}
              rows={3}
            />
          </label>
          <label>
            Size
            <select
              value={draft.size}
              onChange={(e) => update("size", e.target.value as Size | "")}
            >
              <option value="">Not sized yet</option>
              {SIZES.map((size) => (
                <option key={size} value={size}>
                  {sizeLabel(size)}
                </option>
              ))}
            </select>
          </label>
          {(!draft.idea || draft.dueDate) && (
            <label>
              Due date
              <input
                type="date"
                value={draft.dueDate}
                onChange={(e) => update("dueDate", e.target.value)}
              />
            </label>
          )}
        </div>
      </details>
      <div className="capture-actions">
        {dirty && (
          <button type="button" className="secondary" onClick={discard}>
            Discard
          </button>
        )}
        <button type="submit" disabled={submitting || pendingShare !== null}>
          Save
        </button>
      </div>
    </form>
  );
}
