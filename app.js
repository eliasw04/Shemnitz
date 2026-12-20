/* Shemflix – Film- und Serien-App
   Daten: TMDB (über /api/tmdb), Kritiken optional über /api/ratings (OMDb).
   Eigene Bewertungen, Listen usw. werden vorerst im Browser gespeichert. */
{
const IMG = "https://image.tmdb.org/t/p/";
const $ = i => document.getElementById(i);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- Beispiel-Freunde (echte Freunde kommen mit Konten) ---------- */
const FR = {mia:["Mia","#e76f51"], jonas:["Jonas","#2a9d8f"], lea:["Lea","#8338ec"], can:["Can","#3a86ff"]};
const FRATE = [["mia","m666277",5,2],["mia","t136315",4.5,4],["jonas","m693134",5,1],["jonas","t83867",4.5,6],["lea","t95396",5,3],["lea","m933260",4,5],["can","m974576",4.5,2],["can","t126308",5,8],["mia","t67070",5,10],["jonas","m76341",4,12],["lea","t94605",4.5,9],["can","m496243",5,15]];
const CHATS = [
 {id:"freitag", n:"Filmabend Freitag", m:["mia","jonas","lea"], msgs:[
  {f:"mia", x:"Leute, was schauen wir am Freitag?"},
  {f:"jonas", film:"m974576", v:{mia:1,jonas:1,lea:-1}},
  {f:"lea", film:"m933260", v:{lea:1,mia:1}},
  {f:"lea", x:"Konklave hab ich schon gesehen, aber The Substance soll krass sein"}]},
 {id:"serien", n:"Serien-Junkies", m:["can","lea"], msgs:[
  {f:"can", film:"t126308", v:{can:1}},
  {f:"can", x:"Wer will mit anfangen? Eine Folge pro Woche"}]}];

/* ---------- Zustand ---------- */
const EMPTY = {r:{}, w:{}, wl:{}, meta:{}, lists:[{id:"l1", n:"Meine Lieblingsfilme", pub:true, items:[]}], sent:{}, votes:{}};
let S = JSON.parse(JSON.stringify(EMPTY));
try { const l = localStorage.getItem("kinoabend2"); if (l) S = Object.assign(S, JSON.parse(l)); } catch (e) {}
const save = () => { try { localStorage.setItem("kinoabend2", JSON.stringify(S)); } catch (e) {} };

let tab = "start", q = "", gf = "Alle", sheetFn = null, sheetId = null;
const H = {hot:null, recs:null, tv:null, err:null};   // Startseite
let SR = null, srKey = "";                              // Suche
const DET = {}, RAT = {}, GN = {};

/* ---------- Daten ---------- */
const cache = new Map();
async function api(path, params = {}) {
  const qs = new URLSearchParams({path, ...params}).toString();
  if (!cache.has(qs)) cache.set(qs, fetch("/api/tmdb?" + qs).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).catch(e => { cache.delete(qs); throw e; }));
  return cache.get(qs);
}
const kindOf = id => id[0] == "t" ? "tv" : "movie";
const numOf = id => id.slice(1);
function norm(r, kind) {
  const k = kind || r.media_type;
  if (k != "movie" && k != "tv") return null;
  const m = {id:(k == "tv" ? "t" : "m") + r.id, k, t:r.title || r.name || "", y:(r.release_date || r.first_air_date || "").slice(0,4),
    g:r.genre_ids || (r.genres || []).map(g => g.id), p:r.poster_path || "", b:r.backdrop_path || "", v:Math.round((r.vote_average || 0) * 10) / 10, vc:r.vote_count || 0, s:r.overview || ""};
  return m;
}
const list = (d, kind) => (d.results || []).map(r => norm(r, kind)).filter(Boolean);
function remember(m) { if (!m) return; const o = S.meta[m.id]; S.meta[m.id] = {id:m.id, k:m.k, t:m.t, y:m.y, g:m.g, p:m.p, b:m.b, v:m.v}; if (!o) save(); }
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
  const all = (await Promise.allSettled(jobs)).flatMap(r => r.value || []);
  const best = new Map();
  for (const {m, bonus, why} of all) {
    if (S.w[m.id] || !m.p) continue;
    const gs = m.g.reduce((a, x) => a + (g[x] || 0), 0);
    const tg = m.g.filter(x => (g[x] || 0) > 0 && GN[x]).sort((a, b) => g[b] - g[a])[0];
    const score = gs * 1.2 + m.v + bonus;
    const o = best.get(m.id);
    if (!o || o.score < score) best.set(m.id, {m, score, why: why || (tg ? "Weil du " + GN[tg] + " magst" : "Bewertung " + m.v)});
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 20);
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
  ensureMeta([...FRATE.map(r => r[1]), ...CHATS.flatMap(c => c.msgs.filter(x => x.film).map(x => x.film))]);
}
const SEEN = {}; // Titel, die wir schon kennen, ohne sie zu speichern
const DETmeta = m => { SEEN[m.id] = m; };
const meta = id => S.meta[id] || SEEN[id];

