/* Shemflix – Film- und Serien-App
   Daten: TMDB (über /api/tmdb), Kritiken optional über /api/ratings (OMDb).
   Eigene Bewertungen, Listen usw. werden vorerst im Browser gespeichert. */
{
const IMG = "https://image.tmdb.org/t/p/";
const $ = i => document.getElementById(i);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- Konto ---------- */
let ACC = null;
try { ACC = JSON.parse(localStorage.getItem("shemflix_auth") || "null"); } catch (e) {}
let NOSETUP = false, synced = false, FRIENDS = null, CHATL = null, FEED = null, CHAT = null, PROF = null, pollT = null;
async function srv(action, data = {}) {
  const r = await fetch("/api/app", {method:"POST", headers:{"Content-Type":"application/json", ...(ACC ? {Authorization:"Bearer " + ACC.token} : {})}, body:JSON.stringify({action, ...data})});
  const j = await r.json().catch(() => ({error:"Keine Verbindung"}));
  if (j.setup) NOSETUP = true;
  if (r.status == 401 && ACC && action != "login" && action != "register") { setAcc(null); render(); }
  if (!r.ok) throw new Error(j.error || "Fehler");
  return j;
}
function setAcc(a) { ACC = a; synced = false; FRIENDS = CHATL = FEED = null; try { a ? localStorage.setItem("shemflix_auth", JSON.stringify(a)) : localStorage.removeItem("shemflix_auth"); } catch (e) {} }
const COLS = ["#8a6f55","#6b7254","#a0826d","#5c4636","#9c8463","#7d6b5d","#7f7a5c","#6e5a4a"];
const col = n => COLS[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % COLS.length];
// Profilbild: Anfangsbuchstabe als Hintergrund, eigenes Bild (falls vorhanden) darüber
const AVOFF = new Set(); window.__avoff = n => AVOFF.add(n);
let AVV = (() => { try { return localStorage.getItem("shemflix_avv") || ""; } catch (e) { return ""; } })();
const avVer = n => ACC && n == ACC.name && AVV ? AVV : Math.floor(Date.now() / 3.6e6);
const av = (n, s = 40) => `<div class="av" style="background:${col(n)};width:${s}px;height:${s}px;font-size:${Math.round(s * .42)}px">${esc(n[0].toUpperCase())}${AVOFF.has(n) ? "" : `<img src="/api/avatar?u=${encodeURIComponent(n)}&v=${avVer(n)}" alt="" loading="lazy" onerror="this.remove();window.__avoff&&window.__avoff('${esc(n)}')">`}</div>`;
const agoT = t => t ? ago(Math.max(0, Math.floor((Date.now() - t) / 864e5))) : "";
async function syncDown() {
  try {
    const {state} = await srv("getState");
    if (state && (Object.keys(state.r || {}).length || Object.keys(state.w || {}).length || (state.lists || []).some(l => l.items.length) || Object.keys(state.wl || {}).length)) {
      // Server-Stand übernehmen, lokale Extras dazunehmen
      const loc = S; S = Object.assign(JSON.parse(JSON.stringify(EMPTY)), state);
      if (!S.subs?.length && loc.subs?.length) S.subs = loc.subs;
      for (const k of ["r","w","wl","meta","rt","ep","rv"]) S[k] = Object.assign({}, loc[k] || {}, S[k] || {});
    }
    synced = true; save(); H.recsDirty = true; render();
  } catch (e) {}
}
async function loadSocial() {
  if (!ACC) return;
  try {
    const [f, c, fd, rq] = await Promise.all([srv("friends"), srv("chats"), srv("feed"), srv("requests").catch(() => ({incoming:[], sent:[]}))]);
    FRIENDS = f.friends; REQ = rq; CHATL = c.chats; FEED = fd.items; FEED.forEach(it => DETmeta(it.m));
    if (!AIR.data) loadAI(false, true);
  } catch (e) { FRIENDS = FRIENDS || []; CHATL = CHATL || []; FEED = FEED || []; }
  render(); refreshSheet();
}

/* ---------- Zustand ---------- */
const EMPTY = {r:{}, w:{}, wl:{}, meta:{}, lists:[{id:"l1", n:"Meine Lieblingsfilme", pub:true, items:[]}], rt:{}, subs:[], onlySubs:true, ep:{}, rv:{}};
let S = JSON.parse(JSON.stringify(EMPTY));
try { const l = localStorage.getItem("kinoabend2"); if (l) S = Object.assign(S, JSON.parse(l)); } catch (e) {}
let putT;
const save = () => {
  try { localStorage.setItem("kinoabend2", JSON.stringify(S)); } catch (e) {}
  if (ACC && synced) { clearTimeout(putT); putT = setTimeout(() => srv("putState", {state:S}).catch(() => {}), 800); }
};

let tab = "start", q = "", gf = "Alle", sheetFn = null, sheetId = null;
const H = {hot:null, recs:null, tv:null, err:null};   // Startseite
let SR = null, srKey = "";                              // Suche
const DET = {}, RAT = {}, GN = {};
let rvT = null, TRON = null, REQ = {incoming:[], sent:[]}; // Trailer, der gerade läuft

/* ---------- Daten ---------- */
const cache = new Map();
async function api(path, params = {}) {
  const qs = new URLSearchParams({path, ...params}).toString();
  if (!cache.has(qs)) cache.set(qs, fetch("/api/tmdb?" + qs).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(e => { cache.delete(qs); throw e; }));
  return cache.get(qs);
}
/* ---------- Unscharfe Suche (Tippfehler) ---------- */
const nz = t => (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ß ]/g, " ").replace(/\s+/g, " ").trim();
const bigr = t => { t = " " + nz(t) + " "; const o = new Map(); for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); o.set(k, (o.get(k) || 0) + 1); } return o; };
const dice = (a, b) => { const A = bigr(a), B = bigr(b); let n = 0, ta = 0, tb = 0; for (const v of A.values()) ta += v; for (const v of B.values()) tb += v; for (const [k, v] of A) n += Math.min(v, B.get(k) || 0); return 2 * n / (ta + tb || 1); };
const simTo = (q, m) => Math.max(dice(q, m.t), m.ot ? dice(q, m.ot) : 0);
const FIXC = new Map();
// Liefert Titel, die dem (vermutlich falsch geschriebenen) Suchtext am nächsten kommen
async function fuzzyHits(q) {
  if (FIXC.has(q)) return FIXC.get(q);
  const job = (async () => {
    const w = nz(q).split(" ").filter(Boolean), qs = new Set();
    for (const x of w.filter(x => !["the","der","die","das","of","a","and","und"].includes(x))) for (const n of [3, 4, 5]) if (x.length > n + 1) qs.add(x.slice(0, n));
    if (w.length > 1) w.forEach((_, i) => qs.add(w.filter((_, j) => j != i).join(" ")));
    const heur = Promise.all([...qs].slice(0, 10).map(x => api("search/multi", {query:x, include_adult:"false"}).then(d => list(d)).catch(() => []))).then(a => a.flat());
    const ai = fetch("/api/fix?q=" + encodeURIComponent(q)).then(r => r.json()).then(d => Promise.all((d.picks || []).map(async p => {
      for (const t of [p.title, p.original_title]) { try { const h = list(await api("search/" + p.type, {query:t, ...(p.year ? {[p.type == "tv" ? "first_air_date_year" : "primary_release_year"]:p.year} : {}), include_adult:"false"}), p.type)[0]; if (h) return h; } catch (e) {} }
      return null;
    }))).then(a => a.filter(Boolean)).catch(() => []);
    const [h, a] = await Promise.all([heur, ai]);
    const score = m => simTo(q, m) + Math.min(.3, Math.log10((m.vc || 0) + 1) / 12);
    const good = h.filter(m => simTo(q, m) >= .72).sort((x, y) => score(y) - score(x));
    const seen = new Set();
    return [...a, ...good].filter(m => !seen.has(m.id) && seen.add(m.id)).slice(0, 6);
  })();
  FIXC.set(q, job); job.catch(() => FIXC.delete(q));
  return job;
}
const kindOf = id => id[0] == "t" ? "tv" : "movie";
const numOf = id => id.slice(1);
function norm(r, kind) {
  const k = kind || r.media_type;
  if (k != "movie" && k != "tv") return null;
  const m = {id:(k == "tv" ? "t" : "m") + r.id, k, t:r.title || r.name || "", y:(r.release_date || r.first_air_date || "").slice(0,4),
    g:r.genre_ids || (r.genres || []).map(g => g.id), p:r.poster_path || "", b:r.backdrop_path || "", v:Math.round((r.vote_average || 0) * 10) / 10, vc:r.vote_count || 0, s:r.overview || "", ot:r.original_title || r.original_name || ""};
  return m;
}
const list = (d, kind) => (d.results || []).map(r => norm(r, kind)).filter(Boolean);
function remember(m) { if (!m) return; const o = S.meta[m.id]; S.meta[m.id] = {id:m.id, k:m.k, t:m.t, y:m.y, g:m.g, p:m.p, b:m.b, v:m.v, ...(o?.rn ? {rn:o.rn} : {}), ...(o?.er ? {er:o.er} : {})}; if (!o) save(); }
async function ensureMeta(ids) {
  const miss = [...new Set(ids)].filter(id => !S.meta[id]);
  await Promise.all(miss.map(id => api(kindOf(id) + "/" + numOf(id)).then(d => remember(norm(d, kindOf(id)))).catch(() => {})));
  if (miss.length) { save(); render(); }
}
async function loadGenres() {
  const [a, b] = await Promise.all([api("genre/movie/list"), api("genre/tv/list")]);
  for (const g of [...a.genres, ...b.genres]) GN[g.id] = g.name;
}

/* ---------- Geschmack & Empfehlungen ---------- */
function taste() {
  const g = {};
  for (const [id, r] of Object.entries(S.r)) for (const x of S.meta[id]?.g || []) g[x] = (g[x] || 0) + (r - 2.75);
  for (const id of Object.keys(S.w)) if (!S.r[id]) for (const x of S.meta[id]?.g || []) g[x] = (g[x] || 0) + .3;
  return g;
}
const favGenres = () => Object.entries(taste()).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => +e[0]);
async function loadRecs() {
  const g = taste(), top = favGenres();
  const liked = Object.entries(S.r).filter(e => e[1] >= 4 && S.meta[e[0]]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]);
  const jobs = liked.map(id => api(kindOf(id) + "/" + numOf(id) + "/recommendations").then(d => list(d, kindOf(id)).map(m => ({m, bonus:2, why:"Weil dir " + S.meta[id].t + " gefiel"}))));
  if (top.length) {
    jobs.push(api("discover/movie", {with_genres:top.slice(0,2).join("|"), sort_by:"vote_average.desc", "vote_count.gte":800}).then(d => list(d, "movie").map(m => ({m, bonus:0}))));
    jobs.push(api("discover/tv", {with_genres:top.slice(0,2).join("|"), sort_by:"vote_average.desc", "vote_count.gte":400}).then(d => list(d, "tv").map(m => ({m, bonus:0}))));
  }
  if (!liked.length && !top.length) jobs.push(...[1, 2].map(p => api("movie/top_rated", {page:p}).then(d => list(d, "movie").filter(m => m.vc >= 3000).map(m => ({m, bonus:0, why:"Top bewertet"})))));
  const useSubs = S.subs?.length && S.onlySubs;
  if (useSubs) {
    const sp = {with_watch_providers:subIds().join("|"), watch_region:"DE", with_watch_monetization_types:"flatrate|free|ads", sort_by:"popularity.desc", "vote_average.gte":6.8, "vote_count.gte":300};
    if (top.length) sp.with_genres = top.slice(0, 2).join("|");
    jobs.push(api("discover/movie", sp).then(d => list(d, "movie").map(m => ({m, bonus:1, sub:true}))));
    jobs.push(api("discover/tv", {...sp, "vote_count.gte":150}).then(d => list(d, "tv").map(m => ({m, bonus:1, sub:true}))));
  }
  if (FEED) jobs.push(Promise.resolve(FEED.filter(it => it.r >= 4).map(it => ({m:{b:"", s:"", ...it.m}, bonus:1.5 + (it.r - 4), why:it.f + " fand ihn super"}))));
  const all = (await Promise.allSettled(jobs)).flatMap(r => r.value || []);
  const best = new Map();
  for (const {m, bonus, why, sub} of all) {
    if (S.w[m.id] || !m.p) continue;
    const gs = m.g.reduce((a, x) => a + (g[x] || 0), 0);
    const tg = m.g.filter(x => (g[x] || 0) > 0 && GN[x]).sort((a, b) => g[b] - g[a])[0];
    const score = gs * 1.2 + m.v + bonus;
    const o = best.get(m.id);
    if (!o || o.score < score) best.set(m.id, {m, score, sub: sub || o?.sub, why: why || (tg ? "Weil du " + GN[tg] + " magst" : "Bewertung " + m.v)});
  }
  let res = [...best.values()].sort((a, b) => b.score - a.score).slice(0, 24);
  if (useSubs) {
    await Promise.all(res.map(async r => { const n = await subName(r.m.id); if (n) { r.sub = true; r.why += " · " + n; } }));
    res = res.filter(r => r.sub).concat(res.filter(r => !r.sub));
  }
  return res.slice(0, 20);
}
async function loadHome() {
  H.err = null;
  try {
    if (!Object.keys(GN).length) await loadGenres();
    const [hot, tv, recs] = await Promise.all([api("trending/all/week"), api("trending/tv/week"), loadRecs()]);
    H.hot = list(hot).filter(m => m.p); H.tv = list(tv, "tv").filter(m => m.p); H.recs = recs;
    for (const m of [...H.hot, ...H.tv]) DETmeta(m);
  } catch (e) { H.err = "Die Filmdaten konnten gerade nicht geladen werden."; }
  render();
  loadSocial();
}
const SEEN = {}; // Titel, die wir schon kennen, ohne sie zu speichern
const DETmeta = m => { SEEN[m.id] = m; };
const meta = id => S.meta[id] || SEEN[id];

