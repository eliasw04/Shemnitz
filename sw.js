// Shemflix Service Worker
// - Seiten, App-Code und Filmdaten: zuerst aus dem Netz (immer aktuell), offline aus dem Zwischenspeicher.
// - Schriften und Poster: aus dem Zwischenspeicher, weil sie sich nicht ändern.
// - Konto, Chats, KI usw. (/api/app, /api/ai …) werden nie zwischengespeichert.
const V = "v2", SHELL = "shell-" + V, DATA = "data-" + V, IMGS = "img-" + V;
const PRE = ["/", "/app.js", "/style.css", "/offline", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/fonts/archivo.woff2", "/fonts/instrument.woff2"];
self.addEventListener("install", e => { e.waitUntil(caches.open(SHELL).then(c => Promise.all(PRE.map(u => c.add(u).catch(() => {})))).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.endsWith(V)).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function trim(name, max) { const c = await caches.open(name), ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - max))) await c.delete(k); }
async function netFirst(req, name, fallback) {
  try {
    const r = await fetch(req);
    if (r.ok && r.type != "opaque") { const c = await caches.open(name); c.put(req, r.clone()); if (name == DATA) trim(DATA, 300); }
    return r;
  } catch (e) {
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) return hit;
    if (fallback) return (await caches.match(fallback)) || (await caches.match("/offline"));
    throw e;
  }
}
async function cacheFirst(req, name, max) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type == "opaque") { const c = await caches.open(name); c.put(req, r.clone()); trim(name, max); }
  return r;
}
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method != "GET") return;
  const u = new URL(req.url);
  if (u.hostname == "image.tmdb.org") return e.respondWith(cacheFirst(req, IMGS, 250).catch(() => new Response("", { status: 504 })));
  if (u.origin != location.origin) return;
  if (u.pathname.startsWith("/api/")) { if (u.pathname == "/api/tmdb" || u.pathname == "/api/oscars") e.respondWith(netFirst(req, DATA)); return; }
  if (req.mode == "navigate") return e.respondWith(netFirst(req, SHELL, "/"));
  if (u.pathname.startsWith("/fonts/")) return e.respondWith(cacheFirst(req, SHELL, 50));
  if (/\.(js|css|png|svg|ico|webmanifest|html)$/.test(u.pathname)) return e.respondWith(netFirst(req, SHELL));
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Shemflix", {
    body: d.body || "", icon: "/icon-192.png", badge: "/icon-192.png", tag: d.tag, renotify: !!d.tag, data: { url: d.url || "/" },
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    for (const c of cs) { c.postMessage({ open: url }); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
