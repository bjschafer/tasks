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