/* ---------- Bausteine ---------- */
const I = {
 home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
 clap:'<path d="M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 10l-.6-3.2a1 1 0 0 1 .8-1.2l13.6-2.5a1 1 0 0 1 1.2.8L19.6 7z"/><path d="M8.5 5l2.2 3.2M13.4 4.1l2.2 3.2"/>', search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
 chat:'<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
 check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>', plus:'<path d="M12 5v14M5 12h14"/>',
 eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
 book:'<path d="M6 3h12v18l-6-4-6 4z"/>', send:'<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
 up:'<path d="M7 10v11H3V10zM7 10l5-8a2.5 2.5 0 0 1 3 3l-1 5h6a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.6 21H7"/>',
 down:'<path d="M17 14V3h4v11zM17 14l-5 8a2.5 2.5 0 0 1-3-3l1-5H4a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 5.4 3H17"/>',
 x:'<path d="M6 6l12 12M18 6L6 18"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>', play:'<path d="M7 4l13 8-13 8z"/>', upload:'<path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>', eyeoff:'<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>', dice:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/>',
 chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', tv:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M8 2l4 3 4-3"/>', back:'<path d="M15 5l-7 7 7 7"/>',
 lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
 moon:'<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
 auto:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
 globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'};
const ic = (n, s) => `<svg class="ic" viewBox="0 0 24 24"${s ? ` style="width:${s}px;height:${s}px"` : ""}>${I[n]}</svg>`;
function toast(t) { const e = $("toast"); e.textContent = t; e.classList.add("o"); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove("o"), 1800); }
function art(m) {
  const h = [...m.id].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7), hue = h % 360;
  return `<svg viewBox="0 0 100 150" preserveAspectRatio="xMidYMid slice"><rect width="100" height="150" fill="hsl(${hue} 35% 18%)"/><circle cx="${30 + h % 40}" cy="${40 + h % 30}" r="${24 + h % 12}" fill="hsl(${(hue + 30) % 360} 70% 55%)" opacity=".85"/><rect width="100" height="150" fill="url(#shade)"/></svg>`;
}
const img = (m, size = "w342") => m.p ? `<img src="${IMG}${size}${esc(m.p)}" alt="" loading="lazy">` : art(m);
const kindName = m => m.k == "tv" ? "Serie" : "Film";
const poster = (m, badge) => `<div class="poster${m.p ? " img" : ""}">${img(m)}${S.w[m.id] ? `<span class="chk">${ic("check",14)}</span>` : ""}${badge ? `<span class="bad">${badge}</span>` : ""}<div style="position:relative"><div class="pt">${esc(m.t)}</div><div class="py">${esc(m.y)} · ${kindName(m)}</div></div></div>`;
const stars = r => `<span class="stars" aria-label="${r} von 5 Sternen">★★★★★<i style="width:${r / 5 * 100}%">★★★★★</i></span>`;
const tile = (m, why) => m ? `<button class="tile" data-open="${m.id}">${poster(m, S.r[m.id] ? S.r[m.id] + "★" : "")}<div class="t">${esc(m.t)}</div>${why ? `<div class="why">${why}</div>` : ""}</button>` : "";
const skel = n => `<div class="row">${'<div class="skel"></div>'.repeat(n)}</div>`;
const ago = d => d == 0 ? "heute" : d == 1 ? "gestern" : `vor ${d} Tagen`;
const THN = {auto:"Automatisch (wie dein Gerät)", light:"Hell", dark:"Dunkel"};
const theme = () => { try { return localStorage.getItem("shemflix_theme") || "auto"; } catch (e) { return "auto"; } };
const thBtn = () => { const t = theme(); return `<button class="thb" data-theme-next aria-label="Darstellung: ${THN[t]}" title="Darstellung: ${THN[t]}">${ic(t == "auto" ? "auto" : t == "light" ? "sun" : "moon", 20)}</button>`; };
const head = sub => `<header class="top"><div class="logo" aria-label="Shemflix">shemflix<i></i></div><div style="display:flex;gap:8px;align-items:center">${sub || ""}${thBtn()}${ACC ? `<button data-acc aria-label="Mein Konto">${av(ACC.name, 36)}</button>` : `<button class="chip" data-auth>Anmelden</button>`}</div></header>`;
const credit = `<p class="credit">Filmdaten und Bilder von <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a>, Streaming-Angebote von JustWatch. Diese App nutzt die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert.</p>`;

