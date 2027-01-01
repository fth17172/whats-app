const CACHE = "aether-lg-v2";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(["/", "/app.js", "/manifest.webmanifest"]).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = { title: "AETHER", body: "Yeni mesaj", room: "", kind: "message" };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {}

  const title = payload.kind === "call" ? `📞 ${payload.title}` : payload.title;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body,
      tag: payload.room || "aether-notify",
      renotify: true,
      requireInteraction: payload.kind === "call",
      vibrate: payload.kind === "call" ? [300, 150, 300, 150, 400] : [140, 60, 140],
      data: { room: payload.room || "", kind: payload.kind || "message" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUninitialized: true }).then((list) => {
      if (list.length) return list[0].focus();
      return clients.openWindow("/");
    })
  );
});