/* ---------- Bausteine ---------- */
const I = {
 home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
 search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
 chat:'<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
 check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>', plus:'<path d="M12 5v14M5 12h14"/>',
 eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
 book:'<path d="M6 3h12v18l-6-4-6 4z"/>', send:'<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
 up:'<path d="M7 10v11H3V10zM7 10l5-8a2.5 2.5 0 0 1 3 3l-1 5h6a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.6 21H7"/>',
 down:'<path d="M17 14V3h4v11zM17 14l-5 8a2.5 2.5 0 0 1-3-3l1-5H4a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 5.4 3H17"/>',
 x:'<path d="M6 6l12 12M18 6L6 18"/>', back:'<path d="M15 5l-7 7 7 7"/>',
 lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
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
const head = sub => `<header class="top"><div class="logo">Shem<b>flix</b></div>${sub || ""}</header>`;
const credit = `<p class="credit">Filmdaten und Bilder von <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a>, Streaming-Angebote von JustWatch. Diese App nutzt die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert.<br>Freunde und Chats sind noch Beispiele.</p>`;

/* ---------- Seiten ---------- */
function pStart() {
  const seen = Object.keys(S.w).length, fg = favGenres().map(g => GN[g]).filter(Boolean);
  if (H.err) return head() + `<p class="empty">${esc(H.err)}<br><br><button class="btn" data-retry>Nochmal versuchen</button></p>`;
  const hero = H.recs?.[0]?.m || H.hot?.[0];
  const frl = FRATE.slice().sort((a, b) => a[3] - b[3]);
  return head(`<span class="pill">${ic("eye",16)} ${seen} gesehen</span>`) +
   (hero ? `<section class="hero"><div class="bg">${hero.b ? `<img src="${IMG}w1280${esc(hero.b)}" alt="">` : art(hero)}</div><div class="in"><div class="tag">${fg.length ? "Für dich · " + esc(fg.join(", ")) : "Unser Tipp zum Start"}</div><h1>${esc(hero.t)}</h1><p>${esc((hero.s || "").slice(0, 220))}${(hero.s || "").length > 220 ? " …" : ""}</p><div class="btns"><button class="btn" data-open="${hero.id}">Ansehen</button><button class="btn g" data-wl="${hero.id}">${ic("book",18)} ${S.wl[hero.id] ? "Gemerkt" : "Merken"}</button></div></div></section>` : `<div class="hero" style="background:var(--card2)"></div>`) +
   `<div class="sec"><h2>Für dich</h2><p>${fg.length ? "Nach deinem Geschmack und Kritiken" : "Bewerte ein paar Titel, dann passt es besser"}</p></div>` +
   (H.recs ? `<div class="row">${H.recs.slice(1).map(r => tile(r.m, esc(r.why))).join("")}</div>` : skel(6)) +
   `<div class="sec"><h2>Angesagt</h2><p>Diese Woche viel geschaut</p></div>` +
   (H.hot ? `<div class="row">${H.hot.map((m, i) => tile(m, "Platz " + (i + 1))).join("")}</div>` : skel(6)) +
   `<div class="sec"><h2>Deine Freunde lieben gerade</h2><p>Beispiel</p></div><div class="row">${frl.map(r => tile(meta(r[1]), `${FR[r[0]][0]} · ${r[2]}★ · ${ago(r[3])}`)).join("") || skel(4)}</div>` +
   `<div class="sec"><h2>Serien im Trend</h2></div>` + (H.tv ? `<div class="row">${H.tv.map(m => tile(m, m.v ? "Bewertung " + m.v : "")).join("")}</div>` : skel(6)) + credit;
}
const CH = [["Alle", null], ["Filme", "movie/popular"], ["Serien", "tv/popular"], ["Action", 28], ["Komödie", 35], ["Drama", 18], ["Thriller", 53], ["Horror", 27], ["Science Fiction", 878], ["Animation", 16], ["Krimi", 80], ["Liebesfilm", 10749], ["Dokumentarfilm", 99]];
let srT;
function loadSearch() {
  const n = q.trim(), key = n + "|" + gf;
  if (key == srKey && SR) return;
  srKey = key; SR = null;
  const c = CH.find(c => c[0] == gf)?.[1];
  const p = n ? api("search/multi", {query:n, include_adult:"false"}).then(d => list(d))
    : typeof c == "number" ? api("discover/movie", {with_genres:c, sort_by:"popularity.desc", "vote_count.gte":200}).then(d => list(d, "movie"))
    : c ? api(c).then(d => list(d, c.split("/")[0])) : api("trending/all/day").then(d => list(d));
  p.then(r => { if (srKey == key) { SR = r; r.forEach(DETmeta); renderSearch(); } }).catch(() => { if (srKey == key) { SR = []; renderSearch(); } });
}
function resHtml() {
  if (!SR) return skel(3);
  if (!SR.length) return `<p class="empty">Nichts gefunden.</p>`;
  return `<div class="grid" style="margin-top:12px">${SR.map(m => tile(m, [m.y, kindName(m)].filter(Boolean).join(" · "))).join("")}</div>`;
}
const renderSearch = () => { const r = $("res"); if (r) r.innerHTML = resHtml(); };
function pSearch() {
  loadSearch();
  return head() + `<label class="search">${ic("search",20)}<input id="q" type="search" placeholder="Film oder Serie suchen" value="${esc(q)}" autocomplete="off" enterkeyhint="search"></label>` +
   (q.trim() ? "" : `<div class="chips">${CH.map(c => `<button class="chip${c[0] == gf ? " a" : ""}" data-gf="${esc(c[0])}">${esc(c[0])}</button>`).join("")}</div>`) +
   `<div id="res">${resHtml()}</div>`;
}
function pLists() {
  const seen = Object.keys(S.w).filter(i => S.meta[i]).sort((a, b) => S.w[b] - S.w[a]), wl = Object.keys(S.wl).filter(i => S.meta[i]);
  const strip = (ids, emp) => ids.length ? `<div class="row">${ids.map(i => tile(S.meta[i], S.r[i] ? stars(S.r[i]) : "")).join("")}</div>` : `<p class="empty">${emp}</p>`;
  return head(`<button class="btn" data-newlist>${ic("plus",18)} Liste</button>`) +
   `<div class="sec"><h2>Gesehen</h2><p>${seen.length} Titel</p></div>` + strip(seen, "Noch nichts abgehakt. Öffne einen Film und tippe auf „Als gesehen abhaken“.") +
   `<div class="sec"><h2>Merkliste</h2><p>${wl.length} Titel</p></div>` + strip(wl, "Hier landet alles, was du noch schauen willst.") +
   `<div class="sec"><h2>Meine Listen</h2></div><div class="list">${S.lists.map(l => `<button class="card li" data-list="${l.id}"><div style="display:flex">${l.items.slice(0, 3).map(i => S.meta[i]).filter(Boolean).map((m, k) => `<div style="width:44px;margin-left:${k ? -18 : 0}px">${poster(m)}</div>`).join("") || `<div class="av" style="background:var(--card2);color:var(--mute)">${ic("list",20)}</div>`}</div><div class="m"><b>${esc(l.n)}</b><span>${l.items.length} Titel · ${l.pub ? "öffentlich" : "privat"}</span></div>${ic(l.pub ? "globe" : "lock", 18)}</button>`).join("")}</div>`;
}
const chatMsgs = c => c.msgs.concat(S.sent[c.id] || []);
function pFriends() {
  return head() + `<div class="sec"><h2>Chats</h2><p>Filme vorschlagen und abstimmen</p></div><div class="list">${CHATS.map(c => {
    const ms = chatMsgs(c), l = ms[ms.length - 1], who = l.f == "me" ? "Du" : FR[l.f][0];
    const lt = l.film ? `${who} schlägt ${meta(l.film)?.t || "einen Titel"} vor` : `${who}: ${l.x}`;
    return `<button class="card li" data-chat="${c.id}"><div class="av" style="background:${FR[c.m[0]][1]}">${FR[c.m[0]][0][0]}</div><div class="m"><b>${esc(c.n)}</b><span>${esc(lt)}</span></div></button>`;
  }).join("")}</div>` +
  `<div class="sec"><h2>Freunde</h2></div><div class="list">${Object.entries(FR).map(([k, v]) => {
    const l = FRATE.filter(r => r[0] == k).sort((a, b) => a[3] - b[3])[0];
    return `<button class="card li" data-open="${l[1]}"><div class="av" style="background:${v[1]}">${v[0][0]}</div><div class="m"><b>${v[0]}</b><span>Zuletzt: ${esc(meta(l[1])?.t || "…")} · ${l[2]}★</span></div></button>`;
  }).join("")}</div>` + credit;
}

/* ---------- Detail ---------- */
async function loadDetail(id) {
  if (DET[id]) return;
  const k = kindOf(id), n = numOf(id);
  try {
    let d = await api(k + "/" + n, {append_to_response:"watch/providers,external_ids"});
    if (!d.overview) { const en = await api(k + "/" + n, {language:"en-US"}).catch(() => null); if (en?.overview) d = {...d, overview:en.overview, _en:true}; }
    DET[id] = d;
    const m = norm(d, k); m.s = d.overview; DETmeta(m); if (S.meta[id] || S.w[id] || S.wl[id]) remember(m);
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
  const prov = (arr, lab) => arr?.length ? `<div class="note" style="margin:6px 0 4px">${lab}</div><div class="prov">${arr.map(p => `<span><img src="${IMG}w92${esc(p.logo_path)}" alt="">${esc(p.provider_name)}</span>`).join("")}</div>` : "";
  const rat = RAT[id] || [], rv = n => rat.find(x => x.Source == n)?.Value;
  const sc = [["TMDB", m.v || d?.vote_average ? (Math.round((d?.vote_average || m.v) * 10) / 10) : "–"], ["IMDb", rv("Internet Movie Database")?.split("/")[0]], ["Rotten Tomatoes", rv("Rotten Tomatoes")], ["Metacritic", rv("Metacritic")?.split("/")[0]]].filter(x => x[1]);
  const fr = FRATE.filter(x => x[1] == id);
  return `<div class="dh"><div class="bg">${m.b ? `<img src="${IMG}w780${esc(m.b)}" alt="">` : art(m)}</div><button class="x" data-close aria-label="Schließen">${ic("x",20)}</button><div style="width:110px;flex:none;z-index:1">${poster(m)}</div><div class="tx"><h2>${esc(m.t || d?.title || d?.name || "")}</h2><div class="tag">${[m.y, kindName(m), len].filter(Boolean).map(esc).join(" · ")}</div><div class="tag">${esc(gen.join(", "))}</div></div></div>
  <div class="db">
  <div class="btns"><button class="btn${S.w[id] ? " on" : ""}" data-w="${id}">${ic(S.w[id] ? "check" : "eye", 18)} ${S.w[id] ? "Gesehen" : "Als gesehen abhaken"}</button><button class="btn g${S.wl[id] ? " on" : ""}" data-wl="${id}">${ic("book",18)} ${S.wl[id] ? "Gemerkt" : "Merken"}</button></div>
  <div><h3>Deine Bewertung</h3><div class="rate" role="group" aria-label="Bewertung">${[1,2,3,4,5].map(n => `<button data-rate="${id}" data-n="${n}" class="${r >= n ? "f" : r >= n - .5 ? "h" : ""}" aria-label="${n} Sterne">★</button>`).join("")}</div><div class="note">${r ? r + " von 5 · nochmal tippen für halbe Sterne" : "Tippe auf einen Stern"}</div></div>
  <div><h3>Worum geht's?</h3><p style="margin:0">${d ? esc(d.overview || "Für diesen Titel gibt es noch keine Inhaltsangabe.") : d === undefined ? "Lädt …" : ""}${d?._en ? ' <span class="note">(nur auf Englisch verfügbar)</span>' : ""}</p></div>
  <div><h3>Kritiken</h3><div class="scores" style="grid-template-columns:repeat(${Math.min(sc.length, 4)},minmax(0,1fr))">${sc.map(s => `<div><b>${esc(s[1])}</b><span>${s[0]}</span></div>`).join("")}</div></div>
  <div><h3>Hier kannst du ${m.k == "tv" ? "sie" : "ihn"} schauen</h3>${d ? (pv ? prov(pv.flatrate, "Im Abo") + prov(pv.free || pv.ads, "Kostenlos") + prov(pv.rent, "Leihen") + (pv.link ? `<p class="note"><a href="${esc(pv.link)}" target="_blank" rel="noopener" style="color:inherit">Alle Angebote ansehen</a></p>` : "") : `<p class="note">Gerade bei keinem Anbieter in Deutschland.</p>`) : `<p class="note">Lädt …</p>`}</div>
  ${fr.length ? `<div><h3>Freunde</h3>${fr.map(x => `<div class="li"><div class="av" style="background:${FR[x[0]][1]};width:32px;height:32px">${FR[x[0]][0][0]}</div><div class="m">${FR[x[0]][0]} ${stars(x[2])} <span>${ago(x[3])}</span></div></div>`).join("")}</div>` : ""}
  <div><h3>In Listen</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${S.lists.map(l => `<button class="chip${inL.includes(l) ? " a" : ""}" data-tl="${l.id}" data-f="${id}">${inL.includes(l) ? "✓ " : "+ "}${esc(l.n)}</button>`).join("")}</div></div>
  <div><h3>An Freunde schicken</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${CHATS.map(c => `<button class="chip" data-share="${id}" data-c="${c.id}">${ic("send",14)} ${esc(c.n)}</button>`).join("")}</div></div>
  </div>`;
}
function dChat(cid) {
  const c = CHATS.find(c => c.id == cid), ms = chatMsgs(c);
  return `<div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:40px;height:40px;display:grid;place-items:center">${ic("back")}</button><div class="m"><b>${esc(c.n)}</b><div class="note">Du, ${c.m.map(m => FR[m][0]).join(", ")} · Beispiel-Chat</div></div></div>
  <div class="chat">${ms.map((x, i) => {
    const me = x.f == "me", key = cid + ":" + i;
    if (!x.film) return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${FR[x.f][0]}</div>`}<div class="bub">${esc(x.x)}</div></div>`;
    const m = meta(x.film) || {id:x.film, k:kindOf(x.film), t:"…", y:"", g:[], p:""}, v = Object.assign({}, x.v || {}), my = S.votes[key];
    if (my) v.me = my;
    const yes = Object.values(v).filter(a => a > 0).length, no = Object.values(v).filter(a => a < 0).length, st = me ? "color:#fff;opacity:.85" : "";
    return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${FR[x.f][0]} schlägt vor</div>`}<div class="bub"><button class="fc" data-open="${m.id}">${poster(m)}<div><b>${esc(m.t)}</b><div class="note" style="${st}">${esc([m.y, kindName(m)].filter(Boolean).join(" · "))}</div><div class="note" style="${st}">${esc(m.g.map(g => GN[g]).filter(Boolean).slice(0, 2).join(", "))}</div></div></button>
    <div class="vote"><button class="${my == 1 ? "on" : ""}" data-vote="${key}" data-v="1">${ic("up",16)} Dabei ${yes}</button><button class="no ${my == -1 ? "on" : ""}" data-vote="${key}" data-v="-1">${ic("down",16)} Lieber nicht ${no}</button></div></div></div>`;
  }).join("")}</div>
  <form class="compose" id="cf" data-c="${cid}"><input id="cm" placeholder="Nachricht schreiben …" autocomplete="off"><button class="btn" aria-label="Senden">${ic("send",18)}</button></form>`;
}
function dList(lid) {
  const l = S.lists.find(l => l.id == lid);
  return `<div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:40px;height:40px;display:grid;place-items:center">${ic("back")}</button><b style="flex:1">Liste</b><button class="chip" data-dellist="${lid}">Löschen</button></div>
  <div class="db"><input class="field" id="ln" data-l="${lid}" value="${esc(l.n)}" aria-label="Name der Liste">
  <button class="li card" data-pub="${lid}"><div class="m"><b>Öffentlich</b><span>${l.pub ? "Freunde und andere können die Liste sehen" : "Nur du siehst diese Liste"}</span></div><span class="sw${l.pub ? " on" : ""}"></span></button>
  <div class="list">${l.items.length ? l.items.map(i => S.meta[i]).filter(Boolean).map(m => `<div class="li"><button class="li" data-open="${m.id}" style="flex:1">${poster(m)}<div class="m"><b>${esc(m.t)}</b><span>${S.r[m.id] ? stars(S.r[m.id]) : "Noch nicht bewertet"}</span></div></button><button class="chip" data-tl="${lid}" data-f="${m.id}" aria-label="Entfernen">${ic("x",14)}</button></div>`).join("") : `<p class="empty">Leer. Öffne einen Film und tippe bei „In Listen“ auf diese Liste.</p>`}</div></div>`;
}
const dNewList = () => `<div class="db"><h2>Neue Liste</h2><input class="field" id="nl" placeholder="z. B. Beste Filme 2026" autocomplete="off"><div class="btns"><button class="btn" data-mklist>Anlegen</button><button class="btn g" data-close>Abbrechen</button></div></div>`;