/* ---------- Seiten ---------- */
/* ---------- Als App auf den Home-Bildschirm ---------- */
const STANDALONE = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform == "MacIntel" && navigator.maxTouchPoints > 1);
let A2HS = null; addEventListener("beforeinstallprompt", e => { e.preventDefault(); A2HS = e; });
const homeOff = () => { try { return localStorage.getItem("shemflix_home_off") == "1"; } catch (e) { return false; } };
const homeBanner = () => STANDALONE || homeOff() ? "" : `<div class="card homeb"><button class="homeb-in" data-home><span>${ic("phone",26)}</span><span><b>Shemflix als App speichern</b><span class="note">Mit eigenem Symbol auf dem Home-Bildschirm, startet wie eine richtige App</span></span></button><button class="x2" data-homeoff aria-label="Hinweis ausblenden">${ic("x",16)}</button></div>`;
const homeShare = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/></svg>';
function dHome() {
  const steps = IOS ? [
    `Öffne <b>shemflix.vercel.app</b> in <b>Safari</b> (in Chrome geht es auch, dort ist das Teilen-Symbol oben rechts in der Adresszeile).`,
    `Tippe auf das <b>Teilen-Symbol</b> ${homeShare}. Beim iPhone ist es unten in der Leiste, beim iPad oben rechts. Siehst du es nicht, tippe zuerst unten auf <b>•••</b> und dann auf <b>Teilen</b>.`,
    `Scrolle in der Liste etwas nach unten und tippe auf <b>„Zum Home-Bildschirm“</b>.`,
    `Achte darauf, dass <b>„Als Web-App öffnen“</b> eingeschaltet ist (falls die Option angezeigt wird), und tippe oben rechts auf <b>„Hinzufügen“</b>.`,
    `Fertig! Shemflix liegt jetzt mit eigenem Symbol auf deinem Home-Bildschirm und öffnet sich ohne Browser-Leiste, wie eine normale App.`,
  ] : [
    `Öffne <b>shemflix.vercel.app</b> in Chrome.`,
    `Tippe oben rechts auf <b>⋮</b> (drei Punkte).`,
    `Tippe auf <b>„Zum Startbildschirm hinzufügen“</b> oder <b>„App installieren“</b> und bestätige.`,
  ];
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Als App speichern</h2>
  ${STANDALONE ? `<p class="card">Du nutzt Shemflix schon als App. 🎉</p>` : `
  ${A2HS ? `<button class="btn" data-install>${ic("phone",18)} Jetzt installieren</button><p class="note" style="margin:0">Oder von Hand:</p>` : ""}
  <ol class="steps">${steps.map(x => `<li>${x}</li>`).join("")}</ol>
  <p class="note" style="margin:0">Deine Bewertungen und Listen bleiben dabei erhalten. Mit Konto bist du in der App direkt wieder angemeldet, sonst melde dich dort einmal an.</p>`}
  </div>`;
}


function pStart() {
  const seen = Object.keys(S.w).length, fg = favGenres().map(g => GN[g]).filter(Boolean);
  if (H.err) return head() + `<p class="empty">${esc(H.err)}<br><br><button class="btn" data-retry>Nochmal versuchen</button></p>`;
  const hero = H.recs?.[0]?.m || H.hot?.[0];
  return head(`<span class="pill">${ic("eye",16)} ${seen} gesehen</span>`) +
   (hero ? `<section class="hero"><div class="bg">${hero.b ? `<img src="${IMG}w1280${esc(hero.b)}" alt="">` : art(hero)}</div><div class="in"><div class="tag">${fg.length ? "Für dich · " + esc(fg.join(", ")) : "Unser Tipp zum Start"}</div><h1>${esc(hero.t)}</h1><p>${esc((hero.s || "").slice(0, 220))}${(hero.s || "").length > 220 ? " …" : ""}</p><div class="btns"><button class="btn" data-open="${hero.id}">Ansehen</button><button class="btn g" data-wl="${hero.id}">${ic("book",18)} ${S.wl[hero.id] ? "Gemerkt" : "Merken"}</button></div></div></section>` : `<div class="hero" style="background:var(--card2)"></div>`) +
   homeBanner() + `<button class="card tonight" data-tonight><span>${ic("dice",28)}</span><span><b>Was schauen wir heute?</b><span class="note">Stimmung, Zeit und Lust wählen, drei passende Titel bekommen</span></span></button>` +
   aiSection() +
   `<div class="sec"><h2>Für dich</h2><p>${fg.length ? "Nach deinem Geschmack und Kritiken" : "Bewerte ein paar Titel, dann passt es besser"}${S.subs?.length && S.onlySubs ? " · deine Abos zuerst" : ""}</p></div>` +
   (H.recs ? `<div class="row">${H.recs.slice(1).map(r => tile(r.m, esc(r.why))).join("")}</div>` : skel(6)) +
   `<div class="sec"><h2>Angesagt</h2><p>Diese Woche viel geschaut</p></div>` +
   (H.hot ? `<div class="row">${H.hot.map((m, i) => tile(m, "Platz " + (i + 1))).join("")}</div>` : skel(6)) +
   `<div class="sec"><h2>Deine Freunde lieben gerade</h2></div>` + (!ACC ? joinCard() : FEED == null ? skel(4) : FEED.filter(it => it.r >= 4).length ? `<div class="row">${FEED.filter(it => it.r >= 4).map(it => tile(meta(it.id) || it.m, `${esc(it.f)} · ${it.r}★${it.t ? " · " + agoT(it.t) : ""}`)).join("")}</div>` : `<p class="empty">Noch nichts da. Füge unter „Freunde“ deine Leute hinzu.</p>`) +
   `<div class="sec"><h2>Serien im Trend</h2></div>` + (H.tv ? `<div class="row">${H.tv.map(m => tile(m, m.v ? "Bewertung " + m.v : "")).join("")}</div>` : skel(6)) + credit;
}
const CH = [["Alle", null], ["Filme", "movie/popular"], ["Serien", "tv/popular"], ["Action", 28], ["Komödie", 35], ["Drama", 18], ["Thriller", 53], ["Horror", 27], ["Science Fiction", 878], ["Animation", 16], ["Krimi", 80], ["Liebesfilm", 10749], ["Dokumentarfilm", 99]];
let srT, SRFIX = null;
function loadSearch() {
  const n = q.trim(), key = n + "|" + gf;
  if (key == srKey && SR) return;
  srKey = key; if (!n || !SR) SR = null;   // beim Tippen alte Treffer stehen lassen, bis neue da sind
  const c = CH.find(c => c[0] == gf)?.[1];
  const p = n ? api("search/multi", {query:n, include_adult:"false"}).then(d => list(d))
    : typeof c == "number" ? api("discover/movie", {with_genres:c, sort_by:"popularity.desc", "vote_count.gte":200}).then(d => list(d, "movie"))
    : c ? api(c).then(d => list(d, c.split("/")[0])) : api("trending/all/day").then(d => list(d));
  SRFIX = null;
  p.then(r => {
    if (srKey != key) return;
    SR = r; r.forEach(DETmeta);
    // Nichts wirklich Passendes? Dann nach ähnlich geschriebenen Titeln suchen
    const nn = nz(n);
    if (n.length >= 3 && !r.slice(0, 5).some(m => m.vc >= 150 && (simTo(n, m) >= .8 || nz(m.t).includes(nn) || nz(m.ot).includes(nn)))) {
      // erst wenn kurz nicht mehr getippt wird, nach ähnlich geschriebenen Titeln suchen
      setTimeout(() => { if (srKey != key) return; SRFIX = "…"; renderSearch();
      fuzzyHits(n).then(f => { if (srKey != key) return; const ids = new Set(r.slice(0, 3).map(m => m.id)); SRFIX = f.filter(m => !ids.has(m.id)); SRFIX.forEach(DETmeta); renderSearch(); });
      }, 700);
    }
    renderSearch();
  }).catch(() => { if (srKey == key) { SR = []; renderSearch(); } });
}
function resHtml() {
  if (!SR) return skel(3);
  const g = a => `<div class="grid" style="margin-top:12px">${a.map(m => tile(m, [m.y, kindName(m)].filter(Boolean).join(" · "))).join("")}</div>`;
  const fix = SRFIX == "…" ? `<p class="note" style="margin:14px 0 0">Suche ähnlich geschriebene Titel …</p>` : SRFIX?.length ? `<div class="sec"><h2>Meintest du …</h2></div>${g(SRFIX)}` : "";
  if (!SR.length) return fix || `<p class="empty">Nichts gefunden.</p>`;
  return fix + (fix ? `<div class="sec"><h2>Weitere Treffer</h2></div>` : "") + g(SR);
}
const renderSearch = () => { const r = $("res"); if (r) r.innerHTML = resHtml(); };
function pSearch() {
  loadSearch();
  return head() + `<label class="search">${ic("search",20)}<input id="q" type="search" placeholder="Film oder Serie suchen" value="${esc(q)}" autocomplete="off" enterkeyhint="search"></label>` +
   `<div class="chips" id="gfchips"${q.trim() ? " hidden" : ""}>${CH.map(c => `<button class="chip${c[0] == gf ? " a" : ""}" data-gf="${esc(c[0])}">${esc(c[0])}</button>`).join("")}</div>` +
   `<div id="res">${resHtml()}</div>`;
}
function pLists() {
  const seen = Object.keys(S.w).filter(i => S.meta[i]).sort((a, b) => S.w[b] - S.w[a]), wl = Object.keys(S.wl).filter(i => S.meta[i]);
  const strip = (ids, emp) => ids.length ? `<div class="row">${ids.map(i => tile(S.meta[i], S.r[i] ? stars(S.r[i]) : "")).join("")}</div>` : `<p class="empty">${emp}</p>`;
  const yr = new Date().getFullYear(), watching = Object.entries(S.ep || {}).filter(([id, e]) => S.meta[id] && !e.done);
  return head(`<button class="btn" data-newlist>${ic("plus",18)} Liste</button>`) +
   `<div class="btns" style="margin-top:4px"><button class="card tonight" data-year style="flex:1"><span>${ic("chart",26)}</span><span><b>Dein Jahr ${yr}</b><span class="note">Stunden, Genres, Highlights</span></span></button><button class="card tonight" data-subs style="flex:1"><span>${ic("tv",26)}</span><span><b>Meine Abos</b><span class="note">${S.subs?.length ? S.subs.length + " ausgewählt" : "Noch keine gewählt"}</span></span></button></div>` +
   (STANDALONE ? "" : `<button class="card tonight" data-home><span>${ic("phone",26)}</span><span><b>Als App speichern</b><span class="note">Shemflix auf den Home-Bildschirm legen</span></span></button>`) + (watching.length ? `<div class="sec"><h2>Serien, die du schaust</h2></div><div class="row">${watching.map(([id, e]) => tile(S.meta[id], e.e == 0 ? `Weiter mit Staffel ${e.s}` : `Staffel ${e.s}, Folge ${e.e}`)).join("")}</div>` : "") +
   `<div class="sec"><h2>Gesehen</h2><p>${seen.length} Titel</p></div>` + strip(seen, "Noch nichts abgehakt. Öffne einen Film und tippe auf „Als gesehen abhaken“.") +
   `<div class="sec"><h2>Merkliste</h2><p>${wl.length} Titel</p></div>` + strip(wl, "Hier landet alles, was du noch schauen willst.") +
   `<div class="sec"><h2>Meine Listen</h2></div><div class="list">${S.lists.map(l => `<button class="card li" data-list="${l.id}"><div style="display:flex">${l.items.slice(0, 3).map(i => S.meta[i]).filter(Boolean).map((m, k) => `<div style="width:44px;margin-left:${k ? -18 : 0}px">${poster(m)}</div>`).join("") || `<div class="av" style="background:var(--card2);color:var(--mute)">${ic("list",20)}</div>`}</div><div class="m"><b>${esc(l.n)}</b><span>${l.items.length} Titel · ${l.pub ? "öffentlich" : "privat"}</span></div>${ic(l.pub ? "globe" : "lock", 18)}</button>`).join("")}</div>` +
   `<div style="margin-top:22px"></div>` + `<button class="card tonight" data-import><span>${ic("upload",26)}</span><span><b>Filme importieren</b><span class="note">Aus deinen Notizen oder anderen Film-Apps wie Letterboxd oder IMDb</span></span></button>`;
}
const joinCard = () => `<div class="card" style="display:grid;gap:10px"><b>Mit Freunden macht's mehr Spaß</b><span class="note">Erstelle ein kostenloses Konto, füge Freunde hinzu und stimmt gemeinsam ab, was ihr schaut. Deine Bewertungen sind dann auf jedem Gerät da.</span><div><button class="btn" data-auth>Konto erstellen</button></div></div>`;
const lastTxt = l => !l ? "Noch keine Nachrichten" : (l.f == ACC?.name ? "Du" : l.f) + (l.film ? " schlägt " + ((meta(l.film) || l.m)?.t || "einen Titel") + " vor" : ": " + l.x);
function pFriends() {
  if (!ACC) return head() + `<div class="sec"><h2>Freunde</h2></div>` + joinCard() + credit;
  const inc = REQ.incoming || [], sent = REQ.sent || [];
  const askPush = !PUSHON && "Notification" in window && Notification.permission == "default" && (STANDALONE || !IOS);
  return head() + (askPush ? `<div style="margin-bottom:6px">${pushRow()}</div>` : "") +
   (inc.length ? `<div class="sec"><h2>Freundschaftsanfragen</h2><p>${inc.length}</p></div><div class="list">${inc.map(f => `<div class="card li">${av(f)}<div class="m"><b>${esc(f)}</b><span>möchte mit dir befreundet sein</span></div><button class="chip a" data-accept="${esc(f)}">Annehmen</button><button class="chip" data-decline="${esc(f)}" aria-label="Ablehnen">${ic("x",14)}</button></div>`).join("")}</div>` : "") +
   `<div class="sec"><h2>Freunde</h2><p>${FRIENDS?.length || 0}</p></div>
   <form id="af" class="search" style="margin-bottom:12px">${ic("plus",20)}<input id="afn" placeholder="Benutzername eingeben" autocomplete="off" autocapitalize="none" autocorrect="off"><button class="chip a">Anfrage senden</button></form>
   ${sent.length ? `<div class="chips" style="padding-top:0;flex-wrap:wrap;margin-bottom:10px"><span class="note" style="align-self:center">Wartet auf Antwort:</span>${sent.map(f => `<button class="chip" data-cancelreq="${esc(f)}">${esc(f)} ${ic("x",12)}</button>`).join("")}</div>` : ""}
   <div class="list">${(FRIENDS || []).map(f => { const l = FEED?.find(it => it.f == f), dm = CHATL?.find(c => c.dm && c.members.includes(f)); return `<button class="card li" data-dm="${esc(f)}">${av(f)}<div class="m"><b>${esc(f)}</b><span>${dm?.last ? esc(lastTxt(dm.last)) : l ? "Zuletzt geliebt: " + esc(l.m.t) + " · " + l.r + "★" : "Tippen zum Schreiben"}</span></div>${ic("send",18)}</button>`; }).join("")}</div>
   ${FRIENDS && !FRIENDS.length && !sent.length ? `<p class="note">Gib den Benutzernamen deines Freundes ein und schick eine Anfrage. Sobald er annimmt, seid ihr befreundet.</p>` : ""}
   <div class="sec"><h2>Gruppen</h2><button class="chip" data-newchat>${ic("plus",14)} Neue Gruppe</button></div>` +
   (CHATL == null ? `<p class="empty">Lädt …</p>` : CHATL.filter(c => !c.dm).length ? `<div class="list">${CHATL.filter(c => !c.dm).map(c => `<button class="card li" data-chat="${esc(c.id)}">${chatAv(c)}<div class="m"><b>${esc(chatName(c))}</b><span>${esc(lastTxt(c.last))}</span></div></button>`).join("")}</div>` : `<p class="empty">Noch keine Gruppen. Erstelle eine für euren nächsten Filmabend.</p>`) +
   `<p class="note" style="margin-top:10px">Dein Benutzername zum Weitergeben: <b>${esc(ACC.name)}</b></p>` + credit;
}

/* ---------- Detail ---------- */
async function loadDetail(id) {
  if (DET[id]) return;
  const k = kindOf(id), n = numOf(id);
  try {
    let d = await api(k + "/" + n, {append_to_response:"watch/providers,external_ids,videos", include_video_language:"de,en"});
    if (!d.overview) { const en = await api(k + "/" + n, {language:"en-US"}).catch(() => null); if (en?.overview) d = {...d, overview:en.overview, _en:true}; }
    DET[id] = d;
    const m = norm(d, k); m.s = d.overview; DETmeta(m); if (S.meta[id] || S.w[id] || S.wl[id]) remember(m);
    PV[id] = pvOf(d["watch/providers"]?.results?.DE);
    if (S.meta[id]) { S.meta[id].rn = d.runtime || 0; S.meta[id].er = d.episode_run_time?.[0] || 0; save(); }
    const imdb = d.external_ids?.imdb_id;
    if (imdb) fetch("/api/ratings?imdb=" + imdb).then(r => r.json()).then(x => { RAT[id] = x.ratings || []; if (sheetId == id) refreshSheet(); }).catch(() => {});
  } catch (e) { DET[id] = {_err:true}; }
  if (sheetId == id) refreshSheet();
}
function dFilm(id) {
  const m = meta(id) || {id, k:kindOf(id), t:"", y:"", g:[], p:"", b:"", v:0}, d = DET[id], r = S.r[id] || 0;
  const inL = S.lists.filter(l => l.items.includes(id));
  const len = d ? (m.k == "tv" ? (d.number_of_seasons ? d.number_of_seasons + (d.number_of_seasons == 1 ? " Staffel" : " Staffeln") : "") : d.runtime ? `${Math.floor(d.runtime / 60)} Std ${d.runtime % 60} Min` : "") : "";
  const gen = d?.genres ? d.genres.map(g => g.name) : m.g.map(g => GN[g]).filter(Boolean);
  const pv = d?.["watch/providers"]?.results?.DE;
  const prov = (arr, lab) => arr?.length ? `<div class="note" style="margin:6px 0 4px">${lab}</div><div class="prov">${arr.map(p => `<span${S.subs?.includes(PV_ALIAS[p.provider_id] || p.provider_id) ? ' class="mine"' : ""}><img src="${IMG}w92${esc(p.logo_path)}" alt="">${esc(p.provider_name)}${S.subs?.includes(p.provider_id) ? " · dein Abo" : ""}</span>`).join("")}</div>` : "";
  const vids = (d?.videos?.results || []).filter(v => v.site == "YouTube" && /Trailer|Teaser/.test(v.type) && /^[\w-]{6,20}$/.test(v.key));
  const tr = vids.find(v => v.iso_639_1 == "de") || vids[0];
  const rat = RAT[id] || [], rv = n => rat.find(x => x.Source == n)?.Value;
  const sc = [["TMDB", m.v || d?.vote_average ? (Math.round((d?.vote_average || m.v) * 10) / 10) : "–"], ["IMDb", rv("Internet Movie Database")?.split("/")[0]], ["Rotten Tomatoes", rv("Rotten Tomatoes")], ["Metacritic", rv("Metacritic")?.split("/")[0]]].filter(x => x[1]);
  const fr = (FEED || []).filter(x => x.id == id);
  return `<div class="dh"><div class="bg">${m.b ? `<img src="${IMG}w780${esc(m.b)}" alt="">` : art(m)}</div><button class="x" data-close aria-label="Schließen">${ic("x",20)}</button><div style="width:110px;flex:none;z-index:1">${poster(m)}</div><div class="tx"><h2>${esc(m.t || d?.title || d?.name || "")}</h2><div class="tag">${[m.y, kindName(m), len].filter(Boolean).map(esc).join(" · ")}</div><div class="tag">${esc(gen.join(", "))}</div></div></div>
  <div class="db">
  <div class="btns"><button class="btn${S.w[id] ? " on" : ""}" data-w="${id}">${ic(S.w[id] ? "check" : "eye", 18)} ${S.w[id] ? "Gesehen" : "Als gesehen abhaken"}</button><button class="btn g${S.wl[id] ? " on" : ""}" data-wl="${id}">${ic("book",18)} ${S.wl[id] ? "Gemerkt" : "Merken"}</button></div>
  <div><h3>Deine Bewertung</h3><div class="rate" role="group" aria-label="Bewertung">${[1,2,3,4,5].map(n => `<button data-rate="${id}" data-n="${n}" class="${r >= n ? "f" : r >= n - .5 ? "h" : ""}" aria-label="${n} Sterne">★</button>`).join("")}</div><div class="note">${r ? r + " von 5 · nochmal tippen für halbe Sterne" : "Tippe auf einen Stern"}</div>
   ${r ? `<textarea class="field rvx" id="rvx" data-id="${id}" rows="2" maxlength="600" placeholder="Kurze Kritik, z. B. „Starkes Ende, Mitte etwas lang“ (optional, sehen deine Freunde)">${esc(S.rv?.[id]?.x || "")}</textarea>` : ""}</div>
  ${tr ? `<div class="trailer" id="tr">${TRON == id ? `<iframe src="https://www.youtube-nocookie.com/embed/${tr.key}?autoplay=1&playsinline=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="Trailer"></iframe>` : `<button class="btn g" data-trailer="${id}">${ic("play",18)} Trailer ansehen${tr.iso_639_1 == "de" ? "" : " (Englisch)"}</button>`}</div>` : ""}
  ${m.k == "tv" && d?.seasons ? progressHtml(id, d) : ""}
  <div><h3>Worum geht's?</h3><p style="margin:0">${d ? esc(d.overview || "Für diesen Titel gibt es noch keine Inhaltsangabe.") : d === undefined ? "Lädt …" : ""}${d?._en ? ' <span class="note">(nur auf Englisch verfügbar)</span>' : ""}</p></div>
  <div><h3>Kritiken</h3><div class="scores" style="grid-template-columns:repeat(${Math.min(sc.length, 4)},minmax(0,1fr))">${sc.map(s => `<div><b>${esc(s[1])}</b><span>${s[0]}</span></div>`).join("")}</div></div>
  <div><h3>Hier kannst du ${m.k == "tv" ? "sie" : "ihn"} schauen</h3>${d ? (pv ? prov(pv.flatrate, "Im Abo") + prov(pv.free || pv.ads, "Kostenlos") + prov(pv.rent, "Leihen") + (pv.link ? `<p class="note"><a href="${esc(pv.link)}" target="_blank" rel="noopener" style="color:inherit">Alle Angebote ansehen</a></p>` : "") : `<p class="note">Gerade bei keinem Anbieter in Deutschland.</p>`) : `<p class="note">Lädt …</p>`}</div>
  ${fr.length ? `<div><h3>Freunde</h3>${fr.map(x => `<div class="li" style="align-items:flex-start">${av(x.f, 32)}<div class="m">${esc(x.f)} ${x.r ? stars(x.r) : ""} <span>${agoT(x.t)}</span>${x.x ? `<p class="rvq">„${esc(x.x)}“</p>` : ""}</div></div>`).join("")}</div>` : ""}
  <div><h3>In Listen</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${S.lists.map(l => `<button class="chip${inL.includes(l) ? " a" : ""}" data-tl="${l.id}" data-f="${id}">${inL.includes(l) ? "✓ " : "+ "}${esc(l.n)}</button>`).join("")}</div></div>
  <div><h3>An Freunde schicken</h3>${!ACC ? `<p class="note">Mit einem Konto kannst du Filme in eure Chats schicken. <button class="chip" data-auth>Konto erstellen</button></p>` : CHATL?.length ? `<div class="chips" style="padding-top:0;flex-wrap:wrap">${CHATL.map(c => `<button class="chip" data-share="${id}" data-c="${esc(c.id)}">${ic("send",14)} ${esc(chatName(c))}</button>`).join("")}</div>` : `<p class="note">Starte zuerst unter „Freunde“ einen Chat.</p>`}</div>
  </div>`;
}
function chatBody(c) {
  return `${groupWatched(c)}
  <div class="chat">${c.msgs.length ? "" : `<p class="empty">Schick den ersten Filmvorschlag: Tippe unten links auf die Filmklappe und such einen Titel aus.</p>`}${c.msgs.map((x, i) => {
    const me = x.f == ACC.name;
    if (!x.film) return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${esc(x.f)}</div>`}<div class="bub">${esc(x.x)}</div></div>`;
    const m = meta(x.film) || x.m || {id:x.film, k:kindOf(x.film), t:"…", y:"", g:[], p:""}, v = x.v || {}, my = v[ACC.name] || 0;
    const yes = Object.entries(v).filter(a => a[1] > 0).map(a => a[0]), no = Object.entries(v).filter(a => a[1] < 0).map(a => a[0]), st = me ? "color:#fff;opacity:.85" : "";
    return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${esc(x.f)} schlägt vor</div>`}<div class="bub"><button class="fc" data-open="${esc(m.id)}">${poster(m)}<div><b>${esc(m.t)}</b><div class="note" style="${st}">${esc([m.y, kindName(m)].filter(Boolean).join(" · "))}</div><div class="note" style="${st}">${esc((m.g || []).map(g => GN[g]).filter(Boolean).slice(0, 2).join(", "))}</div></div></button>
    <div class="vote"><button class="${my == 1 ? "on" : ""}" data-vote="${i}" data-v="1">${ic("up",16)} Dabei ${yes.length}</button><button class="no ${my == -1 ? "on" : ""}" data-vote="${i}" data-v="-1">${ic("down",16)} Lieber nicht ${no.length}</button></div>${yes.length ? `<div class="note" style="margin-top:6px;${st}">Dabei: ${yes.map(n => n == ACC.name ? "du" : esc(n)).join(", ")}</div>` : ""}${grateHtml(x, i, st)}</div></div>`;
  }).join("")}</div>`;
}
function dChat() {
  const c = CHAT;
  if (!c) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  return `<div class="chathead"><button data-close aria-label="Zurück" style="width:40px;height:40px;display:grid;place-items:center">${ic("back")}</button>${chatAv(c)}<div class="m" style="flex:1"><b>${esc(chatName(c))}</b><div class="note">${c.dm ? "Einzelchat" : c.members.map(m => m == ACC.name ? "Du" : esc(m)).join(", ")}</div></div>${c.dm ? `<button class="chip" data-prof="${esc(chatName(c))}">Profil</button>` : !c.owner || c.owner == ACC.name ? `<button class="chip" data-editgrp>Bearbeiten</button>` : ""}</div>
  <div id="chatbody">${chatBody(c)}</div>
  <div class="chfoot"><div id="chfind" class="chfind" hidden><div class="search">${ic("search",18)}<input id="chq" type="text" placeholder="Film oder Serie suchen und schicken" autocomplete="off" enterkeyhint="search"><button type="button" data-chfind aria-label="Schließen">${ic("x",18)}</button></div><div id="chres" class="list"></div></div>
  <form class="compose" id="cf"><button type="button" class="cfind" data-chfind aria-label="Film suchen und schicken">${ic("clap",22)}</button><input id="cm" placeholder="Nachricht schreiben …" autocomplete="off"><button class="btn" aria-label="Senden">${ic("send",18)}</button></form></div>`;
}
/* ---------- Im Chat direkt einen Film suchen und schicken ---------- */
let CHF = [], chT;
function chResHtml() {
  const q = $("chq")?.value.trim();
  if (!q) return `<p class="note" style="margin:6px 2px">Tippe einen Titel ein, dann auf den Treffer, um ihn in den Chat zu schicken.</p>`;
  if (!CHF.length) return `<p class="note" style="margin:6px 2px">Sucht …</p>`;
  return CHF.slice(0, 8).map(m => `<button class="li card" data-chsend="${esc(m.id)}"><div style="width:40px;flex:none">${poster(m)}</div><div class="m"><b>${esc(m.t)}</b><span>${esc([m.y, kindName(m)].filter(Boolean).join(" · "))}</span></div>${ic("send",18)}</button>`).join("");
}
function chSearch() {
  const q = $("chq").value.trim(); clearTimeout(chT);
  if (!q) { CHF = []; $("chres").innerHTML = chResHtml(); return; }
  chT = setTimeout(async () => {
    try {
      let r = list(await api("search/multi", {query:q, include_adult:"false"})).filter(m => m.p);
      if ($("chq")?.value.trim() != q) return;
      CHF = r; if (!r.length) { CHF = await fuzzyHits(q).catch(() => []); if (!CHF.length) { $("chres").innerHTML = `<p class="note" style="margin:6px 2px">Nichts gefunden.</p>`; return; } }
      CHF.forEach(DETmeta); $("chres").innerHTML = chResHtml();
    } catch (e) {}
  }, 250);
}
async function openChat(id) {
  CHAT = CHATL?.find(c => c.id == id && c.msgs) || null;
  open(dChat);
  const load = async first => { try { const {chat} = await srv("chat", {id}); const same = JSON.stringify(CHAT) == JSON.stringify(chat); CHAT = chat; if (sheetFn == dChat && !same) { const p = $("pane"), atEnd = first || p.scrollTop + p.clientHeight > p.scrollHeight - 80; refreshSheet(); if (atEnd) p.scrollTop = 1e6; } } catch (e) { toast(e.message); } };
  await load(true);
  clearInterval(pollT); pollT = setInterval(() => sheetFn == dChat ? load(false) : clearInterval(pollT), 5000);
}
const chatName = c => c.dm ? (c.members.find(m => m != ACC?.name) || "Chat") : c.n;
const chatAv = (c, size = 40) => c.dm ? av(chatName(c), size) : c.img && /^data:image\//.test(c.img) ? `<img class="av" src="${esc(c.img)}" alt="" style="width:${size}px;height:${size}px;object-fit:cover">` : av(c.n, size);
let NCIMG = "";
// Bild auswählen und klein rechnen (256 px, JPEG), damit es schnell lädt
function pickImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { const s = 256, cv = document.createElement("canvas"); cv.width = cv.height = s; const x = cv.getContext("2d"), k = Math.max(s / im.width, s / im.height), w = im.width * k, h = im.height * k; x.drawImage(im, (s - w) / 2, (s - h) / 2, w, h); URL.revokeObjectURL(url); res(cv.toDataURL("image/jpeg", .82)); };
    im.onerror = () => rej(new Error("Das Bild konnte nicht gelesen werden"));
    im.src = url;
  });
}
const imgPicker = (cur, name) => `<label class="imgpick">${cur ? `<img src="${esc(cur)}" alt="">` : `<span class="av" style="width:72px;height:72px;background:var(--card2);color:var(--mute)">${ic("plus",24)}</span>`}<span><b>${name || "Gruppenbild"}</b><span class="note">${cur ? "Tippen zum Ändern" : "Tippen, um ein Bild zu wählen"}</span></span><input type="file" id="${name == "Profilbild" ? "avimg" : "grpimg"}" accept="image/*" hidden></label>`;
function dNewChat() {
  return `<div class="db"><h2>Neue Gruppe</h2>${imgPicker(NCIMG)}
  <input class="field" id="ncn" placeholder="Gruppenname, z. B. Filmabend Freitag" autocomplete="off" value="${esc(NCNAME)}">
  <div><h3>Wer ist dabei?</h3>${FRIENDS?.length ? `<div class="chips" style="flex-wrap:wrap;padding-top:0">${FRIENDS.map(f => `<button class="chip${NCPICK.includes(f) ? " a" : ""}" data-pick="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : `<p class="note">Füge zuerst Freunde hinzu.</p>`}</div>
  <div class="btns"><button class="btn" data-mkchat>Gruppe erstellen</button><button class="btn g" data-close>Abbrechen</button></div></div>`;
}
let NCNAME = "", NCPICK = [];
function dEditGroup() {
  const c = CHAT, others = (FRIENDS || []).filter(f => !c.members.includes(f));
  return `<div class="db"><h2>Gruppe bearbeiten</h2>${imgPicker(NCIMG)}
  <input class="field" id="egn" value="${esc(NCNAME)}" placeholder="Gruppenname" autocomplete="off">
  ${others.length ? `<div><h3>Freunde dazuholen</h3><div class="chips" style="flex-wrap:wrap;padding-top:0">${others.map(f => `<button class="chip${NCPICK.includes(f) ? " a" : ""}" data-pick="${esc(f)}">${esc(f)}</button>`).join("")}</div></div>` : ""}
  <div class="btns"><button class="btn" data-savegrp>Speichern</button><button class="btn g" data-backchat>Abbrechen</button></div>
  <button class="chip" data-leave="${esc(c.id)}">Gruppe verlassen</button></div>`;
}
// Sterne zum Bewerten in der Gruppe
function grateHtml(x, i, st) {
  const gr = x.gr || {}, mine = gr[ACC.name] || 0, vals = Object.values(gr), avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 : 0;
  return `<div class="grate"><span class="note" style="${st}">${mine ? "Deine Bewertung:" : "Zusammen geschaut? Bewerte:"}</span><div class="rate sm">${[1,2,3,4,5].map(n => `<button data-grate="${i}" data-n="${n}" class="${mine >= n ? "f" : mine >= n - .5 ? "h" : ""}" aria-label="${n} Sterne">★</button>`).join("")}</div>
  ${vals.length ? `<div class="note" style="${st}">Gruppe Ø ${String(avg).replace(".", ",")} · ${Object.entries(gr).map(([n, r]) => (n == ACC.name ? "du" : esc(n)) + " " + String(r).replace(".", ",")).join(", ")}</div>` : ""}</div>`;
}
function groupWatched(c) {
  const w = c.msgs.filter(x => x.film && x.gr && Object.keys(x.gr).length);
  if (!w.length) return "";
  return `<div style="padding:10px 16px 0"><div class="note" style="margin-bottom:6px">Zusammen geschaut</div><div class="row">${w.map(x => { const m = meta(x.film) || x.m, v = Object.values(x.gr); return m ? tile(m, "Ø " + String(Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10).replace(".", ",") + " ★") : ""; }).join("")}</div></div>`;
}
function groupList(c) {
  const id = "grp_" + c.id;
  let l = S.lists.find(l => l.id == id);
  if (!l) { l = {id, n:"Mit „" + chatName(c) + "“ geschaut", pub:false, items:[]}; S.lists.push(l); }
  else l.n = "Mit „" + chatName(c) + "“ geschaut";
  return l;
}

const isFav = l => /liebling|favorit/i.test(l.n);
function dProfile() {
  const p = PROF;
  if (!p) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  return `<div style="display:flex;align-items:center;gap:12px;padding:16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:40px;height:40px;display:grid;place-items:center">${ic("back")}</button>${av(p.name, 48)}<div class="m" style="flex:1"><b style="font-size:20px">${esc(p.name)}</b><div class="note">${p.seen} Titel gesehen</div></div></div>
  <div class="db">
  ${p.lists.filter(isFav).map(l => `<div><h3>${esc(l.n)}</h3>${l.items.length ? `<div class="row">${l.items.map(m => tile(m)).join("")}</div>` : `<p class="note">Noch leer</p>`}</div>`).join("")}
  <div><h3>Am besten bewertet</h3>${p.top.length ? `<div class="row">${p.top.map(m => tile(m, stars(m.r))).join("")}</div>` : `<p class="note">Noch nichts bewertet.</p>`}</div>
  ${p.reviews?.length ? `<div><h3>Kritiken</h3><div class="list">${p.reviews.map(m => `<button class="card li" data-open="${esc(m.id)}" style="align-items:flex-start"><div style="width:44px;flex:none">${poster(m)}</div><div class="m"><b>${esc(m.t)}</b>${m.r ? stars(m.r) : ""}<p class="rvq">„${esc(m.x)}“</p></div></button>`).join("")}</div></div>` : ""}
  ${p.match != null ? `<div class="card" style="display:flex;gap:16px;align-items:center"><b class="big">${p.match}%</b><div><b>Geschmacks-Match</b><div class="note">${p.common >= 3 ? `Berechnet aus ${p.common} Titeln, die ihr beide bewertet habt.` : "Geschätzt aus euren Lieblingsgenres. Je mehr ihr bewertet, desto genauer."}</div></div></div>` : ""}
  ${p.forMe?.length ? `<div><h3>Tipps von ${esc(p.name)} für dich</h3><div class="row">${p.forMe.map(m => tile(m, stars(m.r))).join("")}</div></div>` : ""}
  ${p.both?.length ? `<div><h3>Wollt ihr beide sehen</h3><div class="row">${p.both.map(m => tile(m)).join("")}</div></div>` : ""}
  ${p.lists.filter(l => !isFav(l)).map(l => `<div><h3>${esc(l.n)}</h3>${l.items.length ? `<div class="row">${l.items.map(m => tile(m)).join("")}</div>` : `<p class="note">Leer</p>`}</div>`).join("")}
  ${p.name != ACC.name ? `<div><button class="chip" data-unfriend="${esc(p.name)}">Als Freund entfernen</button></div>` : ""}
  </div>`;
}
let authMode = "register", authErr = "", authBusy = false, PWSHOW = false;
function dAuth() {
  const reg = authMode == "register";
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:30px">${reg ? "Konto erstellen" : "Willkommen zurück"}</h2>
  <p class="note" style="margin:0">${reg ? "Damit sind deine Bewertungen und Listen auf jedem Gerät da, und du kannst Freunde hinzufügen." : "Melde dich mit deinem Benutzernamen an."}</p>
  ${NOSETUP ? `<p class="card note">Konten sind gleich startklar. Es fehlt noch der Speicher bei Vercel.</p>` : ""}
  <form id="authf" style="display:grid;gap:10px">
   <input class="field" id="au" placeholder="Benutzername" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required>
   <div class="pw"><input class="field" id="ap" type="${PWSHOW ? "text" : "password"}" placeholder="Passwort${reg ? " (mind. 8 Zeichen)" : ""}" autocomplete="${reg ? "new-password" : "current-password"}" autocapitalize="none" autocorrect="off" spellcheck="false" required><button type="button" data-pwshow aria-label="${PWSHOW ? "Passwort verbergen" : "Passwort anzeigen"}">${ic(PWSHOW ? "eyeoff" : "eye", 20)}</button></div>
   ${authErr ? `<p style="color:var(--acc);margin:0">${esc(authErr)}</p>` : ""}
   <button class="btn" ${authBusy ? "disabled" : ""}>${authBusy ? "Moment …" : reg ? "Konto erstellen" : "Anmelden"}</button>
  </form>
  <button class="chip" data-authmode>${reg ? "Ich habe schon ein Konto" : "Neues Konto erstellen"}</button>
  ${reg ? `<p class="note">Benutzername: 3 bis 20 Zeichen, Buchstaben, Zahlen, _ oder Punkt. Ihn sehen deine Freunde.</p>` : ""}
  </div>`;
}
const dAccount = () => `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <label class="li" style="cursor:pointer">${av(ACC.name, 64)}<input type="file" id="avimg" accept="image/*" hidden><div class="m"><b style="font-size:22px">${esc(ACC.name)}</b><span>${Object.keys(S.w).length} gesehen · ${Object.keys(S.r).length} bewertet · ${FRIENDS?.length || 0} Freunde</span><span class="note" style="color:var(--acc);display:block">Profilbild ${AVOFF.has(ACC.name) ? "hinzufügen" : "ändern"} (antippen)</span></div></label>
  ${AVOFF.has(ACC.name) ? "" : `<button class="btn g" data-avdel>Profilbild entfernen</button>`}
  ${pushRow()}
  <button class="btn g" data-prof="${esc(ACC.name)}">So sehen Freunde dein Profil</button>
  <button class="btn g" data-import>Filme importieren</button>
  <button class="btn g" data-subs>Meine Abos</button>
  ${STANDALONE ? "" : `<button class="btn g" data-home>Als App auf den Home-Bildschirm</button>`}
  <button class="btn g" data-logout>Abmelden</button></div>`;
function dList(lid) {
  const l = S.lists.find(l => l.id == lid);
  return `<div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:40px;height:40px;display:grid;place-items:center">${ic("back")}</button><b style="flex:1">Liste</b><button class="chip" data-dellist="${lid}">Löschen</button></div>
  <div class="db"><input class="field" id="ln" data-l="${lid}" value="${esc(l.n)}" aria-label="Name der Liste">
  <button class="li card" data-pub="${lid}"><div class="m"><b>Öffentlich</b><span>${l.pub ? "Freunde und andere können die Liste sehen" : "Nur du siehst diese Liste"}</span></div><span class="sw${l.pub ? " on" : ""}"></span></button>
  <div class="list">${l.items.length ? l.items.map(i => S.meta[i]).filter(Boolean).map(m => `<div class="li"><button class="li" data-open="${m.id}" style="flex:1">${poster(m)}<div class="m"><b>${esc(m.t)}</b><span>${S.r[m.id] ? stars(S.r[m.id]) : "Noch nicht bewertet"}</span></div></button><button class="chip" data-tl="${lid}" data-f="${m.id}" aria-label="Entfernen">${ic("x",14)}</button></div>`).join("") : `<p class="empty">Leer. Öffne einen Film und tippe bei „In Listen“ auf diese Liste.</p>`}</div></div>`;
}
const dNewList = () => `<div class="db"><h2>Neue Liste</h2><input class="field" id="nl" placeholder="z. B. Beste Filme 2026" autocomplete="off"><div class="btns"><button class="btn" data-mklist>Anlegen</button><button class="btn g" data-close>Abbrechen</button></div></div>`;

/* ---------- Abos ---------- */
const PV = {};      // Anbieter je Titel (DE): [{id, n}]
let PROVS = null;   // Liste der Streamingdienste in DE
// Varianten (mit Werbung, Amazon Channel) zählen wie das normale Abo
const PV_ALIAS = {1796:8, 2100:9, 613:9, 1825:1899, 582:531, 2578:2750, 2412:178, 421:304, 2660:30};
const pvOf = de => { const seen = new Set(); return [...(de?.flatrate || []), ...(de?.free || []), ...(de?.ads || [])].map(p => ({id:PV_ALIAS[p.provider_id] || p.provider_id, n:p.provider_name})).filter(p => !seen.has(p.id) && seen.add(p.id)); };
// Die verbreitetsten Dienste in Deutschland, ungefähr nach Nutzung sortiert (HBO Max auf Wunsch an Platz 2)
const subIds = () => [...S.subs, ...Object.keys(PV_ALIAS).filter(k => S.subs.includes(PV_ALIAS[k])).map(Number)];
const PV_ORDER = [8, 1899, 9, 337, 2750, 350, 30, 304, 531, 29, 178, 283, 219, 537, 188, 11, 234, 300, 28, 538];
async function subName(id) {
  if (!PV[id]) { try { PV[id] = pvOf((await api(kindOf(id) + "/" + numOf(id) + "/watch/providers")).results?.DE); } catch (e) { PV[id] = []; } }
  return PV[id].find(p => S.subs.includes(p.id))?.n || null;
}
async function loadProvs() {
  if (PROVS) return;
  try {
    const all = new Map();
    for (const k of ["movie", "tv"]) for (const p of (await api("watch/providers/" + k, {watch_region:"DE"})).results || []) all.set(p.provider_id, p);
    PROVS = PV_ORDER.map(id => all.get(id)).filter(Boolean);
  } catch (e) { PROVS = []; }
  refreshSheet();
}
const dSubs = () => `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Meine Abos</h2><p class="note" style="margin:0">Tippe an, welche Streamingdienste du hast. Vorschläge zeigen dann zuerst, was du ohne Aufpreis schauen kannst.</p>
  ${PROVS == null ? `<p class="empty">Lädt …</p>` : `<div class="subs">${PROVS.map(p => `<button class="sub${S.subs.includes(p.provider_id) ? " on" : ""}" data-sub="${p.provider_id}"><img src="${IMG}w92${esc(p.logo_path)}" alt="">${esc(p.provider_name)}</button>`).join("")}</div>`}
  <button class="li card" data-onlysubs><div class="m"><b>Meine Abos bevorzugen</b><span>${S.onlySubs ? "Vorschläge aus deinen Abos stehen vorne" : "Alle Anbieter gleich behandeln"}</span></div><span class="sw${S.onlySubs ? " on" : ""}"></span></button></div>`;

/* ---------- Serien-Fortschritt ---------- */
const fmtDate = s => { const [y, m, d] = String(s).split("-").map(Number); return y ? new Date(y, m - 1, d).toLocaleDateString("de-DE", {day:"numeric", month:"long", year:"numeric"}) : ""; };
function progressHtml(id, d) {
  const ss = d.seasons.filter(x => x.season_number > 0 && x.episode_count > 0), e = S.ep[id];
  const total = ss.reduce((a, x) => a + x.episode_count, 0), done = e ? e.n : 0;
  const nx = d.next_episode_to_air, cur = e ? ss.find(x => x.season_number == e.s) : null;
  return `<div><h3>Dein Fortschritt</h3><div class="card" style="display:grid;gap:10px">
   <div><b>${e ? (e.done ? "Alles gesehen" : e.e == 0 ? `Bereit für Staffel ${e.s}` : `Staffel ${e.s}, Folge ${e.e}`) : "Noch nicht angefangen"}</b><span class="note"> · ${done} von ${total} Folgen</span></div>
   <div class="bar"><i style="width:${total ? Math.min(100, done / total * 100) : 0}%"></i></div>
   <div class="btns"><button class="btn" data-ep="${id}" data-d="1">${ic("plus",18)} Folge gesehen</button>${e ? `<button class="btn g" data-ep="${id}" data-d="-1">Eine zurück</button>` : ""}${cur && !e.done ? `<button class="btn g" data-ep="${id}" data-d="season">Staffel fertig</button>` : ""}</div>
   ${nx ? `<p class="note" style="margin:0">Nächste neue Folge: Staffel ${nx.season_number}, Folge ${nx.episode_number} am ${esc(fmtDate(nx.air_date))}</p>` : d.status == "Ended" || d.status == "Canceled" ? `<p class="note" style="margin:0">Die Serie ist abgeschlossen.</p>` : `<p class="note" style="margin:0">Noch kein Termin für neue Folgen.</p>`}
  </div></div>`;
}
function stepEp(id, dir) {
  const d = DET[id]; if (!d?.seasons) return;
  const ss = d.seasons.filter(x => x.season_number > 0 && x.episode_count > 0); if (!ss.length) return;
  let e = S.ep[id] ? {...S.ep[id]} : {s:ss[0].season_number, e:0, n:0};
  const idx = () => ss.findIndex(x => x.season_number == e.s);
  if (dir == "season") { const c = ss[idx()]; e.n += c.episode_count - e.e; e.e = c.episode_count; dir = 0; }
  if (dir == 1) { const c = ss[idx()]; if (e.e < c.episode_count) e.e++; else if (ss[idx() + 1]) { e.s = ss[idx() + 1].season_number; e.e = 1; } else return; e.n++; }
  if (dir == -1 && e.e == 0) { const pi = idx() - 1; if (pi >= 0) { e.s = ss[pi].season_number; e.e = ss[pi].episode_count; } dir = 2; }
  if (dir == -1) { if (e.e > 1) e.e--; else if (idx() > 0) { e.s = ss[idx() - 1].season_number; e.e = ss[idx()].episode_count; } else { delete S.ep[id]; return upd(); } e.n = Math.max(0, e.n - 1); }
  const last = ss[ss.length - 1];
  e.done = e.s == last.season_number && e.e >= last.episode_count && !d.next_episode_to_air;
  if (dir == 0 && ss[idx() + 1]) { e.s = ss[idx() + 1].season_number; e.e = 0; }
  keep(id); S.ep[id] = e;
  if (e.n == 1 && !S.w[id]) toast("Viel Spaß mit der Serie!");
  if (e.done && !S.w[id]) { S.w[id] = Date.now(); toast("Serie komplett geschaut. Wie fandest du sie?"); }
  upd();
}

/* ---------- Was schauen wir heute? ---------- */
// Jede Auswahl: [Name, Film-Genre-IDs, Serien-Genre-IDs]
const MOODS = [["Lustig",[35],[35]],["Spannend",[53,80],[80,9648]],["Gefühlvoll",[18,10749],[18]],["Actionreich",[28,12],[10759]],["Gruselig",[27],[9648]],["Fantastisch",[878,14],[10765]],["Zum Nachdenken",[99,36],[99,18]],["Leicht & entspannt",[10751,16,35],[10751,16,35]]];
const GENRES = [["Action",[28],[10759]],["Abenteuer",[12],[10759]],["Animation",[16],[16]],["Komödie",[35],[35]],["Krimi",[80],[80]],["Doku",[99],[99]],["Drama",[18],[18]],["Familie",[10751],[10751]],["Fantasy",[14],[10765]],["Historie",[36],[10768]],["Horror",[27],[9648]],["Mystery",[9648],[9648]],["Liebe",[10749],[18]],["Science-Fiction",[878],[10765]],["Thriller",[53],[80,9648]],["Krieg",[10752],[10768]],["Western",[37],[37]],["Musik",[10402],[]],["Reality",[],[10764]]];
const TIMES = [["Wenig Zeit", 95, 35],["Normal", 125, 65],["Egal", 0, 0]];
let TN = {kinds:["movie"], moods:[], genres:[], time:2, likes:[], q:"", sugg:null, res:null, busy:false, note:""};
const tog = (arr, v) => arr.includes(v) ? arr.filter(x => x != v) : [...arr, v];
const tnIds = k => { const col = k == "movie" ? 1 : 2; return [...new Set([...TN.moods.map(i => MOODS[i][col]), ...TN.genres.map(i => GENRES[i][col])].flat())]; };
// Ähnlichkeit zu Titeln, die man hoch bewertet hat
async function likedSimilar() {
  const liked = Object.entries(S.r).filter(e => e[1] >= 4 && S.meta[e[0]]).sort((a, b) => b[1] - a[1] || (S.rt?.[b[0]] || 0) - (S.rt?.[a[0]] || 0)).slice(0, 5).map(e => e[0]);
  const map = new Map();
  await Promise.all(liked.map(id => api(kindOf(id) + "/" + numOf(id) + "/recommendations").then(d => list(d, kindOf(id)).forEach(m => { if (!map.has(m.id)) map.set(m.id, S.meta[id].t); })).catch(() => {})));
  return map;
}
async function rollTonight() {
  TN.busy = true; TN.res = null; TN.note = ""; refreshSheet();
  const kinds = TN.kinds.length ? TN.kinds : ["movie", "tv"], useSubs = S.subs?.length && S.onlySubs;
  const pool = new Map(), add = (m, extra = {}) => { if (!m.p || S.w[m.id] || !kinds.includes(m.k)) return; const o = pool.get(m.id) || {m, like:null, sub:false}; Object.assign(o, extra); pool.set(m.id, o); };
  try {
    const jobs = [];
    // 1) „Ähnlich wie …“: Empfehlungen und ähnliche Titel zu den eingegebenen Titeln
    for (const l of TN.likes) for (const sub of ["recommendations", "similar"])
      jobs.push(api(kindOf(l.id) + "/" + numOf(l.id) + "/" + sub).then(d => list(d, kindOf(l.id)).forEach(m => add(m, {like:l.t}))).catch(() => {}));
    // 2) Stimmung/Genre/Zeit über die Suche nach Kriterien
    if (TN.moods.length || TN.genres.length || !TN.likes.length) for (const k of kinds) {
      const ids = tnIds(k), t = TIMES[TN.time][k == "movie" ? 1 : 2];
      const base = {sort_by:"popularity.desc", "vote_average.gte":6.6, "vote_count.gte":k == "movie" ? 300 : 120, watch_region:"DE"};
      if (ids.length) base.with_genres = ids.join("|");
      if (t) base["with_runtime.lte"] = t;
      const variants = useSubs ? [{...base, with_watch_providers:subIds().join("|"), with_watch_monetization_types:"flatrate|free|ads"}, base] : [base];
      variants.forEach((v, vi) => [1, 2].forEach(page => jobs.push(api("discover/" + k, {...v, page}).then(d => list(d, k).forEach(m => add(m, vi == 0 && useSubs ? {sub:true} : {}))).catch(() => {}))));
    }
    await Promise.all(jobs);
    // Nach eigenem Geschmack ordnen
    const g = taste(), sim = await likedSimilar(), fav = new Set((FEED || []).filter(x => x.r >= 4).map(x => x.id));
    const likedG = new Set(TN.likes.flatMap(l => l.g || []));
    let r = [...pool.values()].map(o => {
      const m = o.m, want = tnIds(m.k), hits = want.filter(x => m.g.includes(x)).length;
      const gs = m.g.reduce((a, x) => a + (g[x] || 0), 0), top = m.g.filter(x => (g[x] || 0) > 0 && GN[x]).sort((a, b) => g[b] - g[a])[0];
      const why = o.like ? "Ähnlich wie " + o.like : sim.has(m.id) ? "Ähnlich wie " + sim.get(m.id) + ", das du mochtest" : fav.has(m.id) ? "Deine Freunde lieben ihn" : top ? "Passt zu deiner Vorliebe für " + GN[top] : "Sehr gut bewertet: ★ " + m.v;
      const score = gs * 1.2 + (o.like ? 4 : 0) + (sim.has(m.id) ? 2.5 : 0) + (fav.has(m.id) ? 1.5 : 0) + hits * 1.5 - (want.length && !hits ? 3 : 0)
        + m.g.filter(x => likedG.has(x)).length * .5 + (o.sub ? 1.5 : 0) + m.v * .8 + Math.random() * 1.2;
      return {m, score, why, sub:o.sub};
    }).sort((a, b) => b.score - a.score).slice(0, 10);
    if (useSubs) {
      await Promise.all(r.map(async x => { x.on = await subName(x.m.id); }));
      const inSub = r.filter(x => x.on);
      if (inSub.length >= 3) r = inSub; else if (r.length) TN.note = "In deinen Abos gab es nicht genug Passendes, daher auch andere Anbieter.";
    }
    r = r.slice(0, 7);
    for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
    TN.res = r.slice(0, 3).sort((a, b) => b.score - a.score).map(x => Object.assign(x.m, {why:x.why, on:x.on || null}));
    TN.res.forEach(DETmeta);
  } catch (e) { TN.res = []; TN.note = "Gerade konnte nichts geladen werden."; }
  TN.busy = false; refreshSheet();
}
let tnT;
function tnSearch(v) {
  TN.q = v; clearTimeout(tnT);
  if (v.trim().length < 2) { TN.sugg = null; return drawSugg(); }
  tnT = setTimeout(() => api("search/multi", {query:v.trim(), include_adult:"false"}).then(d => { if (TN.q != v) return; TN.sugg = list(d).filter(m => m.p).slice(0, 5); drawSugg(); }).catch(() => {}), 300);
}
const suggHtml = () => TN.sugg ? (TN.sugg.length ? TN.sugg.map(m => `<button class="li sg" data-tnlike="${m.id}"><div style="width:36px;flex:none">${poster(m)}</div><div class="m"><b>${esc(m.t)}</b><span>${esc([m.y, kindName(m)].filter(Boolean).join(" · "))}</span></div>${ic("plus",18)}</button>`).join("") : `<p class="note">Nichts gefunden.</p>`) : "";
const drawSugg = () => { const e = $("tnsugg"); if (e) e.innerHTML = suggHtml(); };
function dTonight() {
  const chip = (attr, v, on, txt) => `<button class="chip${on ? " a" : ""}" ${attr}="${v}">${on ? "✓ " : ""}${txt}</button>`;
  const ready = TN.moods.length || TN.genres.length || TN.likes.length;
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Was schauen wir heute?</h2><p class="note" style="margin:0">Überall kannst du mehreres antippen.</p>
  <div><h3>Film oder Serie?</h3><div class="chips" style="padding-top:0">${chip("data-tk", "movie", TN.kinds.includes("movie"), "Film")}${chip("data-tk", "tv", TN.kinds.includes("tv"), "Serie")}</div></div>
  <div><h3>Ähnlich wie …</h3>
   ${TN.likes.length ? `<div class="chips" style="padding-top:0;flex-wrap:wrap">${TN.likes.map(l => `<button class="chip a" data-tnunlike="${l.id}">${esc(l.t)} ${ic("x",14)}</button>`).join("")}</div>` : ""}
   <label class="search" style="margin-top:6px">${ic("search",20)}<input id="tnq" type="search" placeholder="Film oder Serie eintippen" value="${esc(TN.q)}" autocomplete="off" enterkeyhint="search"></label>
   <div id="tnsugg" class="list" style="margin-top:6px">${suggHtml()}</div></div>
  <div><h3>Worauf habt ihr Lust?</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${MOODS.map((m, i) => chip("data-tm", i, TN.moods.includes(i), m[0])).join("")}</div></div>
  <div><h3>Genres</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${GENRES.map((g, i) => chip("data-tg", i, TN.genres.includes(i), g[0])).join("")}</div></div>
  <div><h3>Wie viel Zeit?</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${TIMES.map((t, i) => chip("data-tt", i, TN.time == i, t[0])).join("")}</div><p class="note" style="margin:4px 0 0">Wenig Zeit: Filme bis 1,5 Std, Serien mit ca. 30-Minuten-Folgen.</p></div>
  <button class="btn" data-roll ${ready ? "" : "style=\"opacity:.5\""}>${ic("dice",18)} ${TN.res ? "Neu würfeln" : "Zeig mir 3 Titel"}</button>
  ${TN.busy ? `<p class="empty">Sucht passende Titel …</p>` : ""}
  ${TN.note ? `<p class="note" style="margin:0">${esc(TN.note)}</p>` : ""}
  ${TN.res ? (TN.res.length ? `<div class="list">${TN.res.map(m => `<button class="card li" data-open="${m.id}"><div style="width:72px;flex:none">${poster(m)}</div><div class="m"><b>${esc(m.t)}</b><span>${esc([m.y, kindName(m), m.g.map(g => GN[g]).filter(Boolean).slice(0, 2).join(", "), m.v ? "★ " + m.v : ""].filter(Boolean).join(" · "))}</span>${m.on ? `<span class="note" style="color:var(--acc2)">In deinem Abo: ${esc(m.on)}</span>` : ""}${m.why ? `<span class="note"><b>${esc(m.why)}</b></span>` : ""}<span class="note">${esc((m.s || "").slice(0, 120))}${(m.s || "").length > 120 ? " …" : ""}</span></div></button>`).join("")}</div>
   ${ACC && CHATL?.length ? `<div><h3>Gruppe abstimmen lassen</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${CHATL.map(c => `<button class="chip" data-tnshare="${esc(c.id)}">${ic("send",14)} ${esc(chatName(c))}</button>`).join("")}</div></div>` : ""}` : `<p class="empty">Nichts Passendes gefunden. Probier eine andere Auswahl.</p>`) : ""}
  </div>`;
}


/* ---------- Import ---------- */
let IMP = {tab:"notes", text:"", busy:"", err:"", items:null, done:0, info:false};
function csvRows(t, d = ",") {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch == '"' && t[i + 1] == '"') { f += '"'; i++; } else if (ch == '"') q = false; else f += ch; }
    else if (ch == '"') q = true; else if (ch == d) { row.push(f); f = ""; } else if (ch == "\n" || ch == "\r") { if (ch == "\r" && t[i + 1] == "\n") i++; row.push(f); rows.push(row); row = []; f = ""; } else f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const tableFrom = rows => { const h = rows[0] || []; return rows.slice(1).filter(r => r.length > 1).map(r => Object.fromEntries(h.map((k, i) => [k.trim(), r[i] ?? ""]))); };
async function loadScript(src) { if ([...document.scripts].some(s => s.src == src)) return; await new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Konnte die ZIP-Datei nicht öffnen")); document.head.appendChild(s); }); }
// Spalten in fremden Exporten erkennen (Letterboxd, IMDb, Trakt, TV Time, Serializd, eigene Tabellen …)
const IMPCOLS = {
  title:["name","title","titel","original title","film","movie","show","serie","series","movie name","show name"],
  year:["year","jahr","release year","erscheinungsjahr","released"],
  rating:["rating","your rating","my rating","bewertung","meine bewertung","score","stars","sterne","rating10"],
  type:["title type","type","typ","media type","kind"],
  imdb:["const","imdb id","imdb_id","imdbid","tconst"],
};
const icol = (row, k) => { const hit = Object.keys(row).find(h => IMPCOLS[k].includes(h.trim().toLowerCase())); return hit ? String(row[hit]).trim() : ""; };
async function aiRead(text) {
  if (!ACC) throw new Error("Dieses Format kann ich nur mit Konto lesen (dann hilft die KI). Erstelle oben rechts ein Konto und versuch es nochmal.");
  const r = await fetch("/api/import", {method:"POST", headers:{"Content-Type":"application/json", Authorization:"Bearer " + ACC.token}, body:JSON.stringify({text:text.slice(0, 30000)})});
  const j = await r.json().catch(() => ({error:"Keine Verbindung"}));
  if (!r.ok) throw new Error(j.error || "Fehler");
  return j.items.map(x => ({...x, lists:x.list ? [x.list] : []}));
}
async function readFiles(files) {
  IMP.busy = "Datei wird gelesen …"; IMP.err = ""; IMP.items = null; refreshSheet();
  try {
    const texts = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) {
        await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js");
        const z = await window.JSZip.loadAsync(f);
        for (const [path, entry] of Object.entries(z.files)) if (!entry.dir && /\.(csv|json|txt)$/i.test(path)) texts.push([path, await entry.async("string")]);
      } else texts.push([f.name, await f.text()]);
    }
    const by = new Map(), key = (n, y) => n.toLowerCase() + "|" + (y || ""), rest = [];
    const put = (n, y, patch) => { if (!n) return; y = parseInt(y) || null; const k = key(n, y), o = by.get(k) || {title:n, year:y, type:null, rating:null, lists:[], status:"watched"}; Object.assign(o, patch); by.set(k, o); };
    for (const [path, t0] of texts) {
      const t = t0.replace(/^\uFEFF/, ""), name = path.split("/").pop().toLowerCase(), wl = /watchlist|merkliste|to.?watch/.test(name);
      if (/(^|\/)lists\//i.test(path)) { // Letterboxd-Listen
        const rows = csvRows(t), at = rows.findIndex(r => r[0] == "Position"), head = tableFrom(rows.slice(1, 3))[0] || {};
        const ln = (head.Name || name.replace(/\.csv$/, "")).slice(0, 60);
        if (at >= 0) { for (const r of tableFrom(rows.slice(at))) { const o = by.get(key(r.Name, parseInt(r.Year) || null)); put(r.Name, r.Year, {lists:[...(o?.lists || []), ln]}); } continue; }
      }
      if (!/\.csv$/i.test(name)) { if (/\.(json|txt)$/i.test(name) && t.trim()) rest.push(t); continue; }
      const sep = (t.split("\n")[0].match(/;/g) || []).length > (t.split("\n")[0].match(/,/g) || []).length;
      const rows = tableFrom(csvRows(t, sep ? ";" : ","));
      if (!rows.length || !icol(rows[0], "title") && !icol(rows[0], "imdb")) { if (t.trim()) rest.push(t); continue; }
      const nums = rows.map(r => parseFloat(icol(r, "rating").replace(",", "."))).filter(n => n > 0), max = Math.max(0, ...nums);
      const scale = max > 10 ? 20 : max > 5 ? 2 : 1; // 100er-, 10er- oder 5er-Skala
      for (const r of rows) {
        const tt = icol(r, "type").toLowerCase(), imdb = (icol(r, "imdb").match(/tt\d+/) || [])[0];
        const rv = parseFloat(icol(r, "rating").replace(",", ".")), rating = rv > 0 ? Math.min(5, Math.max(0.5, Math.round(rv / scale * 2) / 2)) : null;
        const n = icol(r, "title"), o = by.get(key(n, parseInt(icol(r, "year")) || null));
        if (wl && o) continue;
        put(n, icol(r, "year"), {...(imdb ? {imdb} : {}), ...(/tv|serie|show|episode/.test(tt) ? {type:"tv"} : /movie|film/.test(tt) ? {type:"movie"} : {}), ...(rating ? {rating} : {}), status:wl ? "watchlist" : "watched"});
      }
    }
    let items = [...by.values()];
    if (!items.length && rest.length) { IMP.busy = "Unbekanntes Format, die KI liest die Datei … (bis zu 1–2 Minuten)"; refreshSheet(); items = await aiRead(rest.join("\n\n")); }
    if (!items.length) throw new Error("In der Datei wurden keine Filme oder Serien gefunden. Tipp: Bei Letterboxd die ZIP-Datei nehmen, bei IMDb die CSV-Datei.");
    await resolveImport(items);
  } catch (e) { IMP.busy = ""; IMP.err = e.message; refreshSheet(); }
}
async function readNotes() {
  const text = ($("impt")?.value || IMP.text).trim(); IMP.text = text;
  if (!ACC) { IMP.err = "Zum Einlesen der Notizen brauchst du ein Konto."; return refreshSheet(); }
  if (text.length < 3) { IMP.err = "Füge zuerst deine Notizen ein."; return refreshSheet(); }
  IMP.busy = "Die KI liest deine Notizen … (bei langen Listen bis zu 1–2 Minuten)"; IMP.err = ""; IMP.items = null; refreshSheet();
  try {
    const items = await aiRead(text);
    if (!items.length) throw new Error("In den Notizen wurden keine Filme oder Serien erkannt.");
    await resolveImport(items);
  } catch (e) { IMP.busy = ""; IMP.err = e.message; refreshSheet(); }
}
// Titel bei TMDB suchen (mehrere gleichzeitig)
async function resolveImport(items) {
  IMP.items = items.map(x => ({...x, m:undefined, on:true})); IMP.done = 0;
  const one = async x => {
    if (x.imdb) { try { const f = await api("find/" + x.imdb, {external_source:"imdb_id"}); x.m = list({results:f.movie_results}, "movie")[0] || list({results:f.tv_results}, "tv")[0]; } catch (e) {} }
    const tries = [];
    if (!x.m && x.type != "tv") tries.push(["search/movie", x.year ? {query:x.title, primary_release_year:x.year} : {query:x.title}, "movie"]);
    if (!x.m && x.type != "movie") tries.push(["search/tv", x.year ? {query:x.title, first_air_date_year:x.year} : {query:x.title}, "tv"]);
    if (!x.m && x.year) tries.push(["search/multi", {query:x.title}, null]);
    for (const [p, q, k] of tries) { try { const hit = list(await api(p, {...q, include_adult:"false"}), k)[0]; if (hit) { x.m = hit; break; } } catch (e) {} }
    if (!x.m) { try { const f = await fuzzyHits(x.title); if (f[0]) x.m = f[0]; } catch (e) {} }
    if (!x.m) { x.m = null; x.on = false; }
    IMP.done++; if (IMP.done % 5 == 0 || IMP.done == items.length) { IMP.busy = `Titel werden gesucht … ${IMP.done} von ${items.length}`; refreshSheet(); }
  };
  const queue = IMP.items.slice(), workers = Array.from({length:6}, async () => { while (queue.length) await one(queue.shift()); });
  await Promise.all(workers);
  // Doppelte Titel zusammenführen: Bewertung schlägt Merkliste, spätere Bewertung zählt, Listen werden vereint
  const by = new Map(), out = [];
  for (const x of IMP.items) {
    if (!x.m) { out.push(x); continue; }
    const o = by.get(x.m.id);
    if (!o) { by.set(x.m.id, x); out.push(x); continue; }
    if (x.rating) o.rating = x.rating;
    if (x.status == "watched") o.status = "watched";
    o.lists = [...new Set([...(o.lists || []), ...(x.lists || [])])];
  }
  IMP.items = out;
  IMP.busy = ""; refreshSheet();
}
function applyImport() {
  const now = Date.now(); let n = 0;
  for (const x of IMP.items.filter(x => x.on && x.m)) {
    const id = x.m.id; remember(x.m); n++;
    if (x.status == "watchlist" && !S.w[id]) S.wl[id] = S.wl[id] || now;
    else { S.w[id] = S.w[id] || now; delete S.wl[id]; }
    if (x.rating) { S.r[id] = x.rating; (S.rt = S.rt || {})[id] = S.rt[id] || now; }
    for (const ln of x.lists || []) {
      let l = S.lists.find(l => l.n.toLowerCase() == ln.toLowerCase());
      if (!l) { l = {id:"l" + now + Math.random().toString(36).slice(2, 6), n:ln, pub:false, items:[]}; S.lists.push(l); }
      if (!l.items.includes(id)) l.items.push(id);
    }
  }
  H.recsDirty = true; save(); IMP = {tab:IMP.tab, text:"", busy:"", err:"", items:null, done:0, info:false};
  close(); toast(n + " Titel eingetragen"); tab = "lists"; render();
}
function impInfo() {
  return `<div class="card infobox">
  <p><b>Was passiert beim Import?</b> Shemflix liest deine Filme und Serien ein, sucht jeden Titel in der Filmdatenbank und zeigt dir eine Vorschau. Erst wenn du auf „Titel eintragen“ tippst, wird etwas gespeichert. Bewertungen landen bei deinen Bewertungen, gesehene Titel bei „Gesehen“, offene bei der Merkliste und benannte Listen werden zu deinen Listen.</p>
  <p><b>1. Aus Notizen</b><br>Für alles, was du dir selbst aufgeschrieben hast, z. B. in der Notizen-App von iPhone oder iPad. Notiz öffnen, lange tippen → „Alles auswählen“ → „Kopieren“, dann hier einfügen. Die Schreibweise ist egal: „Inception 9/10“, „Dune ★★★★½“, „Barbie – mega“. Überschriften wie „Lieblingsfilme“ werden zu Listen, „Will ich sehen“ kommt auf die Merkliste. Das Lesen übernimmt eine KI, dafür brauchst du ein Konto. Der Text wird nur zum Auslesen verwendet und nicht gespeichert.</p>
  <p><b>2. Aus Datei (andere Apps und Seiten)</b><br>Wenn du schon eine andere Film-App benutzt hast, kannst du dort deine Daten exportieren und die Datei hier hochladen. Beispiele:</p>
  <ul>
   <li><b>Letterboxd:</b> letterboxd.com → Settings → Data → „Export your data“. Die ZIP-Datei direkt hier auswählen.</li>
   <li><b>IMDb:</b> „Your Ratings“ oder „Watchlist“ öffnen → Export. Du bekommst eine CSV-Datei.</li>
   <li><b>Trakt, TV Time, Serializd und andere:</b> in den Einstellungen nach „Export“ oder „Daten herunterladen“ suchen.</li>
   <li><b>Eigene Tabelle:</b> z. B. aus Numbers oder Excel als CSV gespeichert, mit Spalten wie „Titel“, „Jahr“, „Bewertung“.</li>
  </ul>
  <p>Bewertungen werden automatisch umgerechnet, egal ob 5 Sterne, 10 Punkte oder 100 Prozent. Kennt Shemflix ein Format nicht, liest die KI die Datei (mit Konto).</p>
  <p><b>Gut zu wissen:</b> Du kannst mehrmals importieren, doppelte Titel entstehen nicht. Tippe in der Vorschau falsch erkannte Titel an, um sie auszulassen.</p>
  </div>`;
}
function dImport() {
  const it = IMP.items, ok = it?.filter(x => x.m).length || 0, sel = it?.filter(x => x.on && x.m).length || 0;
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Filme importieren</h2>
  ${!it ? `<button class="infob${IMP.info ? " a" : ""}" data-impinfo>${ic("info",18)} So funktioniert der Import</button>
  ${IMP.info ? impInfo() : ""}
  <div class="chips" style="padding-top:0">${[["notes","Aus Notizen"],["lb","Aus Datei (andere Apps & Seiten)"]].map(t => `<button class="chip${IMP.tab == t[0] ? " a" : ""}" data-imptab="${t[0]}">${t[1]}</button>`).join("")}</div>
  ${IMP.tab == "notes" ? `<p class="note" style="margin:0">Öffne deine Notizen-App, markiere alles (lange tippen → „Alles auswählen“), kopiere es und füge es hier ein. Egal wie du es geschrieben hast, z. B. „Inception 9/10“, „Dune ★★★★½“ oder Überschriften wie „Lieblingsfilme“ und „Will ich sehen“. Die KI erkennt Titel, Bewertungen und Listen.</p>
   <textarea class="field" id="impt" rows="9" placeholder="Hier deine Notizen einfügen …">${esc(IMP.text)}</textarea>
   <button class="btn" data-readnotes ${IMP.busy ? "disabled" : ""}>${ic("upload",18)} Notizen einlesen</button>` :
   `<p class="note" style="margin:0">Fast jede Film-Seite oder -App kann deine Daten als Datei herausgeben (meist unter Einstellungen → „Daten exportieren“ oder „Export“). Diese Datei wählst du hier aus, z. B. von Letterboxd, IMDb, Trakt, TV Time oder Serializd. Auch eigene Tabellen (CSV) gehen. Genaueres steht oben unter „So funktioniert der Import“.</p>
   <label class="btn" style="justify-content:center">${ic("upload",18)} Datei wählen (ZIP, CSV, JSON, TXT)<input type="file" id="lbfile" accept=".zip,.csv,.json,.txt,text/csv,application/json,text/plain,application/zip" multiple hidden></label>`}` : ""}
  ${IMP.busy ? `<p class="card">${esc(IMP.busy)}</p>` : ""}
  ${IMP.err ? `<p style="color:var(--acc);margin:0">${esc(IMP.err)}</p>` : ""}
  ${it && !IMP.busy ? `<p style="margin:0"><b>${ok} von ${it.length} Titeln gefunden.</b> <span class="note">Prüf kurz die Liste. Tippe einen Eintrag an, um ihn abzuwählen.</span></p>
   <div class="list imp">${it.map((x, i) => x.m ? `<button class="li card${x.on ? "" : " off"}" data-impx="${i}"><div style="width:40px;flex:none">${poster(x.m)}</div><div class="m"><b>${esc(x.m.t)}</b><span>${esc([x.m.y, kindName(x.m)].filter(Boolean).join(" · "))}${x.m.t.toLowerCase() != x.title.toLowerCase() ? ` · aus „${esc(x.title)}“` : ""}</span><span>${x.status == "watchlist" ? "Merkliste" : x.rating ? stars(x.rating) : "Gesehen"}${x.lists?.length ? " · " + esc(x.lists.join(", ")) : ""}</span></div>${x.on ? ic("check",20) : ""}</button>` : `<div class="li card off"><div class="m"><b>${esc(x.title)}</b><span>Nicht gefunden</span></div></div>`).join("")}</div>
   <div class="btns" style="position:sticky;bottom:0;background:var(--bg);padding:8px 0"><button class="btn" data-impapply ${sel ? "" : "disabled"}>${sel} Titel eintragen</button><button class="btn g" data-impreset>Neu anfangen</button></div>` : ""}
  ${!ACC && !it ? `<p class="note">Tipp: Mit einem Konto sind deine Daten danach auf jedem Gerät da. <button class="chip" data-auth>Konto erstellen</button></p>` : ""}
  </div>`;
}

/* ---------- Jahresrückblick ---------- */
function dYear() {
  const yr = new Date().getFullYear(), start = new Date(yr, 0, 1).getTime();
  const ids = Object.keys(S.w).filter(id => S.w[id] >= start && S.meta[id]);
  const films = ids.filter(id => S.meta[id].k != "tv"), series = ids.filter(id => S.meta[id].k == "tv");
  const epIds = Object.keys(S.ep || {}).filter(id => S.meta[id]);
  const mins = films.reduce((a, id) => a + (S.meta[id].rn || 110), 0) + epIds.reduce((a, id) => a + S.ep[id].n * (S.meta[id].er || 45), 0);
  const gc = {}; for (const id of ids) for (const g of S.meta[id].g || []) gc[g] = (gc[g] || 0) + 1;
  const gs = Object.entries(gc).filter(e => GN[e[0]]).sort((a, b) => b[1] - a[1]).slice(0, 5), gmax = gs[0]?.[1] || 1;
  const top = ids.filter(id => S.r[id]).sort((a, b) => S.r[b] - S.r[a]).slice(0, 10);
  const months = Array.from({length:12}, (_, i) => ids.filter(id => new Date(S.w[id]).getMonth() == i).length), mmax = Math.max(1, ...months);
  const MN = ["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"];
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:32px">Dein Jahr ${yr}</h2>
  ${ids.length || epIds.length ? `<div class="scores"><div><b>${films.length}</b><span>Filme</span></div><div><b>${series.length + epIds.filter(id => !series.includes(id)).length}</b><span>Serien</span></div><div><b>${Math.round(mins / 60)}</b><span>Stunden</span></div></div>
  ${gs.length ? `<div><h3>Deine Lieblingsgenres</h3>${gs.map(([g, n]) => `<div class="hb"><span>${esc(GN[g])}</span><i style="width:${n / gmax * 100}%"></i><b>${n}</b></div>`).join("")}</div>` : ""}
  ${top.length ? `<div><h3>Deine Highlights</h3><div class="row">${top.map(id => tile(S.meta[id], stars(S.r[id]))).join("")}</div></div>` : ""}
  <div><h3>Pro Monat</h3><div class="months">${months.map((n, i) => `<div><i style="height:${n / mmax * 100}%"></i><span>${MN[i]}</span></div>`).join("")}</div></div>
  <p class="note">Stunden sind geschätzt: Filmlänge laut TMDB, bei Serien die gesehenen Folgen.</p>` : `<p class="empty">Hake Filme und Serien als gesehen ab, dann entsteht hier dein Rückblick.</p>`}
  </div>`;
}

