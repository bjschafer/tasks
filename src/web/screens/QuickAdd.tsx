import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { useApp } from "../App";
import { createItem } from "../api";
import { useRouter } from "../router";

/**
 * Also the Web Share Target destination (public/manifest.webmanifest
 * share_target.action = "/add"): title/text/url arrive as query params.
 */
export function QuickAdd() {
  const { me, reportError } = useApp();
  const { navigate } = useRouter();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [shared, setShared] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [viaShare] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has("title") || params.has("text") || params.has("url");
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedTitle = params.get("title") ?? params.get("text") ?? "";
    const text = params.get("text") ?? "";
    const url = params.get("url") ?? "";
    if (sharedTitle) setTitle(sharedTitle);
    const noteParts = [text, url].filter(Boolean);
    if (noteParts.length > 0) setNote(noteParts.join("\n\n"));
  }, []);

  const reset = () => {
    setTitle("");
    setNote("");
    setDueDate("");
    setShared(false);
    setSubmitted(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await createItem({
        title,
        note: note || undefined,
        due_at: dueDate || undefined,
        scope: shared ? "all" : "household",
        source: viaShare ? "share" : "web",
      });
      setSubmitted(true);
    } catch (err) {
      reportError(err);
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="screen">
        <h1>Added</h1>
        <p className="empty-state">Saved to the backlog.</p>
        <div className="dialog-actions">
          <button type="button" onClick={reset}>
            Add another
          </button>
          <button type="button" className="secondary" onClick={() => navigate("/backlog")}>
            Open backlog
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <h1>Quick add</h1>
      <form className="detail-form" onSubmit={handleSubmit}>
        <label>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </label>
        <label>
          Note
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} />
        </label>
        <label>
          Due date
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        {me.role === "member" && (
          <label className="checkbox-row">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share with housemate
          </label>
        )}
        <div className="dialog-actions">
          <button type="submit" disabled={submitting}>
            Add
          </button>
        </div>
      </form>
    </div>
  );
}