/* ---------- Rendern ---------- */
const TABS = [["start","Entdecken","home"],["search","Suche","search"],["lists","Meine","list"],["friends","Freunde","chat"]];
const PAGES = {start:pStart, search:pSearch, lists:pLists, friends:pFriends};
function render() {
  const y = scrollY, f = document.activeElement?.id == "q";
  $("app").innerHTML = PAGES[tab]();
  $("tabs").innerHTML = TABS.map(t => `<button class="${t[0] == tab ? "a" : ""}" data-tab="${t[0]}">${ic(t[2])}${t[1]}</button>`).join("");
  if (f && $("q")) { const e = $("q"); e.focus(); e.setSelectionRange(e.value.length, e.value.length); }
  scrollTo(0, y);
}
const refreshSheet = () => { if (sheetFn) { const t = $("pane").scrollTop; $("pane").innerHTML = sheetFn(); $("pane").scrollTop = t; } };
function open(fn, id) { sheetFn = fn; sheetId = id || null; $("pane").innerHTML = fn(); $("sheet").classList.add("o"); $("pane").scrollTop = 0; document.body.style.overflow = "hidden"; }
function close() { sheetFn = null; sheetId = null; $("sheet").classList.remove("o"); document.body.style.overflow = ""; render(); }
const keep = id => { const m = meta(id); if (m) remember(m); };
const upd = () => { save(); render(); refreshSheet(); };