/* ---------- KI-Tipps ---------- */
let AIR = {busy:false, data:null, err:""};
async function loadAI(fresh, cachedOnly) {
  if (!ACC) return;
  if (!cachedOnly) { AIR.busy = true; AIR.err = ""; render(); }
  try {
    const r = await fetch("/api/ai", {method:"POST", headers:{"Content-Type":"application/json", Authorization:"Bearer " + ACC.token}, body:JSON.stringify({fresh, cachedOnly})});
    const j = await r.json().catch(() => ({error:"Keine Verbindung"}));
    if (!r.ok) throw new Error(j.error || "Fehler");
    if (j.items) { AIR.data = j; j.items.forEach(x => DETmeta(x.m)); }
  } catch (e) { if (!cachedOnly) AIR.err = e.message; }
  AIR.busy = false; render();
}
function aiSection() {
  if (!ACC) return "";
  const d = AIR.data;
  return `<div class="sec"><h2>Tipps für dich</h2>${d?.items?.length ? `<button class="chip" data-ai="fresh">Neue Tipps</button>` : ""}</div>` +
   (AIR.busy ? `<div class="card"><b>Die KI schaut sich deinen Geschmack an …</b><p class="note" style="margin:4px 0 0">Das dauert etwa 20 bis 40 Sekunden.</p></div>${skel(4)}`
   : d?.items?.length ? `${d.intro ? `<p class="aiintro">${esc(d.intro)}</p>` : ""}<div class="row">${d.items.map(x => `<button class="tile wide" data-open="${esc(x.m.id)}">${poster(x.m)}<div class="t">${esc(x.m.t)}</div><div class="why">${esc(x.why)}</div></button>`).join("")}</div>`
   : `<div class="card" style="display:grid;gap:10px"><span class="note">Eine KI schaut sich an, was du gesehen und bewertet hast, und schlägt dir passende Filme und Serien mit persönlicher Begründung vor.${Object.keys(S.r).length < 3 ? " Tipp: Bewerte vorher ein paar Titel." : ""}</span>${AIR.err ? `<span style="color:var(--acc)">${esc(AIR.err)}</span>` : ""}<div><button class="btn" data-ai="go">Tipps holen</button></div></div>`);
}

