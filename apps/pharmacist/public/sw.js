/* Network only. Never cache API responses, prescriptions, identifiers, or portal HTML. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request, { cache: "no-store" }).catch(
      () =>
        new Response(
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline | Amicure Pharma</title><body style="font-family:system-ui;padding:32px;background:#F7F5E8;color:#22332B"><main><h1>Connection unavailable</h1><p>Reconnect before reviewing prescriptions or changing stock. No pharmacy records are saved offline.</p><a href="/">Retry connection</a></main></body></html>',
          {
            status: 503,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          },
        ),
    ),
  );
});
