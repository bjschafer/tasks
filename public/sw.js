// Minimal network-only service worker. It exists only so the PWA is
// installable (a manifest + a controlling SW is the install criterion);
// it does not cache anything.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(fetch(event.request));
});

// A push that shows no notification can cost the site its permission, so
// every code path here ends in showNotification, even a malformed payload.
self.addEventListener("push", (event) => {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    payload = null;
  }
  const title = (payload && payload.title) || "Tasks";
  const body = (payload && payload.body) || "You have an update.";
  const url = (payload && payload.url) || "/inbox";
  const tag = (payload && payload.tag) || "tasks-update";
  event.waitUntil(self.registration.showNotification(title, { body, tag, data: { url } }));
});

// Focus an already-open tab rather than stacking a second window.
self.addEventListener("notificationclick", (event) => {
  const url = (event.notification.data && event.notification.data.url) || "/inbox";
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        return client.navigate(url).then((navigated) => (navigated || client).focus());
      }
      return self.clients.openWindow(url);
    }),
  );
});