/* ---------- Rendern ---------- */
const TABS = [["start","Entdecken","home"],["search","Suche","search"],["lists","Meine","list"],["friends","Freunde","chat"]];
const PAGES = {start:pStart, search:pSearch, lists:pLists, friends:pFriends};
function render() {
  const y = scrollY, f = document.activeElement?.id == "q", keep = tab == "search" ? $("q") : null;
  $("app").innerHTML = PAGES[tab]();
  if (keep && $("q") && $("q") != keep) { $("q").replaceWith(keep); if (f) keep.focus({preventScroll:true}); }
  $("tabs").innerHTML = TABS.map(t => `<button class="${t[0] == tab ? "a" : ""}" data-tab="${t[0]}">${ic(t[2])}${t[1]}${t[0] == "friends" && REQ.incoming?.length ? `<i class="badge">${REQ.incoming.length}</i>` : ""}</button>`).join("");
  if (f && $("q") && document.activeElement != $("q")) { const e = $("q"); e.focus({preventScroll:true}); e.setSelectionRange(e.value.length, e.value.length); }
  scrollTo(0, y);
}
const refreshSheet = () => { if (sheetFn == dChat && CHAT && $("chatbody")) { $("chatbody").innerHTML = chatBody(CHAT); return; } if (sheetFn) { const t = $("pane").scrollTop; $("pane").innerHTML = sheetFn(); $("pane").scrollTop = t; } };
function open(fn, id) { clearTimeout(closeT); $("sheet").classList.remove("closing"); const full = fn == dChat, sh = $("sheet"); if (full != sh.classList.contains("full")) { sh.classList.toggle("full", full); $("pane").style.animation = "none"; $("pane").offsetHeight; $("pane").style.animation = ""; } sheetFn = fn; sheetId = id || null; $("pane").innerHTML = fn(); $("sheet").classList.add("o"); $("pane").scrollTop = 0; document.body.style.overflow = "hidden"; }
let closeT = null;
function close() {
  clearInterval(pollT); sheetFn = null; sheetId = null; document.body.style.overflow = "";
  const sh = $("sheet"); if (!sh.classList.contains("o")) return render();
  sh.classList.add("closing"); clearTimeout(closeT);
  closeT = setTimeout(() => { sh.classList.remove("o", "full", "closing"); }, 170);
  render();
}
const keep = id => { const m = meta(id); if (m) remember(m); };
const upd = () => { save(); render(); refreshSheet(); };

