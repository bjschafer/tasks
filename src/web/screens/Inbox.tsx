import { useEffect, useRef, useState } from "react";
import type { Notification as NotificationRow } from "../../shared/api";
import { useApp } from "../App";
import {
  getNotifications,
  getPushKey,
  markNotificationsSeen,
  subscribePush,
  unsubscribePush,
} from "../api";
import { notificationParts, relativeTime } from "../format";
import { usePolling } from "../hooks";
import { Link } from "../router";

/** VAPID public key (base64url) -> the raw bytes PushManager.subscribe wants. */
function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const PUSH_SUPPORTED = "serviceWorker" in navigator && "PushManager" in window;

/**
 * Per-device push enrolment (spec §14.5). Absent entirely where the browser
 * has no PushManager (iOS Safari in a tab) or push is not configured
 * (no VAPID key): there is nothing useful to say in either case.
 */
function PushControl() {
  const { reportError } = useApp();
  const [key, setKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(
    PUSH_SUPPORTED ? Notification.permission : "default",
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!PUSH_SUPPORTED) return;
    getPushKey()
      .then((res) => setKey(res.key))
      .catch(() => setKey(null));
  }, []);

  useEffect(() => {
    if (!PUSH_SUPPORTED || !key) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setSubscribed(sub !== null))
      .catch(() => setSubscribed(false));
  }, [key]);

  if (!PUSH_SUPPORTED || !key) return null;

  const enroll = async () => {
    setBusy(true);
    try {
      // Must run from the click handler: requestPermission needs a user gesture.
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") return;
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(key),
      });
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error("Subscription is missing its endpoint or keys");
      }
      await subscribePush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      });
      setSubscribed(true);
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const unenroll = async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await subscription.unsubscribe();
        await unsubscribePush({ endpoint: subscription.endpoint });
      }
      setSubscribed(false);
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  if (permission === "denied") {
    return (
      <p className="push-denied">
        Notifications are blocked for this site. Turn them back on in your browser settings to use
        this.
      </p>
    );
  }

  return (
    <div className="push-control">
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => void (subscribed ? unenroll() : enroll())}
      >
        {subscribed ? "Stop notifying this device" : "Notify this device"}
      </button>
    </div>
  );
}

/** One row is one event; unread ones are frozen for the visit so they do not
 * flip to read underneath the user the moment /notifications/seen lands. */
function isRowUnread(n: NotificationRow, frozen: Set<string> | null): boolean {
  return n.unread || (frozen?.has(n.event.id) ?? false);
}

function NotificationLine({
  n,
  unread,
  personName,
}: {
  n: NotificationRow;
  unread: boolean;
  personName: (email: string) => string;
}) {
  const { lead, title } = notificationParts(n, personName);
  return (
    <li className={`notification-row${unread ? " unread" : ""}`}>
      <Link to={`/items/${n.item.id}`} className="notification-link">
        <span className="notification-text">
          {lead} <span className="notification-item">{title}</span>
        </span>
        <span className="notification-time">{relativeTime(n.event.at)}</span>
      </Link>
    </li>
  );
}

export function Inbox() {
  const { personName, reportError, zeroUnread } = useApp();
  const { data, loading } = usePolling(() => getNotifications(), []);
  const seenPosted = useRef(false);
  const [frozenUnread, setFrozenUnread] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (!data) return;
    setFrozenUnread(
      (prev) => prev ?? new Set(data.notifications.filter((n) => n.unread).map((n) => n.event.id)),
    );
    if (seenPosted.current) return;
    seenPosted.current = true;
    // Mark seen up to the newest event actually on screen, not to now: anything
    // that lands between the read and this post stays unread rather than being
    // marked read without ever having been shown.
    const newest = data.notifications[0]?.event.at;
    if (!newest) return;
    markNotificationsSeen({ at: newest }).then(zeroUnread).catch(reportError);
  }, [data, reportError, zeroUnread]);

  // Newest first, regardless of what order the API happens to return.
  const notifications = [...(data?.notifications ?? [])].sort(
    (a, b) => new Date(b.event.at).getTime() - new Date(a.event.at).getTime(),
  );

  return (
    <div className="screen">
      <header className="screen-header">
        <h1>Inbox</h1>
      </header>
      <p className="screen-caption">Things that happened to your items.</p>
      <PushControl />
      {loading && notifications.length === 0 && <p className="empty-state">Loading…</p>}
      {!loading && notifications.length === 0 && <p className="empty-state">Nothing here yet.</p>}
      <ul className="notification-list">
        {notifications.map((n) => (
          <NotificationLine
            key={n.event.id}
            n={n}
            unread={isRowUnread(n, frozenUnread)}
            personName={personName}
          />
        ))}
      </ul>
    </div>
  );
}