document.addEventListener("click", e => {
  const b = e.target.closest("button,[data-close]"); if (!b) return; const d = b.dataset;
  if ("close" in d) return close();
  if (d.tab) { tab = d.tab; close(); scrollTo(0, 0); return render(); }
  if ("retry" in d) { H.err = null; render(); return loadHome(); }
  if (d.open) { open(() => dFilm(d.open), d.open); return loadDetail(d.open); }
  if (d.w) { keep(d.w); if (S.w[d.w]) delete S.w[d.w]; else { S.w[d.w] = Date.now(); delete S.wl[d.w]; toast("Abgehakt. Wie fandest du ihn?"); } return upd(); }
  if (d.wl) { keep(d.wl); if (S.wl[d.wl]) delete S.wl[d.wl]; else { S.wl[d.wl] = Date.now(); toast("Auf deiner Merkliste"); } return upd(); }
  if (d.rate) { keep(d.rate); const n = +d.n, c = S.r[d.rate]; S.r[d.rate] = c == n ? n - .5 : n; if (!S.w[d.rate]) S.w[d.rate] = Date.now(); H.recsDirty = true; return upd(); }
  if (d.tl) { keep(d.f); const l = S.lists.find(l => l.id == d.tl), i = l.items.indexOf(d.f); if (i > -1) l.items.splice(i, 1); else { l.items.push(d.f); toast("Zu „" + l.n + "“ hinzugefügt"); } return upd(); }
  if (d.share) { keep(d.share); (S.sent[d.c] = S.sent[d.c] || []).push({f:"me", film:d.share}); save(); open(() => dChat(d.c)); $("pane").scrollTop = 1e6; return render(); }
  if (d.chat) { open(() => dChat(d.chat)); return; }
  if (d.vote) { S.votes[d.vote] = S.votes[d.vote] == +d.v ? 0 : +d.v; return upd(); }
  if (d.gf) { gf = d.gf; return render(); }
  if ("newlist" in d) { open(dNewList); setTimeout(() => $("nl")?.focus(), 50); return; }
  if ("mklist" in d) { const n = $("nl").value.trim(); if (!n) return $("nl").focus(); const id = "l" + Date.now(); S.lists.push({id, n, pub:false, items:[]}); save(); open(() => dList(id)); return render(); }
  if (d.list) return open(() => dList(d.list));
  if (d.pub) { const l = S.lists.find(l => l.id == d.pub); l.pub = !l.pub; toast(l.pub ? "Liste ist jetzt öffentlich" : "Liste ist jetzt privat"); return upd(); }
  if (d.dellist) { if (b.dataset.sure) { S.lists = S.lists.filter(l => l.id != d.dellist); close(); upd(); } else { b.dataset.sure = 1; b.textContent = "Wirklich löschen?"; } }
});
document.addEventListener("input", e => {
  if (e.target.id == "q") { q = e.target.value; clearTimeout(srT); srT = setTimeout(() => { const had = !!$("res"); if (had) { loadSearch(); renderSearch(); const ch = document.querySelector(".chips"); if (!!q.trim() == !!ch) render(); } }, 300); }
  if (e.target.id == "ln") { const l = S.lists.find(l => l.id == e.target.dataset.l); l.n = e.target.value || "Ohne Namen"; save(); $("app").innerHTML = pLists(); }
});
document.addEventListener("submit", e => {
  e.preventDefault(); if (e.target.id != "cf") return;
  const c = e.target.dataset.c, v = $("cm").value.trim(); if (!v) return;
  (S.sent[c] = S.sent[c] || []).push({f:"me", x:v}); save(); $("pane").innerHTML = dChat(c); $("pane").scrollTop = 1e6; render(); $("cm").focus();
});
document.addEventListener("keydown", e => { if (e.key == "Escape" && sheetFn) close(); });
// Empfehlungen neu berechnen, wenn man nach dem Bewerten zur Startseite zurückkommt
const origRender = render;
render = function () { if (tab == "start" && H.recsDirty && !sheetFn) { H.recsDirty = false; loadRecs().then(r => { H.recs = r; origRender(); }).catch(() => {}); } origRender(); };

render();
loadHome();
}