document.addEventListener("click", e => {
  const b = e.target.closest("button,[data-close]"); if (!b) return; const d = b.dataset;
  if ("close" in d) return close();
  if ("themeNext" in d) { const n = {auto:"light", light:"dark", dark:"auto"}[theme()]; try { n == "auto" ? localStorage.removeItem("shemflix_theme") : localStorage.setItem("shemflix_theme", n); } catch (e) {} window.applyTheme?.(); toast("Darstellung: " + THN[n]); return render(); }
  if (d.tab) { tab = d.tab; close(); scrollTo(0, 0); if (tab == "friends") loadSocial(); return render(); }
  if ("retry" in d) { H.err = null; render(); return loadHome(); }
  if (d.open) { TRON = null; open(() => dFilm(d.open), d.open); return loadDetail(d.open); }
  if (d.w) { keep(d.w); if (S.w[d.w]) delete S.w[d.w]; else { S.w[d.w] = Date.now(); delete S.wl[d.w]; toast("Abgehakt. Wie fandest du ihn?"); } return upd(); }
  if (d.wl) { keep(d.wl); if (S.wl[d.wl]) delete S.wl[d.wl]; else { S.wl[d.wl] = Date.now(); toast("Auf deiner Merkliste"); } return upd(); }
  if (d.rate) { keep(d.rate); const n = +d.n, c = S.r[d.rate]; S.r[d.rate] = c == n ? n - .5 : n; (S.rt = S.rt || {})[d.rate] = Date.now(); if (!S.w[d.rate]) S.w[d.rate] = Date.now(); H.recsDirty = true; return upd(); }
  if (d.tl) { keep(d.f); const l = S.lists.find(l => l.id == d.tl), i = l.items.indexOf(d.f); if (i > -1) l.items.splice(i, 1); else { l.items.push(d.f); toast("Zu „" + l.n + "“ hinzugefügt"); } return upd(); }
  if (d.share) { keep(d.share); const m = meta(d.share); srv("send", {id:d.c, film:m}).then(r => { CHAT = r.chat; toast("Gesendet"); openChat(d.c); loadSocial(); }).catch(e => toast(e.message)); return; }
  if (d.chat) return openChat(d.chat);
  if (d.vote) { const i = +d.vote, cur = CHAT.msgs[i].v?.[ACC.name], v = cur == +d.v ? 0 : +d.v; CHAT.msgs[i].v = {...CHAT.msgs[i].v, [ACC.name]:v}; if (!v) delete CHAT.msgs[i].v[ACC.name]; refreshSheet(); srv("vote", {id:CHAT.id, i, v}).then(r => { CHAT = r.chat; refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.trailer) { TRON = d.trailer; return refreshSheet(); }
  if (d.ep) return stepEp(d.ep, d.d == "season" ? "season" : +d.d);
  if ("subs" in d) { open(dSubs); return loadProvs(); }
  if (d.sub) { const id = +d.sub, i = S.subs.indexOf(id); if (i > -1) S.subs.splice(i, 1); else S.subs.push(id); H.recsDirty = true; save(); return refreshSheet(); }
  if ("onlysubs" in d) { S.onlySubs = !S.onlySubs; H.recsDirty = true; save(); return refreshSheet(); }
  if ("tonight" in d) { TN.res = null; TN.note = ""; return open(dTonight); }
  if (d.tk) { TN.kinds = tog(TN.kinds, d.tk); return refreshSheet(); }
  if (d.tm) { TN.moods = tog(TN.moods, +d.tm); return refreshSheet(); }
  if (d.tg) { TN.genres = tog(TN.genres, +d.tg); return refreshSheet(); }
  if (d.tt) { TN.time = +d.tt; return refreshSheet(); }
  if (d.tnlike) { const m = TN.sugg?.find(x => x.id == d.tnlike); if (m && !TN.likes.some(l => l.id == m.id)) TN.likes.push({id:m.id, t:m.t, g:m.g}); TN.q = ""; TN.sugg = null; return refreshSheet(); }
  if (d.tnunlike) { TN.likes = TN.likes.filter(l => l.id != d.tnunlike); return refreshSheet(); }
  if ("roll" in d) { if (!TN.moods.length && !TN.genres.length && !TN.likes.length) return toast("Wähle etwas aus oder gib einen Titel ein"); return rollTonight(); }
  if (d.tnshare) { const id = d.tnshare, films = TN.res.slice(); (async () => { try { await srv("send", {id, x:"Was schauen wir heute? Stimmt ab!"}); for (const m of films) await srv("send", {id, film:m}); toast("An die Gruppe geschickt"); openChat(id); } catch (e) { toast(e.message); } })(); return; }
  if ("year" in d) return open(dYear);
  if ("import" in d) return open(dImport);
  if ("home" in d) return open(dHome);
  if ("push" in d) { (PUSHON ? pushOff() : pushOn()).then(() => { toast(PUSHON ? "Mitteilungen sind an" : "Mitteilungen sind aus"); refreshSheet(); render(); }).catch(e => { toast(e.message); }); return; }
  if ("chfind" in d) { const f = $("chfind"); f.hidden = !f.hidden; if (!f.hidden) { $("chres").innerHTML = chResHtml(); $("chq").focus(); } else { $("chq").value = ""; CHF = []; } return; }
  if (d.chsend && CHAT) {
    const m = CHF.find(x => x.id == d.chsend) || meta(d.chsend); if (!m) return;
    keep(m.id); CHAT.msgs.push({f:ACC.name, film:m.id, m, v:{}, t:Date.now()}); $("chfind").hidden = true; $("chq").value = ""; CHF = [];
    refreshSheet(); $("pane").scrollTop = 1e6;
    srv("send", {id:CHAT.id, film:m}).then(r => { CHAT = r.chat; refreshSheet(); }).catch(e => toast(e.message));
    return;
  }
  if (d.accept) { srv("acceptFriend", {name:d.accept}).then(() => { toast("Ihr seid jetzt befreundet"); loadSocial(); }).catch(e => toast(e.message)); return; }
  if (d.decline) { srv("declineFriend", {name:d.decline}).then(loadSocial); return; }
  if (d.cancelreq) { srv("cancelRequest", {name:d.cancelreq}).then(() => { toast("Anfrage zurückgezogen"); loadSocial(); }); return; }
  if (d.dm) { srv("dm", {name:d.dm}).then(r => { if (!CHATL?.some(c => c.id == r.chat.id)) CHATL = [r.chat, ...(CHATL || [])]; openChat(r.chat.id); }).catch(e => toast(e.message)); return; }
  if ("avdel" in d) { srv("setAvatar", {img:""}).then(() => { AVV = String(Date.now()); try { localStorage.setItem("shemflix_avv", AVV); } catch (e) {} AVOFF.add(ACC.name); toast("Profilbild entfernt"); refreshSheet(); render(); }).catch(e => toast(e.message)); return; }
  if ("homeoff" in d) { try { localStorage.setItem("shemflix_home_off", "1"); } catch (e) {} toast("Findest du jederzeit unter Meine"); return render(); }
  if ("install" in d && A2HS) { A2HS.prompt(); A2HS = null; return close(); }
  if (d.imptab) { IMP.tab = d.imptab; IMP.err = ""; return refreshSheet(); }
  if ("impinfo" in d) { IMP.info = !IMP.info; return refreshSheet(); }
  if ("readnotes" in d) return readNotes();
  if (d.impx) { const x = IMP.items[+d.impx]; x.on = !x.on; return refreshSheet(); }
  if ("impapply" in d) return applyImport();
  if ("impreset" in d) { IMP.items = null; IMP.err = ""; return refreshSheet(); }
  if (d.ai) return loadAI(d.ai == "fresh");
  if ("auth" in d) { authErr = ""; return open(dAuth); }
  if ("pwshow" in d) { const p = $("ap"), u = $("au"), v = p.value, uv = u.value, f = document.activeElement == p; PWSHOW = !PWSHOW; refreshSheet(); $("ap").value = v; $("au").value = uv; if (f) $("ap").focus(); return; }
  if ("authmode" in d) { authMode = authMode == "register" ? "login" : "register"; authErr = ""; return refreshSheet(); }
  if ("acc" in d) return open(dAccount);
  if ("logout" in d) { srv("logout").catch(() => {}); setAcc(null); S = JSON.parse(JSON.stringify(EMPTY)); save(); close(); toast("Abgemeldet"); return; }
  if (d.prof) { PROF = null; open(dProfile); srv("profile", {name:d.prof}).then(r => { PROF = r; r.top.forEach(DETmeta); r.lists.forEach(l => l.items.forEach(DETmeta)); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.unfriend) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich entfernen?"; return; } srv("removeFriend", {name:d.unfriend}).then(() => { close(); loadSocial(); }); return; }
  if ("newchat" in d) { if (!FRIENDS?.length) return toast("Füge zuerst Freunde hinzu"); NCIMG = ""; NCNAME = ""; NCPICK = []; open(dNewChat); return; }
  if (d.pick) { NCPICK = tog(NCPICK, d.pick); if ($("ncn")) NCNAME = $("ncn").value; if ($("egn")) NCNAME = $("egn").value; return refreshSheet(); }
  if ("mkchat" in d) { srv("newChat", {n:$("ncn").value, members:NCPICK, img:NCIMG}).then(r => { CHATL = [r.chat, ...(CHATL || [])]; NCIMG = ""; NCNAME = ""; NCPICK = []; openChat(r.chat.id); }).catch(e => toast(e.message)); return; }
  if ("editgrp" in d) { NCIMG = CHAT.img || ""; NCNAME = CHAT.n; NCPICK = []; clearInterval(pollT); return open(dEditGroup); }
  if ("backchat" in d) return openChat(CHAT.id);
  if ("savegrp" in d) { srv("updateChat", {id:CHAT.id, n:$("egn").value, img:NCIMG, add:NCPICK}).then(r => { CHAT = r.chat; const l = S.lists.find(l => l.id == "grp_" + r.chat.id); if (l) { groupList(r.chat); save(); } toast("Gespeichert"); loadSocial(); openChat(r.chat.id); }).catch(e => toast(e.message)); return; }
  if (d.grate) {
    const i = +d.grate, x = CHAT.msgs[i], n = +d.n, cur = x.gr?.[ACC.name], r = cur == n ? n - .5 : n, id = x.film, m = meta(id) || x.m;
    x.gr = {...(x.gr || {}), [ACC.name]:r}; refreshSheet();
    if (m) { remember({b:"", ...m}); S.r[id] = r; (S.rt = S.rt || {})[id] = Date.now(); if (!S.w[id]) S.w[id] = Date.now(); delete S.wl[id]; const l = groupList(CHAT); if (!l.items.includes(id)) l.items.push(id); H.recsDirty = true; save(); }
    srv("rateInChat", {id:CHAT.id, i, r}).then(res => { CHAT = res.chat; refreshSheet(); }).catch(e => toast(e.message));
    return;
  }
  if (d.leave) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich verlassen?"; return; } srv("leaveChat", {id:d.leave}).then(() => { close(); loadSocial(); }); return; }
  if (d.gf) { gf = d.gf; return render(); }
  if ("newlist" in d) { open(dNewList); setTimeout(() => $("nl")?.focus(), 50); return; }
  if ("mklist" in d) { const n = $("nl").value.trim(); if (!n) return $("nl").focus(); const id = "l" + Date.now(); S.lists.push({id, n, pub:false, items:[]}); save(); open(() => dList(id)); return render(); }
  if (d.list) return open(() => dList(d.list));
  if (d.pub) { const l = S.lists.find(l => l.id == d.pub); l.pub = !l.pub; toast(l.pub ? "Liste ist jetzt öffentlich" : "Liste ist jetzt privat"); return upd(); }
  if (d.dellist) { if (b.dataset.sure) { S.lists = S.lists.filter(l => l.id != d.dellist); close(); upd(); } else { b.dataset.sure = 1; b.textContent = "Wirklich löschen?"; } }
});
document.addEventListener("input", e => {
  if (e.target.id == "rvx") { const id = e.target.dataset.id, x = e.target.value.trim(); if (x) (S.rv = S.rv || {})[id] = {x, t:Date.now()}; else if (S.rv) delete S.rv[id]; clearTimeout(rvT); rvT = setTimeout(save, 600); return; }
  if (e.target.id == "chq") return chSearch();
  if (e.target.id == "tnq") return tnSearch(e.target.value);
  if (e.target.id == "impt") { IMP.text = e.target.value; return; }
  if (e.target.id == "q") { q = e.target.value; const ch = $("gfchips"); if (ch) ch.hidden = !!q.trim(); clearTimeout(srT); srT = setTimeout(() => { if ($("res")) { loadSearch(); renderSearch(); } }, 250); }
  if (e.target.id == "ln") { const l = S.lists.find(l => l.id == e.target.dataset.l); l.n = e.target.value || "Ohne Namen"; save(); $("app").innerHTML = pLists(); }
});
document.addEventListener("change", async e => {
  if (e.target.id == "avimg" && e.target.files[0]) {
    try { const img = await pickImage(e.target.files[0]); await srv("setAvatar", {img}); AVV = String(Date.now()); try { localStorage.setItem("shemflix_avv", AVV); } catch (er) {} AVOFF.delete(ACC.name); toast("Profilbild gespeichert"); refreshSheet(); render(); } catch (err) { toast(err.message); }
    return;
  }
  if (e.target.id == "grpimg" && e.target.files[0]) {
    try { NCIMG = await pickImage(e.target.files[0]); if ($("ncn")) NCNAME = $("ncn").value; if ($("egn")) NCNAME = $("egn").value; refreshSheet(); } catch (err) { toast(err.message); }
  }
  if (e.target.id == "lbfile" && e.target.files.length) readFiles([...e.target.files]);
});
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id == "cf") {
    const v = $("cm").value.trim(); if (!v || !CHAT) return; $("cm").value = "";
    CHAT.msgs.push({f:ACC.name, x:v}); refreshSheet(); $("pane").scrollTop = 1e6;
    srv("send", {id:CHAT.id, x:v}).then(r => { CHAT = r.chat; }).catch(e => toast(e.message));
  }
  if (e.target.id == "af") {
    const n = $("afn").value.trim(); if (!n) return;
    srv("addFriend", {name:n}).then(r => { toast(r.status == "friends" ? "Ihr seid jetzt befreundet" : "Anfrage an " + r.name + " gesendet"); loadSocial(); }).catch(e => toast(e.message));
  }
  if (e.target.id == "authf") {
    if (authBusy) return;
    const name = $("au").value.trim(), pw = $("ap").value; authBusy = true; authErr = ""; refreshSheet();
    srv(authMode, {name, pw}).then(r => { authBusy = false; setAcc({name:r.name, token:r.token}); close(); toast(authMode == "register" ? "Willkommen bei Shemflix, " + r.name + "!" : "Angemeldet"); syncDown().then(loadSocial); })
      .catch(e => { authBusy = false; authErr = e.message; refreshSheet(); if ($("au")) $("au").value = name; });
  }
});
document.addEventListener("keydown", e => { if (e.key == "Escape" && sheetFn) close(); });
// Empfehlungen neu berechnen, wenn man nach dem Bewerten zur Startseite zurückkommt
const origRender = render;
render = function () { if (tab == "start" && H.recsDirty && !sheetFn) { H.recsDirty = false; loadRecs().then(r => { H.recs = r; origRender(); }).catch(() => {}); } origRender(); };

render();
loadHome();
if (ACC) syncDown();
if (/[?&](chat|tab)=/.test(location.search)) { const u = location.href; history.replaceState(null, "", "/"); setTimeout(() => openFromUrl(u), 300); }

/* ---------- Mitteilungen (Push) ---------- */
const PUSH_OK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let SWREG = null, PUSHON = false;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").then(r => { SWREG = r; return r.pushManager?.getSubscription(); }).then(sub => { PUSHON = !!sub && Notification.permission == "granted"; if (sub && ACC) srv("pushSub", {sub:sub.toJSON()}).catch(() => {}); }).catch(() => {});
const b64u = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function pushOn() {
  if (!PUSH_OK) throw new Error(IOS && !STANDALONE ? "Auf dem iPhone gehen Mitteilungen nur, wenn Shemflix auf dem Home-Bildschirm liegt. Leg die App dort ab und versuch es dann nochmal." : "Dein Browser unterstützt keine Mitteilungen.");
  const perm = await Notification.requestPermission();
  if (perm != "granted") throw new Error("Mitteilungen wurden nicht erlaubt. Du kannst das in den iPhone-Einstellungen unter Mitteilungen → Shemflix ändern.");
  const reg = SWREG || await navigator.serviceWorker.ready, {key} = await srv("pushKey");
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:b64u(key)});
  await srv("pushSub", {sub:sub.toJSON()}); PUSHON = true;
}
async function pushOff() {
  const sub = await (SWREG || await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) { await srv("pushUnsub", {endpoint:sub.endpoint}).catch(() => {}); await sub.unsubscribe(); }
  PUSHON = false;
}
const pushRow = () => `<button class="li card" data-push><div class="m"><b>Mitteilungen</b><span>${PUSHON ? "An: neue Nachrichten und Freundschaftsanfragen" : "Aus. Tippen, um sie einzuschalten"}</span></div><span class="sw${PUSHON ? " on" : ""}"></span></button>`;
// Aus einer Mitteilung heraus öffnen
function openFromUrl(u) {
  try { const p = new URL(u, location.origin).searchParams; if (p.get("chat") && ACC) { tab = "friends"; render(); openChat(p.get("chat")); } else if (p.get("tab")) { tab = p.get("tab"); close(); if (tab == "friends") loadSocial(); render(); } } catch (e) {}
}
navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.open) openFromUrl(e.data.open); });

