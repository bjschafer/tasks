import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import {
  DEFAULT_NOW_STALE_DAYS,
  DIGEST_HOUR_PREF,
  DIGEST_TZ_PREF,
  NOW_STALE_DAYS_PREF,
  type Me,
} from "../../shared/api";
import { useApp } from "../App";
import { getDigest, getPushKey, patchMe, subscribePush, unsubscribePush } from "../api";
import { useDialog } from "./useDialog";

interface Props {
  open: boolean;
  me: Me;
  onClose: () => void;
  onSaved: () => void;
  onError: (err: unknown) => void;
}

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

function usePushKey(): string | null {
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    if (!PUSH_SUPPORTED) return;
    getPushKey()
      .then((res) => setKey(res.key))
      .catch(() => setKey(null));
  }, []);
  return key;
}

/**
 * Per-device push enrolment. Absent entirely where the browser has no
 * PushManager (iOS Safari in a tab) or push is not configured (no VAPID key):
 * there is nothing useful to say in either case.
 */
function PushControl({ vapidKey, onError }: { vapidKey: string; onError: (err: unknown) => void }) {
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(
    PUSH_SUPPORTED ? Notification.permission : "default",
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setSubscribed(sub !== null))
      .catch(() => setSubscribed(false));
  }, []);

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
        applicationServerKey: base64UrlToUint8Array(vapidKey),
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
      onError(err);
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
      onError(err);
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

const DIGEST_HOURS = Array.from({ length: 24 }, (_, h) => h);

/** "7:00 am", not the platform locale's own AM/PM casing. */
function formatHour(hour: number): string {
  const period = hour < 12 ? "am" : "pm";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:00 ${period}`;
}

/**
 * The daily digest setting (spec §15.3), offered next to push and only where
 * push is: without a subscription there is nothing to deliver it with. The
 * hour is a prefs key the Worker's hourly cron reads (spec §15.2); the time
 * zone travels with it so the cron can convert to the browser's local hour.
 */
function DigestControl({
  me,
  onError,
  onRefresh,
}: {
  me: Me;
  onError: (err: unknown) => void;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // undefined = still loading; null = nothing to say.
  const [preview, setPreview] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    getDigest()
      .then((res) => setPreview(res.body))
      .catch(() => setPreview(null));
  }, []);

  const hourPref = me.prefs[DIGEST_HOUR_PREF];
  const hour = typeof hourPref === "number" ? hourPref : null;

  const handleChange = async (value: string) => {
    setBusy(true);
    try {
      await patchMe({
        prefs: {
          ...me.prefs,
          [DIGEST_HOUR_PREF]: value === "" ? null : Number(value),
          [DIGEST_TZ_PREF]: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
      onRefresh();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="digest-control">
      <label>
        Send it at
        <select
          aria-label="Daily digest"
          value={hour === null ? "" : String(hour)}
          disabled={busy}
          onChange={(e) => void handleChange(e.target.value)}
        >
          <option value="">Off</option>
          {DIGEST_HOURS.map((h) => (
            <option key={h} value={h}>
              {formatHour(h)}
            </option>
          ))}
        </select>
      </label>
      <p className="digest-preview">
        {preview === undefined ? "" : (preview ?? "Nothing to say right now.")}
      </p>
      <p className="picker-hint">
        Once a day it says where things stand. It never asks you to do anything, and it stays quiet
        when there is nothing to say.
      </p>
    </div>
  );
}

function DigestSection({
  me,
  onError,
  onRefresh,
}: {
  me: Me;
  onError: (err: unknown) => void;
  onRefresh: () => void;
}) {
  const vapidKey = usePushKey();
  if (!PUSH_SUPPORTED || !vapidKey) return null;
  return (
    <section className="digest-section" aria-labelledby="digest-section-heading">
      <h3 id="digest-section-heading">Daily digest</h3>
      <PushControl vapidKey={vapidKey} onError={onError} />
      <DigestControl me={me} onError={onError} onRefresh={onRefresh} />
    </section>
  );
}

export function NowSettingsDialog({ open, me, onClose, onSaved, onError }: Props) {
  const ref = useDialog(open, onClose);
  const { refreshMe } = useApp();
  const [nowCap, setNowCap] = useState(String(me.now_cap));
  const [staleDays, setStaleDays] = useState(
    String(me.prefs[NOW_STALE_DAYS_PREF] ?? DEFAULT_NOW_STALE_DAYS),
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNowCap(String(me.now_cap));
      setStaleDays(String(me.prefs[NOW_STALE_DAYS_PREF] ?? DEFAULT_NOW_STALE_DAYS));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const capNum = Number(nowCap);
  const staleNum = Number(staleDays);
  const capValid = Number.isInteger(capNum) && capNum >= 1 && capNum <= 20;
  const staleValid = Number.isInteger(staleNum) && staleNum >= 1 && staleNum <= 30;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!capValid || !staleValid) return;
    setSaving(true);
    try {
      await patchMe({
        now_cap: capNum,
        prefs: { ...me.prefs, [NOW_STALE_DAYS_PREF]: staleNum },
      });
      onSaved();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={ref} className="picker-dialog" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <h2>Now settings</h2>
        <label>
          Items that fit in Now
          <input
            type="number"
            min={1}
            max={20}
            value={nowCap}
            onChange={(e) => setNowCap(e.target.value)}
          />
        </label>
        <label>
          Days before a Now item is ready for a check-in
          <input
            type="number"
            min={1}
            max={30}
            value={staleDays}
            onChange={(e) => setStaleDays(e.target.value)}
          />
        </label>
        {open && <DigestSection me={me} onError={onError} onRefresh={refreshMe} />}
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!capValid || !staleValid || saving}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
