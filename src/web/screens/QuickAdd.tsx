import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import type { Size } from "../../shared/api";
import { ANYONE, SIZES } from "../../shared/api";
import { useApp } from "../App";
import { ApiRequestError, createItem } from "../api";
import { sizeLabel } from "../format";
import { useRouter } from "../router";

/**
 * Also the Web Share Target destination (public/manifest.webmanifest
 * share_target.action = "/add"): title/text/url arrive as query params.
 */
export function QuickAdd() {
  const { me, users, reportError } = useApp();
  const { navigate } = useRouter();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState(me.email);
  const [size, setSize] = useState<Size | "">("");
  const [dueDate, setDueDate] = useState("");
  const [shared, setShared] = useState(false);
  const [onCalendar, setOnCalendar] = useState(false);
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
    setAssignee(me.email);
    setSize("");
    setDueDate("");
    setShared(false);
    setOnCalendar(false);
    setSubmitted(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await createItem({
        title,
        note: note || undefined,
        assignee,
        size: size === "" ? null : size,
        due_at: dueDate || undefined,
        calendar: dueDate ? onCalendar : undefined,
        scope: shared ? "all" : "household",
        source: viaShare ? "share" : "web",
      });
      setSubmitted(true);
    } catch (err) {
      reportError(err);
      // calendar_failed means the item was created and only the calendar write
      // missed (spec §7.3), so the capture itself is done.
      if (err instanceof ApiRequestError && err.code === "calendar_failed") setSubmitted(true);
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
          <input value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
        </label>
        <label>
          Note
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} />
        </label>
        {/* Both set here so a capture does not need a second trip through the
            backlog to be assignable or promotable. */}
        <label>
          For
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value={me.email}>Me</option>
            <option value={ANYONE}>Anyone</option>
            {users
              .filter((u) => u.email !== me.email)
              .map((u) => (
                <option key={u.email} value={u.email}>
                  {u.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Size
          <select value={size} onChange={(e) => setSize(e.target.value as Size | "")}>
            <option value="">Not sized yet</option>
            {SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sizeLabel(sz)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Due date
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        {dueDate && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={onCalendar}
              onChange={(e) => setOnCalendar(e.target.checked)}
            />
            Also put it on the household calendar
          </label>
        )}
        {me.role === "member" && (
          <label className="checkbox-row">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share with Tony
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