/* ---------- Wischen zum Schließen ---------- */
{
  const pane = $("pane"); let g = null;
  pane.addEventListener("touchstart", e => {
    if (!sheetFn || e.touches.length != 1 || e.target.closest("input,textarea,.row,.chips,iframe")) { g = null; return; }
    const t = e.touches[0], full = $("sheet").classList.contains("full");
    g = {x:t.clientX, y:t.clientY, full, top:pane.scrollTop <= 0, edge:t.clientX < 40, d:0, on:false, t:Date.now()};
  }, {passive:true});
  pane.addEventListener("touchmove", e => {
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.on) {
      if (g.full ? (g.edge && dx > 12 && Math.abs(dx) > Math.abs(dy)) : (g.top && dy > 12 && Math.abs(dy) > Math.abs(dx))) { g.on = true; pane.style.transition = "none"; }
      else if (Math.abs(dx) > 12 || Math.abs(dy) > 12) { g = null; return; } else return;
    }
    g.d = Math.max(0, g.full ? dx : dy);
    pane.style.transform = g.full ? `translateX(${g.d}px)` : `translateY(${g.d}px)`;
    e.preventDefault();
  }, {passive:false});
  pane.addEventListener("touchend", () => {
    if (!g?.on) { g = null; return; }
    const fast = g.d / Math.max(1, Date.now() - g.t) > .6, far = g.d > (g.full ? innerWidth * .3 : 110);
    pane.style.transition = "transform .18s ease";
    if (far || fast) { pane.style.transform = g.full ? "translateX(100%)" : "translateY(100%)"; setTimeout(() => { pane.style.transition = pane.style.transform = ""; close(); }, 170); }
    else { pane.style.transform = ""; setTimeout(() => pane.style.transition = "", 200); }
    g = null;
  });
}

