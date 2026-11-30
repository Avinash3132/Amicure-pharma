/**
 * Amicure Pharma service worker (V2-C-07).
 *
 * Scope: make the consumer app installable and resilient to a dropped connection, and nothing
 * more. It deliberately has **no** `push` or `background sync` handler: web push needs FCM and
 * WhatsApp/DLT approval (blocker B8), so promising background delivery here would be a claim the
 * platform cannot keep. Delivery reminders travel over the server's consented channel fallback
 * (`push → whatsapp → sms`), not through this worker.
 *
 * Caching rules:
 *  - `/api/*` is never cached. A stale order, price, reminder or consent is worse than a failed
 *    read, so the API always goes to the network.
 *  - Navigations are network-first with the precached shell as an offline fallback, so a deploy
 *    is picked up immediately and the app still opens without a connection.
 *  - Hashed build assets are left to the browser's HTTP cache rather than duplicated here.
 */

const CACHE_NAME = "amicure-shell-v1";
const SHELL = ["/", "/index.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/index.html")));
  }
});
