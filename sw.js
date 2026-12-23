// Shemflix Service Worker
// - Seiten, App-Code und Filmdaten: zuerst aus dem Netz (immer aktuell), offline aus dem Zwischenspeicher.
// - Schriften und Poster: aus dem Zwischenspeicher, weil sie sich nicht ändern.
// - Konto, Chats, KI usw. (/api/app, /api/ai …) werden nie zwischengespeichert.
const SHELL = "shell-v3", PAGES = "pages-v3", DATA = "data-v2", IMGS = "img-v2", KEEP = [SHELL, PAGES, DATA, IMGS];
const SLOW = 2500;   // so lange wartet die App beim Start höchstens auf ein zähes Netz, dann nimmt sie die gespeicherte Fassung
const PRE = ["/", "/app.js", "/style.css", "/offline", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/fonts/archivo.woff2", "/fonts/instrument.woff2"];
self.addEventListener("install", e => { e.waitUntil(caches.open(SHELL).then(c => Promise.all(PRE.map(u => c.add(u).catch(() => {})))).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));

// Aufräumen nicht bei jedem einzelnen Bild, sondern nur ab und zu
const PUTS = {};
async function trim(name, max) { PUTS[name] = (PUTS[name] || 0) + 1; if (PUTS[name] % 20 != 1) return; const c = await caches.open(name), ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - max))) await c.delete(k); }
async function netFirst(req, name, fallback, wait) {
  const net = fetch(req).then(async r => {
    if (r.ok && r.type != "opaque" && !r.redirected) { const k = r.clone(), c = await caches.open(name); c.put(req, k).catch(() => {}); if (name == DATA) trim(DATA, 300); if (name == PAGES) trim(PAGES, 30); }
    return r;
  });
  try {
    if (!wait) return await net;
    let t; const late = new Promise(ok => { t = setTimeout(ok, wait); }), r = await Promise.race([net, late]); clearTimeout(t);
    if (r) return r;
    const hit = await caches.match(req, { ignoreVary: true });
    if (hit) { net.catch(() => {}); return hit; }
    return await net;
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
  if (r.ok || r.type == "opaque") { const c = await caches.open(name); c.put(req, r.clone()).catch(() => {}); if (max) trim(name, max); }
  return r;
}
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method != "GET") return;
  const u = new URL(req.url);
  if (u.hostname == "image.tmdb.org") return e.respondWith(cacheFirst(req, IMGS, 250).catch(() => new Response("", { status: 504 })));
  if (u.origin != location.origin) return;
  if (u.pathname.startsWith("/api/")) { if (u.pathname == "/api/tmdb" || u.pathname == "/api/oscars") e.respondWith(netFirst(req, DATA)); return; }
  if (req.mode == "navigate") return e.respondWith(netFirst(req, u.pathname == "/" ? SHELL : PAGES, "/", SLOW));
  if (u.pathname.startsWith("/fonts/")) return e.respondWith(cacheFirst(req, SHELL));
  if (/\.(js|css|png|svg|ico|webmanifest|html)$/.test(u.pathname)) return e.respondWith(netFirst(req, SHELL, null, SLOW));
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