/* ---------- Automatisch auf die neueste Version aktualisieren ---------- */
// Wichtig für die App auf dem Home-Bildschirm: iOS hält sie oft im Hintergrund offen, ohne neu zu laden.
let VER = null;
const verOf = async () => { try { const r = await fetch("/app.js", {method:"HEAD", cache:"no-store"}); return r.headers.get("etag") || r.headers.get("last-modified"); } catch (e) { return null; } };
verOf().then(v => VER = v);
async function checkUpdate() {
  if (document.visibilityState != "visible") return;
  const v = VER && await verOf();
  if (v && v != VER && !$("sheet")?.classList.contains("o")) return location.reload();
  refreshData();
}
// Neue Filme, Trends und Freunde-Aktivität von selbst nachladen (höchstens alle 15 Minuten)
let lastData = Date.now();
async function refreshData() {
  if (document.visibilityState != "visible" || $("sheet")?.classList.contains("o") || Date.now() - lastData < 15 * 60 * 1000) return;
  lastData = Date.now();
  for (const k of [...cache.keys()]) if (!/^path=(genre|(movie|tv)%2F\d+(&|$))/.test(k)) cache.delete(k);
  if (tab != "search") { SR = null; srKey = ""; }
  H.recsDirty = true;
  await loadHome();
}
document.addEventListener("visibilitychange", checkUpdate);
setInterval(checkUpdate, 10 * 60 * 1000);
}
