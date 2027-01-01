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
let PRIVBUSY = false;
let NOSETUP = false, synced = false, FRIENDS = null, CHATL = null, FEED = null, CHAT = null, PROF = null, pollT = null;
// Likes und Kommentare: SO merkt die Zahlen je Beitrag („name|ziel“ → {lk, me, nc}). Ziel = Titel (Kritik dazu) oder „L<Listen-ID>“ (öffentliche Liste).
// BLOCKS: wen ich blockiert habe. SL/SLINV: gemeinsame Listen und Einladungen dazu.
let SO = {}, BLOCKS = [], ADMIN = false, SL = null, SLINV = [];
const soKey = (name, tg) => name + "|" + tg;
const soPut = (name, tg, x) => { SO[soKey(name, tg)] = {lk:x.lk || 0, me:x.me || 0, nc:x.nc || 0}; };
async function srv(action, data = {}, opt = {}) {
  const tok = opt.token || ACC?.token;
  let r;
  // Ohne Verbindung wirft fetch eine englische Meldung („Failed to fetch“, am iPhone „Load failed“). Die soll niemand sehen.
  try { r = await fetch("/api/app", {method:"POST", headers:{"Content-Type":"application/json", ...(tok ? {Authorization:"Bearer " + tok} : {})}, body:JSON.stringify({action, ...data}), ...(opt.keepalive ? {keepalive:true} : {})}); }
  catch (e) { throw Object.assign(new Error("Keine Verbindung. Bitte prüfe dein Internet."), {net:true}); }
  const j = await r.json().catch(() => ({error:"Keine Verbindung"}));
  if (j.setup) NOSETUP = true;
  if (r.status == 401 && ACC && tok == ACC.token && action != "login" && action != "register") { setAcc(null); render(); }
  if (!r.ok) throw new Error(j.error || "Fehler");
  return j;
}
function setAcc(a) { ACC = a; synced = false; clearTimeout(putT); putT = null; REV = undefined; setBase(null); FRIENDS = CHATL = FEED = SL = ROOMS = RSTAT = null; AIR = aiNew(); SO = {}; BLOCKS = []; ADMIN = false; SLINV = []; try { a ? localStorage.setItem("shemflix_auth", JSON.stringify(a)) : localStorage.removeItem("shemflix_auth"); } catch (e) {} }
const COLS = ["#8a6f55","#6b7254","#a0826d","#5c4636","#9c8463","#7d6b5d","#7f7a5c","#6e5a4a"];
const col = n => COLS[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % COLS.length];
// Profilbild: Anfangsbuchstabe als Hintergrund, eigenes Bild (falls vorhanden) darüber
const AVOFF = new Set(); window.__avoff = n => AVOFF.add(n);
let AVV = (() => { try { return localStorage.getItem("shemflix_avv") || ""; } catch (e) { return ""; } })();
const avVer = n => ACC && n == ACC.name && AVV ? AVV : Math.floor(Date.now() / 3.6e6);
const av = (n, s = 40) => `<div class="av" style="background:${col(n)};width:${s}px;height:${s}px;font-size:${Math.round(s * .42)}px">${esc(n[0].toUpperCase())}${AVOFF.has(n) ? "" : `<img src="/api/avatar?u=${encodeURIComponent(n)}&v=${avVer(n)}" alt="" decoding="sync" onerror="this.remove();window.__avoff&&window.__avoff('${esc(n)}')">`}</div>`;
const agoT = t => t ? ago(Math.max(0, Math.floor((Date.now() - t) / 864e5))) : "";
/* Abgleich mit dem Konto
   BASE ist der Stand, den Gerät und Server zuletzt gemeinsam hatten. Beim Laden zählt je Eintrag, was sich hier seitdem geändert hat; alles andere kommt vom Server.
   So geht nichts verloren, wenn die App gleich nach einer Bewertung geschlossen wird, die Verbindung fehlt oder ein zweites Gerät inzwischen etwas geändert hat.
   Solange hier etwas noch nicht hochgeladen ist, liegt BASE auch auf dem Gerät (shemflix_base). shemflix_synced merkt, zu welchem Konto der Stand auf dem Gerät gehört. */
let BASE = null, BASED = false, PUTN = 0, SYNCT = null, SYNCAT = 0, REV;   // REV: Fingerabdruck des Stands auf dem Server
function setBase(b) {
  BASE = b; BASED = false;
  try { localStorage.removeItem("shemflix_base"); b && ACC ? localStorage.setItem("shemflix_synced", ACC.name) : localStorage.removeItem("shemflix_synced"); } catch (e) {}
}
// Vor der ersten Änderung nach einem Abgleich den gemeinsamen Stand auf dem Gerät festhalten
function keepBase() { if (!ACC || !BASE || BASED) return; BASED = true; try { localStorage.setItem("shemflix_base", BASE); } catch (e) {} }
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isMap = v => !!v && typeof v == "object" && !Array.isArray(v);
function merge3(base, loc, srvS) {
  const out = {...srvS};
  for (const k of new Set([...Object.keys(base), ...Object.keys(loc)])) {
    if (same(base[k], loc[k])) continue;
    if (k == "lists") {   // eigene Listen: je Liste zählt die Fassung, die sich geändert hat
      const by = a => new Map((a || []).map(l => [l.id, l])), b = by(base.lists), l = by(loc.lists), r = by(srvS.lists);
      for (const id of new Set([...b.keys(), ...l.keys()])) if (!same(b.get(id), l.get(id))) l.has(id) ? r.set(id, l.get(id)) : r.delete(id);
      out.lists = [...r.values()];
    } else if (isMap(loc[k]) && (isMap(base[k]) || base[k] === undefined) && (isMap(srvS[k]) || srvS[k] === undefined)) {
      const b = base[k] || {}, l = loc[k], r = {...(srvS[k] || {})};
      for (const id of new Set([...Object.keys(b), ...Object.keys(l)])) if (!same(b[id], l[id])) id in l ? r[id] = l[id] : delete r[id];
      out[k] = r;
    } else if (k in loc) out[k] = loc[k]; else delete out[k];
  }
  return out;
}
// Eigenen Stand hochladen
async function putNow(keepalive) {
  clearTimeout(putT); putT = null;
  if (!ACC || !synced) return;
  const acc = ACC; let js, r, merged = false; PUTN++;
  // „keepalive“ lässt die Anfrage zu Ende laufen, wenn die App gerade geschlossen wird (Browser erlauben das bis 64 KB)
  for (let i = 0; i < 4; i++) {
    js = JSON.stringify(S);
    r = await srv("putState", {state:S, rev:REV}, {keepalive:keepalive && js.length < 60000});
    if (ACC != acc) return;
    if (!r.conflict) break;
    // Ein anderes Gerät hat inzwischen gespeichert: beide Stände zusammenführen und noch einmal hochladen
    S = Object.assign(JSON.parse(JSON.stringify(EMPTY)), merge3(JSON.parse(BASE || "{}"), S, r.state)); merged = true;
    REV = r.rev; setBase(JSON.stringify(r.state)); keepBase();
    try { localStorage.setItem("kinoabend2", JSON.stringify(S)); } catch (e) {}
  }
  PUTN++;
  if (merged) { H.recsDirty = true; renderSoon(); refreshSheet(); }
  if (r.conflict) { if (!putT) putT = setTimeout(putSoon, 5000); return; }
  REV = r.rev;
  setBase(js);
  if (JSON.stringify(S) != js) { keepBase(); if (!putT) putT = setTimeout(putSoon, 800); }   // inzwischen weiter geändert
}
const putSoon = () => putNow().catch(e => { if (e.net && !putT) putT = setTimeout(putSoon, 20000); });
async function syncDown() {
  clearTimeout(SYNCT); SYNCT = null;
  const acc = ACC; if (!acc) return;
  try {
    if (synced && putT) await putNow();
    const n = PUTN, {state, rev} = await srv("getState");
    if (ACC != acc) return;
    if (n != PUTN) return synced ? undefined : syncDown();   // währenddessen wurde hochgeladen: Diese Antwort ist schon überholt
    const first = !synced, before = first ? "" : JSON.stringify(S);
    if (state && (Object.keys(state.r || {}).length || Object.keys(state.w || {}).length || (state.lists || []).some(l => l.items.length) || Object.keys(state.wl || {}).length)) {
      const loc = S, empty = JSON.parse(JSON.stringify(EMPTY));
      if (BASE) S = Object.assign(empty, merge3(JSON.parse(BASE), loc, state));
      else {
        // Erster Abgleich auf diesem Gerät: Server-Stand übernehmen, lokale Extras dazunehmen
        S = Object.assign(empty, state);
        if (!S.subs?.length && loc.subs?.length) S.subs = loc.subs;
        for (const k of ["r","w","wl","meta","rt","ep","rv","wn","hid"]) S[k] = Object.assign({}, loc[k] || {}, S[k] || {});
      }
    }
    favSplit(); synced = true; SYNCAT = Date.now(); REV = rev; setBase(JSON.stringify(state || {}));
    const now = JSON.stringify(S);
    if (now != BASE) save();
    if (now != before) { H.recsDirty = true; render(); if (!first) refreshSheet(); }
  } catch (e) { if (ACC == acc && !synced && !SYNCT) SYNCT = setTimeout(syncDown, 15000); }   // Verbindung weg: später noch einmal, sonst würde nichts mehr gespeichert
}
async function loadSocial() {
  if (!ACC) return;
  aiCheck();
  try {
    const [f, c, fd, rq, sl] = await Promise.all([srv("friends"), srv("chats"), srv("feed"), srv("requests").catch(() => ({incoming:[], sent:[]})), srv("slists").catch(() => null)]);
    FRIENDS = f.friends; BLOCKS = f.blocks || []; ADMIN = !!f.admin; REQ = rq; CHATL = c.chats; GINV = c.invites || []; FEED = fd.items;
    FEED.forEach(it => { DETmeta(it.m); if (it.x || it.l) soPut(it.f, it.id, it); });
    for (const k of Object.keys(SO)) if (k.startsWith(ACC.name + "|")) delete SO[k];
    for (const [tg, st] of Object.entries(fd.mine || {})) soPut(ACC.name, tg, st);
    if (sl) slSet(sl);
  } catch (e) { FRIENDS = FRIENDS || []; CHATL = CHATL || []; FEED = FEED || []; }
  renderSoon(); refreshSheet();
}

/* ---------- Zustand ---------- */
const EMPTY = {r:{}, w:{}, wl:{}, meta:{}, lists:[{id:"l1", n:"Meine Lieblingsfilme", pub:true, items:[]}, {id:"l2", n:"Meine Lieblingsserien", pub:true, items:[]}], rt:{}, subs:[], onlySubs:true, ep:{}, rv:{}, wn:{}};
let S = JSON.parse(JSON.stringify(EMPTY));
try { const l = localStorage.getItem("kinoabend2"); if (l) S = Object.assign(S, JSON.parse(l)); } catch (e) {}
let putT = null;
// Liegt auf dem Gerät noch etwas, das nicht hochgeladen wurde, gilt der festgehaltene gemeinsame Stand, sonst der Stand auf dem Gerät selbst.
try { if (ACC && localStorage.getItem("shemflix_synced") == ACC.name) { const b = localStorage.getItem("shemflix_base"); BASE = b || localStorage.getItem("kinoabend2"); BASED = !!b; } } catch (e) {}
// Profil privat (nur mit Konto von Belang): Freunde sehen dann nur Namen und Bild
const privOn = () => !!(ACC && S.priv);
// Merker für die Startseite: Wer persönliche Empfehlungen hat (ab 5 Bewertungen), sieht ein eigenes Titelbild. Dann lädt die Seite das allgemeine nicht vor.
const persFlag = () => { try { Object.keys(S.r || {}).length >= 5 ? localStorage.setItem("shemflix_pers", "1") : localStorage.removeItem("shemflix_pers"); } catch (e) {} };
persFlag();
/* ---------- Anonyme Auswertung der Empfehlungen ----------
   Gezählt wird nur, wie oft eine Art von Empfehlung gezeigt (z), geöffnet (o), gemerkt (m) und als gesehen markiert (g) wurde:
   Summen je Tag, ohne Namen, ohne Gerätekennung, ohne die Titel selbst. Aus welcher Empfehlung ein Titel geöffnet wurde,
   merkt sich nur dieses Gerät (shemflix_src), damit ein später gemerkter oder gesehener Titel mitgezählt werden kann. */
const STOFF = navigator.doNotTrack == "1" || navigator.globalPrivacyControl === true;   // der Browser bittet darum, nichts zu zählen
const STHOLD = 120000;   // „gemerkt“ und „gesehen“ zählen erst, wenn sie zwei Minuten Bestand haben (Vertipper, die zurückgenommen werden, zählen nicht)
const STKNOWN = 1200000;   // „gesehen“ zählt nur, wenn frühestens 20 Minuten nach dem Öffnen abgehakt wird: Wer sofort abhakt, kannte den Titel schon
const STGEN = new Set(["angesagt", "demnaechst", "serien-trend", "top-filme", "beliebte-serien", "top-serien", "laeuft-gerade"]);   // allgemeine Reihen, nur zum Vergleich
const stRow = key => !key ? "" : key == "fuer-dich" ? "fuerdich" : key == "top-filme" && !PERS() ? "beliebt" : key == "ki" ? "tipps" : key == "oscar-gewinner" ? "oscar"
  : /^pr-like-/.test(key) ? "genre" : /^pr-dir-/.test(key) ? "regie" : /^pr-cast-/.test(key) ? "besetzung" : /^pr-dec-/.test(key) ? "jahrzehnt" : key == "pr-short" ? "kurz"
  : /^pr-sub-/.test(key) ? "abo" : key == "pr-fr" || key == "fr" ? "freunde" : STGEN.has(key) ? "allgemein" : "";
// Aus welcher Empfehlung stammt das angetippte Element? Es zählen nur die Startseite und die Vorschläge von „Finde in 30 Sekunden“.
const stSrc = el => el.closest("#tnres") ? "finder" : tab != "start" || !el.closest("#app") ? "" : el.closest("section.hero") ? (PERS() ? "fuerdich" : "allgemein")
  : el.closest("section.frc") ? "freunde" : stRow((el.closest(".row")?.id || "").slice(4));
let STQ = {}, STT = null, STM = null, STC = null;
function stAdd(src, ev) { if (STOFF || !src) return; STQ[src + "|" + ev] = (STQ[src + "|" + ev] || 0) + 1; if (!STT) STT = setTimeout(stSend, 5000); }
// Gesammelt abschicken. Bewusst ohne Anmeldung: Der Server soll nicht wissen, von wem die Zahlen kommen. Geht es schief, fehlen sie eben.
function stSend() {
  clearTimeout(STT); STT = null;
  const ev = STQ; STQ = {}; if (!Object.keys(ev).length) return;
  try { fetch("/api/app", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action:"stat", ev}), keepalive:true}).catch(() => {}); } catch (e) {}
}
// Merkzettel auf diesem Gerät: {Titel: [Quelle, geöffnet um, „gemerkt“ ist erledigt, gemerkt seit, gesehen seit]}. Einträge verfallen nach 60 Tagen.
function stMap() {
  if (!STM) {
    try { STM = JSON.parse(localStorage.getItem("shemflix_src")) || {}; } catch (e) { STM = {}; }
    if (typeof STM != "object" || Array.isArray(STM)) STM = {};
    const now = Date.now(); for (const id in STM) if (!Array.isArray(STM[id]) || !(now - STM[id][1] <= 60 * 864e5)) delete STM[id];
  }
  return STM;
}
function stKeep() {
  try {
    const ks = Object.keys(STM);
    if (ks.length > 300) for (const id of ks.sort((a, b) => STM[a][1] - STM[b][1]).slice(0, ks.length - 300)) delete STM[id];
    ks.length ? localStorage.setItem("shemflix_src", JSON.stringify(STM)) : localStorage.removeItem("shemflix_src");
  } catch (e) {}
}
// Festhalten, aus welcher Empfehlung ein Titel stammt (die erste gilt). Schon Gesehenes zählt später nicht als „gesehen“, schon Gemerktes nicht als „gemerkt“.
function stMark(id, src) { if (STOFF || !src || !id || S.w[id]) return; const M = stMap(); if (M[id]) return; M[id] = [src, Date.now(), S.wl[id] ? 1 : 0, 0, 0]; stKeep(); }
// Nach jeder Änderung am eigenen Stand: Wurde ein empfohlener Titel inzwischen gemerkt oder gesehen?
function stCheck() {
  if (STOFF) return;
  const M = stMap(), now = Date.now(); let ch = false, wait = false;
  for (const id in M) {
    const e = M[id];
    if (S.w[id]) { if (!e[4]) { e[4] = now; ch = wait = true; } else if (now - e[4] >= STHOLD) { if ((+S.w[id] > 1e12 ? +S.w[id] : e[4]) - e[1] >= STKNOWN) stAdd(e[0], "g"); delete M[id]; ch = true; continue; } else wait = true; }   // maßgeblich ist, wann abgehakt wurde (auch auf einem anderen Gerät), nicht wann dieses Gerät es bemerkt
    else if (e[4]) { e[4] = 0; ch = true; }
    if (e[2]) continue;
    if (S.wl[id]) { if (!e[3]) { e[3] = now; ch = wait = true; } else if (now - e[3] >= STHOLD) { stAdd(e[0], "m"); e[2] = 1; ch = true; } else wait = true; }
    else if (e[3]) { e[3] = 0; ch = true; }
  }
  if (ch) stKeep();
  clearTimeout(STC); STC = wait ? setTimeout(stCheck, STHOLD + 2000) : null;
}
function stOpen(el, id) { const src = stSrc(el); if (!src) return; stAdd(src, "o"); stMark(id, src); }
// „Gezeigt“: Eine Reihe mit Empfehlungen (oder der große Titel oben, die Karte der Freunde) war bei diesem Besuch mindestens zur Hälfte im Bild. Jede zählt je Besuch einmal.
const STSEEN = new Set(), STEL = new WeakMap();
const STIO = "IntersectionObserver" in window ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { STIO.unobserve(e.target); const [key, src] = STEL.get(e.target) || []; if (key && !STSEEN.has(key)) { STSEEN.add(key); stAdd(src, "z"); } } }, {threshold:.5}) : null;
function stWatch() {
  if (!STIO || STOFF) return;
  STIO.disconnect();
  if (tab != "start" || sheetFn) return;
  const els = [...document.querySelectorAll("#app .row[id^='row-']")].map(r => [r, r.id.slice(4), stRow(r.id.slice(4))]);
  els.push([document.querySelector("#app section.hero"), "+hero", PERS() ? "fuerdich" : "allgemein"], [document.querySelector("#app section.frc"), "+frc", "freunde"]);
  for (const [r, key, src] of els) if (r && src && !STSEEN.has(key) && r.querySelector("[data-open]")) { STEL.set(r, [key, src]); STIO.observe(r); }
}
const save = () => {
  keepBase();
  try { localStorage.setItem("kinoabend2", JSON.stringify(S)); } catch (e) {}
  persFlag();
  stCheck();
  if (ACC && synced) { clearTimeout(putT); putT = setTimeout(putSoon, 800); }
};

let tab = "start", q = "", sheetFn = null, sheetId = null;
/* ---------- Große Bildschirme (PC, Mac, iPad) ----------
   Ab 760 px (iPad hoch) füllen Titel und Personen die ganze Fläche. Ab 1024 px (iPad quer, PC) steht die Navigation links,
   die Seiten bekommen Spalten, Chat und Abstimmungsrunde liegen neben ihrer Liste. Ab 1280 px ist die Leiste links ausgeschrieben.
   Am Handy (unter 760 px) liefert jede Seite denselben Aufbau wie bisher. */
const MQT = matchMedia("(min-width:760px)"), MQW = matchMedia("(min-width:1024px)"), MQX = matchMedia("(min-width:1280px)");
// LAYOK: Die Gestaltung für große Bildschirme ist wirklich geladen (Marke --lay in style.css). Kommt nach einem Update ausnahmsweise
// noch eine ältere style.css aus dem Zwischenspeicher, bleibt die App beim Handy-Aufbau mit den Reitern unten, statt ohne Navigation dazustehen.
const LAYOK = getComputedStyle(document.documentElement).getPropertyValue("--lay").trim() == "2";
if (!LAYOK) document.head.insertAdjacentHTML("beforeend", "<style>nav.tabs{display:flex!important}main{padding-bottom:calc(96px + env(safe-area-inset-bottom))!important}</style>");
const wide = () => LAYOK && MQW.matches, tabl = () => LAYOK && MQT.matches;
let DEPTH = 1, VKEY = null, VN = 0, ALLOFF = false;   // offene Fenster übereinander, siehe open()
/* ---------- Adressen ---------- */
const TABPATH = {start:"/", search:"/suche", lists:"/meine", friends:"/freunde", vote:"/abstimmen", movies:"/filme", series:"/serien"};
const PATHTAB = Object.fromEntries(Object.entries(TABPATH).map(([k, v]) => [v, k]));
let LISTK = null;   // geöffnete „Alle anzeigen“-Liste
// Reiter, zu dem die aktuelle Ansicht gehört (Filme, Serien und Listen gehören zu Start, eigene Listen zur Bibliothek)
const baseTab = () => tab == "all" && MINE[LISTK] ? "lists" : tab == "movies" || tab == "series" || tab == "all" ? "start" : tab;
const curPath = () => tab == "all" ? "/liste/" + LISTK : tab == "search" ? "/suche" + searchQS() : TABPATH[tab] || "/";
const atPath = () => (tab == "search" ? location.pathname + location.search : location.pathname) == curPath();
const H = {hot:null, recs:null, tv:null, err:null};   // Startseite
let SR = null, srKey = "", SRERR = false;               // Suche (SRERR: die letzte Suche kam wegen der Verbindung nicht durch)
const DET = {}, RAT = {}, GN = {};
let GINV = [];   // offene Gruppeneinladungen an mich
let rvT = null, TRON = null, REQ = {incoming:[], sent:[]}; // Trailer, der gerade läuft

/* ---------- Daten ---------- */
const cache = new Map();
// Startdaten, die der Server schon in die Seite gelegt hat (spart die erste Anfrage). Ältere als 6 Stunden laden wir lieber frisch.
try { if (Date.now() - (window.__BOOT_T || 0) < 6 * 3600e3) for (const [k, v] of Object.entries(window.__BOOT || {})) cache.set(k, Promise.resolve(v)); } catch (e) {}
async function api(path, params = {}) {
  const qs = new URLSearchParams({path, ...params}).toString();
  if (!cache.has(qs)) cache.set(qs, (async () => {
    for (let i = 0; ; i++) {
      const r = await fetch("/api/tmdb?" + qs);
      if (r.status == 429 && i < 2) { await new Promise(ok => setTimeout(ok, (+r.headers.get("retry-after") || 1.5) * 1000)); continue; }   // zu viele Anfragen: kurz warten
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }
  })().catch(e => { cache.delete(qs); throw e; }));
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
// Alles zu einem Titel in einer Anfrage. Die Titelseite und die persönlichen Reihen auf Start fragen genau gleich, damit die Antwort nur einmal geladen wird.
const detQ = id => [kindOf(id) + "/" + numOf(id), {append_to_response:"watch/providers,external_ids,videos,credits,recommendations," + (kindOf(id) == "tv" ? "content_ratings" : "release_dates"), include_video_language:"de,en"}];
function norm(r, kind) {
  const k = kind || r.media_type;
  if (k != "movie" && k != "tv") return null;
  const m = {id:(k == "tv" ? "t" : "m") + r.id, k, t:r.title || r.name || "", y:(r.release_date || r.first_air_date || "").slice(0,4), d:r.release_date || r.first_air_date || "",
    g:r.genre_ids || (r.genres || []).map(g => g.id), p:r.poster_path || "", b:r.backdrop_path || "", v:Math.round((r.vote_average || 0) * 10) / 10, vc:r.vote_count || 0, s:r.overview || "", ot:r.original_title || r.original_name || ""};
  return m;
}
const list = (d, kind) => (d.results || []).map(r => norm(r, kind)).filter(Boolean);
// Regel für Datumsangaben: Wir zeigen immer das ursprüngliche (weltweit erste) Erscheinungsdatum laut TMDB.
const TODAY = () => new Date().toISOString().slice(0, 10);
// Lange Texte am Wortende kürzen. Kurze bleiben ganz (vorher fehlte ihnen das letzte Wort).
const cut = (s, n) => s.length > n ? s.slice(0, n).replace(/\s\S*$/, "") + " …" : s;
const released = m => !!m.d && m.d <= TODAY();
const upcoming = m => !m.d || m.d > TODAY();
const uniq = a => { const s = new Set(); return a.filter(m => m && !s.has(m.id) && s.add(m.id)); };
const fmtV = v => (Math.round(v * 10) / 10).toLocaleString("de-DE", {minimumFractionDigits:1, maximumFractionDigits:1});
const slug = t => (String(t || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "")) || "titel";
const hrefOf = m => `/${m.k == "tv" || m.id?.[0] == "t" ? "serie" : "film"}/${numOf(m.id)}-${slug(m.t)}`;
function remember(m) { if (!m) return; const o = S.meta[m.id]; S.meta[m.id] = {id:m.id, k:m.k, t:m.t, y:m.y, d:m.d || o?.d || "", g:m.g, p:m.p, b:m.b, v:m.v, ...(o?.rn ? {rn:o.rn} : {}), ...(o?.er ? {er:o.er} : {})}; if (!o) save(); }
async function ensureMeta(ids) {
  const miss = [...new Set(ids)].filter(id => !S.meta[id]);
  await Promise.all(miss.map(id => api(kindOf(id) + "/" + numOf(id)).then(d => remember(norm(d, kindOf(id)))).catch(() => {})));
  if (miss.length) { save(); renderSoon(); }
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
  // „Mehr davon“ und „Weniger davon“ verschieben die Genres dauerhaft
  for (const [x, v] of Object.entries(S.tb || {})) g[x] = (g[x] || 0) + v * 1.5;
  // Lieblingsfilme und Lieblingsserien (Herz) zählen zusätzlich zu ihren Sternen
  for (const id of favAll()) for (const x of S.meta[id]?.g || []) g[x] = (g[x] || 0) + 1.5;
  return g;
}
const favGenres = () => Object.entries(taste()).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => +e[0]);
/* Rückmeldung zu Empfehlungen
   Dauerhaft (wandert mit dem Konto): S.tb = {Genre: -6 bis 6} für „Mehr davon“ und „Weniger davon“, S.mo = Titel, von denen man mehr will,
   S.ni = ausgeblendete Titel, S.hp = {Personen-ID: Name} für ausgeblendete Personen.
   Nur für heute (bleibt auf dem Gerät): „Heute nicht“. */
const REC = {};      // Titel → warum er vorgeschlagen wurde: {why, seeds, friends, sub, ctx, ai}
const HPIDS = {};    // ausgeblendete Person → Titel, bei denen sie mitwirkt
let NN = null, RECOPEN = null;
const notNow = () => { const d = isoDay(Date.now()); if (!NN || NN.d != d) { try { NN = JSON.parse(localStorage.getItem("shemflix_notnow") || "null"); } catch (e) { NN = null; } if (!NN || NN.d != d || !Array.isArray(NN.ids)) NN = {d, ids:[]}; } return NN; };
const nnSave = () => { try { localStorage.setItem("shemflix_notnow", JSON.stringify(NN)); } catch (e) {} };
const hpHit = id => Object.keys(S.hp || {}).find(p => HPIDS[p]?.has(id));
const recSkip = id => !!(S.w[id] || S.ni?.[id] || notNow().ids.includes(id) || hpHit(id));
// Personen, denen man folgt (Regie, Besetzung): S.fp = {id:{n:Name, p:Bild, d:Fach, t:seit, k:{Titel: 1 angekündigt gemeldet | 2 erschienen gemeldet}}}
const FPMAX = 40;
const fpList = () => Object.entries(S.fp || {}).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
const fpDept = d => ({Acting:"Schauspiel", Directing:"Regie", Writing:"Drehbuch", Production:"Produktion"}[d] || "");
// Filme einer Person bei TMDB: Regie über with_crew, Schauspiel über with_cast (ohne Dokus und Fernsehfilme, in denen jemand nur als er selbst auftaucht)
const fpQuery = (pid, x) => x.d == "Directing" ? {with_crew:pid} : x.d == "Acting" ? {with_cast:pid, without_genres:"99,10770"} : {with_people:pid};
// Neue und angekündigte Filme einer Person seit dem Folgen (höchstens die letzten 120 Tage). Liefert Hinweise für „Neu für dich“.
async function fpNews(pid, x) {
  const today = TODAY(), out = [];
  const r = list(await api("discover/movie", {...fpQuery(pid, x), "primary_release_date.gte":isoDay(Math.max(x.t || 0, Date.now() - 120 * 864e5)), sort_by:"primary_release_date.asc"}), "movie");
  const old = x.k || {}, k = {};
  for (const m of r) {
    if (!m.p || !m.d) continue;   // ohne Poster oder Termin noch nicht melden, das kommt später von selbst
    const st = m.d <= today ? 2 : 1, was = old[m.id] || 0;
    if (was >= st) { k[m.id] = was; continue; }                          // schon gemeldet
    if (S.w[m.id] || S.ni?.[m.id]) { k[m.id] = st; continue; }           // gesehen oder ausgeblendet: nicht melden, aber merken
    if (out.length >= 3) { if (was) k[m.id] = was; continue; }           // höchstens drei Hinweise je Person, der Rest beim nächsten Mal
    k[m.id] = st; DETmeta(m); remember(m);
    out.push({id:m.id, k:st == 2 ? "pn" : "pa", x:x.n, v:x.d == "Directing" ? "von" : "mit", d:m.d, t:Date.now()});
  }
  x.k = k;
  return out;
}
const hpSet = (p, d) => { const cc = d.combined_credits || {}; HPIDS[p] = new Set([...(cc.cast || []), ...(d.known_for_department == "Acting" ? [] : cc.crew || [])].map(r => norm(r)?.id).filter(Boolean)); };
async function loadHidden() {
  await Promise.all(Object.keys(S.hp || {}).filter(p => !HPIDS[p]).map(p => api("person/" + p, {append_to_response:"combined_credits"}).then(d => hpSet(p, d)).catch(() => {})));
}
async function loadRecs() {
  await loadHidden();
  const g = taste(), top = favGenres();
  // Lieblinge sind der stärkste Ausgangspunkt: je zwei Lieblingsfilme und Lieblingsserien, bei mehr als zwei wechseln sie täglich
  const day = Math.floor(Date.now() / 864e5), turn = a => a.length <= 2 ? a : [0, 1].map(i => a[(day * 2 + i) % a.length]);
  const favS = ["movie", "tv"].flatMap(k => turn(favIds(k).filter(id => S.meta[id])));
  const liked = Object.entries(S.r).filter(e => e[1] >= 4 && S.meta[e[0]] && !favS.includes(e[0])).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]);
  const more = (S.mo || []).filter(id => S.meta[id] && !liked.includes(id) && !favS.includes(id)).slice(0, 3);
  // Die Quellen (Q) merkt sich die App: „Mehr anzeigen“ auf der Seite „Für dich“ liest dort auf den nächsten Seiten weiter (recDeeper).
  const pg = p => p > 1 ? {page:p} : {};
  const seedOf = (id, bonus, why, seed) => ({k:kindOf(id), get:p => api(kindOf(id) + "/" + numOf(id) + "/recommendations", pg(p)).then(d => list(d, kindOf(id)).map(m => ({m, bonus, why, seed})))});
  const Q = liked.map(id => seedOf(id, 2, "Weil dir " + S.meta[id].t + " gefallen hat", {id}));
  Q.push(...favS.map(id => seedOf(id, 3, "Weil " + S.meta[id].t + (kindOf(id) == "tv" ? " eine deiner Lieblingsserien ist" : " einer deiner Lieblingsfilme ist"), {id, fav:1})));
  // Personen, denen man folgt: ihre bekanntesten Filme, zwei Personen am Tag im Wechsel
  Q.push(...turn(fpList().filter(([p]) => !S.hp?.[p])).map(([pid, x]) => ({k:"movie", get:p => api("discover/movie", {...fpQuery(pid, x), sort_by:"vote_count.desc", ...pg(p)}).then(d => list(d, "movie").map(m => ({m, bonus:2.5, why:"Weil du " + x.n + " folgst", person:x.n})))})));
  Q.push(...more.map(id => seedOf(id, 2.5, "Weil du mehr wie " + S.meta[id].t + " wolltest", {id, more:1})));
  // Je zwei Seiten Filme und Serien, damit auch „nur Filme“ und „nur Serien“ genug Auswahl haben
  const disc = (k, p) => api("discover/" + k, {with_genres:top.slice(0,2).join("|"), sort_by:"vote_average.desc", "vote_count.gte":k == "tv" ? 400 : 800, ...pg(p)}).then(d => list(d, k).map(m => ({m, bonus:0})));
  if (top.length) for (const k of ["movie", "tv"]) Q.push({k, get:p => Promise.all([disc(k, 2 * p - 1), disc(k, 2 * p)]).then(a => a.flat())});
  if (!liked.length && !top.length && !favS.length) {
    const topR = (k, p, min) => api(k + "/top_rated", pg(p)).then(d => list(d, k).filter(m => m.vc >= min).map(m => ({m, bonus:0, why:"Top bewertet"})));
    Q.push({k:"movie", get:p => Promise.all([topR("movie", 2 * p - 1, 3000), topR("movie", 2 * p, 3000)]).then(a => a.flat())}, {k:"tv", get:p => topR("tv", p, 800)});
  }
  const useSubs = S.subs?.length && S.onlySubs;
  if (useSubs) {
    const sp = {with_watch_providers:subIds().join("|"), watch_region:"DE", with_watch_monetization_types:"flatrate|free|ads", sort_by:"popularity.desc", "vote_average.gte":6.8, "vote_count.gte":300};
    if (top.length) sp.with_genres = top.slice(0, 2).join("|");
    Q.push({k:"movie", get:p => api("discover/movie", {...sp, ...pg(p)}).then(d => list(d, "movie").map(m => ({m, bonus:1, sub:true})))});
    Q.push({k:"tv", get:p => api("discover/tv", {...sp, "vote_count.gte":150, ...pg(p)}).then(d => list(d, "tv").map(m => ({m, bonus:1, sub:true})))});
  }
  const jobs = Q.map(q => q.get(1));
  if (FEED) jobs.push(Promise.resolve(FEED.filter(it => it.r >= 4).map(it => ({m:{b:"", s:"", ...it.m}, bonus:1.5 + (it.r - 4), why:it.f + " fand ihn super", friend:{f:it.f, r:it.r}}))));
  const got = await Promise.allSettled(jobs);
  // Keine einzige Quelle erreichbar (Verbindung weg): als Fehler melden statt als „nichts gefunden“, damit „Erneut versuchen“ erscheint
  if (Q.length && got.slice(0, Q.length).every(r => r.status == "rejected")) throw new Error("offline");
  const all = got.flatMap(r => r.value || []);
  const best = recMerge(all, new Map()), pool = [...best.values()].sort((a, b) => b.score - a.score), k = RECK;
  const res = await recPick(pool), view = k ? await recPick(pool.filter(r => r.m.k == k)) : null;
  RECPOOL = pool; RECBEST = best; RECSRC = {q:Q, deep:{movie:1, tv:1}}; for (const x of Object.keys(RECV)) delete RECV[x]; if (k) RECV[k] = view;
  return res;
}
// Vorschläge aus den Quellen in den Vorrat einordnen: je Titel bleibt der Grund mit den meisten Punkten.
function recMerge(all, best) {
  const g = taste();
  for (const {m, bonus, why, sub, seed, friend, person} of all) {
    if (recSkip(m.id) || !m.p || !released(m)) continue;
    const gs = m.g.reduce((a, x) => a + (g[x] || 0), 0);
    const tg = m.g.filter(x => (g[x] || 0) > 0 && GN[x]).sort((a, b) => g[b] - g[a])[0];
    const score = gs * 1.2 + m.v + bonus;
    // Alle Gründe sammeln (für „Warum wird mir das empfohlen?“), angezeigt wird der stärkste
    const o = best.get(m.id) || {m, score:-1e9, seeds:[], friends:[]};
    if (seed && !o.seeds.some(x => x.id == seed.id)) o.seeds.push(seed);
    if (friend && !o.friends.some(x => x.f == friend.f)) o.friends.push(friend);
    if (person && !o.person) o.person = person;
    o.sub = sub || o.sub;
    if (o.score < score) { o.score = score; o.m = m; o.why = why || (tg ? "Weil du " + GN[tg] + " magst" : "Sehr gut bewertet"); }
    best.set(m.id, o);
  }
  return best;
}
// Nachschub für „Mehr anzeigen“: dieselben Quellen, jeweils die nächste Seite (höchstens bis Seite 5). k = nur Filme oder nur Serien.
// Antwort: wie viele neue Titel dazugekommen sind.
async function recDeeper(k) {
  const src = RECSRC, kinds = (k ? [k] : ["movie", "tv"]).filter(x => src && src.deep[x] < 5);
  if (!kinds.length) return 0;
  const jobs = kinds.flatMap(x => { const p = ++src.deep[x]; return src.q.filter(q => q.k == x).map(q => q.get(p)); });
  const got = await Promise.allSettled(jobs), all = got.flatMap(r => r.value || []), n = RECBEST.size;
  if (src != RECSRC) return 0;   // inzwischen neu geladen
  // Verbindung weg: Die Seiten gelten nicht als gelesen, der nächste Versuch holt dieselben noch einmal
  if (jobs.length && got.every(r => r.status == "rejected")) { for (const x of kinds) src.deep[x]--; throw new Error("offline"); }
  recMerge(all, RECBEST); RECPOOL = [...RECBEST.values()].sort((a, b) => b.score - a.score);
  return RECBEST.size - n;
}
const recLeft = k => RECSRC && (k ? [k] : ["movie", "tv"]).some(x => RECSRC.deep[x] < 5);
// Die nächsten 20 für die Seite „Für dich“: die besten aus dem Vorrat, die dort noch nicht stehen. Ist der Vorrat knapp, kommt erst Nachschub.
async function recNext(k) {
  const shown = new Set((ALL["fuer-dich"]?.items || []).map(m => m.id));
  const rest = () => RECPOOL.filter(r => (!k || r.m.k == k) && !shown.has(r.m.id) && !recSkip(r.m.id));
  let pool = rest();
  for (let i = 0; i < 3 && pool.length < 21 && recLeft(k); i++) { await recDeeper(k); pool = rest(); }
  const res = await recPick(pool);
  res.end = pool.length <= res.length && !recLeft(k);   // nichts mehr im Vorrat und keine Quelle mehr offen
  return res;
}
// Die besten 20 aus einer sortierten Auswahl: Titel aus den eigenen Abos zuerst. Merkt die Gründe für „Warum wird mir das empfohlen?“.
async function recPick(pool) {
  let res = pool.slice(0, 24);
  if (S.subs?.length && S.onlySubs) {
    await Promise.all(res.map(async r => { if (r.subn !== undefined) return; const n = await subName(r.m.id); r.subn = n || ""; if (n) { r.sub = true; r.why += " · " + n; } }));
    res = res.filter(r => r.sub).concat(res.filter(r => !r.sub));
  }
  res = res.slice(0, 20);
  for (const r of res) REC[r.m.id] = {why:r.why, seeds:r.seeds, friends:r.friends, sub:r.subn || null, person:r.person || null};
  return res;
}
// „Für dich“ lässt sich auf Filme oder Serien einschränken. Die Wahl bleibt auf diesem Gerät.
let RECPOOL = [], RECBEST = new Map(), RECSRC = null, RECWAIT = "", RECK = (() => { try { const v = localStorage.getItem("shemflix_reck"); return v == "movie" || v == "tv" ? v : ""; } catch (e) { return ""; } })();
const RECV = {};   // fertige Ansichten: {movie:[…], tv:[…]}
const recKind = async k => RECV[k] || (RECV[k] = await recPick(RECPOOL.filter(r => r.m.k == k)));
// Was „Für dich“ gerade zeigt. Fehlt die Ansicht für Filme oder Serien noch, wird sie aus den geladenen Empfehlungen gebildet.
function recRow() {
  if (!RECK) return H.recs;
  if (!RECV[RECK] && H.recs && RECWAIT != RECK) { const k = RECWAIT = RECK; recKind(k).catch(() => { RECV[k] = []; }).finally(() => { if (RECWAIT == k) RECWAIT = ""; render(); }); }
  return RECV[RECK];
}
const reckChips = () => `<div class="chips reck" role="group" aria-label="Empfehlungen zeigen für">${[["", "Alle"], ["movie", "Filme"], ["tv", "Serien"]].map(([k, t]) => `<button class="chip${RECK == k ? " a" : ""}" data-reck="${k}" aria-pressed="${RECK == k}">${t}</button>`).join("")}</div>`;
const recEmpty = () => RECK == "tv" ? "Noch keine passenden Serien. Bewerte ein paar Serien oder gib einer ein Herz." : RECK == "movie" ? "Noch keine passenden Filme. Bewerte ein paar Filme oder gib einem ein Herz." : "Hier ist gerade nichts.";
const fmtS = r => String(r).replace(".", ",");
const genreStat = x => { let n = 0, s = 0; for (const [id, r] of Object.entries(S.r)) if (S.meta[id]?.g?.includes(+x)) { n++; s += r; } return n ? {n, avg:s / n} : null; };
// Begründung in zwei Teilen: was dauerhaft zum eigenen Geschmack passt und was nur zur Auswahl von heute passt
function recParts(id) {
  const r = REC[id], m = meta(id) || {g:[]}, g = taste(), you = [], now = [];
  if (r.ai) you.push("Die KI hat gelesen, was du gesehen und bewertet hast, und den Tipp selbst begründet.");
  // Lieblinge zuerst: Sie sind der stärkste Grund
  for (const s of [...(r.seeds || [])].sort((a, b) => (b.fav || 0) - (a.fav || 0)).slice(0, 2)) { const t = S.meta[s.id]?.t; if (t) you.push(s.more ? `Du wolltest mehr wie „${t}“.` : s.fav ? `Ähnlich wie „${t}“, ${kindOf(s.id) == "tv" ? "eine deiner Lieblingsserien" : "einer deiner Lieblingsfilme"}.` : `Ähnlich wie „${t}“${S.r[s.id] ? `, dem du ${fmtS(S.r[s.id])} Sterne gegeben hast` : ", das du mochtest"}.`); }
  if (r.person) you.push(`Ein Film von oder mit ${r.person}. Du folgst dieser Person.`);
  for (const x of (m.g || []).filter(x => GN[x] && (g[x] || 0) > 0).sort((a, b) => g[b] - g[a]).slice(0, 2)) {
    const st = genreStat(x), tb = (S.tb?.[x] || 0) > 0;
    you.push(`${GN[x]}: ` + (st ? `${st.n} Titel von dir bewertet, im Schnitt ${fmtV(st.avg)} Sterne${tb ? ", und du wolltest mehr davon" : ""}.` : tb ? "Du wolltest mehr davon." : "Davon hast du schon einiges gesehen."));
  }
  for (const f of r.friends || []) you.push(`${f.f} hat ${fmtS(f.r)} Sterne vergeben.`);
  const c = r.ctx;
  if (c) {
    if (c.like) now.push(`Ähnlich wie „${c.like}“, das du eingegeben hast.`);
    if (c.hits?.length) now.push(`Passt zu eurer Auswahl: ${c.hits.join(", ")}.`);
    if (c.time) now.push(`Passt in eure Zeit: ${c.time}.`);
    if (c.who) now.push("Kommt bei vielen gut an, das hilft, wenn mehrere mitschauen.");
  }
  if (r.sub) (c ? now : you).push(`Läuft in deinem Abo: ${r.sub}.`);
  return {you, now, gen:m.v && m.vc ? `TMDB-Bewertung ${fmtV(m.v)} von 10 bei ${m.vc.toLocaleString("de-DE")} Stimmen.` : ""};
}
// Karte auf der Titelseite eines vorgeschlagenen Titels: kurzer Grund, aufklappbare Erklärung, Rückmeldung
const recCard = id => {
  const r = REC[id]; if (!r || recSkip(id)) return "";
  const op = RECOPEN == id, p = op ? recParts(id) : null, li = a => a.map(x => `<li>${esc(x)}</li>`).join(""), mo = !!S.mo?.includes(id);
  return `<div class="card recc"><p><b>${r.ctx ? "Vorschlag für heute" : r.ai ? "Tipp der KI" : "Für dich empfohlen"}</b><span class="note"> · ${esc(r.why)}</span></p>
   <button class="lk" data-recwhy="${id}" aria-expanded="${op}">Warum wird mir das empfohlen?</button>
   ${op ? `<div class="recw">${p.you.length ? `<h4>Passt zu deinem Geschmack</h4><ul>${li(p.you)}</ul>` : ""}${p.now.length ? `<h4>Passt zu heute</h4><ul>${li(p.now)}</ul>` : ""}${p.gen ? `<p class="note">${esc(p.gen)}</p>` : ""}
    <p class="note">„Mehr davon“ und „Weniger davon“ ändern deine Empfehlungen dauerhaft, „Heute nicht“ gilt nur bis morgen. Stört dich eine Person, tippe sie unter „Besetzung“ an.</p><button class="lk" data-recprefs>Meine Rückmeldungen ansehen</button></div>` : ""}
   <div class="chips" style="padding:0;flex-wrap:wrap"><button class="chip${mo ? " a" : ""}" data-recfb="more" data-id="${id}" aria-pressed="${mo}">${mo ? "✓ " : ""}Mehr davon</button><button class="chip" data-recfb="less" data-id="${id}">Weniger davon</button><button class="chip" data-recfb="today" data-id="${id}">Heute nicht</button></div></div>`;
};
// Ein Vorschlag aus „Was schauen wir heute?“ fällt weg: der nächste rückt nach. Gibt zurück, wie es sich zurücknehmen lässt.
function tnDrop(id) {
  const i = (TN.res || []).findIndex(x => x.id == id); if (i < 0) return () => {};
  const old = TN.res[i], n = TN.pool.shift(); if (n) TN.res[i] = n; else TN.res.splice(i, 1);
  return () => { if (n && TN.res[i] == n) { TN.pool.unshift(n); TN.res[i] = old; } else TN.res.splice(Math.min(i, TN.res.length), 0, old); };
}
function recFb(kind, id) {
  const m = meta(id); if (!m) return; keep(id);
  const gs = (m.g || []).slice(0, 3), oldTb = {...(S.tb || {})}, oldMo = [...(S.mo || [])];
  const bump = v => { const tb = S.tb = S.tb || {}; for (const x of gs) { const n = Math.max(-6, Math.min(6, (tb[x] || 0) + v)); if (n) tb[x] = n; else delete tb[x]; } };
  const back = () => { S.tb = oldTb; S.mo = oldMo; H.recsDirty = true; };
  if (kind == "more") {
    if (S.mo?.includes(id)) { S.mo = S.mo.filter(x => x != id); bump(-1); toast("Rückmeldung zurückgenommen"); }
    else { S.mo = [id, ...(S.mo || [])].slice(0, 6); bump(1); toast("Du bekommst mehr in dieser Art", () => { back(); upd(); }); }
  } else if (kind == "less") {
    bump(-1); S.mo = (S.mo || []).filter(x => x != id); (S.ni = S.ni || {})[id] = Date.now(); const un = tnDrop(id);
    toast("Weniger davon. Der Titel wird nicht mehr vorgeschlagen", () => { back(); delete S.ni[id]; un(); upd(); });
  } else {
    const nn = notNow(); if (!nn.ids.includes(id)) nn.ids.push(id); nnSave(); const un = tnDrop(id);
    toast("Heute nicht mehr vorgeschlagen", () => { NN.ids = NN.ids.filter(x => x != id); nnSave(); H.recsDirty = true; un(); upd(); });
  }
  H.recsDirty = true; upd();
}
// Übersicht der eigenen Rückmeldungen mit Zurücksetzen
function dRecPrefs() {
  const tb = Object.entries(S.tb || {}).filter(e => GN[e[0]]), more = tb.filter(e => e[1] > 0), less = tb.filter(e => e[1] < 0);
  const mo = (S.mo || []).filter(id => S.meta[id]), ni = Object.keys(S.ni || {}).sort((a, b) => S.ni[b] - S.ni[a]), hp = Object.entries(S.hp || {}), nn = notNow().ids.filter(id => meta(id));
  const any = tb.length || mo.length || ni.length || hp.length || nn.length;
  const chip = (v, txt, lab) => `<button class="chip" data-recun="${esc(v)}" aria-label="${esc(lab)}">${esc(txt)} ${ic("x",14)}</button>`;
  const sec = (t, note, body) => `<div><h3>${t}</h3>${note ? `<p class="note" style="margin:0 0 8px">${note}</p>` : ""}<div class="chips" style="padding:0;flex-wrap:wrap">${body}</div></div>`;
  const tname = id => meta(id)?.t || "Titel wird geladen …";
  return `<div class="db" style="padding-top:22px">${xBtn()}<h2 style="font-size:24px">Deine Rückmeldungen</h2>
  <p class="note" style="margin:0">Damit steuerst du, was dir vorgeschlagen wird. Tippe einen Eintrag an, um ihn zu entfernen.</p>
  ${any ? "" : `<p class="empty">Noch keine Rückmeldungen. Bei einem empfohlenen Titel findest du „Mehr davon“, „Weniger davon“ und „Heute nicht“.</p>`}
  ${more.length || mo.length ? sec("Mehr davon", "", more.map(e => chip("g" + e[0], GN[e[0]], GN[e[0]] + " nicht mehr bevorzugen")).join("") + mo.map(id => chip("o" + id, "Mehr wie " + tname(id), "Mehr wie " + tname(id) + " entfernen")).join("")) : ""}
  ${less.length ? sec("Weniger davon", "", less.map(e => chip("g" + e[0], GN[e[0]], GN[e[0]] + " wieder normal vorschlagen")).join("")) : ""}
  ${ni.length ? sec("Ausgeblendete Titel", ni.length > 30 ? `Die neuesten 30 von ${ni.length}.` : "", ni.slice(0, 30).map(id => chip("t" + id, tname(id), tname(id) + " wieder vorschlagen")).join("")) : ""}
  ${hp.length ? sec("Ausgeblendete Personen", "Titel mit diesen Personen werden nicht vorgeschlagen.", hp.map(([p, n]) => chip("p" + p, n, n + " wieder zulassen")).join("")) : ""}
  ${nn.length ? sec("Heute nicht", "Gilt nur bis morgen und nur auf diesem Gerät.", nn.map(id => chip("n" + id, tname(id), tname(id) + " heute wieder vorschlagen")).join("")) : ""}
  ${any ? `<button class="btn g" data-recreset>Alles zurücksetzen</button>` : ""}</div>`;
}
function recUn(v) {
  const k = v[0], x = v.slice(1);
  if (k == "g") { if (S.tb) delete S.tb[x]; }
  else if (k == "o") S.mo = (S.mo || []).filter(i => i != x);
  else if (k == "t") { if (S.ni) delete S.ni[x]; }
  else if (k == "p") { if (S.hp) delete S.hp[x]; }
  else if (k == "n") { notNow().ids = NN.ids.filter(i => i != x); nnSave(); }
  H.recsDirty = true; upd();
  // Fokus bleibt im Fenster, auch wenn der angetippte Eintrag verschwunden ist
  (document.querySelector("#pane [data-recun]") || document.querySelector("#pane [data-close]"))?.focus({preventScroll:true});
}
function recReset() {
  const old = {tb:S.tb, mo:S.mo, ni:S.ni, hp:S.hp, nn:[...notNow().ids]};
  S.tb = {}; S.mo = []; S.ni = {}; S.hp = {}; NN.ids = []; nnSave(); H.recsDirty = true; upd();
  toast("Rückmeldungen zurückgesetzt", () => { S.tb = old.tb || {}; S.mo = old.mo || []; S.ni = old.ni || {}; S.hp = old.hp || {}; notNow().ids = old.nn; nnSave(); H.recsDirty = true; upd(); });
  document.querySelector("#pane [data-close]")?.focus({preventScroll:true});
}
async function loadHome() {
  H.err = null;
  try { if (!Object.keys(GN).length) await loadGenres(); } catch (e) {}
  if (PERS()) { try { H.recs = await loadRecs(); } catch (e) { H.recs = null; H.err = "Deine Empfehlungen konnten gerade nicht geladen werden."; } }
  render();
  loadSocial();
  provsAgain();   // Logos der eigenen Abos für das Zeichen am Plakat
}
// Fällt der Abruf der Anbieter-Liste aus, steht dort eine leere Liste. Wer Abos gewählt hat, braucht sie aber für die Abo-Reihen und das Zeichen am Plakat:
// dann noch einmal holen, statt den Ausfall für den Rest des Besuchs zu behalten.
let PROVT = false;
function provsAgain() {
  if (PROVT || !S.subs?.length || PROVS?.length) return;
  PROVT = true; PROVS = null;
  loadProvs().then(() => { PROVT = false; renderSoon(); });
}
// Nach einem Aussetzer der Verbindung: alles noch einmal versuchen, was vorhin nicht geladen werden konnte. Ein Tipp auf „Erneut versuchen“
// holt damit alle ausgefallenen Reihen der Startseite zurück, nicht nur die eine. Meldet das Gerät „wieder online“, passiert es von selbst.
function retryFailed(home) {
  PR.wait = 0; PVTRY.clear(); provsAgain();
  for (const k in ROWS) if (ROWS[k].err) delete ROWS[k];
  const A = tab == "all" && ALL[LISTK]; if (A && A.err && !A.busy) loadAll(LISTK, true);
  if (sheetFn && sheetId && DET[sheetId]?._err && !DET[sheetId]._404) { const id = sheetId; delete DET[id]; refreshSheet(); loadDetail(id); }
  if (tab == "search" && SRERR && $("res")) searchAgain();
  if (H.err || home) { H.err = null; render(); return loadHome(); }
  render();
}
addEventListener("online", () => retryFailed());
// Persönliche Empfehlungen erst ab 5 Bewertungen, vorher allgemeine Listen
const PERS = () => Object.keys(S.r).length >= 5;

/* ---------- Oscar-Gewinner ---------- */
// /api/oscars liefert Filme, die laut OMDb mindestens einen Oscar gewonnen haben (n = Anzahl). Die Liste wird erst nach dem ersten Seitenaufbau geladen.
// Das Abzeichen ist ein eigenes goldenes Schild mit dem Wort „Oscar“, kein Logo der Academy.
let OSCL = null, OSCJOB = null, OSCWAIT = false;
const OSCN = {}, AWD = {};   // id → Anzahl gewonnener Oscars (aus der Liste oder beim Öffnen eines Titels von OMDb); id → {won, nom}
const oscTxt = n => n > 1 ? n + " Oscars" : "1 Oscar";
const oscBadge = n => `<span class="osc">${ic("award",12)}${n > 1 ? n + " Oscars" : "Oscar"}</span>`;
// Neue Preisträger (nach einer Verleihung) sucht der Server selbst, höchstens einmal pro Woche. Den Anstoß gibt die App im Hintergrund:
// je Gerät einmal am Tag, und solange der Server meldet, dass heute noch etwas offen ist, bis zu dreimal hintereinander.
function oscarScan(n = 0) {
  try {
    const day = new Date().toISOString().slice(0, 10);
    if (!n) { if (localStorage.getItem("shemflix_oscscan") == day) return; localStorage.setItem("shemflix_oscscan", day); }
    fetch("/api/oscars?scan=1", {method:"POST"}).then(r => r.ok ? r.json() : null).then(r => { if (r?.more && n < 2) oscarScan(n + 1); }).catch(() => {});
  } catch (e) {}
}
function loadOscars() {
  return OSCJOB || (OSCJOB = fetch("/api/oscars").then(r => r.ok ? r.json() : {films:[]}).then(d => {
    OSCL = (d.films || []).filter(m => m && m.id && m.t && m.n > 0);
    for (const m of OSCL) { OSCN[m.id] = m.n; if (!SEEN[m.id]) DETmeta(m); }
    oscarScan(); renderSoon(); return OSCL;
  }).catch(() => { OSCL = []; renderSoon(); return OSCL; }));
}
// Noch nicht gesehene Oscar-Gewinner, die am besten zum eigenen Geschmack passen (ohne eigene Bewertungen: die bestbewerteten zuerst)
function oscarPicks() {
  const g = taste(), pers = PERS();
  return (OSCL || []).filter(m => m.p && !recSkip(m.id))
    .map(m => ({m, sc:(pers ? (m.g || []).reduce((a, x) => a + (g[x] || 0), 0) * 1.2 : 0) + (m.v || 0) + Math.min(m.n, 8) * .1}))
    .sort((a, b) => b.sc - a.sc).map(x => x.m);
}
// Reihe für Start und „Filme“
function oscarRow(skip) {
  const pers = PERS(), t = pers ? "Oscar-Gewinner für dich" : "Oscar-Gewinner";
  if (OSCL == null) {
    // erst laden, wenn die Seite fertig aufgebaut ist (bremst den Start nicht)
    if (document.readyState == "complete") loadOscars(); else if (!OSCWAIT) { OSCWAIT = true; addEventListener("load", () => loadOscars(), {once:true}); }
    return `<section aria-labelledby="h-oscar-gewinner"><div class="sec"><div><h2 id="h-oscar-gewinner">${t}</h2></div></div>${skel(6)}</section>`;
  }
  const items = oscarPicks();
  return items.length ? rowSec("oscar-gewinner", {items, skip, t, sub:pers ? "Noch nicht gesehen, passend zu dir" : "Preisgekrönt und noch nicht gesehen"}) : "";
}

/* ---------- Listen (Angesagt, Demnächst, Top bewertet …) ---------- */
const inDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const LD = {
  "angesagt": {t:"Angesagt", sub:"Gerade viel geschaut, schon erschienen", get:p => api("trending/all/week", {page:p}).then(d => list(d).filter(released))},
  "demnaechst": {t:"Demnächst", sub:"Darauf freuen sich viele", get:p => api("discover/movie", {sort_by:"popularity.desc", "primary_release_date.gte":inDays(1), "primary_release_date.lte":inDays(240), page:p}).then(d => list(d, "movie").filter(upcoming)), empty:"Gerade sind keine kommenden Filme bekannt."},
  "top-filme": {t:"Top bewertete Filme", sub:"Laut TMDB-Community, mindestens 3.000 Stimmen", get:p => api("movie/top_rated", {page:p}).then(d => list(d, "movie").filter(m => m.vc >= 3000))},
  "top-serien": {t:"Top bewertete Serien", sub:"Laut TMDB-Community", get:p => api("tv/top_rated", {page:p}).then(d => list(d, "tv").filter(m => m.vc >= 500))},
  "serien-trend": {t:"Serien im Trend", sub:"Diese Woche viel geschaut", get:p => api("trending/tv/week", {page:p}).then(d => list(d, "tv").filter(released))},
  "beliebte-filme": {t:"Beliebte Filme", sub:"Schon erschienen", get:p => api("movie/popular", {page:p}).then(d => list(d, "movie").filter(released))},
  "beliebte-serien": {t:"Beliebte Serien", get:p => api("tv/popular", {page:p}).then(d => list(d, "tv").filter(released))},
  "laeuft-gerade": {t:"Laufen gerade", sub:"Neue Folgen in den nächsten Tagen", get:p => api("tv/on_the_air", {page:p}).then(d => list(d, "tv"))},
  "oscar-gewinner": {t:"Oscar-Gewinner", sub:"Noch nicht gesehen, die passendsten zuerst", own:true, get:async p => { if (OSCL == null) await loadOscars(); return oscarPicks().slice((p - 1) * 40, p * 40); }, empty:"Du hast schon alle Oscar-Gewinner aus unserer Liste gesehen."},
  "fuer-dich": {t:"Für dich", sub:"Aus deinen Bewertungen und Lieblingen", own:true, end:"Das sind im Moment alle Empfehlungen. Mit jeder Bewertung kommen neue dazu.",
    get:async p => { if (!H.recs) H.recs = await loadRecs(); const rs = p > 1 ? await recNext(RECK) : RECK ? await recKind(RECK) : H.recs, a = rs.map(r => Object.assign({}, r.m, {why:r.why})); a.end = !!rs.end; return a; }},
};
const ROWS = {};   // Startseiten-Reihen: {items} | {err} | {busy}
function loadRow(key) {
  const had = ROWS[key]; if (had && !had.old) return;
  ROWS[key] = {busy:true, items:had?.items};   // beim Auffrischen bleiben die bisherigen Titel stehen
  LD[key].get(1).then(a => { a = uniq(a.filter(m => m.p)); a.forEach(DETmeta); ROWS[key] = {items:a}; })
    .catch(() => { ROWS[key] = had?.items ? {items:had.items} : {err:true}; }).finally(renderSoon);
}
const errBox = (txt, attr) => `<div class="card errb" role="alert"><span>${esc(txt)}</span><button class="btn g" ${attr}>${ic("refresh",18)} Erneut versuchen</button></div>`;
const rowWrap = (key, label, html, cls) => `<div class="rw"><button class="arr" data-scroll="-1" data-row="${key}" aria-label="Vorherige Titel: ${esc(label)}">${ic("back",20)}</button><div class="row${cls ? " " + cls : ""}" id="row-${key}">${html}</div><button class="arr r" data-scroll="1" data-row="${key}" aria-label="Nächste Titel: ${esc(label)}">${ic("back",20)}</button></div>`;
// Eine Reihe mit Überschrift, höchstens 12 Titeln und „Alle anzeigen“
function rowSec(key, o = {}) {
  const L = LD[key], t = o.t || L.t, sub = o.sub ?? L.sub;
  let items = o.items;
  if (!items && !o.wait) { loadRow(key); items = ROWS[key]?.items; }
  if (items && o.skip) items = items.filter(m => !o.skip.has(m.id));
  const body = !o.items && !o.wait && ROWS[key]?.err ? errBox(`„${t}“ konnte gerade nicht geladen werden.`, `data-rowretry="${key}"`)
    : !items ? skel(6) : !items.length ? `<p class="empty">${esc(o.empty || L.empty || "Hier ist gerade nichts.")}</p>`
    : rowWrap(key, t, items.slice(0, 12).map((m, i) => tile(m, o.why ? o.why(m, i) : m.why ? esc(m.why) : "")).join(""));
  return `<section aria-labelledby="h-${key}"><div class="sec"><div><h2 id="h-${key}">${esc(t)}</h2>${sub ? `<p>${esc(sub)}</p>` : ""}</div>${items?.length > 3 && !o.noall ? `<a class="more" href="/liste/${key}" data-all="${key}">Alle anzeigen<span class="sr"> (${esc(t)})</span></a>` : ""}</div>${o.pre || ""}${body}</section>`;
}
// „Alle anzeigen“: ganze Liste mit Nachladen
const ALL = {};
async function loadAll(key, more) {
  const A = ALL[key] || (ALL[key] = {items:[], page:0, done:false, busy:false, err:false});
  if (A.busy || A.done || (A.page && !more)) return;
  A.busy = true; A.err = false; render();
  // Listen von TMDB werden gefiltert (zum Beispiel „schon erschienen“ oder „mindestens 3.000 Stimmen“). Bringt eine Seite deshalb fast nichts,
  // liest die App gleich die nächste (bis zu drei am Stück), statt die Liste zu früh für beendet zu halten. Eigene Listen (own) melden ihr Ende selbst.
  try {
    const L = LD[key], n0 = A.items.length;
    for (let i = 0; i < (L.own ? 1 : 3) && A.page < (L.own ? 10 : 15) && A.items.length - n0 < 8; i++) {
      const a = await L.get(A.page + 1), b = a.filter(m => m.p); b.forEach(DETmeta); A.page++; A.items = uniq([...A.items, ...b]); if (a.end) A.done = true;
    }
    if (A.items.length == n0 || A.page >= (L.own ? 10 : 15)) A.done = true;
  }
  catch (e) { A.err = true; }
  A.busy = false; render();
}
function pAll() {
  if (MINE[LISTK]) return pMine();
  const L = LD[LISTK]; if (!L) return head() + `<h1>Diese Liste gibt es nicht</h1><p><a class="btn" href="/" data-tab="start">Zur Startseite</a></p>`;
  const A = ALL[LISTK]; if (!A) loadAll(LISTK);
  return head() + `<div class="phead"><a class="backl" href="/" data-tab="start">${ic("back",18)} Start</a><h1>${esc(L.t)}</h1>${L.sub ? `<p class="note">${esc(L.sub)}</p>` : ""}${LISTK == "fuer-dich" ? `<button class="lk" data-recprefs>Meine Rückmeldungen</button>` : ""}</div>` + (LISTK == "fuer-dich" ? reckChips() : "") +
   (!A || (!A.items.length && A.busy) ? `<div class="grid">${'<div class="skel" aria-hidden="true"></div>'.repeat(12)}</div>`
   : A.err && !A.items.length ? errBox("Die Liste konnte gerade nicht geladen werden.", `data-allmore`)
   : !A.items.length ? `<p class="empty">${esc(LISTK == "fuer-dich" ? recEmpty() : L.empty || "Hier ist gerade nichts.")}</p>`
   : `<div class="grid">${A.items.map((m, i) => tile(m, LISTK == "angesagt" ? "Platz " + (i + 1) : m.why ? esc(m.why) : "")).join("")}</div>` +
     (A.err ? errBox("Weitere Titel konnten nicht geladen werden.", `data-allmore`) : A.done ? (L.end && A.page > 1 ? `<p class="note" style="text-align:center;margin-top:18px">${esc(L.end)}</p>` : "") : `<p style="text-align:center;margin-top:18px"><button class="btn g" data-allmore${A.busy ? ' aria-disabled="true"' : ""}>${A.busy ? "Lädt …" : "Mehr anzeigen"}</button></p>`));
}
const SEEN = {}; // Titel, die wir schon kennen, ohne sie zu speichern
const DETmeta = m => { SEEN[m.id] = m; };
const meta = id => S.meta[id] || SEEN[id];

/* ---------- Bausteine ---------- */
const I = {
 home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
 pin:'<path d="M9 3h6l-1 6.5 3.5 4h-11l3.5-4z"/><path d="M12 13.5V21"/>',
 award:'<circle cx="12" cy="9" r="6"/><path d="M8.6 14.2L7 22l5-2.8 5 2.8-1.6-7.8"/>',
 layers:'<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5"/>',
 user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.2 3.6-7 8-7s8 2.8 8 7"/>',
 users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M17.6 14.3c2.3.8 3.9 2.8 3.9 5.7"/>',
 vote:'<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
 filter:'<path d="M4 6h16M7 12h10M10 18h4"/>',
 clap:'<path d="M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 10l-.6-3.2a1 1 0 0 1 .8-1.2l13.6-2.5a1 1 0 0 1 1.2.8L19.6 7z"/><path d="M8.5 5l2.2 3.2M13.4 4.1l2.2 3.2"/>', search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
 chat:'<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
 check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>', seen:'<path d="M6.6 12.4l3.8 3.8 7.2-7.8"/>', plus:'<path d="M12 5v14M5 12h14"/>', minus:'<path d="M5 12h14"/>',
 eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
 book:'<path d="M6 3h12v18l-6-4-6 4z"/>', send:'<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
 arrup:'<path d="M12 19V5M6 11l6-6 6 6"/>', arrdn:'<path d="M12 5v14M6 13l6 6 6-6"/>',
 up:'<path d="M7 10v11H3V10zM7 10l5-8a2.5 2.5 0 0 1 3 3l-1 5h6a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.6 21H7"/>',
 down:'<path d="M17 14V3h4v11zM17 14l-5 8a2.5 2.5 0 0 1-3-3l1-5H4a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 5.4 3H17"/>',
 x:'<path d="M6 6l12 12M18 6L6 18"/>', smile:'<circle cx="12" cy="12" r="9"/><path d="M8.4 14.2a4.6 4.6 0 0 0 7.2 0M9 9.8h.01M15 9.8h.01"/>', heart:'<path d="M12 20.3s-7.6-4.5-7.6-10.1a4.4 4.4 0 0 1 7.6-3 4.4 4.4 0 0 1 7.6 3c0 5.6-7.6 10.1-7.6 10.1z"/>', ask:'<path d="M8.5 8.5a3.5 3.5 0 1 1 5.3 3c-1.1.7-1.8 1.4-1.8 2.8M12 18.2h.01"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>', play:'<path d="M7 4l13 8-13 8z"/>', upload:'<path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>', eyeoff:'<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>', dice:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/>',
 chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', tv:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M8 2l4 3 4-3"/>', back:'<path d="M15 5l-7 7 7 7"/>',
 lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
 moon:'<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
 auto:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
 refresh:'<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>', globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'};
const ic = (n, s) => `<svg class="ic" viewBox="0 0 24 24"${s ? ` style="width:${s}px;height:${s}px"` : ""}>${I[n]}</svg>`;
// Kurze Rückmeldung unten; mit undo erscheint ein „Rückgängig“-Knopf.
let UNDO = null;
function toast(t, undo) {
  const e = $("toast"); UNDO = undo || null;
  e.innerHTML = esc(t) + (undo ? ` <button class="undo" data-undo>Rückgängig</button>` : "");
  e.classList.toggle("act", !!undo); e.classList.add("o"); clearTimeout(e._t);
  e._t = setTimeout(() => { e.classList.remove("o", "act"); UNDO = null; }, undo ? 5000 : 1800);
}
function art(m) {
  const h = [...m.id].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7), hue = h % 360;
  return `<svg viewBox="0 0 100 150" preserveAspectRatio="xMidYMid slice"><rect width="100" height="150" fill="hsl(${hue} 35% 18%)"/><circle cx="${30 + h % 40}" cy="${40 + h % 30}" r="${24 + h % 12}" fill="hsl(${(hue + 30) % 360} 70% 55%)" opacity=".85"/><rect width="100" height="150" fill="url(#shade)"/></svg>`;
}
// Poster in passender Größe: kleine Karten bekommen kleine Bilder (srcset), Platz ist über das Seitenverhältnis reserviert.
// Plakat in passender Auflösung: „auto“ nimmt die Breite, in der das Bild wirklich gezeigt wird (Chrome, Edge, Firefox). Safari kennt „auto“ noch nicht und nimmt die Angabe dahinter.
const img = (m, sizes = "(min-width:760px) 160px, 132px") => m.p ? `<img src="${IMG}w342${esc(m.p)}" srcset="${IMG}w154${esc(m.p)} 154w, ${IMG}w185${esc(m.p)} 185w, ${IMG}w342${esc(m.p)} 342w, ${IMG}w500${esc(m.p)} 500w" sizes="auto, ${sizes}" alt="" width="342" height="513" loading="lazy" decoding="async">` : art(m);
const kindName = m => m.k == "tv" ? "Serie" : "Film";
// Läuft der Titel laut JustWatch in einem der eigenen Abos, steht dessen Logo klein unten rechts auf dem Plakat (in den Reihen von Start, Filme und Serien).
// Bekannt ist das von geöffneten Titeln, aus den Reihen „Bei … für dich“ und für jedes Plakat, das ins Bild kommt (siehe prWatch).
const subAt = id => { if (!S.subs?.length || !PROVS) return null; const p = SUBAT[id] ?? PV[id]?.find(p => S.subs.includes(p.id))?.id; return p && S.subs.includes(p) ? PROVS.find(x => x.provider_id == p) || null : null; };
let SUBSIGN = false;   // nur beim Zeichnen von Start, Filme und Serien an: Alle anderen Seiten bleiben, wie sie sind
const subBadge = m => { const p = SUBSIGN && subAt(m.id); return p?.logo_path ? `<span class="pvs"><img src="${IMG}w92${esc(p.logo_path)}" alt="" width="22" height="22" loading="lazy" decoding="async"></span>` : ""; };
const poster = (m, badge, sizes) => `<div class="poster${m.p ? " img" : ""}" aria-hidden="true">${img(m, sizes)}${S.w[m.id] ? `<span class="chk">${ic("seen")}</span>` : ""}${badge ? `<span class="bad">${badge}</span>` : ""}${OSCN[m.id] ? oscBadge(OSCN[m.id]) : ""}${subBadge(m)}<div style="position:relative"><div class="pt">${esc(m.t)}</div><div class="py">${esc(m.y)} · ${kindName(m)}</div></div></div>`;
const stars = r => `<span class="stars" role="img" aria-label="${String(r).replace(".", ",")} von 5 Sternen">★★★★★<i style="width:${r / 5 * 100}%">★★★★★</i></span>`;
// Filmkarte: echter Link (Direktlink, neuer Tab), Titel nur einmal für Screenreader, Bewertung als Text.
const scoreTxt = v => `<span aria-hidden="true">★ </span><span class="sr">TMDB-Bewertung </span>${fmtV(v)}<span class="sr"> von 10 Punkten</span>`;
const tile = (m, why) => m ? `<a class="tile" href="${hrefOf(m)}" data-open="${m.id}">${poster(m, S.r[m.id] ? fmtS(S.r[m.id]) + "★" : "")}<span class="t">${esc(m.t)}</span><span class="tm">${esc([m.y, kindName(m)].filter(Boolean).join(" · "))}${m.v && m.vc !== 0 && released(m) ? " · " + scoreTxt(m.v) : ""}${m.d && upcoming(m) ? ` · <span class="soon">${fmtDate(m.d) || "Demnächst"}</span>` : ""}</span>${S.r[m.id] || S.w[m.id] ? `<span class="sr">${S.r[m.id] ? `Deine Bewertung: ${String(S.r[m.id]).replace(".", ",")} von 5 Sternen.` : ""}${S.w[m.id] ? " Gesehen." : ""}</span>` : ""}${OSCN[m.id] ? `<span class="sr"> Oscar-Gewinner.</span>` : ""}${SUBSIGN && subAt(m.id) ? `<span class="sr"> Läuft in deinem Abo bei ${esc(subAt(m.id).provider_name)}.</span>` : ""}${why ? `<span class="why">${why}</span>` : ""}</a>` : "";
const skel = n => `<div class="row" aria-busy="true"><span class="sr">Lädt …</span>${'<div class="skel" aria-hidden="true"></div>'.repeat(n)}</div>`;
const ago = d => d == 0 ? "heute" : d == 1 ? "gestern" : `vor ${d} Tagen`;
const THN = {auto:"Automatisch (wie dein Gerät)", light:"Hell", dark:"Dunkel"};
const theme = () => { try { return localStorage.getItem("shemflix_theme") || "auto"; } catch (e) { return "auto"; } };
const thBtn = () => { const t = theme(); return `<button class="thb" data-theme-next aria-label="Darstellung: ${THN[t]}" title="Darstellung: ${THN[t]}">${ic(t == "auto" ? "auto" : t == "light" ? "sun" : "moon", 20)}</button>`; };
// Kopfzeile. Am PC und iPad quer steht die Navigation links (sideHtml), oben bleiben Suche, Darstellung und Konto.
const hSearch = () => `<a class="search sbtn hsearch" href="/suche" data-tab="search">${ic("search",20)}<span>Film, Serie oder Person suchen</span></a>`;
const head = (sub, mid) => `<header class="top"><a class="logo" href="/" data-tab="start" aria-label="Shemflix, zur Startseite">shemflix<i></i></a>${wide() ? mid || hSearch() : ""}<div class="hact">${sub || ""}${thBtn()}${ACC ? `<button class="accb" data-acc aria-label="Mein Konto (${esc(ACC.name)})">${av(ACC.name, 36)}${wide() ? `<span class="accn" aria-hidden="true">${esc(ACC.name)}</span>` : ""}</button>` : `<button class="chip" data-auth>Anmelden</button>`}</div></header>`;
const credit = "";
const foot = () => `<footer class="foot"><nav aria-label="Rechtliches"><a href="/datenschutz">Datenschutz</a><a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a><a href="https://www.justwatch.com/de" target="_blank" rel="noopener">JustWatch</a></nav><p>Filmdaten und Bilder von TMDB. Diese App nutzt die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert. Streaming-Angebote stammen von JustWatch (über TMDB), gelten für das gewählte Land und können sich ändern. Jahresangaben sind immer das ursprüngliche Erscheinungsjahr.</p></footer>`;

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

/* ---------- Persönliche Reihen auf Start („Thriller, weil dir … gefallen hat“) ----------
   Jede Reihe hat einen eigenen Anlass: ein Genre zu einem Liebling oder hoch bewerteten Titel, mehr von dessen Regie, mit dessen Besetzung,
   das eigene Jahrzehnt, kurze Filme, die eigenen Abos, was Freunde mögen. Alles kommt aus den eigenen Bewertungen und aus TMDB, ohne KI.
   Gesehenes und Bewertetes fehlt, kein Titel steht in zwei Reihen, und was „Für dich“ schon zeigt, wird nicht wiederholt.
   Die Reihen laden erst, wenn man in ihre Nähe scrollt. Von welchen Titeln sie ausgehen, wechselt jeden Tag.
   PR.specs ist der Plan für heute, PR.rows sind die fertigen Reihen. Eine Reihe mit zu wenig Titeln erscheint gar nicht. */
const PRMAX = 16;
const PR = {key:"", specs:[], rows:[], i:0, ask:[false, false, false], shut:[false, false, false], res:[false, false, false], tw:0, busy:false, done:false, wait:0, used:new Set(), gen:new Set(), ppl:new Set(), fav:new Set(), dirQ:[], castQ:[]};
const SUBAT = {};   // Titel → Anbieter aus den eigenen Abos, bei dem er laut JustWatch läuft (aus den Reihen „Bei … für dich“)
const prOn = () => PERS() && !!H.recs && !H.err;
const prDayN = () => { const d = new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 6e4) / 864e5); };   // Tag nach Ortszeit
const rot = (a, n) => a.length ? a.slice(n % a.length).concat(a.slice(0, n % a.length)) : a;
const decName = y => (y >= 2000 ? y : y % 100) + "er";
const prFame = m => m.v + Math.log10((m.vc || 0) + 1);   // gut bewertet und bekannt
// Sortiert eine Auswahl: gut bewertet und bekannt zuerst, dazu bis zu zwei Punkte dafür, wie gut die Genres zum eigenen Geschmack passen
function prRank(a) {
  const g = taste(), gs = m => (m.g || []).reduce((s, x) => s + Math.max(0, g[x] || 0), 0), mx = Math.max(1, ...a.map(gs)), sc = new Map(a.map(m => [m.id, prFame(m) + 2 * gs(m) / mx]));
  return a.sort((x, y) => sc.get(y.id) - sc.get(x.id));
}
// Kommt für eine Reihe in Frage: mit Plakat, schon erschienen, weder gesehen noch bewertet noch ausgeblendet, kein Liebling und in keiner Reihe darüber
const prFit = m => !!m && !!m.p && released(m) && !recSkip(m.id) && !S.r[m.id] && !PR.fav.has(m.id) && !PR.used.has(m.id);
// Dazu eine Untergrenze, damit keine Reihe mit kaum bekannten oder schwach bewerteten Titeln aufgefüllt wird
const prGood = m => prFit(m) && m.v >= 6.2 && m.vc >= (m.k == "tv" ? 80 : 150);
function prInit() {
  const key = prDayN() + "|" + (ACC?.name || "") + "|" + (S.subs || []).join(",");
  if (PR.key == key) return;
  Object.assign(PR, {key, rows:[], i:0, ask:[false, false, false], shut:[false, false, false], res:[false, false, false], tw:0, done:false, wait:0, gen:new Set(), ppl:new Set(), fav:new Set(favAll()), used:new Set((H.recs || []).slice(0, 13).map(r => r.m.id))});
  PR.specs = prPlan();
  if (!PR.specs.length) PR.done = true;
}
// Das Jahrzehnt, aus dem die meisten Titel mit 4 Sternen oder mehr stammen (mindestens drei)
function prDecade() {
  const n = {};
  for (const [id, r] of Object.entries(S.r)) { const y = +S.meta[id]?.y; if (r >= 4 && y) { const o = n[Math.floor(y / 10) * 10] ||= {n:0, mv:0}; o.n++; if (kindOf(id) == "movie") o.mv++; } }
  const best = Object.entries(n).filter(e => e[1].n >= 3).sort((a, b) => b[1].n - a[1].n || a[0] - b[0])[0];
  return best ? [{k:"dec", y:+best[0], n:best[1].n, kind:best[1].mv * 2 >= best[1].n ? "movie" : "tv"}] : [];
}
// Plan für heute. Ausgangstitel sind die Lieblinge und alles mit 4,5 oder 5 Sternen (bei wenigen auch 4 Sterne).
function prPlan() {
  const day = prDayN(), favs = favAll().filter(id => S.meta[id]);
  const byR = min => Object.entries(S.r).filter(([id, r]) => r >= min && S.meta[id] && !favs.includes(id)).sort((a, b) => b[1] - a[1] || (S.rt?.[b[0]] || 0) - (S.rt?.[a[0]] || 0)).map(e => e[0]);
  let top = byR(4.5);
  if (favs.length + top.length < 6) top = byR(4);
  // Lieblinge und hoch Bewertetes wechseln sich ab; beide Listen beginnen jeden Tag einen Titel später
  const fq = rot(favs, day), tq = rot(top.slice(0, 14), day), anch = [];
  while (fq.length || tq.length) { if (fq.length) anch.push(fq.shift()); if (tq.length) anch.push(tq.shift()); }
  anch.length = Math.min(anch.length, 18);
  // Regie und Besetzung gehen vom Ende der Liste aus, damit ihr Anlass ein anderer ist als bei den Genre-Reihen daneben
  PR.dirQ = [...anch].reverse(); PR.castQ = rot(PR.dirQ, 1);
  const q = {like:anch.map(id => ({k:"like", id})), dir:anch.length ? [{k:"dir"}, {k:"dir"}] : [], cast:anch.length ? [{k:"cast"}, {k:"cast"}] : [],
    sub:rot([...(S.subs || [])].sort((a, b) => a - b), day).slice(0, 2).map(p => ({k:"sub", p})), dec:prDecade(), short:favGenres().length ? [{k:"short"}] : [], fr:ACC ? [{k:"fr"}] : []};
  const out = [];
  for (const k of ["like", "like", "sub", "dir", "like", "cast", "like", "dec", "like", "short", "sub", "like", "fr", "dir", "like", "cast"]) { const s = q[k].shift(); if (s) out.push(s); }
  return out.concat(q.like).slice(0, 26);
}
// Reihe „Mehr von …“ (Regie, Idee) oder „Mit …“ (Besetzung) zu einer Person aus einem Ausgangstitel
async function prPerson(p, id, mode) {
  PR.ppl.add(p.id);
  const cc = (await api("person/" + p.id, {append_to_response:"combined_credits"})).combined_credits || {};
  // Besetzung: keine Auftritte als sie selbst, keine Sprechrollen in Zeichentrick, keine Dokus, Talk- und Realityshows, bei Serien keine Gastrollen, bei Filmen nur die vorderen Rollen
  const raw = mode == "dir" ? (cc.crew || []).filter(c => c.job == "Director" || c.job == "Creator")
    : (cc.cast || []).filter(c => !/\b(self|himself|herself)\b/i.test(c.character || "") && !(c.genre_ids || []).some(x => [16, 99, 10763, 10764, 10767].includes(x)) && (c.media_type != "tv" || (c.episode_count || 0) >= 3) && (c.media_type != "movie" || c.order == null || c.order <= 7));
  const items = uniq(raw.map(r => norm(r)).filter(Boolean)).filter(m => prFit(m) && m.v >= 6 && m.vc >= 100 && m.id != id).sort((a, b) => prFame(b) - prFame(a));
  const t = "„" + cut(S.meta[id].t, 40) + "“";
  return items.length < 5 ? null : {key:"pr-" + mode + "-" + p.id, items, t:(mode == "dir" ? "Mehr von " : "Mit ") + p.name,
    sub:mode == "dir" ? (kindOf(id) == "tv" ? "Idee zu " : "Regie bei ") + t : "Spielt in " + t + " mit"};
}
const PRGET = {
  // „Thriller, weil dir … gefallen hat“: was TMDB zum Ausgangstitel empfiehlt, auf eines seiner Genres eingegrenzt
  async like(sp) {
    const id = sp.id, k = kindOf(id), g = taste(), d = await api(...detQ(id));
    let a = list(d.recommendations || {}, k);
    if (a.length >= 20) a = a.concat(await api(k + "/" + numOf(id) + "/recommendations", {page:2}).then(x => list(x, k), () => []));
    // Rangfolge: gut bewertet und bekannt, dazu bis zu zweieinhalb Punkte für die Reihenfolge von TMDB (vorn steht, was dem Ausgangstitel am nächsten ist)
    a = uniq(a); const pos = new Map(a.map((m, i) => [m.id, i])), sc = m => prFame(m) + 2.5 * (1 - pos.get(m.id) / 40);
    a = a.filter(prGood).sort((x, y) => sc(y) - sc(x));
    // Genre: eines des Ausgangstitels, zu dem genug Vorschläge passen. „Drama“ nur, wenn es nichts Genaueres gibt, sonst lieber eines, das heute noch keine Reihe trägt.
    const pick = (d.genres || []).map(x => x.id).filter(x => GN[x]).map(x => ({x, n:a.filter(m => m.g.includes(x)).length})).filter(c => c.n >= 6)
      .sort((p, q) => (p.x == 18) - (q.x == 18) || PR.gen.has(p.x) - PR.gen.has(q.x) || (g[q.x] || 0) - (g[p.x] || 0))[0];
    if (pick) { a = a.filter(m => m.g.includes(pick.x)); PR.gen.add(pick.x); }
    const t = "„" + cut(S.meta[id].t, 40) + "“";
    return {key:"pr-like-" + id, items:a, t:(pick ? GN[pick.x] + ", weil" : "Weil") + " dir " + t + " gefallen hat",
      sub:PR.fav.has(id) ? (k == "tv" ? "Eine deiner Lieblingsserien" : "Einer deiner Lieblingsfilme") : S.r[id] ? "Von dir mit " + fmtS(S.r[id]) + " Sternen bewertet" : ""};
  },
  async dir(sp, key) {
    for (let n = 0; n < 3 && PR.dirQ.length && PR.key == key; n++) {
      const id = PR.dirQ.shift(), d = await api(...detQ(id));
      const p = (kindOf(id) == "tv" ? d.created_by || [] : (d.credits?.crew || []).filter(c => c.job == "Director")).find(p => !S.hp?.[p.id] && !PR.ppl.has(p.id));
      const row = p && await prPerson(p, id, "dir"); if (row) return row;
    }
    return null;
  },
  async cast(sp, key) {
    for (let n = 0; n < 3 && PR.castQ.length && PR.key == key; n++) {
      const id = PR.castQ.shift();
      if (kindOf(id) == "tv") continue;   // bei Serien nennt TMDB die Besetzung der neuesten Staffel, das passt oft nicht zu dem, was man an der Serie mochte
      const d = await api(...detQ(id));
      if ((d.genres || []).some(x => x.id == 16)) continue;   // bei Zeichentrick sind es Sprecherinnen und Sprecher
      const p = (d.credits?.cast || []).slice(0, 3).find(p => !S.hp?.[p.id] && !PR.ppl.has(p.id));
      const row = p && await prPerson(p, id, "cast"); if (row) return row;
    }
    return null;
  },
  async dec(sp) {
    const k = sp.kind, f = k == "tv" ? "first_air_date" : "primary_release_date", top = favGenres();
    const get = p => api("discover/" + k, {[f + ".gte"]:sp.y + "-01-01", [f + ".lte"]:(sp.y + 9) + "-12-31", ...(top.length ? {with_genres:top.join("|")} : {}), sort_by:"vote_average.desc", "vote_count.gte":k == "tv" ? 300 : 1500, ...(p > 1 ? {page:p} : {})}).then(d => list(d, k));
    const items = prRank(uniq((await Promise.all([get(1), get(2)])).flat()).filter(prFit));
    return {key:"pr-dec-" + sp.y, items, t:"Die " + decName(sp.y) + " für dich", sub:`Du hast ${sp.n} Titel aus diesem Jahrzehnt mit 4 Sternen oder mehr bewertet`};
  },
  async short() {
    const top = favGenres();
    const get = p => api("discover/movie", {"with_runtime.gte":60, "with_runtime.lte":99, with_genres:top.join("|"), "vote_average.gte":7, "vote_count.gte":800, sort_by:"vote_count.desc", ...(p > 1 ? {page:p} : {})}).then(d => list(d, "movie"));
    const cand = prRank(uniq((await Promise.all([get(1), get(2)])).flat()).filter(prFit)).slice(0, 18), why = {};
    // Die Suche bei TMDB nimmt es mit der Laufzeit nicht genau. Deshalb zählt die Laufzeit, die auch auf der Titelseite steht; sie steht unter jedem Plakat.
    const rt = await Promise.all(cand.map(m => api("movie/" + numOf(m.id)).then(d => d.runtime || 0, () => 0)));
    const items = cand.filter((m, i) => rt[i] >= 40 && rt[i] < 100 && (why[m.id] = rt[i] + " Min"));
    return {key:"pr-short", items, t:"Kurz und gut: unter 100 Minuten", sub:"Filme nach deinem Geschmack für einen kurzen Abend", why};
  },
  // „Bei Netflix für dich“: was laut JustWatch in einem der eigenen Abos läuft und zu den Lieblingsgenres passt
  async sub(sp) {
    await loadProvs();
    if (!PROVS?.length) { PROVS = null; throw new Error("Anbieter-Liste fehlt"); }   // Abruf ausgefallen: später noch einmal versuchen, nicht als „gibt es nicht“ abhaken
    const pv = PROVS.find(x => x.provider_id == sp.p); if (!pv) return null;
    const top = favGenres();
    const q = {with_watch_providers:[sp.p, ...Object.keys(PV_ALIAS).filter(k => PV_ALIAS[k] == sp.p)].join("|"), watch_region:"DE", with_watch_monetization_types:"flatrate|free|ads", sort_by:"vote_average.desc", ...(top.length ? {with_genres:top.join("|")} : {})};
    const got = await Promise.all([api("discover/movie", {...q, "vote_count.gte":1000}).then(d => list(d, "movie")), api("discover/tv", {...q, "vote_count.gte":400}).then(d => list(d, "tv"))]);
    for (const m of got.flat()) SUBAT[m.id] = sp.p;
    // Filme und Serien im Wechsel, jeweils die passendsten zuerst
    const [mv, tv] = got.map(a => prRank(uniq(a).filter(prFit))), items = [];
    for (let i = 0; i < Math.max(mv.length, tv.length); i++) { if (mv[i]) items.push(mv[i]); if (tv[i]) items.push(tv[i]); }
    return {key:"pr-sub-" + sp.p, items, t:"Bei " + pv.provider_name + " für dich", sub:"In deinem Abo enthalten, laut JustWatch", cls:"nopv"};
  },
  // Was Freunde mit 4 Sternen oder mehr bewertet haben und man selbst noch nicht kennt
  async fr() {
    for (let i = 0; ACC && FEED == null && i < 20; i++) await new Promise(ok => setTimeout(ok, 250));   // die Daten der Freunde kommen kurz nach dem Start
    const by = new Map();
    for (const it of FEED || []) { if (!(it.r >= 4)) continue; const m = meta(it.id) || it.m; if (!m) continue; const o = by.get(m.id) || by.set(m.id, {m:{b:"", s:"", g:[], ...m}, f:[], r:0}).get(m.id); if (!o.f.includes(it.f)) o.f.push(it.f); o.r = Math.max(o.r, it.r); }
    const rows = [...by.values()].filter(o => prFit(o.m)).sort((a, b) => b.f.length - a.f.length || b.r - a.r), why = {};
    for (const o of rows) why[o.m.id] = o.f.length > 1 ? o.f[0] + " und " + (o.f.length - 1) + (o.f.length == 2 ? " weiterer" : " weitere") : o.f[0] + " · " + fmtS(o.r) + "★";
    return {key:"pr-fr", items:rows.map(o => o.m), t:"Von Freunden geliebt, für dich neu", sub:"Von deinen Freunden mit 4 Sternen oder mehr bewertet", why, min:4};
  },
};
// Die Reihen stehen an vier Plätzen: drei kleine zwischen den bestehenden Abschnitten (je zwei Reihen) und der Rest ganz unten.
// Ein Platz bekommt nur Reihen, wenn er beim Näherkommen noch nicht über dem sichtbaren Bereich liegt. Wer schneller wischt, als geladen wird,
// findet diese Reihen weiter unten: So schiebt sich nie etwas über dem Bild ein, und die Seite springt nicht.
const prAt = i => PR.rows.filter(r => r.sl == i);
// Zu spät für einen Platz: Er liegt schon über dem Bild oder in dessen oberem Teil (dort würde eine neue Reihe wegschieben, was man gerade ansieht). Ganz oben auf der Seite baut sie sich noch auf, da stört es nicht.
const prLate = top => top < (scrollY < 40 ? 0 : innerHeight * .6);
const prNext = () => { for (let i = 0; i < 3; i++) if (PR.ask[i] && !PR.shut[i] && prAt(i).length < 2) return i; return prAt(3).length < PR.tw ? 3 : -1; };
// Lädt Reihen nach Plan, solange ein Platz welche braucht. Fällt die Verbindung aus, bleibt die Reihe im Plan und wird später noch einmal versucht.
async function prRun() {
  if (PR.busy) return;
  PR.busy = true;
  const key = PR.key;
  renderSoon();   // Platzhalter zeigen
  try {
    let at;
    while (PR.key == key && PR.rows.length < PRMAX && PR.i < PR.specs.length && (at = prNext()) >= 0) {
      const sp = PR.specs[PR.i++];
      let row = null;
      try { row = await PRGET[sp.k](sp, key); }
      catch (e) { if (PR.key != key) break; const off = navigator.onLine === false; if (!off) sp.f = (sp.f || 0) + 1; if (off || sp.f < 3) { PR.i--; PR.wait = Date.now() + 8000; break; } }   // ohne Netz zählt der Versuch nicht
      if (PR.key != key) break;
      if (row) row.items = row.items.filter(prShown);   // was gerade ohnehin nicht gezeigt würde, zählt nicht mit: Sonst gälte ein Platz als gefüllt, an dem nichts steht
      if (row && row.items.length >= (row.min || 5)) { row.items = row.items.slice(0, 20); row.sl = at < 3 && PR.shut[at] ? 3 : at; for (const m of row.items) { PR.used.add(m.id); DETmeta(m); } PR.rows.push(row); renderSoon(); }
    }
  } finally {
    PR.busy = false;
    if (PR.key == key && (PR.i >= PR.specs.length || PR.rows.length >= PRMAX)) PR.done = true;
    renderSoon();
  }
}
// Eine Marke kommt in die Nähe des sichtbaren Bereichs: Ihr Platz möchte Reihen. Ist es dafür schon zu spät, bleibt er leer.
function prSeen(i, late) {
  if (!prOn()) return;
  prInit();
  if (i < 3) { if (PR.shut[i] || prAt(i).length >= 2) return; if (!PR.ask[i]) { if (late) { PR.shut[i] = true; return; } PR.ask[i] = true; renderSoon(); } }   // gleich zeichnen: Der Platzhalter hält den Platz frei, auch wenn der Lader noch mit den Reihen davor beschäftigt ist
  else PR.tw = Math.max(PR.tw, prAt(3).length + 3);
  if (!PR.done && !PR.busy && Date.now() >= PR.wait && prNext() >= 0) prRun();
}
const PRIO = "IntersectionObserver" in window ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) prSeen(+e.target.dataset.prs, prLate(e.boundingClientRect.top)); }, {rootMargin:"700px 0px"}) : null;
// Abo-Zeichen am Plakat: Für Titel in den Reihen, die wirklich ins Bild kommen, fragt die App einmal nach, wo sie laufen (dieselbe Abfrage wie bei „Wo ansehen“).
// So fehlt das Zeichen nicht bei Titeln, die nur noch niemand geöffnet hat. Ohne eigene Abos fragt sie nichts.
const PVQ = [], PVTRY = new Set();
let PVN = 0;
const pvNeed = id => !!id && !PV[id] && SUBAT[id] == null && !PVTRY.has(id);
function pvPump() {
  while (PVN < 4 && PVQ.length) {
    const id = PVQ.shift();
    PVN++;
    api(kindOf(id) + "/" + numOf(id) + "/watch/providers").then(d => { PV[id] = pvOf(d.results?.DE); if (subAt(id)) renderSoon(); }, () => {}).then(() => { PVN--; pvPump(); });
  }
}
const PVIO = "IntersectionObserver" in window ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { PVIO.unobserve(e.target); const id = e.target.dataset.open; if (pvNeed(id)) { PVTRY.add(id); PVQ.push(id); } } pvPump(); }, {rootMargin:"200px 0px"}) : null;
function prWatch() {
  if (PVIO) { PVIO.disconnect(); for (const id of PVQ.splice(0)) PVTRY.delete(id); if (!sheetFn && S.subs?.length && (tab == "start" || tab == "movies" || tab == "series")) for (const e of document.querySelectorAll("#app .row:not(.nopv) > .tile[data-open]")) if (pvNeed(e.dataset.open)) PVIO.observe(e); }
  if (!PRIO) return;
  PRIO.disconnect();
  if (tab == "start" && !sheetFn) for (const e of document.querySelectorAll("#app .prsent")) PRIO.observe(e);   // hinter einem offenen Fenster lädt nichts nach
}
// Platzhalter aus denselben Bausteinen wie eine echte Reihe und mit der Überschrift, die voraussichtlich kommt (unsichtbar, nur für die Zeilenzahl):
// So ist er so hoch wie die Reihe, die ihn ersetzt, und darunter verrutscht beim Austausch nichts.
let PRSKI = 0;   // welche Reihe aus dem Plan der nächste Platzhalter vertritt
const prGuess = sp => !sp ? ["", ""] : sp.k == "like" ? [`Thriller, weil dir „${S.meta[sp.id]?.t || ""}“ gefallen hat`, "Einer deiner Lieblingsfilme"] : sp.k == "dir" ? ["Mehr von Vorname Nachname", "Regie"] : sp.k == "cast" ? ["Mit Vorname Nachname", "Spielt mit"]
  : sp.k == "sub" ? ["Bei Netflix für dich", "In deinem Abo enthalten, laut JustWatch"] : sp.k == "dec" ? [`Die ${sp.y}er für dich`, `Du hast ${sp.n} Titel aus diesem Jahrzehnt mit 4 Sternen oder mehr bewertet`]
  : sp.k == "short" ? ["Kurz und gut: unter 100 Minuten", "Filme nach deinem Geschmack für einen kurzen Abend"] : ["Von Freunden geliebt, für dich neu", "Titel, die deine Freunde hoch bewertet haben"];
function prSkel(n) {
  let h = "";
  for (let i = 0; i < n; i++) {
    const sp = PR.specs[PRSKI++], [t, sub] = prGuess(sp), why = sp && (sp.k == "short" || sp.k == "fr");
    h += `<div class="sec"><div><h2>${esc(t) || "&nbsp;"}</h2><p>${esc(sub) || "&nbsp;"}</p></div></div><div class="row">${`<div class="tile"><div class="poster sk"></div><span class="t">&nbsp;<br>&nbsp;</span><span class="tm">&nbsp;</span>${why ? `<span class="why">&nbsp;</span>` : ""}</div>`.repeat(6)}</div>`;
  }
  return h ? `<div class="prsk" aria-hidden="true">${h}</div>` : "";
}
const prMark = i => { if (!PRIO) setTimeout(() => prSeen(i, false), 0); return `<div class="prsent" data-prs="${i}"></div>`; };
let PRHIDE = new Set();   // was „Für dich“ und der große Titel darüber gerade zeigen: steht nicht noch einmal in einer Reihe darunter
const prShown = m => !recSkip(m.id) && !PRHIDE.has(m.id);
function prRowHtml(r) {
  const items = r.items.filter(prShown);
  if (items.length < 3) return "";
  return `<section class="prs" aria-labelledby="h-${r.key}"><div class="sec"><div><h2 id="h-${r.key}">${esc(r.t)}</h2>${r.sub ? `<p>${esc(r.sub)}</p>` : ""}</div></div>${rowWrap(r.key, r.t, items.map(m => tile(m, r.why?.[m.id] ? esc(r.why[m.id]) : "")).join(""), r.cls)}</section>`;
}
// Platz i zwischen den bestehenden Abschnitten. Fehlen noch Reihen, steht dort eine Marke und, sobald sie laden, ein Platzhalter in gleicher Höhe.
function prSlot(i) {
  if (!prOn()) return "";
  prInit();
  let rows = prAt(i);
  // Bevor hier zum ersten Mal etwas erscheint: Ist der Platz inzwischen nach oben aus dem Bild gewandert, bleibt er leer und seine Reihen stehen ganz unten.
  if (!PR.res[i] && !PR.shut[i] && (rows.length || (PR.busy && PR.ask[i]))) {
    const e = tab == "start" ? document.querySelector(`#app .prsent[data-prs="${i}"]`) : null;
    if (e && prLate(e.getBoundingClientRect().top)) { PR.shut[i] = true; for (const r of rows) r.sl = 3; rows = []; } else PR.res[i] = true;
  }
  const h = rows.map(prRowHtml).join("");
  if (PR.done || PR.shut[i] || rows.length >= 2) return h;
  return h + prSkel(PR.busy && PR.ask[i] ? 2 - rows.length : 0) + prMark(i);
}
// Alle weiteren Reihen ganz unten: je drei auf einmal, sobald man dort ankommt. Nach je vier persönlichen Reihen steht eine allgemeine dazwischen.
function prTail() {
  if (!prOn()) return "";
  prInit();
  const G = ["top-filme", "beliebte-serien", "top-serien", "laeuft-gerade"], rows = prAt(3);
  let h = "", n = 0;
  rows.forEach((r, i) => { h += prRowHtml(r); if ((i + 1) % 4 == 0 && G[n]) h += rowSec(G[n++]); });
  if (PR.done) return h + (PR.rows.length ? `<p class="note prend">Das waren deine Reihen für heute. Mit jeder Bewertung werden sie treffender.</p>` : "");
  return h + prSkel(PR.busy ? Math.min(PR.tw - rows.length, 3) : 0) + prMark(3);
}

// Großer Titel oben („Für dich“): jeden Tag ein anderer. Genommen wird die beste Empfehlung, die dort noch nicht stand; waren alle schon
// dran, die am längsten zurückliegende. S.hh = {Tag: Titel} merkt sich das im Konto, damit Handy und PC am selben Tag denselben zeigen.
// Mit dem Umschalter „Filme“ oder „Serien“ gilt die Wahl je Art (Tag + "m" oder "t"), außer der Titel des Tages passt schon.
let HERO = null;
const HHMAX = 60;
function heroPick(recs) {
  const d = isoDay(Date.now()), key = d + (RECK ? RECK[0] : ""), fits = r => r && r.m.b && (!RECK || r.m.k == RECK) && !recSkip(r.m.id);
  if (HERO && HERO.d == d && (HERO.key == key || !HERO.key.slice(10)) && fits(HERO.r)) return HERO.r;
  // Kurz auf den Abgleich mit dem Konto warten: Vielleicht hat ein anderes Gerät den Titel für heute schon gewählt
  if (ACC && !synced && performance.now() < 4000) { if (!heroPick.t) heroPick.t = setTimeout(renderSoon, Math.max(50, 4050 - performance.now())); return null; }
  const hh = S.hh || {}, find = id => id && (recs.find(r => r.m.id == id) || RECBEST.get(id)), L = recs.filter(fits);
  let r = [hh[d], hh[key]].map(find).find(fits);
  if (!r) {
    if (!L.length) return recs[0] || null;   // keine Empfehlung mit großem Bild
    const last = {}; for (const [k, id] of Object.entries(hh)) if (k.slice(0, 10) != d && (last[id] || "") < k) last[id] = k;
    r = L.find(x => !last[x.m.id]) || [...L].sort((a, b) => last[a.m.id] < last[b.m.id] ? -1 : 1)[0];
    const keys = Object.keys(hh).sort().slice(-(HHMAX - 1)); S.hh = Object.fromEntries(keys.map(k => [k, hh[k]])); S.hh[key] = r.m.id;
    setTimeout(save);   // nicht mitten im Zeichnen speichern
  }
  HERO = {d, key:hh[d] == r.m.id ? d : key, r};
  return r;
}

function pStart() {
  const seen = Object.keys(S.w).length, nR = Object.keys(S.r).length, pers = PERS();
  const recsRow = pers ? recRow() : null, recs = pers ? (recsRow?.length ? recsRow : H.recs) : null, nF = favAll().length;
  if (!pers) loadRow("angesagt");
  // Solange die Empfehlungen noch laden, steht oben ein Platzhalter und nicht kurz ein fremder Titel
  const heroR = recs?.length ? heroPick(recs) : null, heroT = ROWS.angesagt?.items, hero = heroR ? heroR.m : pers && !H.err && (!recs || recs.length) ? null : heroT?.find(m => m.b) || heroT?.[0];
  const skip = new Set(hero ? [hero.id] : []);
  PRSKI = PR.i - (PR.busy ? 1 : 0);
  PRHIDE = new Set(pers ? [...skip, ...(recsRow || []).filter(r => !skip.has(r.m.id)).slice(0, 12).map(r => r.m.id)] : []);
  const fr = FEED?.filter(it => it.r >= 4) || [], rvs = ACC ? (FEED || []).filter(it => (it.x || it.l) && !hid(it.f, it.id)) : [];
  const cont = watching().filter(([id]) => !S.st?.[id]);
  const pill = seen ? `<span class="pill">${ic("eye",16)} ${seen} gesehen</span>` : "", h1 = `<h1 class="sr">Shemflix: Filme und Serien gemeinsam entdecken</h1>`;
  const W = wide(), heroWhy = W && heroR ? heroR.why || "" : "";   // am PC steht unter dem großen Titel, warum er empfohlen wird
  const heroH = (hero ? `<section class="hero" aria-labelledby="hero-t"><div class="bg${COLD && sheetFn ? " skelh" : ""}">${COLD && sheetFn ? "" : hero.b ? `<img src="${IMG}w1280${esc(hero.b)}" srcset="${IMG}w780${esc(hero.b)} 780w, ${IMG}w1280${esc(hero.b)} 1280w" sizes="(min-width:1100px) 1068px, 100vw" alt="" fetchpriority="high" decoding="async">` : art(hero)}</div><div class="in"><p class="tag">${heroR ? "Für dich" : "Gerade angesagt"} · ${esc([hero.y, kindName(hero)].filter(Boolean).join(" · "))}${hero.v ? " · " + scoreTxt(hero.v) : ""}</p><h2 id="hero-t"><a class="herol" href="${hrefOf(hero)}" data-open="${hero.id}">${esc(hero.t)}</a></h2><p>${esc(cut(hero.s || "", 200))}</p>${heroWhy ? `<p class="hwhy">${ic("heart",14)} ${esc(heroWhy)}</p>` : ""}<div class="btns"><a class="btn" href="${hrefOf(hero)}" data-open="${hero.id}" data-where>${ic("tv",18)} Wo ansehen?</a><button class="btn g" data-wl="${hero.id}" aria-pressed="${!!S.wl[hero.id]}">${ic("book",18)} ${S.wl[hero.id] ? "Gemerkt" : "Merken"}</button></div></div></section>`
     : ROWS.angesagt?.err && (!pers || H.err) ? "" : `<div class="hero skelh" aria-hidden="true"></div>`);
  const ctaH = `<section class="cta" aria-labelledby="cta-t"><div><h2 id="cta-t">Finde in 30 Sekunden deinen nächsten Film</h2><p>Wähle Stimmung, verfügbare Zeit und Genre und erhalte drei passende Vorschläge.</p></div><button class="btn big" data-tonight>${ic("dice",20)} Empfehlungen starten</button></section>`;
  const newsH = newsHtml();
  const contH = (cont.length ? `<section aria-labelledby="h-weiter"><div class="sec"><div><h2 id="h-weiter">Weiterschauen</h2><p>Serien, bei denen du mittendrin bist</p></div></div>${rowWrap("weiter", "Weiterschauen", cont.slice(0, 12).map(([id, e]) => tile(S.meta[id], e.e == 0 ? `Weiter mit Staffel ${e.s}` : `Staffel ${e.s}, Folge ${e.e}`)).join(""))}</section>` : "");
  const persH = (pers ? (H.err ? errBox(H.err, "data-retry") : rowSec("fuer-dich", {items:recsRow?.map(r => Object.assign({}, r.m, {why:r.why})), wait:!!RECK, skip, pre:reckChips(), empty:recEmpty(), sub:`Aus deinen ${nR} Bewertungen${nF ? ` und ${nF} ${nF == 1 ? "Liebling" : "Lieblingen"}` : ""}${S.subs?.length && S.onlySubs ? ", deine Abos zuerst" : ""}`}))
     : rowSec("top-filme", {t:"Beliebte Empfehlungen", sub:nR ? `Persönliche Tipps ab 5 Bewertungen, dir fehlen noch ${5 - nR}` : "Bewerte 5 Titel, dann bekommst du persönliche Empfehlungen", skip}));
  // Persönliche Reihen stehen in kleinen Gruppen zwischen den bestehenden Abschnitten, der Rest folgt ganz unten und lädt beim Scrollen nach.
  const midH = prSlot(0) + aiSection() +
   oscarRow(skip) + prSlot(1) +
   rowSec("angesagt", {why:(m, i) => "Platz " + (i + 1), skip}) + prSlot(2) +
   rowSec("demnaechst");
  const frH = `<section aria-labelledby="h-fr"><div class="sec"><h2 id="h-fr">Deine Freunde lieben gerade</h2></div>` + (!ACC ? joinCard() : FEED == null ? skel(4) : fr.length ? rowWrap("fr", "Deine Freunde lieben gerade", fr.map(it => tile(meta(it.id) || it.m, `${esc(it.f)} · ${String(it.r).replace(".", ",")}★${it.t ? " · " + agoT(it.t) : ""}`)).join("")) : `<p class="empty">Noch nichts da. Füge unter „Freunde“ deine Leute hinzu.</p>`) + `</section>`;
  const rvsH = (rvs.length ? `<section aria-labelledby="h-frv"><div class="sec"><h2 id="h-frv">Neue Kritiken von Freunden</h2></div><div class="list">${rvs.slice(0, RVALL ? 20 : 3).map(rvCard).join("")}</div>${rvs.length > 3 && !RVALL ? `<p style="margin:10px 0 0"><button class="chip" data-rvall>Mehr Kritiken anzeigen</button></p>` : ""}</section>` : "");
  if (W) {
    // PC und iPad quer: großer Titel, daneben „Finde in 30 Sekunden“ und was Freunden zuletzt gefiel; „Weiterschauen“ als Karten
    const frC = `<section class="card frc" aria-labelledby="h-frc"><h2 id="h-frc">Deine Freunde lieben gerade</h2>${!ACC ? `<p class="note">Mit einem Konto siehst du hier, was deinen Freunden zuletzt gefallen hat.</p><div><button class="btn g" data-auth>Kostenloses Konto erstellen</button></div>` : FEED == null ? `<p class="note">Lädt …</p>` : fr.length ? `<div class="list">${fr.slice(0, 4).map(it => { const m = meta(it.id) || it.m; return `<button class="li frci" data-open="${esc(m.id)}"><span class="frp">${poster(m)}</span><span class="m"><b>${esc(m.t)}</b><span>${esc(it.f)} · ${String(it.r).replace(".", ",")}★${it.t ? " · " + agoT(it.t) : ""}</span></span></button>`; }).join("")}</div>` : `<p class="note">Noch nichts da. Füge unter „Freunde“ deine Leute hinzu.</p>`}</section>`;
    // Die Karte oben zeigt schon die ersten vier. Weiter unten steht deshalb nur, was darüber hinausgeht, und für Gäste die Übersicht, was ein Konto bringt (ohne dieselbe Überschrift ein zweites Mal).
    const frW = !ACC ? `<section class="joinw" id="s-join" aria-label="Was ein kostenloses Konto bringt">${joinCard()}</section>`
      : fr.length > 4 ? `<section aria-labelledby="h-fr"><div class="sec"><h2 id="h-fr">Mehr von deinen Freunden</h2></div>${rowWrap("fr", "Mehr von deinen Freunden", fr.slice(4).map(it => tile(meta(it.id) || it.m, `${esc(it.f)} · ${String(it.r).replace(".", ",")}★${it.t ? " · " + agoT(it.t) : ""}`)).join(""))}</section>` : "";
    const contW = cont.length ? `<section aria-labelledby="h-weiter"><div class="sec"><div><h2 id="h-weiter">Weiterschauen</h2><p>Serien, bei denen du mittendrin bist</p></div></div><div class="wgrid">${cont.slice(0, 6).map(([id, e]) => contCard(id, e)).join("")}</div></section>` : "";
    return head(pill) + h1 + `<div class="st1">${heroH}<div class="stside">${ctaH}${frC}</div></div>` + newsH + contW + persH + midH + frW + rvsH + rowSec("serien-trend") + prTail() + homeBanner();
  }
  return head(pill) +
   h1 +
   `<a class="search sbtn" href="/suche" data-tab="search">${ic("search",20)}<span>Film, Serie oder Person suchen</span></a>` +
   heroH + ctaH + newsH + contH + persH + midH + frH + rvsH + rowSec("serien-trend") + prTail() + homeBanner();
}
// Karte unter „Weiterschauen“ (große Bildschirme): Plakat, Stand, Fortschritt und ein Knopf für die nächste Folge
const contCard = (id, e) => { const m = S.meta[id], pct = e.tot ? Math.min(100, e.n / e.tot * 100) : null;
  return `<div class="card wcard"><a class="wl" href="${hrefOf(m)}" data-open="${id}"><span class="wp">${poster(m, "", "64px")}</span><span class="m"><b>${esc(m.t)}</b><span>${e.e == 0 ? `Weiter mit Staffel ${e.s}` : `Staffel ${e.s}, Folge ${e.e}`}${e.tot ? ` · ${e.n} von ${e.tot} Folgen` : ""}</span>${pct == null ? "" : `<span class="bar" aria-hidden="true"><i style="width:${pct}%"></i></span>`}</span></a><button class="wok" data-epnext="${id}" aria-label="Nächste Folge von ${esc(m.t)} als gesehen abhaken" title="Nächste Folge gesehen">${ic("check",20)}</button></div>`; };
function pMovies() {
  return head() + `<div class="phead"><h1>Filme</h1><p class="note">Beliebt, top bewertet und bald im Kino oder Stream</p></div>` +
   `<div class="chips">${CH.filter(c => typeof c[1] == "number").map(c => `<a class="chip" href="/suche" data-genre="${esc(c[0])}">${esc(c[0])}</a>`).join("")}</div>` +
   rowSec("beliebte-filme") + rowSec("top-filme") + oscarRow() + rowSec("demnaechst");
}
function pSeries() {
  return head() + `<div class="phead"><h1>Serien</h1><p class="note">Beliebt, top bewertet und mit neuen Folgen</p></div>` +
   rowSec("beliebte-serien") + rowSec("top-serien") + rowSec("laeuft-gerade") + rowSec("serien-trend");
}
const CH = [["Alle", null], ["Filme", "movie/popular"], ["Serien", "tv/popular"], ["Action", 28], ["Komödie", 35], ["Drama", 18], ["Thriller", 53], ["Horror", 27], ["Science Fiction", 878], ["Animation", 16], ["Krimi", 80], ["Liebesfilm", 10749], ["Dokumentarfilm", 99]];
let srT, SRFIX = null, SRP = [], SRBUSY = false, SRWHY = {};
let SRN = -1;   // Mehrfachauswahl: So viele Treffer am Anfang passen zu allem (-1 = keine Mehrfachauswahl)
// Genres, die zur Eingabe passen (z. B. „thri“ → Thriller)
const genreHits = n => { n = nz(n); if (n.length < 3) return []; return CH.filter(c => typeof c[1] == "number" && nz(c[0]).startsWith(n)).map(c => c[0]); };
/* Suchfilter: oben vier Schnellfilter und die Genres, alles Weitere unter „Alle Filter“.
   Genres, Stimmungen und Anime-Themen lassen sich mehrfach wählen, wie bei „Was schauen wir heute?“.
   Der Stand steht auch in der Adresse (/suche?typ=film&genre=krimi,thriller), damit sich eine Suche teilen lässt.
   Die Listen (genres, moods, ats) nie an Ort und Stelle ändern, immer durch eine neue ersetzen: F0 teilt sie sich mit F. */
const F0 = {kind:"", subs:false, rt:"", genres:[], moods:[], year:"", lang:"", land:"", min:0, seen:"", prov:0, status:"", fr:false, anime:false, ats:[], season:false, sort:""};
let F = {...F0}, FOPEN = false;
const FRT = [["u90","Unter 90 Min."],["u120","Unter 2 Std."],["o120","Über 2 Std."]];
const FYEAR = [["2020","2020er"],["2010","2010er"],["2000","2000er"],["1990","1990er"],["1980","1980er"],["alt","Vor 1980"]];
const FLANG = [["de","Deutsch"],["en","Englisch"],["fr","Französisch"],["es","Spanisch"],["it","Italienisch"],["sv","Schwedisch"],["da","Dänisch"],["tr","Türkisch"],["ja","Japanisch"],["ko","Koreanisch"],["zh","Chinesisch"],["hi","Hindi"]];
const FLAND = [["DE","Deutschland"],["AT","Österreich"],["CH","Schweiz"],["US","USA"],["GB","Großbritannien"],["FR","Frankreich"],["IT","Italien"],["ES","Spanien"],["SE","Schweden"],["DK","Dänemark"],["TR","Türkei"],["JP","Japan"],["KR","Südkorea"],["IN","Indien"],["CA","Kanada"],["AU","Australien"]];
/* Anime: Animation mit Originalsprache Japanisch. Die Themen sind Schlagwörter von TMDB (Nummern an bekannten Titeln geprüft).
   Thema, Season und Sortierung gibt es nur, solange „Anime“ an ist. */
const ANIME_KW = 210024, FAT = [["207826","Shōnen"],["195668","Seinen"],["206437","Shōjo"],["229074","Josei"],["237451","Isekai"],["9840","Romance"],["9914","Slice of Life"],["6075","Sport"],["10046","Mecha"],["292887","Magical Girl"],["6152","Übernatürlich"],["272553","Psychologisch"]];
const ANIME_NO = "155477|198385|325693";   // softcore, hentai, erotica: TMDB zählt sie nicht als „adult“
const FSORT = [["wert","Best bewertet"],["neu","Neueste zuerst"]], CRUNCHY = 283;
const ANIME_OFF = {anime:false, ats:[], season:false, sort:""};
// Anime-Seasons sind Quartale (Winter ab Januar, Frühling ab April …)
const seasonSpan = () => { const d = new Date(), y = d.getFullYear(), a = Math.floor(d.getMonth() / 3) * 3 + 1, z = n => String(n).padStart(2, "0"); return [`${y}-${z(a)}-01`, `${y}-${z(a + 2)}-${a == 1 || a == 10 ? 31 : 30}`]; };
const inSeason = d => { const [a, b] = seasonSpan(); return !!d && d >= a && d <= b; };
const animeToggle = () => F.anime ? {...ANIME_OFF, prov:F.prov == CRUNCHY ? 0 : F.prov} : {anime:true, lang:"", land:"", genres:F.genres.filter(i => GENRES[i][1][0] != 16)};
// „anime“ oder ein Thema ins Suchfeld getippt: als Filter anbieten
const animeHits = n => { n = nz(n); if (n.length < 3 || F.anime) return []; return [...("anime".startsWith(n) ? [["", "Anime"]] : []), ...FAT.filter(t => nz(t[1]).startsWith(n) || nz(t[1]).replace("o", "ou").startsWith(n)).map(t => [t[0], "Anime: " + t[1]])]; };
const slugOf = t => nz(t).replace(/ /g, "-");
const fCount = () => Object.keys(F0).reduce((n, k) => n + (Array.isArray(F0[k]) ? F[k].length : F[k] !== F0[k] ? 1 : 0), 0);
// Jedes gewählte Genre und jede Stimmung ist ein Kriterium: die Genre-Nummern, von denen ein Titel dieser Art eine haben muss
const critOf = k => { const col = k == "movie" ? 1 : 2; return [...F.genres.map(i => GENRES[i][col]), ...F.moods.map(i => MOODS[i][col])]; };
const nCrit = () => F.genres.length + F.moods.length;
const critHits = m => critOf(m.k).filter(c => c.some(g => (m.g || []).includes(g))).length;
/* Passt ein Titel zu allem? Jedes Kriterium braucht eine eigene Genre-Nummer, solange es noch eine andere zur Wahl hat.
   Beispiel Serien: „Thriller“ heißt dort Krimi oder Mystery. Mit „Krimi“ zusammen gewählt, muss es also Krimi und Mystery sein, sonst zählte jeder Krimi doppelt. */
const byLen = cs => [...cs].sort((a, b) => a.length - b.length);
const critAll = m => { const used = [], has = m.g || []; return byLen(critOf(m.k)).every(c => { const free = c.find(g => has.includes(g) && !used.includes(g)); if (free != null) return used.push(free); return c.length > 0 && c.every(g => used.includes(g)); }); };
// Mehr als eines gewählt: Titel, die zu allem passen, stehen oben; darunter die, die nur zu einem Teil passen
const multi = () => nCrit() > 1 || F.ats.length > 1;
const fNames = () => [...F.ats.map(a => FAT.find(t => t[0] == a)[1]), ...F.genres.map(i => GENRES[i][0]), ...F.moods.map(i => MOODS[i][0])];
const genreIdx = name => { const id = CH.find(c => c[0] == name)?.[1]; return typeof id == "number" ? GENRES.findIndex(g => g[1].includes(id)) : -1; };
function searchQS() {
  const p = new URLSearchParams(), n = q.trim();
  if (n) p.set("q", n);
  if (F.kind) p.set("typ", F.kind == "tv" ? "serie" : "film");
  if (F.subs) p.set("abos", "1");
  if (F.rt) p.set("dauer", F.rt);
  if (F.genres.length) p.set("genre", F.genres.map(i => slugOf(GENRES[i][0])).join(","));
  if (F.moods.length) p.set("stimmung", F.moods.map(i => slugOf(MOODS[i][0])).join(","));
  if (F.year) p.set("jahr", F.year);
  if (F.lang) p.set("sprache", F.lang);
  if (F.land) p.set("land", F.land);
  if (F.min) p.set("ab", F.min);
  if (F.seen) p.set("gesehen", F.seen == "no" ? "nein" : "ja");
  if (F.prov) p.set("dienst", F.prov);
  if (F.status) p.set("status", F.status == "run" ? "laeuft" : "beendet");
  if (F.fr) p.set("freunde", "1");
  if (F.anime) p.set("anime", "1");
  if (F.ats.length) p.set("thema", F.ats.map(a => slugOf(FAT.find(t => t[0] == a)[1])).join(","));
  if (F.season) p.set("season", "aktuell");
  if (F.sort) p.set("sortieren", F.sort);
  const t = p.toString().replace(/%2C/g, ","); return t ? "?" + t : "";
}
// Adresse → Suche. Unbekannte Werte fallen weg; „In meinen Abos“ und „Von Freunden“ gelten nur, wenn es bei dir Abos bzw. ein Konto gibt.
function readSearchUrl() {
  const p = new URLSearchParams(location.search), has = (l, v) => l.some(x => x[0] == v) ? v : "";
  // mehrere Werte mit Komma: genre=krimi,thriller
  const many = (key, find) => [...new Set((p.get(key) || "").split(",").map(find).filter(x => x !== "" && x != null && x !== -1))];
  const nq = (p.get("q") || "").slice(0, 100);
  const nf = {...F0, kind:{film:"movie", serie:"tv"}[p.get("typ")] || "", subs:p.get("abos") == "1" && S.subs?.length > 0, rt:has(FRT, p.get("dauer")),
    genres:many("genre", v => GENRES.findIndex(g => slugOf(g[0]) == v)), moods:many("stimmung", v => MOODS.findIndex(m => slugOf(m[0]) == v)),
    year:has(FYEAR, p.get("jahr")), lang:has(FLANG, p.get("sprache")), land:has(FLAND, p.get("land")), min:[6, 7, 8].includes(+p.get("ab")) ? +p.get("ab") : 0,
    seen:{nein:"no", ja:"yes"}[p.get("gesehen")] || "", prov:/^\d{1,5}$/.test(p.get("dienst") || "") ? +p.get("dienst") : 0, status:{laeuft:"run", beendet:"end"}[p.get("status")] || "", fr:p.get("freunde") == "1" && !!ACC};
  if (p.get("anime") == "1") Object.assign(nf, {anime:true, ats:many("thema", v => FAT.find(t => slugOf(t[1]) == v)?.[0]), genres:nf.genres.filter(i => GENRES[i][1][0] != 16), season:p.get("season") == "aktuell", sort:has(FSORT, p.get("sortieren")), lang:"", land:""});
  if (nq.trim() == q.trim() && JSON.stringify(nf) == JSON.stringify(F)) return;   // z. B. zurück aus einem Titel: Treffer bleiben stehen
  q = nq; F = nf; SR = null; srKey = "";
}
const FSEL = {"f-year":["year"], "f-min":["min", v => +v || 0], "f-seen":["seen"], "f-prov":["prov", v => +v || 0], "f-status":["status"], "f-lang":["lang"], "f-land":["land"], "f-sort":["sort"]};
const syncSearchUrl = () => { if (tab == "search" && !sheetFn && location.pathname == "/suche" && location.search != searchQS()) history.replaceState(history.state, "", "/suche" + searchQS()); };
function setF(patch) { Object.assign(F, patch); SR = null; srKey = ""; render(); syncSearchUrl(); }
/* Ohne Suchwort filtert TMDB selbst („discover“). TMDB verbindet Genres mit Komma (und) oder Strich (oder), gemischt geht es nicht.
   all = true: Titel, die zu jedem gewählten Genre, jeder Stimmung und jedem Thema passen. Sonst: Titel, die zu mindestens einem passen. */
function discParams(k, all) {
  const crit = critOf(k), have = crit.filter(c => c.length);
  if (crit.length && (all ? have.length < crit.length : !have.length)) return null;   // dieses Genre gibt es für die Art nicht
  if (k == "tv" && F.rt == "o120" || k == "movie" && (F.status || F.season)) return null;
  const p = {sort_by:"popularity.desc", "vote_count.gte":F.min ? (k == "movie" ? 300 : 150) : 40, include_adult:"false"};
  // „und“: von jedem Kriterium eine eigene Nummer (siehe critAll). „oder“: alle Nummern.
  const g = []; if (all) { for (const c of byLen(have)) { const x = c.find(x => !g.includes(x)); if (x != null) g.push(x); } } else g.push(...new Set(have.flat()));
  if (g.length) p.with_genres = g.join(all ? "," : "|");
  if (F.anime) {
    p.with_original_language = "ja"; p.without_keywords = ANIME_NO; let kw = F.ats.join(all ? "," : "|");
    if (all || g.length < 2) p.with_genres = [...new Set([16, ...g])].join(",");
    // „eins von mehreren Genres“ und „Animation“ gehen nicht zusammen: dann grenzt das Schlagwort „Anime“ ein.
    // Bei mehreren Themen geht auch das nicht, dort bleiben Sprache und die Prüfung auf Animation im Browser.
    else if (F.ats.length < 2) kw = [...F.ats, ANIME_KW].join(",");
    if (kw) p.with_keywords = kw;
    if (!F.min) p["vote_count.gte"] = F.sort == "wert" ? 100 : F.season || F.sort == "neu" ? 3 : 30;   // Anime haben bei TMDB weniger Stimmen
    if (F.season) [p["air_date.gte"], p["air_date.lte"]] = seasonSpan();
    if (F.sort == "wert") p.sort_by = "vote_average.desc";
  }
  if (k == "movie" && F.rt) { if (F.rt == "o120") p["with_runtime.gte"] = 120; else { p["with_runtime.gte"] = 40; p["with_runtime.lte"] = F.rt == "u90" ? 89 : 119; } }
  if (F.year) { const d = k == "movie" ? "primary_release_date" : "first_air_date"; if (F.year != "alt") p[d + ".gte"] = F.year + "-01-01"; p[d + ".lte"] = (F.year == "alt" ? 1979 : +F.year + 9) + "-12-31"; }
  if (F.sort == "neu") { const d = k == "movie" ? "primary_release_date" : "first_air_date", t = isoDay(Date.now()); p.sort_by = d + ".desc"; if (!p[d + ".lte"] || p[d + ".lte"] > t) p[d + ".lte"] = t; }
  if (F.lang) p.with_original_language = F.lang;
  if (F.land) p.with_origin_country = F.land;
  if (F.min) p["vote_average.gte"] = F.min;
  const pv = F.prov ? [F.prov, ...Object.keys(PV_ALIAS).filter(a => PV_ALIAS[a] == F.prov)] : F.subs ? subIds() : null;
  if (pv) Object.assign(p, {with_watch_providers:pv.join("|"), watch_region:"DE", with_watch_monetization_types:"flatrate|free|ads"});
  if (k == "tv" && F.status) p.with_status = F.status == "run" ? "0" : "3|4";
  return p;
}
async function discover() {
  // Bei Mehrfachauswahl zwei Abfragen je Art: zuerst „passt zu allem“ (zwei Seiten), dann „passt zu einem Teil“ (eine Seite)
  const m = multi(), jobs = (F.kind ? [F.kind] : ["movie", "tv"]).flatMap(k => m ? [[k, discParams(k, true), [1, 2], true], [k, discParams(k, false), [1], false]] : [[k, discParams(k, false), [1, 2], false]]).filter(x => x[1]);
  let ok = 0;
  const res = await Promise.all(jobs.map(([k, p, pages]) => Promise.all(pages.map(page => api("discover/" + k, {...p, page}).then(d => { ok++; return list(d, k); }).catch(() => []))).then(a => a.flat())));
  if (jobs.length && !ok) throw new Error("offline");   // keine Antwort: als Fehler melden, nicht als „kein Titel passt“
  const out = [], seen = new Set();
  const mix = rs => { for (let i = 0; i < Math.max(0, ...rs.map(r => r.length)); i++) for (const r of rs) if (r[i] && !seen.has(r[i].id)) { seen.add(r[i].id); out.push(r[i]); } };
  mix(res.filter((r, i) => jobs[i][3])); out.all = new Set(seen); mix(res.filter((r, i) => !jobs[i][3]));
  return out;
}
async function friendTitles() {
  if (!ACC) return [];
  const r = await srv("friendTitles"); SRWHY = {};
  return (r.items || []).map(it => { SRWHY[it.m.id] = "Von " + it.by.slice(0, 2).join(", ") + (it.by.length > 2 ? " und " + (it.by.length - 2) + " weiteren" : ""); return {s:"", ot:"", vc:0, ...it.m}; });
}
// Was eine Trefferliste nicht mitliefert (Laufzeit, Anbieter, Land, Sprache, Serien-Status), wird je Titel nachgeladen.
const INFO = {};
async function titleInfo(id) {
  if (INFO[id]) return INFO[id];
  try {
    const d = await api(kindOf(id) + "/" + numOf(id), {append_to_response:"watch/providers,keywords"});
    PV[id] = pvOf(d["watch/providers"]?.results?.DE);
    INFO[id] = {rn:d.runtime || 0, pv:PV[id].map(p => p.id), oc:d.origin_country?.length ? d.origin_country : (d.production_countries || []).map(c => c.iso_3166_1), ol:d.original_language || "", st:d.status || "",
      kw:(d.keywords?.results || d.keywords?.keywords || []).map(x => String(x.id)), air:[d.last_episode_to_air?.air_date || d.last_air_date, d.next_episode_to_air?.air_date]};
  } catch (e) {}
  return INFO[id];
}
// Filter, die hier im Browser greifen: „Gesehen“ immer; bei Suchwort oder „Von Freunden“ alle (dort filtert TMDB nicht mit).
async function refine(r, key, local) {
  let out = await refineAll(r, key, local);
  if (F.sort && srKey == key) out = [...out].sort(F.sort == "neu" ? (a, b) => (b.d || b.y || "").localeCompare(a.d || a.y || "") : (a, b) => b.v - a.v);
  if (!multi() || srKey != key) return out;
  /* Mehrfachauswahl: oben, was zu allem passt. Mit Suchwort prüft das der Browser (Genres am Titel, Themen aus den nachgeladenen Angaben),
     sonst gilt die „und“-Abfrage; Genres zählt der Browser dort nach, weil die Abfrage bei Stimmungen nur eine von mehreren Nummern verlangen kann. */
  const top = m => local ? critAll(m) && F.ats.every(a => INFO[m.id]?.kw.includes(a)) : r.all?.has(m.id) || F.ats.length < 2 && critAll(m);
  const a = out.filter(top), b = out.filter(m => !top(m)).sort((x, y) => critHits(y) - critHits(x)), res = [...a, ...b];
  res.top = a.length; return res;
}
async function refineAll(r, key, local) {
  const hasG = (m, ids) => ids.some(g => (m.g || []).includes(g));
  let out = r.filter(m => F.seen == "no" ? !S.w[m.id] : F.seen == "yes" ? !!S.w[m.id] : true);
  if (F.anime) out = out.filter(m => hasG(m, [16]));
  if (!local) return out;
  const y0 = F.year == "alt" ? 0 : +F.year, y1 = F.year == "alt" ? 1979 : +F.year + 9;
  out = out.filter(m => (!F.kind || m.k == F.kind) && (!nCrit() || critHits(m) > 0) && (!F.year || (+m.y >= y0 && +m.y <= y1)) && (!F.min || m.v >= F.min) && !(F.rt == "o120" && m.k == "tv") && !((F.status || F.season) && m.k == "movie"));
  if (!(F.rt || F.subs || F.prov || F.land || F.lang || F.status || F.anime)) return out;
  // Einzelheiten lädt die Suche nur für 40 Titel nach. Bei Mehrfachauswahl kommen die zuerst dran, die zu allen gewählten Genres und Stimmungen passen:
  // sonst fielen sie bei vielen Titeln von Freunden hinten heraus, und oben stünde „Kein Titel passt zu allem“
  if (nCrit() > 1 && out.length > 40) out = [...out.filter(critAll), ...out.filter(m => !critAll(m))];
  out = out.slice(0, 40); SRBUSY = true; renderSearch();
  const todo = [...out]; await Promise.all(Array.from({length:5}, async () => { while (todo.length && srKey == key) await titleInfo(todo.shift().id); }));
  if (srKey == key) SRBUSY = false;
  return out.filter(m => { const i = INFO[m.id]; if (!i) return false; const mv = m.k == "movie";
    return (!F.rt || !mv || (F.rt == "o120" ? i.rn >= 120 : i.rn > 0 && i.rn < (F.rt == "u90" ? 90 : 120))) && (!F.subs || i.pv.some(p => S.subs.includes(p))) && (!F.prov || i.pv.includes(F.prov))
      && (!F.land || i.oc.includes(F.land)) && (!F.lang || i.ol == F.lang) && (!F.status || (F.status == "run" ? i.st == "Returning Series" : /Ended|Cancel/.test(i.st)))
      && (!F.anime || i.ol == "ja") && (!F.ats.length || F.ats.some(a => i.kw.includes(a))) && (!F.season || i.air.some(inSeason)); });
}
function loadSearch() {
  const n = q.trim(), fc = fCount(), key = n + "|" + JSON.stringify(F);
  if (key == srKey && SR) return;
  srKey = key; if (!n || !SR) SR = null;   // beim Tippen alte Treffer stehen lassen, bis neue da sind
  SRFIX = null; SRBUSY = false; SRERR = false;
  const p = F.fr ? friendTitles().then(r => n ? r.filter(m => nz(m.t).includes(nz(n))) : r)
    : n ? Promise.all((fc ? [1, 2] : [1]).map(page => page == 1 ? api("search/multi", {query:n, include_adult:"false"}) : api("search/multi", {query:n, include_adult:"false", page}).catch(() => ({results:[]}))))
        .then(ds => { if (srKey == key) SRP = fc ? [] : (ds[0].results || []).filter(r => r.media_type == "person" && r.profile_path && r.popularity > 1).slice(0, 8); return ds.flatMap(d => list(d)); })
    : fc ? discover() : api("trending/all/day").then(d => list(d));
  p.then(r => refine(r, key, !!(n || F.fr))).then(r => {
    if (srKey != key) return;
    SR = r; SRN = r.top ?? -1; r.forEach(DETmeta);
    // Nichts wirklich Passendes? Dann nach ähnlich geschriebenen Titeln suchen
    const nn = nz(n);
    if (!fc && n.length >= 3 && !r.slice(0, 5).some(m => m.vc >= 150 && (simTo(n, m) >= .8 || nz(m.t).includes(nn) || nz(m.ot).includes(nn)))) {
      // erst wenn kurz nicht mehr getippt wird, nach ähnlich geschriebenen Titeln suchen
      setTimeout(() => { if (srKey != key) return; SRFIX = "…"; renderSearch();
      fuzzyHits(n).then(f => { if (srKey != key) return; const ids = new Set(r.slice(0, 3).map(m => m.id)); SRFIX = f.filter(m => !ids.has(m.id)); SRFIX.forEach(DETmeta); renderSearch(); });
      }, 700);
    }
    renderSearch();
  }).catch(() => { if (srKey == key) { SR = []; SRN = -1; SRBUSY = false; SRERR = true; renderSearch(); } });
}
const searchAgain = () => { srKey = ""; SR = null; SRERR = false; renderSearch(); loadSearch(); };
function resHtml() {
  const n = q.trim(), fc = fCount();
  const gh = n ? genreHits(q).filter(g => !F.genres.includes(genreIdx(g))) : [];
  const ah = n ? animeHits(q) : [];
  const gen = gh.length || ah.length ? `<div class="chips" style="padding-top:4px"><span class="note" style="align-self:center">Genre:</span>${ah.map(([v, t]) => `<button class="chip" data-gan="${v}">${esc(t)}</button>`).join("")}${gh.map(g => `<button class="chip" data-gf="${esc(g)}" data-clearq>${esc(g)}</button>`).join("")}</div>` : "";
  const per = n && !fc && SRP?.length ? `<div class="sec"><h2>Personen</h2></div><ul class="people">${SRP.map(p => `<li><button class="person" data-person="${p.id}"><img src="${IMG}w185${esc(p.profile_path)}" alt="" width="64" height="64" loading="lazy"><b>${esc(p.name)}</b><span>${esc((p.known_for || []).map(k => k.title || k.name).filter(Boolean).slice(0, 2).join(", "))}</span></button></li>`).join("")}</ul>` : "";
  if (SRBUSY) return gen + `<p class="note" role="status" style="margin:12px 0 0">Prüft die Angaben zu den Titeln …</p>` + skel(3);
  if (!SR) return gen + skel(3);
  if (SRERR) return errBox("Die Suche hat gerade keine Antwort bekommen. Bitte prüfe deine Internetverbindung.", "data-sretry");
  const g = a => `<div class="grid" style="margin-top:12px">${a.map(m => tile(m, F.fr ? esc(SRWHY[m.id] || "") : "")).join("")}</div>`;
  const fix = SRFIX == "…" ? `<p class="note" style="margin:14px 0 0">Suche ähnlich geschriebene Titel …</p>` : SRFIX?.length ? `<div class="sec"><h2>Meintest du …</h2></div>${g(SRFIX)}` : "";
  const cnt = `<p class="sr" role="status">${SR.length + (per ? SRP.length : 0)} Treffer</p>`;
  // Die Seiten „Filme“ und „Serien“ (beliebt, top bewertet, demnächst) bleiben von hier aus erreichbar
  const pg = k => `<a class="more" href="${k == "tv" ? "/serien" : "/filme"}" data-tab="${k == "tv" ? "series" : "movies"}">${k == "tv" ? "Serien" : "Filme"} entdecken ›</a>`;
  const pages = n ? "" : !fc ? `<div class="morel">${pg("movie")}${pg("tv")}</div>` : fc == 1 && F.kind ? `<div class="morel">${pg(F.kind)}</div>` : "";
  if (!SR.length && !per) return gen + (fix || (fc ? `<p class="empty" role="status">${F.fr && !n ? "Deine Freunde haben dazu noch nichts bewertet oder in einer öffentlichen Liste." : "Kein Titel passt zu diesen Filtern."}</p><p style="text-align:center;margin:0"><button class="chip" data-freset>Filter zurücksetzen</button></p>` : `<p class="empty" role="status">Nichts gefunden. Prüfe die Schreibweise oder suche nach einer Person oder einem Genre.</p>`));
  if (SRN >= 0 && SR.length) {
    // Mehrfachauswahl: erst, was zu allem passt, dann der Rest
    const nm = fNames(), und = nm.length <= 3 ? nm.slice(0, -1).join(", ") + " und " + nm.at(-1) : "Passt zu allem", rest = SR.slice(SRN);
    return cnt + gen + (SRN ? `<div class="sec"><h2>${esc(und)}</h2></div>` + g(SR.slice(0, SRN)) : `<p class="note" style="margin:14px 0 0">Kein Titel passt zu allem, was du gewählt hast. Diese passen zu einem Teil davon.</p>`) +
      (rest.length ? (SRN ? `<div class="sec"><h2>${nm.length == 2 ? "Nur eines davon" : "Nur ein Teil davon"}</h2></div>` : "") + g(rest) : "") + per;
  }
  return cnt + gen + pages + fix + (SR.length ? (fix ? `<div class="sec"><h2>Weitere Treffer</h2></div>` : n ? `<div class="sec"><h2>Filme und Serien</h2></div>` : "") + g(SR) : "") + per;
}
const renderSearch = () => { const r = $("res"); if (r) paint(r, resHtml()); };
function fPanel() {
  const sel = (id, label, opts, val, first = "Egal") => `<div class="lbar"><label for="${id}">${label}</label><select class="field" id="${id}"><option value="">${first}</option>${opts.map(([v, t]) => `<option value="${v}"${String(val) === String(v) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>`;
  // Gleiche Ansicht wie „Was schauen wir heute?“: Gruppen mit Knöpfen, mehrere auf einmal wählbar
  const chip = (attr, v, on, txt) => `<button class="chip${on ? " a" : ""}" ${attr}="${v}" aria-pressed="${on}">${on ? "✓ " : ""}${txt}</button>`;
  const step = (t, body) => `<fieldset class="step"><legend>${t}</legend><div class="chips">${body}</div></fieldset>`;
  return `<div class="fpanel" id="fpanel" role="group" aria-label="Alle Filter">
   <p class="note">Mehrfachauswahl ist möglich. Was zu allem passt, steht oben.</p>
   ${F.anime ? step("Anime-Themen", FAT.map(t => chip("data-fat", t[0], F.ats.includes(t[0]), esc(t[1]))).join("")) : ""}
   ${step("Genre", GENRES.map((g, i) => F.anime && g[1][0] == 16 ? "" : chip("data-fg", i, F.genres.includes(i), g[0])).join(""))}
   ${step("Stimmung", MOODS.map((m, i) => chip("data-fm", i, F.moods.includes(i), esc(m[0]))).join(""))}
   ${step("Laufzeit", FRT.map(t => chip("data-frt", t[0], F.rt == t[0], t[1])).join(""))}
   <fieldset class="step"><legend>Weitere Filter</legend><div class="fsel">
   ${F.anime ? sel("f-sort", "Sortieren", FSORT, F.sort, "Beliebteste zuerst") : ""}
   ${sel("f-year", "Jahr", FYEAR, F.year)}
   ${sel("f-min", "Bewertung", [[6, "Ab 6 von 10"], [7, "Ab 7 von 10"], [8, "Ab 8 von 10"]], F.min || "")}
   ${sel("f-seen", "Gesehen", [["no", "Noch nicht gesehen"], ["yes", "Schon gesehen"]], F.seen, "Alle")}
   ${sel("f-prov", "Anbieter", (PROVS || []).map(p => [p.provider_id, p.provider_name]), F.prov || "")}
   ${sel("f-status", "Serien", [["run", "Läuft noch"], ["end", "Abgeschlossen"]], F.status)}
   ${F.anime ? "" : sel("f-lang", "Sprache", FLANG, F.lang) + sel("f-land", "Land", FLAND, F.land)}
   </div></fieldset>
   ${ACC && FRIENDS?.length ? `<button class="li card" data-ffr role="switch" aria-checked="${F.fr}"><div class="m"><b>Von Freunden</b><span>Nur Titel, die Freunde bewertet oder in einer öffentlichen Liste haben</span></div><span class="sw${F.fr ? " on" : ""}"></span></button>` : ""}
   <div class="fbtns">${fCount() ? `<button class="chip" data-freset>Zurücksetzen</button>` : ""}<button class="chip" data-fshare>Suche teilen</button></div>
   <button class="btn big" data-fdone>Treffer zeigen</button></div>`;
}
async function shareSearch() {
  const url = location.origin + "/suche" + searchQS();
  if (navigator.share && !finePointer()) return navigator.share({title:"Shemflix", url}).catch(() => {});
  try { await navigator.clipboard.writeText(url); toast("Link kopiert"); } catch (e) { toast("Kopieren ging nicht. Die Adresse oben im Browser ist der Link."); }
}
let PROVQ = false;
function pSearch() {
  loadSearch();
  const fc = fCount(), ch = (attr, on, t) => `<button class="chip${on ? " a" : ""}" ${attr} aria-pressed="${!!on}">${t}</button>`;
  const quick = CH.filter(c => typeof c[1] == "number").map(c => genreIdx(c[0]));
  if (wide()) {
    // PC und iPad quer: Suchfeld oben in der Kopfzeile, alle Filter dauerhaft links, Treffer rechts
    if (!PROVS && !PROVQ) { PROVQ = true; loadProvs().then(() => { PROVQ = false; if (tab == "search" && !sheetFn) render(); }); }
    const on = t => t ? "✓ " : "", art = (attr, o, t) => `<button class="chip${o ? " a" : ""}" ${attr} aria-pressed="${!!o}">${on(o)}${t}</button>`;
    return head("", `<form role="search" class="search hsearch" onsubmit="return false"><label for="q" class="sr">Film, Serie, Person oder Genre suchen</label>${ic("search",20)}<input id="q" type="search" placeholder="Film, Serie, Person oder Genre" value="${esc(q)}" autocomplete="off" enterkeyhint="search" aria-controls="res"></form>`) +
     `<h1 class="sr">Suche</h1><div class="sr2"><aside class="card srf" aria-label="Filter"><div class="srfh"><h2>Filter</h2>${fc ? `<button class="chip" data-freset>Zurücksetzen</button>` : ""}</div>` +
     `<fieldset class="step"><legend>Art</legend><div class="chips">` + art('data-fq="movie"', F.kind == "movie", "Filme") + art('data-fq="tv"', F.kind == "tv", "Serien") + art('data-fq="anime"', F.anime, "Anime") + art('data-fq="subs"', F.subs, "In meinen Abos") +
       (F.anime ? art('data-fq="season"', F.season, "Aktuelle Season") + art('data-fq="crunchy"', F.prov == CRUNCHY, "Crunchyroll") : "") + `</div></fieldset>` +
     fPanel() + `</aside><div class="srr"><div id="res" aria-live="polite">${resHtml()}</div></div></div>`;
  }
  return head() + `<h1 class="sr">Suche</h1><form role="search" class="search" onsubmit="return false"><label for="q" class="sr">Film, Serie, Person oder Genre suchen</label>${ic("search",20)}<input id="q" type="search" placeholder="Film, Serie, Person oder Genre" value="${esc(q)}" autocomplete="off" enterkeyhint="search" aria-controls="res"></form>` +
   `<div class="chips" id="gfchips"><button class="chip fall${FOPEN ? " o" : ""}" data-fopen aria-expanded="${FOPEN}">${ic("filter",16)} Alle Filter${fc ? " · " + fc : ""}</button>` +
     ch('data-fq="movie"', F.kind == "movie", "Filme") + ch('data-fq="tv"', F.kind == "tv", "Serien") + ch('data-fq="anime"', F.anime, "Anime") + ch('data-fq="subs"', F.subs, "In meinen Abos") + ch('data-fq="u120"', F.rt == "u120", "Unter 2 Std.") +
     // Sind „Alle Filter“ offen, stehen Genres, Stimmungen und Themen dort: hier wären sie doppelt.
     // Was dort gewählt wurde und hier keinen eigenen Knopf hat, steht sonst vorn: so sieht man es und bekommt es mit einem Tipp wieder weg
     (FOPEN ? "" : F.genres.filter(i => !quick.includes(i)).map(i => ch(`data-fg="${i}"`, true, GENRES[i][0])).join("") + F.moods.map(i => ch(`data-fm="${i}"`, true, esc(MOODS[i][0]))).join("") +
     CH.filter(c => typeof c[1] == "number" && (!F.anime || F.genres.includes(genreIdx(c[0])))).map(c => ch(`data-gf="${esc(c[0])}"`, F.genres.includes(genreIdx(c[0])), esc(c[0]))).join("")) + `</div>` +
   (F.anime ? `<div class="chips ani" id="anichips" role="group" aria-label="Anime-Filter">` + ch('data-fq="season"', F.season, "Aktuelle Season") + ch('data-fq="crunchy"', F.prov == CRUNCHY, "Crunchyroll") +
     (FOPEN ? "" : FAT.map(t => ch(`data-fat="${t[0]}"`, F.ats.includes(t[0]), esc(t[1]))).join("")) + `</div>` : "") +
   (FOPEN ? fPanel() : "") +
   `<div id="res" aria-live="polite">${resHtml()}</div>`;
}
// Eigene Listen als ganze Seite („Alle anzeigen“ in der Bibliothek)
const MINE = {
  gesehen: {t:"Gesehen", ids:() => Object.keys(S.w).filter(i => S.meta[i]).sort((a, b) => S.w[b] - S.w[a]), empty:"Du hast noch nichts als gesehen markiert."},
  merkliste: {t:"Merkliste", ids:() => Object.keys(S.wl).filter(i => S.meta[i]), empty:"Deine Merkliste ist leer."},
};
let MINEN = 60;   // so viele Titel zeigt die Seite, „Mehr anzeigen“ legt nach
// Sterne-Filter für „Gesehen“: "" = alle, "5" bis "1" = so viele ganze Sterne (halbe zählen zum Stern darunter, ein halber Stern zu „1“), "0" = gesehen, aber nicht bewertet
let MSTAR = "";
const starOf = i => S.r[i] ? Math.max(1, Math.floor(S.r[i])) : 0;
const STARTXT = {5:"mit 5 Sternen", 4:"mit 4 oder 4,5 Sternen", 3:"mit 3 oder 3,5 Sternen", 2:"mit 2 oder 2,5 Sternen", 1:"mit 0,5 bis 1,5 Sternen", 0:"ohne Sterne (gesehen, aber nicht bewertet)"};
const mineIds = k => { const ids = MINE[k].ids(); return k == "gesehen" && MSTAR !== "" ? ids.filter(i => starOf(i) == +MSTAR) : ids; };
// Die Auswahl erscheint erst, wenn mindestens ein gesehener Titel Sterne hat (vorher gäbe es nichts zu filtern).
const starChips = all => !all.some(i => S.r[i]) ? (MSTAR = "") : `<div class="chips mstar" role="group" aria-label="Gesehene Titel nach deinen Sternen zeigen"><button class="chip${MSTAR === "" ? " a" : ""}" data-mstar="" aria-pressed="${MSTAR === ""}">Alle</button>${[5, 4, 3, 2, 1, 0].map(n => `<button class="chip${MSTAR === String(n) ? " a" : ""}" data-mstar="${n}" aria-pressed="${MSTAR === String(n)}" aria-label="${n ? (n == 1 ? "1 Stern" : n + " Sterne") : "0 Sterne: gesehen, aber nicht bewertet"}">${n} <span aria-hidden="true">★</span></button>`).join("")}</div>`;
const starNote = (n, all) => MSTAR === "" ? `${all} Titel` : `${n} von ${all} Titeln ${STARTXT[MSTAR]}`;
function pMine() {
  const L = MINE[LISTK], all = L.ids(), chips = LISTK == "gesehen" ? starChips(all) : "", ids = mineIds(LISTK), n = Math.min(ids.length, MINEN);
  return head() + `<div class="phead"><a class="backl" href="/meine" data-tab="lists">${ic("back",18)} Bibliothek</a><h1>${L.t}</h1><p class="note" aria-live="polite">${LISTK == "gesehen" ? starNote(ids.length, all.length) : all.length + " Titel"}</p></div>` + chips +
   (!all.length ? `<p class="empty">${L.empty}</p>` : !ids.length ? `<p class="empty">Du hast keinen Titel ${STARTXT[MSTAR]}.</p>` : `<div class="grid">${ids.slice(0, n).map(i => tile(S.meta[i], S.r[i] ? stars(S.r[i]) : "")).join("")}</div>` +
     (n < ids.length ? `<p style="text-align:center;margin-top:18px"><button class="btn g" data-minemore>Mehr anzeigen</button></p>` : ""));
}
function pLists() {
  const allSeen = MINE.gesehen.ids(), mchips = starChips(allSeen), seen = mineIds("gesehen"), wl = MINE.merkliste.ids();
  // Reihen zeigen höchstens 20 Titel (sonst wird die Seite bei vielen Titeln schwer und hakt), alle stehen unter „Alle anzeigen“.
  const strip = (key, ids, emp) => ids.length ? rowWrap(key, MINE[key].t, ids.slice(0, 20).map(i => tile(S.meta[i], S.r[i] ? stars(S.r[i]) : "")).join("")) : `<p class="empty">${emp}</p>`;
  const sec = (key, n, note) => `<div class="sec"><div><h2>${MINE[key].t}</h2><p${note ? ' aria-live="polite"' : ""}>${note || n + " Titel"}</p></div>${n > 3 ? `<a class="more" href="/liste/${key}" data-all="${key}">Alle anzeigen<span class="sr"> (${MINE[key].t})</span></a>` : ""}</div>`;
  const yr = new Date().getFullYear(), wa = watching().filter(([id]) => S.st?.[id] != "a").sort((a, b) => (S.st?.[a[0]] ? 1 : 0) - (S.st?.[b[0]] ? 1 : 0)), fp = fpList();
  const waH = (wa.length ? `<div class="sec"><h2>Serien, die du schaust</h2></div>${rowWrap("schaust", "Serien, die du schaust", wa.map(([id, e]) => tile(S.meta[id], (S.st?.[id] ? "Pausiert · " : "") + (e.e == 0 ? `Weiter mit Staffel ${e.s}` : `Staffel ${e.s}, Folge ${e.e}`))).join(""))}` : "");
  const seenNone = allSeen.length ? `<p class="empty">Du hast keinen Titel ${STARTXT[MSTAR]}.</p>` : `<div class="card emptyc"><p style="margin:0">Du hast noch nichts als gesehen markiert. Bewerte ein paar Filme, die du kennst, dann werden deine Empfehlungen persönlich.</p><a class="btn" href="/liste/top-filme" data-all="top-filme">Erste Titel bewerten</a></div>`;
  const fpH = fp.map(([pid, x]) => `<button class="pav" data-person="${esc(pid)}">${x.p ? `<img src="${IMG}w185${esc(x.p)}" alt="" width="64" height="64" loading="lazy">` : `<span class="pph" aria-hidden="true">${ic("user",26)}</span>`}<b>${esc(x.n)}</b>${fpDept(x.d) ? `<span>${fpDept(x.d)}</span>` : ""}</button>`).join("");
  const slinvH = (ACC && SLINV.length ? `<div class="list" style="margin-bottom:10px">${SLINV.map(slInvCard).join("")}</div>` : "");
  const listH = S.lists.map(l => `<button class="card li" data-list="${l.id}"><div style="display:flex">${l.items.slice(0, 3).map(i => S.meta[i]).filter(Boolean).map((m, k) => `<div style="width:44px;margin-left:${k ? -18 : 0}px">${poster(m)}</div>`).join("") || `<div class="av" style="background:var(--card2);color:var(--mute)">${ic("list",20)}</div>`}</div><div class="m"><b>${esc(l.n)}</b><span>${l.items.length} Titel · ${l.pub ? (privOn() ? "nur für dich (Profil privat)" : "öffentlich") : "privat"}</span></div>${ic(l.pub && !privOn() ? "globe" : "lock", 18)}</button>`).join("") + (ACC ? (SL || []).map(slCard).join("") : "");
  if (wide()) {
    // PC und iPad quer: links Lieblinge, Gesehen (als Raster), Merkliste und Listen; rechts Jahr, Abos, Personen und Profil
    const ys = yearStats(yr), nL = S.lists.length + (ACC ? (SL || []).length : 0);
    const favC = k => { const l = favList(k), ids = favIds(k), t = k == "tv" ? "Meine Lieblingsserien" : "Meine Lieblingsfilme";
      return `<section class="card favc" aria-label="${t}"><div class="favh"><h2>${ic("heart",18)} ${t}</h2>${l ? `<button class="more" data-list="${l.id}">${ids.length > 5 ? `Alle ${ids.length} ansehen` : "Liste öffnen"}</button>` : ""}</div>${ids.length ? `<div class="favp">${ids.slice(0, 5).map(i => S.meta[i]).filter(Boolean).map(m => `<a href="${hrefOf(m)}" data-open="${m.id}">${poster(m, "", "130px")}<span class="sr">${esc(m.t)}</span></a>`).join("")}</div>` : `<p class="note">${k == "tv" ? "Gib einer Serie ein Herz, dann steht sie hier." : "Gib einem Film ein Herz, dann steht er hier."}</p>`}</section>`; };
    const prow = (attr, i, t, sub, end = "") => `<button class="li pfr" ${attr}><span class="pic">${ic(i,20)}</span><span class="m"><b>${t}</b><span>${sub}</span></span>${end}</button>`;
    return head(`<button class="btn" data-newlist>${ic("plus",18)} Liste</button>`) + `<div class="lib2"><div class="libm">` +
     `<div class="phead libh"><h1>Bibliothek</h1><p class="pills"><span class="pill">${ic("eye",16)} ${allSeen.length} gesehen</span><span class="pill">${ic("book",16)} ${wl.length} gemerkt</span><span class="pill">${ic("list",16)} ${nL} ${nL == 1 ? "Liste" : "Listen"}</span></p></div>` +
     `<div class="fav2">${favC("movie")}${favC("tv")}</div>` + waH +
     sec("gesehen", seen.length, allSeen.length ? starNote(seen.length, allSeen.length) : "") + mchips + (seen.length ? `<div class="grid libg">${seen.slice(0, 14).map(i => tile(S.meta[i], S.r[i] ? stars(S.r[i]) : "")).join("")}</div>` : seenNone) +
     sec("merkliste", wl.length) + strip("merkliste", wl, "Hier landet alles, was du noch schauen willst. Tippe bei einem Titel auf „Merken“. Das geht auch ohne Konto.") +
     `<div class="sec"><h2>Meine Listen</h2></div>` + slinvH + `<div class="list libl">${listH}<button class="card li newl" data-newlist><span class="av">${ic("plus",20)}</span><span class="m"><b>Neue Liste</b><span>Eigene Sammlung anlegen</span></span></button></div>` +
     `</div><aside class="libr" aria-label="Dein Jahr, Abos und Profil">` +
     `<section class="card yrc"><h2>Dein Jahr ${yr}</h2>${ys.any ? `<dl class="dnum"><div><dt>${ys.films == 1 ? "Film" : "Filme"}</dt><dd>${ys.films}</dd></div><div><dt>${ys.series == 1 ? "Serie" : "Serien"}</dt><dd>${ys.series}</dd></div><div><dt>${ys.hours == 1 ? "Stunde" : "Stunden"}</dt><dd>${ys.hours}</dd></div></dl>` : `<p class="note">Sobald du etwas als gesehen markierst, füllt sich dein Jahr.</p>`}<button class="btn g" data-year>${ic("chart",18)} Rückblick ansehen</button></section>` +
     `<button class="card tonight" data-subs><span>${ic("tv",26)}</span><span><b>Meine Abos</b><span class="note">${S.subs?.length ? S.subs.length + " ausgewählt" : "Noch keine gewählt"}</span></span></button>` +
     (fp.length ? `<section class="card fpc"><h2>Personen, denen du folgst</h2><div class="pavg">${fpH}</div></section>` : "") +
     `<section class="card profc"><h2>Mein Profil</h2>` + prow("data-myprof", "user", "Profil ansehen", "Lieblingsfilme und Lieblingsserien, Bewertungen, Genres") +
       (ACC ? prow(`data-priv role="switch" aria-checked="${!!S.priv}"`, "lock", "Profil privat", S.priv ? "Nur du siehst, was du gesehen und bewertet hast" : "Aus: Freunde sehen, was du gesehen und bewertet hast", `<span class="sw${S.priv ? " on" : ""}"></span>`) : "") +
       prow("data-import", "upload", "Filme importieren", "Aus deinen Notizen oder anderen Film-Apps wie Letterboxd oder IMDb") +
       prow("data-export", "arrdn", "Meine Daten exportieren", "Als Tabelle (CSV): Bewertungen, Rezensionen, Listen und Merkliste") +
       (STANDALONE ? "" : prow("data-home", "phone", "Als App speichern", "Shemflix auf den Home-Bildschirm legen")) + `</section>` +
     `</aside></div>`;
  }
  return head(`<button class="btn" data-newlist>${ic("plus",18)} Liste</button>`) + `<h1 class="sr">Bibliothek: deine Filme und Serien</h1>` +
   `<div class="btns" style="margin-top:4px"><button class="card tonight" data-year style="flex:1"><span>${ic("chart",26)}</span><span><b>Dein Jahr ${yr}</b><span class="note">Stunden, Genres, Highlights</span></span></button><button class="card tonight" data-subs style="flex:1"><span>${ic("tv",26)}</span><span><b>Meine Abos</b><span class="note">${S.subs?.length ? S.subs.length + " ausgewählt" : "Noch keine gewählt"}</span></span></button></div>` +
   `<button class="card tonight" data-myprof><span>${ic("user",26)}</span><span><b>Mein Profil</b><span class="note">Lieblingsfilme und Lieblingsserien, Bewertungen, Genres</span></span></button>` +
   (STANDALONE ? "" : `<button class="card tonight" data-home><span>${ic("phone",26)}</span><span><b>Als App speichern</b><span class="note">Shemflix auf den Home-Bildschirm legen</span></span></button>`) + waH +
   sec("gesehen", seen.length, allSeen.length ? starNote(seen.length, allSeen.length) : "") + mchips + (seen.length ? strip("gesehen", seen) : seenNone) +
   sec("merkliste", wl.length) + strip("merkliste", wl, "Hier landet alles, was du noch schauen willst. Tippe bei einem Titel auf „Merken“. Das geht auch ohne Konto.") +
   (fp.length ? `<div class="sec"><div><h2>Personen, denen du folgst</h2><p>${fp.length == 1 ? "1 Person" : fp.length + " Personen"}</p></div></div>${rowWrap("personen", "Personen, denen du folgst", fpH, "prow")}` : "") +
   `<div class="sec"><h2>Meine Listen</h2></div>` + slinvH + `<div class="list">${listH}</div>` +
   `<div style="margin-top:22px"></div>` + `<button class="card tonight" data-import><span>${ic("upload",26)}</span><span><b>Filme importieren</b><span class="note">Aus deinen Notizen oder anderen Film-Apps wie Letterboxd oder IMDb</span></span></button>` +
   `<p class="note expl"><button class="lk" data-export>Meine Daten exportieren</button><span>Als Tabelle (CSV): Bewertungen, Rezensionen, Listen und Merkliste.</span></p>`;
}
const joinCard = () => `<div class="card joinc"><h3>Findet gemeinsam euren nächsten Film</h3><p class="note" style="margin:0">Erstellt eine Gruppe, bewertet Vorschläge und seht sofort, welche Titel allen gefallen.</p>
  <div class="cmp"><div><b>Ohne Konto</b><ul><li>Bewerten, abhaken, merken</li><li>Eigene Listen und Empfehlungen</li><li>Gespeichert nur auf diesem Gerät</li></ul></div><div><b>Mit kostenlosem Konto</b><ul><li>Alles auf all deinen Geräten</li><li>Freunde, Gruppen und Chats</li><li>KI-Tipps und Mitteilungen</li></ul></div></div>
  <div><button class="btn" data-auth>Kostenloses Konto erstellen</button></div></div>`;
// Hinweise wie „anna ist der Gruppe beigetreten“ (stehen zwischen den Nachrichten)
const SYSME = {join:"bist der Gruppe beigetreten", leave:"hast die Gruppe verlassen", kick:"wurdest aus der Gruppe entfernt"};
const sysTxt = x => x.f == ACC?.name && SYSME[x.sys] ? "Du " + SYSME[x.sys] : x.f + " " + (x.x || "");
const lastTxt = l => !l ? "Noch keine Nachrichten" : l.sys ? sysTxt(l) : (l.f == ACC?.name ? "Du" : l.f) + (l.film ? " schlägt " + ((meta(l.film) || l.m)?.t || "einen Titel") + " vor" : ": " + l.x);
/* ---------- Freunde und Gruppen: anpinnen, Reihenfolge nach dem letzten Chat ---------- */
// Angepinnte stehen oben und bleiben dort, in der Reihenfolge, in der sie angepinnt wurden. Darunter steht, mit wem zuletzt geschrieben wurde.
// Die Pins liegen im eigenen Stand (S.pin: „f:<name>“ oder „g:<chat>“ → wann), gelten also auf allen Geräten.
const pinT = k => S.pin?.[k] || 0;
const byPin = (ka, kb) => { const a = pinT(ka), b = pinT(kb); return a && b ? a - b : (b ? 1 : 0) - (a ? 1 : 0); };
const dmOf = f => CHATL?.find(c => c.dm && c.members.includes(f));
const lastT = c => c?.last?.t || 0;
const friendOrder = () => [...(FRIENDS || [])].sort((a, b) => byPin("f:" + a, "f:" + b) || lastT(dmOf(b)) - lastT(dmOf(a)) || a.localeCompare(b, "de"));
const groupOrder = () => (CHATL || []).filter(c => !c.dm).sort((a, b) => byPin("g:" + a.id, "g:" + b.id) || (lastT(b) || b.t || 0) - (lastT(a) || a.t || 0));
const pinBtn = (k, name) => { const on = !!pinT(k); return `<button class="pinb${on ? " on" : ""}" data-pin="${esc(k)}" data-n="${esc(name)}" aria-pressed="${on}" aria-label="${esc(name)} oben anpinnen" title="${on ? "Angepinnt" : "Oben anpinnen"}">${ic("pin",18)}</button>`; };
// Wann zuletzt geschrieben wurde: heute die Uhrzeit, sonst „Gestern“, der Wochentag oder das Datum
const chatTime = t => { if (!t) return ""; const d = new Date(t), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), n = Math.round((day(new Date()) - day(d)) / 864e5);
  return `<time datetime="${d.toISOString()}">${n <= 0 ? d.toLocaleTimeString("de-DE", {hour:"2-digit", minute:"2-digit"}) : n == 1 ? "Gestern" : n < 7 ? d.toLocaleDateString("de-DE", {weekday:"short"}) : d.toLocaleDateString("de-DE", {day:"2-digit", month:"2-digit", ...(n > 300 ? {year:"2-digit"} : {})})}</time>`; };
const rowTop = (name, t) => `<span class="top"><b>${esc(name)}</b>${chatTime(t)}</span>`;
const rowCur = c => wide() && c && sheetFn == dChat && CHATOPEN == c.id ? " cur" : "";
const grpRow = c => `<div class="li frow${rowCur(c)}"><button class="li" data-chat="${esc(c.id)}">${chatAv(c)}<span class="m">${rowTop(chatName(c), lastT(c))}<span>${esc(lastTxt(c.last))}</span></span></button>${pinBtn("g:" + c.id, chatName(c))}</div>`;
const frRow = f => { const l = FEED?.find(it => it.f == f), dm = dmOf(f); return `<div class="li frow${rowCur(dm)}"><button class="li" data-dm="${esc(f)}">${av(f)}<span class="m">${rowTop(f, lastT(dm))}<span>${dm?.last ? esc(dmTxt(dm.last)) : l ? "Zuletzt geliebt: " + esc(l.m.t) + " · " + l.r + "★" : "Tippen zum Schreiben"}</span></span></button>${pinBtn("f:" + f, f)}</div>`; };
// Einzelchat: Der Name steht schon in der Zeile, deshalb nur bei eigenen Nachrichten „Du:“ davor
const dmTxt = l => l.sys || l.film ? lastTxt(l) : (l.f == ACC?.name ? "Du: " : "") + l.x;
/* Viele Freunde: Die Seite zeigt zuerst nur die Angepinnten und die letzten Chats, der Rest klappt auf. Ab acht Einträgen gibt es oben ein Suchfeld. */
let FRQ = "", FRALL = false, GRALL = false;
const FR_SHOW = 6, GR_SHOW = 4, FR_SEARCH = 8;
// Angepinnte immer, dazu die zuletzt Aktiven, bis „max“ Zeilen voll sind
const headOf = (all, key, max) => { const pins = all.filter(x => pinT(key(x))).length; return all.slice(0, Math.max(pins, max)); };
const moreRow = (attr, open, n, what) => `<button class="fmore" data-${attr} aria-expanded="${open}">${open ? "Weniger anzeigen" : `Alle ${n} ${what} anzeigen`}</button>`;
const frSearch = () => (FRIENDS?.length || 0) + (CHATL || []).filter(c => !c.dm).length >= FR_SEARCH;
function frBody() {
  if (!frSearch()) FRQ = "";
  const gs = groupOrder(), fs = friendOrder(), q = FRQ.trim().toLowerCase();
  if (q) {
    // Namen, die mit dem Suchwort beginnen, stehen vor denen, die es nur enthalten
    const hit = [...gs.map(c => [chatName(c), () => grpRow(c)]), ...fs.map(f => [f, () => frRow(f)])].filter(x => x[0].toLowerCase().includes(q)).sort((a, b) => !a[0].toLowerCase().startsWith(q) - !b[0].toLowerCase().startsWith(q));
    return `<div class="sec"><h2>Treffer</h2><p aria-live="polite">${hit.length}</p></div>` + (hit.length ? `<div class="flist">${hit.map(x => x[1]()).join("")}</div>` : `<p class="empty">Kein Freund und keine Gruppe mit „${esc(FRQ.trim())}“.</p>`);
  }
  const gh = GRALL || gs.length <= GR_SHOW + 1 ? gs : headOf(gs, c => "g:" + c.id, GR_SHOW), fh = FRALL || fs.length <= FR_SHOW + 2 ? fs : headOf(fs, f => "f:" + f, FR_SHOW);
  return `<div class="sec"><h2>Gruppen</h2><button class="chip" data-newchat>${ic("plus",14)} Neue Gruppe</button></div>` +
   (CHATL == null ? `<p class="empty">Lädt …</p>` : gs.length ? `<div class="flist">${gh.map(grpRow).join("")}${gh.length < gs.length || GRALL && gs.length > GR_SHOW + 1 ? moreRow("grall", GRALL, gs.length, "Gruppen") : ""}</div>` : `<p class="empty">Noch keine Gruppen. Erstelle eine für euren nächsten Filmabend.</p>`) +
   `<div class="sec"><h2>Freunde <span class="cnt">${fs.length}</span></h2><button class="chip" data-toaddf>${ic("plus",14)} Freund</button></div>` +
   (FRIENDS == null ? `<p class="empty">Lädt …</p>` : !fs.length ? `<p class="empty">Noch keine Freunde. Füge unten jemanden hinzu.</p>` : `<div class="flist">${fh.map(frRow).join("")}${fh.length < fs.length || FRALL && fs.length > FR_SHOW + 2 ? moreRow("frall", FRALL, fs.length, "Freunde") : ""}</div>`);
}
function pFriends() {
  if (!ACC) return head() + `<h1 class="sr">Freunde</h1><div class="sec"><h2>Freunde</h2></div>` + joinCard() + credit;
  const inc = REQ.incoming || [], sent = REQ.sent || [];
  const askPush = !PUSHON && "Notification" in window && Notification.permission == "default" && (STANDALONE || !IOS);
  const pushH = (askPush ? `<div style="margin-bottom:6px">${pushRow()}</div>` : "");
  const incH = (inc.length ? `<div class="sec"><h2>Freundschaftsanfragen</h2><p>${inc.length}</p></div><div class="list">${inc.map(f => `<div class="card reqc"><div class="li">${av(f)}<div class="m"><b>${esc(f)}</b><span>möchte mit dir befreundet sein</span></div></div><div class="reqb"><button class="btn" data-accept="${esc(f)}">${ic("check",18)} Annehmen</button><button class="btn g" data-decline="${esc(f)}">Ablehnen</button></div></div>`).join("")}</div>` : "");
  const ginvH = (GINV.length ? `<div class="sec"><h2>Gruppeneinladungen</h2><p>${GINV.length}</p></div><div class="list">${GINV.map(g => { const more = g.members.filter(m => m != g.by); return `<div class="card reqc"><div class="li">${chatAv(g)}<div class="m"><b>${esc(g.n)}</b><span>${esc(g.by)} lädt dich ein${more.length ? " · dabei: " + esc(more.slice(0, 3).join(", ")) + (more.length > 3 ? " und weitere" : "") : ""}</span></div></div><div class="reqb"><button class="btn" data-ginv="${esc(g.id)}" data-yes="1">${ic("check",18)} Beitreten</button><button class="btn g" data-ginv="${esc(g.id)}">Ablehnen</button></div></div>`; }).join("")}</div>` : "");
  const frqH = (frSearch() ? `<label class="search frq" for="frq">${ic("search",20)}<span class="sr">Freund oder Gruppe suchen</span><input id="frq" type="search" placeholder="Freund oder Gruppe suchen" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(FRQ)}"><button type="button" class="frqx" id="frqx" data-frqx aria-label="Suche leeren"${FRQ ? "" : " hidden"}>${ic("x",18)}</button></label>` : "");
  const addH = `<div class="card addf end" id="addf">
    <div><h3 id="af-h">Freund hinzufügen</h3>${FRIENDS && !FRIENDS.length ? `<p class="note">Gib den Benutzernamen deines Freundes ein. Sobald er die Anfrage annimmt, seid ihr befreundet.</p>` : ""}</div>
    <form id="af" aria-labelledby="af-h"><label class="search" for="afn">${ic("user",20)}<span class="sr">Benutzername deines Freundes</span><input id="afn" placeholder="Benutzername" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="send" maxlength="20"></label><button class="btn">${ic("send",18)} Anfrage senden</button></form>
    ${sent.length ? `<div class="addf-w"><p class="note">Wartet auf Antwort</p><div class="chips">${sent.map(f => `<button class="chip" data-cancelreq="${esc(f)}" aria-label="Anfrage an ${esc(f)} zurückziehen">${esc(f)} ${ic("x",12)}</button>`).join("")}</div></div>` : ""}
    <p class="note addf-me">Dein Benutzername zum Weitergeben: <b>${esc(ACC.name)}</b></p>
   </div>`;
  if (wide()) {
    // PC und iPad quer: links die Liste (scrollt für sich), rechts der Chat. Ist keiner offen, stehen dort Anfragen, Einladungen und „Freund hinzufügen“.
    const open = sheetFn == dChat;
    return head() + `<h1 class="sr">Freunde</h1><div class="md2"><div class="mdl" aria-label="Gruppen und Freunde">${frqH}<div id="frbody">${frBody()}</div></div>` +
     `<div class="mdr"${open ? " inert" : ""}>${pushH}${incH}${ginvH}${inc.length || GINV.length ? "" : `<div class="card mdhint">${ic("chat",26)}<div><b>Wähle links einen Chat</b><p class="note">Tippe auf eine Gruppe oder einen Freund, dann öffnet sich der Chat hier daneben.</p></div></div>`}${addH}</div></div>`;
  }
  return head() + `<h1 class="sr">Freunde</h1>` + pushH +
   incH +
   ginvH +
   frqH +
   `<div id="frbody">${frBody()}</div>
   ` + addH +
   credit;
}

/* ---------- Detail ---------- */
const CCS = [["DE","Deutschland"],["AT","Österreich"],["CH","Schweiz"],["NL","Niederlande"],["FR","Frankreich"],["IT","Italien"],["ES","Spanien"],["GB","Großbritannien"],["US","USA"]];
const CC = () => S.cc || "DE";
const ccName = c => (CCS.find(x => x[0] == c) || [c, c])[1];
const titleMeta = id => { const m = meta(id); if (m) setMeta(`${m.t}${m.y ? ` (${m.y})` : ""} - ${kindName(m)} - Shemflix`, (DET[id]?.overview || "").slice(0, 155)); };
async function loadDetail(id) {
  if (DET[id] && !DET[id]._err) { if (sheetId == id) titleMeta(id); return; }
  const k = kindOf(id), n = numOf(id);
  try {
    let d = await api(...detQ(id));
    if (!d.overview) { const en = await api(k + "/" + n, {language:"en-US"}).catch(() => null); if (en?.overview) d = {...d, overview:en.overview, _en:true}; }
    DET[id] = d;
    const m = norm(d, k); m.s = d.overview; DETmeta(m); if (S.meta[id] || S.w[id] || S.wl[id]) remember(m);
    (d.recommendations?.results || []).forEach(r => { const x = norm(r, k); if (x) DETmeta(x); });
    PV[id] = pvOf(d["watch/providers"]?.results?.DE);
    if (S.meta[id]) { S.meta[id].rn = d.runtime || 0; S.meta[id].er = d.episode_run_time?.[0] || 0; save(); }
    if (sheetId == id) {
      if (/^\/(film|serie)\//.test(location.pathname) && location.pathname != hrefOf(m)) history.replaceState(history.state, "", hrefOf(m));
      titleMeta(id);
    }
    const imdb = d.external_ids?.imdb_id;
    if (imdb) fetch("/api/ratings?v=2&imdb=" + imdb).then(r => r.json()).then(x => { RAT[id] = x.ratings || []; AWD[id] = {won:x.oscars || 0, nom:x.oscarNoms || 0}; if (x.oscars) OSCN[id] = x.oscars; if (sheetId == id) refreshSheet(); }).catch(() => {});
  } catch (e) { DET[id] = {_err:true, _404:e.message == "404"}; }
  if (sheetId == id) { refreshSheet(); if (WHERE == id) { WHERE = null; setTimeout(() => $("where")?.scrollIntoView({block:"start", behavior:"smooth"}), 60); } }
}
// Sprachnamen auf Deutsch (TMDB liefert Kürzel wie „ko“; „cn“ steht dort für Kantonesisch, „xx“ für ohne Sprache)
const LNAMES = (() => { try { return new Intl.DisplayNames(["de"], {type:"language"}); } catch (e) { return null; } })();
const langName = c => { if (c == "cn") return "Kantonesisch"; if (c == "xx") return ""; try { const n = LNAMES?.of(c) || ""; return n && n != c ? n : ""; } catch (e) { return ""; } };
const STATUS = {"Returning Series":"Läuft noch, weitere Folgen geplant", "Ended":"Abgeschlossen", "Canceled":"Abgesetzt", "In Production":"In Produktion", "Planned":"Geplant", "Pilot":"Pilotfolge"};
const hm = min => min >= 60 ? `${Math.floor(min / 60)} Std${min % 60 ? " " + (min % 60) + " Min" : ""}` : min + " Min";
// Lieblinge: Das Herz legt Filme in „Meine Lieblingsfilme“ und Serien in „Meine Lieblingsserien“. Gemeint ist jeweils die erste Liste
// mit „Liebling“ oder „Favorit“ im Namen, für Serien zusätzlich mit „Serie“. Sterne und Herz bleiben getrennt.
const isFav = l => /liebling|favorit/i.test(l.n);
const favKind = l => isFav(l) ? (/serie/i.test(l.n) ? "tv" : "movie") : "";
const favList = (k, make) => {
  let l = S.lists.find(x => favKind(x) == k);
  if (!l && make) {
    const o = S.lists.find(x => favKind(x)), i = o ? S.lists.indexOf(o) : -1;
    l = {id:"l" + Date.now(), n:k == "tv" ? "Meine Lieblingsserien" : "Meine Lieblingsfilme", pub:o ? !!o.pub : true, items:[]};
    S.lists.splice(k == "tv" ? i + 1 : Math.max(i, 0), 0, l);   // Filme vor Serien
  }
  return l;
};
const favIds = k => (favList(k)?.items || []).filter(id => kindOf(id) == k);
const favAll = () => [...favIds("movie"), ...favIds("tv")];
const favHas = id => favIds(kindOf(id)).includes(id);
// Einmalig je Konto: Serien, die bisher in der Lieblingsfilm-Liste lagen, ziehen in „Meine Lieblingsserien“ um (und umgekehrt).
function favSplit() {
  if (S.fs) return false;
  S.fs = 1;
  const f = favList("movie"); if (!f) return true;
  const t = favList("tv", true), tv = f.items.filter(id => kindOf(id) == "tv"), mv = t.items.filter(id => kindOf(id) != "tv");
  f.items = f.items.filter(id => kindOf(id) != "tv"); t.items = t.items.filter(id => kindOf(id) == "tv");
  for (const id of tv) if (!t.items.includes(id)) t.items.push(id);
  for (const id of mv) if (!f.items.includes(id)) f.items.push(id);
  if (f.c && tv.includes(f.c)) delete f.c;
  if (t.c && mv.includes(t.c)) delete t.c;
  return true;
}
if (favSplit()) save();
const isoDay = t => { const d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
// Kurzreaktion (bis 140 Zeichen), optionale ausführliche Rezension, Spoiler-Hinweis. t = geschrieben, e = später bearbeitet.
const RVMAX = 140, RVLMAX = 4000;
const rvOf = id => { const v = S.rv?.[id] || {}, x = v.x || ""; return {...v, x:x.length > RVMAX ? "" : x, l:v.l || (x.length > RVMAX ? x : "")}; };
let RVL = null, RVOK = null;   // RVOK: Titel, dessen Rezension gerade bestätigt wurde (Haken ist gefüllt)
function setRv(id, patch) {
  const o = S.rv?.[id], cur = rvOf(id), n = {...cur, ...patch}, now = Date.now();
  if (!n.x && !n.l) { if (S.rv) delete S.rv[id]; }
  else { const out = {x:n.x || "", t:o?.t || now}; if (n.l) out.l = n.l; if (n.sp) out.sp = 1; if (o?.t && now - o.t > 6e5 && (n.x != cur.x || n.l != cur.l)) out.e = now; else if (o?.e) out.e = o.e; (S.rv = S.rv || {})[id] = out; }
  clearTimeout(rvT); rvT = setTimeout(save, 600);
}
// Anzeige einer Kritik (eigene oder von Freunden): Spoiler bleiben zugeklappt, lange Rezensionen klappen auf.
const SPO = {};
// gate = Serie eines fremden Beitrags: Ist man dort noch mittendrin, bleibt die Kritik zugeklappt, bis man sie bewusst öffnet.
const rvHtml = (key, v, gate) => {
  if (!v?.x && !v?.l) return "";
  const ge = gate && kindOf(gate) == "tv" && !S.w[gate] ? S.ep?.[gate] : null;
  if (ge && !ge.done && !SPO["g" + key]) return `<p class="rvq"><button class="chip rvsp" data-spoil="g${esc(key)}">Du bist bei ${ge.e == 0 ? "Staffel " + ge.s : `Staffel ${ge.s}, Folge ${ge.e}`} · Kritik trotzdem lesen</button></p>`;
  if (v.sp && !SPO[key]) return `<p class="rvq"><button class="chip rvsp" data-spoil="${esc(key)}">Enthält Spoiler · anzeigen</button></p>`;
  return `${v.x ? `<p class="rvq">„${esc(v.x)}“</p>` : ""}${v.l ? (SPO["l" + key] ? `<p class="rvq rvlong">${esc(v.l)}</p>` : `<p class="rvq"><button class="chip rvsp" data-spoil="l${esc(key)}">Ganze Rezension lesen</button></p>`) : ""}${v.e ? `<p class="note" style="margin:2px 0 0">bearbeitet</p>` : ""}`;
};
// Gemeldete Beiträge blendet die App für einen selbst aus (S.hid, wandert mit dem Konto mit).
const hid = (name, tg, cid) => !!S.hid?.[name + " " + tg + (cid ? " " + cid : "")];
// Herz und Kommentare unter einer Kritik oder Liste von Freunden. Unter eigenen Beiträgen steht nur ein Knopf mit den Zahlen, sobald es welche gibt.
const soRow = (name, tg) => {
  if (!ACC || !name) return "";
  const k = soKey(name, tg), st = SO[k] || {};
  if (name == ACC.name) return st.lk || st.nc ? `<div class="sor"><button class="sob" data-sothread="${esc(k)}" aria-label="Gefällt ${st.lk || 0} mal, ${st.nc || 0} ${st.nc == 1 ? "Kommentar" : "Kommentare"}. Ansehen">${ic("heart",16)}<span aria-hidden="true">${st.lk || 0}</span>${ic("chat",16)}<span aria-hidden="true">${st.nc || 0}</span></button></div>` : "";
  return `<div class="sor"><button class="sob${st.me ? " on" : ""}" data-solike="${esc(k)}" aria-pressed="${!!st.me}" aria-label="Gefällt mir${st.lk ? ` (bisher ${st.lk})` : ""}">${ic("heart",16)}<span aria-hidden="true">${st.lk || ""}</span></button><button class="sob" data-sothread="${esc(k)}" aria-label="${st.nc ? (st.nc == 1 ? "1 Kommentar" : st.nc + " Kommentare") + " lesen" : "Kommentieren"}">${ic("chat",16)}<span aria-hidden="true">${st.nc || ""}</span></button></div>`;
};
// Kritik eines Freundes als Karte (Startseite)
const rvCard = it => { const m = meta(it.id) || it.m; return `<div class="card li" style="align-items:flex-start"><button data-open="${esc(it.id)}" aria-label="${esc(m.t)} öffnen" style="width:52px;flex:none">${poster(m)}</button><div class="m"><button data-open="${esc(it.id)}" class="rvt"><b>${esc(m.t)}</b><span>${esc(it.f)}${it.t ? " · " + agoT(it.t) : ""}</span>${it.r ? stars(it.r) : ""}</button>${rvHtml(it.f + it.id, it, it.id)}${soRow(it.f, it.id)}</div></div>`; };
let RVALL = false;
// Oben auf Titel- und Personenseiten: links ein Pfeil (ein Schritt zurück), rechts ein kleines X (alles zu). Das X gibt es erst,
// wenn mehr als ein Fenster übereinanderliegt (z. B. nach dem zweiten Titel), vorher täte es dasselbe wie der Pfeil. Beide bleiben beim Scrollen stehen.
const navBtns = () => `<div class="nb"><button class="nbk" data-close aria-label="Zurück" title="Zurück">${ic("back",20)}</button>${DEPTH > 1 ? `<button class="nbx" data-closeall aria-label="Ganz schließen" title="Ganz schließen">${ic("x",16)}</button>` : ""}</div>`;
function dFilm(id) {
  const m = meta(id) || {id, k:kindOf(id), t:"", y:"", g:[], p:"", b:"", v:0}, d = DET[id], r = S.r[id] || 0, tv = m.k == "tv";
  if (d?._err) return navBtns() + `<div class="db navp">
    <h2>${d._404 ? "Diesen Titel gibt es nicht" : "Konnte nicht geladen werden"}</h2><p>${d._404 ? "Vielleicht ist der Link veraltet." : "Bitte prüfe deine Internetverbindung."}</p>
    ${d._404 ? "" : `<button class="btn" data-detretry="${id}">${ic("refresh",18)} Erneut versuchen</button>`}</div>`;
  const inL = S.lists.filter(l => l.items.includes(id)), fav = favHas(id), rw = rvOf(id), longOpen = RVL == id;
  const date = d ? (tv ? d.first_air_date : d.release_date) || "" : m.d || "", soon = !!date && date > TODAY() || (d && !date);
  const title = m.t || d?.title || d?.name || "", orig = d ? (d.original_title || d.original_name || "") : m.ot || "";
  const len = d ? (tv ? (d.episode_run_time?.[0] ? "ca. " + d.episode_run_time[0] + " Min pro Folge" : "") : d.runtime ? hm(d.runtime) : "") : "";
  const gen = d?.genres ? d.genres.map(g => g.name) : m.g.map(g => GN[g]).filter(Boolean);
  // Staffeln und Folgen stehen bei Serien direkt oben im Kopf (nicht erst unter „Fakten“)
  const nS = tv && d?.number_of_seasons || 0, nE = tv && d?.number_of_episodes || 0;
  const sea = nS ? `${nS} ${nS == 1 ? "Staffel" : "Staffeln"}${nE ? ` · ${nE} ${nE == 1 ? "Folge" : "Folgen"}` : ""}` : "";
  // Originalsprache als Fakt. Ob es eine deutsche Tonspur gibt, wissen die Filmdaten nicht, deshalb gibt es dazu keinen Hinweis (Elias, 20.12.2026).
  const ol = d?.original_language || "", olName = ol && ol != "de" ? langName(ol) : "";
  const fsk = d ? (tv ? d.content_ratings?.results?.find(x => x.iso_3166_1 == "DE")?.rating : d.release_dates?.results?.find(x => x.iso_3166_1 == "DE")?.release_dates?.map(x => x.certification).find(Boolean)) : "";
  const deStart = !tv && d?.release_dates?.results?.find(x => x.iso_3166_1 == "DE")?.release_dates?.filter(x => x.type == 3).map(x => x.release_date.slice(0, 10)).sort()[0];
  const cc = CC(), pv = d?.["watch/providers"]?.results?.[cc];
  const prov = (arr, lab) => arr?.length ? `<h4 class="note" style="margin:8px 0 4px">${lab}</h4><ul class="prov">${arr.map(p => `<li${S.subs?.includes(PV_ALIAS[p.provider_id] || p.provider_id) ? ' class="mine"' : ""}><img src="${IMG}w92${esc(p.logo_path)}" alt="" width="22" height="22" loading="lazy">${esc(p.provider_name)}${cc == "DE" && S.subs?.includes(PV_ALIAS[p.provider_id] || p.provider_id) ? " · dein Abo" : ""}</li>`).join("")}</ul>` : "";
  const vids = (d?.videos?.results || []).filter(v => v.site == "YouTube" && /Trailer|Teaser/.test(v.type) && /^[\w-]{6,20}$/.test(v.key));
  const tr = vids.find(v => v.iso_639_1 == "de") || vids[0];
  const rat = RAT[id] || [], rv = n => rat.find(x => x.Source == n)?.Value;
  const va = d?.vote_average ?? m.v, vc = d?.vote_count ?? m.vc;
  const sc = [["TMDB", va && vc ? fmtV(va) : "", "von 10", vc ? vc.toLocaleString("de-DE") + " Stimmen" : ""], ["IMDb", rv("Internet Movie Database")?.split("/")[0]?.replace(".", ","), "von 10"], ["Rotten Tomatoes", rv("Rotten Tomatoes"), "Kritiker"], ["Metacritic", rv("Metacritic")?.split("/")[0], "von 100"]].filter(x => x[1]);
  const fr = (FEED || []).filter(x => x.id == id);
  // Regie (bei Serien: Idee) bleibt unter „Fakten“ und ist dort antippbar: kleines Bild, Name, öffnet die Seite der Person wie bei der Besetzung
  const dirAll = d ? (tv ? d.created_by || [] : (d.credits?.crew || []).filter(c => c.job == "Director")) : [];
  const dirs = dirAll.map(c => c.name), dirP = dirAll.filter((c, i, a) => c.name && (!c.id || a.findIndex(x => x.id == c.id) == i));
  const dirHtml = dirP.some(c => c.id) ? `<span class="pchips">${dirP.map(c => c.id ? `<button class="pchip" data-person="${c.id}" data-as="dir">${c.profile_path ? `<img src="${IMG}w185${esc(c.profile_path)}" alt="" width="32" height="32" loading="lazy">` : `<span class="pph" aria-hidden="true">${ic("user",16)}</span>`}<span>${esc(c.name)}</span></button>` : `<span>${esc(c.name)}</span>`).join("")}</span>` : "";
  const cast = (d?.credits?.cast || []).slice(0, 10);
  const sim = uniq((d?.recommendations?.results || []).map(x => norm(x, m.k)).filter(x => x && x.p && x.id != id)).slice(0, 12);
  const facts = [
    ...(orig && orig != title ? [["Originaltitel", orig]] : []),
    ["Erschienen", date ? fmtDate(date) + (soon ? " (noch nicht veröffentlicht)" : "") : "Noch kein Termin"],
    ...(deStart && deStart.slice(0, 4) != date.slice(0, 4) ? [["Kinostart in Deutschland", fmtDate(deStart)]] : []),
    ...(len ? [[tv ? "Folgenlänge" : "Laufzeit", len]] : []),
    ...(olName ? [["Originalsprache", olName]] : []),
    ...(nS ? [["Staffeln", `${nS} (${nE || "?"} Folgen)`]] : []),
    ...(tv && d?.status ? [["Status", STATUS[d.status] || d.status]] : []),
    ...(tv && d?.next_episode_to_air?.air_date ? [["Nächste Folge", fmtDate(d.next_episode_to_air.air_date)]] : []),
    ...(fsk ? [["Altersfreigabe", "FSK " + fsk]] : d ? [["Altersfreigabe", "Keine Angabe"]] : []),
    ...(dirs.length ? [[tv ? "Idee" : "Regie", dirs.join(", "), dirHtml]] : []),
    ...(OSCN[id] ? [["Auszeichnungen", oscTxt(OSCN[id]) + " gewonnen"]] : AWD[id]?.nom ? [["Auszeichnungen", `Für ${oscTxt(AWD[id].nom)} nominiert`]] : []),
  ];
  const hBadge = `${soon ? `<p class="soonb">Noch nicht veröffentlicht${date ? " · ab " + fmtDate(date) : ""}</p>` : ""}${OSCN[id] ? `<p class="osc oscb">${ic("award",14)}${OSCN[id] > 1 ? OSCN[id] + " Oscars gewonnen" : "Oscar-Gewinner"}</p>` : ""}${sea ? `<p class="seab">${ic("layers",14)}${sea}</p>` : tv && !d ? `<p class="seab ld" aria-hidden="true">&nbsp;</p>` : ""}`;
  const hBtns = `<div class="btns">${soon ? "" : `<button class="btn${S.w[id] ? " on" : ""}" data-w="${id}" aria-pressed="${!!S.w[id]}">${ic(S.w[id] ? "check" : "eye", 18)} ${S.w[id] ? "Gesehen" : "Als gesehen abhaken"}</button>`}<button class="btn g${S.wl[id] ? " on" : ""}" data-wl="${id}" aria-pressed="${!!S.wl[id]}">${ic("book",18)} ${S.wl[id] ? "Gemerkt" : "Merken"}</button><button class="btn g" data-towhere>${ic("tv",18)} Wo ansehen?</button></div>`;
  const hRec = recCard(id);
  const hSeen = S.w[id] && !soon ? `<div class="seenrow"><label for="wd">Gesehen am</label><input type="date" class="field" id="wd" data-id="${id}" value="${isoDay(S.w[id])}" max="${isoDay(Date.now())}"><button class="chip" data-again="${id}">${ic("refresh",14)} Erneut angesehen</button>${(S.wn?.[id] || 1) > 1 ? `<span class="note" aria-live="polite">${S.wn[id]}× gesehen</span>` : ""}</div>` : "";
  const hStars = `<div class="raterow"><div class="rate" role="group" aria-labelledby="rate-h">${[1,2,3,4,5].map(n => `<button data-rate="${id}" data-n="${n}" class="${r >= n ? "f" : r >= n - .5 ? "h" : ""}" aria-label="${n} ${n == 1 ? "Stern" : "Sterne"}" aria-pressed="${r >= n - .5}">★</button>`).join("")}</div><button class="favb${fav ? " on" : ""}" data-fav="${id}" aria-pressed="${fav}">${ic("heart",18)} ${kindOf(id) == "tv" ? (fav ? "Lieblingsserie" : "Als Lieblingsserie") : (fav ? "Lieblingsfilm" : "Als Lieblingsfilm")}</button></div><p class="note" aria-live="polite">${r ? String(r).replace(".", ",") + " von 5 Sternen · nochmal tippen für halbe Sterne" : "Tippe auf einen Stern"}</p>`;
  const hRv = r || S.w[id] ? `<label class="sr" for="rvx">Kurzreaktion</label><textarea class="field rvx" id="rvx" data-id="${id}" rows="2" maxlength="${RVMAX}" placeholder="Kurzreaktion für deine Freunde (optional)">${esc(rw.x)}</textarea>
    <div class="rvbar"><button class="chip" data-rvlong="${id}" aria-expanded="${longOpen}">${longOpen ? "Rezension einklappen" : rw.l ? "Ausführliche Rezension bearbeiten" : "Ausführliche Rezension schreiben"}</button><span class="rvend"><span class="note" id="rvc" aria-hidden="true">${rw.x.length} / ${RVMAX}</span><button class="rvok${RVOK == id ? " ok" : ""}" id="rvok" data-rvok="${id}" aria-label="Rezension speichern" title="Speichern"${rw.x || rw.l ? "" : " hidden"}><span>${ic("check",16)}</span></button></span></div>
    ${longOpen ? `<label class="sr" for="rvl">Ausführliche Rezension</label><textarea class="field rvx" id="rvl" data-id="${id}" rows="6" maxlength="${RVLMAX}" placeholder="Deine ausführliche Rezension (optional)">${esc(rw.l)}</textarea>` : ""}
    <label class="chkl" id="rvspl"${rw.x || rw.l ? "" : " hidden"}><input type="checkbox" id="rvsp" data-id="${id}"${rw.sp ? " checked" : ""}> Enthält Spoiler <span class="note">(Freunde müssen den Text erst aufklappen)</span></label>${rw.e ? `<p class="note" style="margin:4px 0 0">Zuletzt bearbeitet am ${fmtDate(isoDay(rw.e))}</p>` : ""}${rw.x || rw.l ? soRow(ACC?.name, id) : ""}` : "";
  const hFrame = tr ? `<iframe src="https://www.youtube-nocookie.com/embed/${tr.key}?autoplay=1&playsinline=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="Trailer: ${esc(title)}"></iframe>` : "";
  const hTrail = tr ? `<div class="trailer" id="tr">${TRON == id ? hFrame : `<button class="btn g" data-trailer="${id}">${ic("play",18)} Trailer ansehen${tr.iso_639_1 == "de" ? "" : " (Englisch)"}</button>`}</div>` : "";
  const hProg = tv && d?.seasons && !soon ? progressHtml(id, d) : "";
  const hPlot = `<div><h3>Worum geht's?</h3><p style="margin:0">${d ? esc(d.overview || "Für diesen Titel gibt es noch keine Inhaltsangabe.") : "Lädt …"}${d?._en ? ' <span class="note">(nur auf Englisch verfügbar)</span>' : ""}</p></div>`;
  const hScores = sc.length ? `<div><h3>Bewertungen</h3><dl class="scores" style="grid-template-columns:repeat(${Math.min(sc.length, 4)},minmax(0,1fr))">${sc.map(s => `<div><dt>${s[0]}</dt><dd><b>${esc(s[1])}</b> <span class="sr">${s[2]}</span><span>${s[3] ? esc(s[3]) : ""}</span></dd></div>`).join("")}</dl></div>` : "";
  const factsH = fs => d ? `<div><h3>Fakten</h3><dl class="facts">${fs.map(f => `<div${f[2] ? ' class="pf"' : ""}><dt>${f[0]}</dt><dd>${f[2] || esc(f[1])}</dd></div>`).join("")}</dl></div>` : "";
  const hCast = cast.length ? `<div><h3>Besetzung</h3><ul class="cast">${cast.map(c => `<li><button class="castb" data-person="${c.id}"><b>${esc(c.name)}</b>${c.character ? `<span>${esc(c.character)}</span>` : ""}</button></li>`).join("")}</ul></div>` : "";
  const hWhere = `<div id="where" tabindex="-1"><div class="sec" style="margin:0 0 4px"><h3>Wo ansehen?</h3><label class="ccsel"><span class="sr">Land für Streaming-Angebote</span><select id="cc">${CCS.map(c => `<option value="${c[0]}"${c[0] == cc ? " selected" : ""}>${c[1]}</option>`).join("")}</select></label></div>
   ${d ? (pv ? prov(pv.flatrate, "Im Abo") + prov(pv.free || pv.ads, "Kostenlos") + prov(pv.rent, "Leihen") + prov(pv.buy, "Kaufen") : `<p class="note">${soon ? "Noch nicht verfügbar, weil der Titel noch nicht erschienen ist." : "Gerade bei keinem Anbieter in " + ccName(cc) + "."}</p>`) : `<p class="note">Lädt …</p>`}
   <p class="note" style="margin:8px 0 0">Angebote für ${ccName(cc)} laut <a href="${esc(pv?.link || "https://www.justwatch.com")}" target="_blank" rel="noopener">JustWatch</a>. Sie können sich ändern und regional abweichen.</p></div>`;
  const hSim = sim.length ? `<div><h3>Ähnliche Titel</h3>${rowWrap("sim", "Ähnliche Titel", sim.map(x => tile(x)).join(""))}</div>` : "";
  const hFr = fr.length ? `<div><h3>Freunde</h3>${fr.map(x => `<div class="li" style="align-items:flex-start">${av(x.f, 32)}<div class="m">${esc(x.f)} ${x.r ? stars(x.r) : ""} <span>${agoT(x.t)}</span>${hid(x.f, id) ? "" : rvHtml(x.f + id, x, id) + (x.x || x.l ? soRow(x.f, id) : "")}</div></div>`).join("")}</div>` : "";
  const hLists = `<div><h3>In Listen</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${S.lists.filter(l => !favKind(l) || favKind(l) == kindOf(id) || l.items.includes(id)).map(l => `<button class="chip${inL.includes(l) ? " a" : ""}" data-tl="${l.id}" data-f="${id}" aria-pressed="${inL.includes(l)}">${inL.includes(l) ? "✓ " : "+ "}${esc(l.n)}</button>`).join("")}${(SL || []).map(l => { const on = l.items.some(x => x.m.id == id); return `<button class="chip${on ? " a" : ""}" data-sltl="${esc(l.id)}" data-f="${id}" aria-pressed="${on}">${on ? "✓ " : "+ "}${esc(l.n)} ${ic("users",14)}<span class="sr"> (gemeinsame Liste)</span></button>`; }).join("")}</div></div>`;
  const hSend = `<div><h3>An Freunde schicken</h3>${!ACC ? `<p class="note">Mit einem Konto kannst du Filme in eure Chats schicken. <button class="chip" data-auth>Konto erstellen</button></p>` : CHATL?.length ? `<div class="chips" style="padding-top:0;flex-wrap:wrap">${CHATL.map(c => `<button class="chip" data-share="${id}" data-c="${esc(c.id)}">${ic("send",14)} ${esc(chatName(c))}</button>`).join("")}</div>` : `<p class="note">Starte zuerst unter „Freunde“ einen Chat.</p>`}</div>`;
  const hSrc = `<p class="note">Daten von TMDB${rat.length ? ", IMDb, Rotten Tomatoes und Metacritic über OMDb" : ""}. Jahr = ursprüngliches Erscheinungsjahr.</p>`;
  if (tabl()) {
    /* iPad, PC und Mac: Der Titel füllt die ganze Fläche. Oben eine Karte mit Plakat, Knöpfen und Sternen,
       darunter links Inhalt, Trailer, Regie, Besetzung und ähnliche Titel, rechts Anbieter, Bewertungen, Freunde, Listen und Fakten. */
    const dirC = dirP.filter(c => c.id).slice(0, 3);
    const eyb = [kindName(m), m.y || date.slice(0, 4)].filter(Boolean).map(esc).join(" · "), line = [len, fsk ? "FSK " + fsk : "", gen.join(", ")].filter(Boolean).map(esc).join(" · ");
    const trW = tr ? `<div class="trailer tw" id="tr">${TRON == id ? hFrame : `<button class="trb" data-trailer="${id}">${m.b ? `<img src="${IMG}w780${esc(m.b)}" alt="" loading="lazy">` : ""}<span class="trp">${ic("play",26)}</span><span class="trl">Trailer ansehen${tr.iso_639_1 == "de" ? "" : " (Englisch)"}</span></button>`}</div>` : "";
    const dirW = dirC.length ? `<div class="dirc"><h3>${tv ? "Idee" : "Regie"}</h3>${dirC.map(c => { const fol = !!S.fp?.[c.id]; return `<div class="dirp"><button class="dirb" data-person="${c.id}" data-as="dir">${c.profile_path ? `<img src="${IMG}w185${esc(c.profile_path)}" alt="" width="56" height="56" loading="lazy">` : `<span class="pph" aria-hidden="true">${ic("user",22)}</span>`}<span class="m"><b>${esc(c.name)}</b><span>Alle Titel ansehen</span></span></button>${tv && !fol ? "" : `<button class="chip${fol ? " a" : ""}" data-follow="${c.id}" data-n="${esc(c.name)}" data-pp="${esc(c.profile_path || "")}" data-dep="Directing" aria-pressed="${fol}">${fol ? "✓ Du folgst" : "+ Folgen"}</button>`}</div>`; }).join("")}</div>` : "";
    const castW = cast.length ? `<div><h3>Besetzung</h3><div class="pavg">${cast.map(c => `<button class="pav" data-person="${c.id}">${c.profile_path ? `<img src="${IMG}w185${esc(c.profile_path)}" alt="" width="64" height="64" loading="lazy">` : `<span class="pph" aria-hidden="true">${ic("user",26)}</span>`}<b>${esc(c.name)}</b>${c.character ? `<span>${esc(c.character)}</span>` : ""}</button>`).join("")}</div></div>` : "";
    return navBtns() + `<div class="tp"><div class="th"><div class="thbg" aria-hidden="true">${m.b ? `<img src="${IMG}w1280${esc(m.b)}" alt="" fetchpriority="high">` : art(m)}</div><div class="thp">${poster(m, "", "216px")}</div>
  <div class="thx"><p class="eyb">${eyb}</p><h2>${esc(title)}</h2>${hBadge}${line ? `<p class="tag">${line}</p>` : ""}
  ${hBtns}
  ${soon ? "" : `<div class="thr"><h3 id="rate-h" class="sr">Deine Bewertung</h3>${hStars}</div>`}</div></div>
  <div class="tb"><div class="tbl">
  ${hRec}
  ${hSeen}
  ${!soon && (r || S.w[id]) ? `<div class="trv"><h3>Deine Rezension</h3>${hRv}</div>` : ""}
  ${hPlot}
  ${trW || dirW ? `<div class="trow${trW && dirW ? "" : " one"}">${trW}${dirW}</div>` : ""}
  ${hProg}
  ${castW}
  ${hSim}
  </div><div class="tbr">
  ${hWhere}
  ${hScores}
  ${hFr}
  ${hSend}
  ${hLists}
  ${factsH(dirC.length ? facts.filter(f => !f[2]) : facts)}
  ${hSrc}
  </div></div></div>`;
  }
  return navBtns() + `<div class="dh"><div class="bg">${m.b ? `<img src="${IMG}w780${esc(m.b)}" alt="" fetchpriority="high">` : art(m)}</div><div style="width:110px;flex:none;z-index:1">${poster(m, "", "110px")}</div><div class="tx"><h2>${esc(title)}</h2>${hBadge}<p class="tag">${[m.y || date.slice(0, 4), kindName(m), len, fsk ? "FSK " + fsk : ""].filter(Boolean).map(esc).join(" · ")}</p><p class="tag">${esc(gen.join(", "))}</p></div></div>
  <div class="db">
  ${hBtns}
  ${hRec}
  ${hSeen}
  ${soon ? "" : `<div><h3 id="rate-h">Deine Bewertung</h3>${hStars}
   ${hRv}</div>`}
  ${hTrail}
  ${hProg}
  ${hPlot}
  ${hScores}
  ${factsH(facts)}
  ${hCast}
  ${hWhere}
  ${hSim}
  ${hFr}
  ${hLists}
  ${hSend}
  ${hSrc}
  </div>`;
}
function chatBody(c) {
  return `${groupWatched(c)}
  <div class="chat">${!c.dm && Object.keys(c.inv || {}).length ? `<div class="sysm">Eingeladen: ${esc(Object.keys(c.inv).join(", "))}. Wer annimmt, ist dabei.</div>` : ""}${c.msgs.length ? "" : `<p class="empty">Schick den ersten Filmvorschlag: Tippe unten links auf die Filmklappe und such einen Titel aus.</p>`}${c.msgs.map((x, i) => {
    const me = x.f == ACC.name;
    if (x.sys) return `<div class="sysm">${esc(sysTxt(x))}</div>`;
    if (!me && BLOCKS.includes(x.f)) return `<div class="sysm">Nachricht einer blockierten Person</div>`;
    if (x.gif && GIFOK.test(x.gif.u || "")) {
      // Wer „Bewegung reduzieren“ eingestellt hat, sieht zuerst ein Standbild und startet das GIF selbst.
      const g = x.gif, still = g.s && GIFOK.test(g.s) && !GIFON.has(g.id + x.t) && matchMedia("(prefers-reduced-motion: reduce)").matches;
      return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${esc(x.f)}</div>`}<div class="gifb" style="aspect-ratio:${+g.w || 1}/${+g.h || 1};width:min(${Math.max(120, Math.min(240, Math.round((+g.w || 200) * 1.2)))}px,62vw)">${still ? `<button type="button" data-gifplay="${esc(g.id + x.t)}" aria-label="GIF abspielen${g.t ? ": " + esc(g.t) : ""}"><img src="${esc(g.s)}" alt=""><span>GIF</span></button>` : `<img src="${esc(g.u)}" alt="${esc(g.t || "GIF")}" loading="lazy" decoding="async">`}</div></div>`;
    }
    if (!x.film) return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${esc(x.f)}</div>`}<div class="bub${bigEmo(x.x) ? " big" : ""}">${esc(x.x)}</div></div>`;
    const m = meta(x.film) || x.m || {id:x.film, k:kindOf(x.film), t:"…", y:"", g:[], p:""}, v = x.v || {}, my = v[ACC.name] || 0;
    const yes = Object.entries(v).filter(a => a[1] > 0).map(a => a[0]), no = Object.entries(v).filter(a => a[1] < 0).map(a => a[0]), st = me ? "color:#fff;opacity:.85" : "";
    return `<div class="msg${me ? " me" : ""}">${me ? "" : `<div class="who">${esc(x.f)} schlägt vor</div>`}<div class="bub"><button class="fc" data-open="${esc(m.id)}">${poster(m)}<div><b>${esc(m.t)}</b><div class="note" style="${st}">${esc([m.y, kindName(m)].filter(Boolean).join(" · "))}</div><div class="note" style="${st}">${esc((m.g || []).map(g => GN[g]).filter(Boolean).slice(0, 2).join(", "))}</div></div></button>
    <div class="vote"><button class="${my == 1 ? "on" : ""}" data-vote="${i}" data-v="1">${ic("up",16)} Dabei ${yes.length}</button><button class="no ${my == -1 ? "on" : ""}" data-vote="${i}" data-v="-1">${ic("down",16)} Lieber nicht ${no.length}</button></div>${yes.length ? `<div class="note" style="margin-top:6px;${st}">Dabei: ${yes.map(n => n == ACC.name ? "du" : esc(n)).join(", ")}</div>` : ""}${grateHtml(x, i, st)}${seenLine(c, x, st)}</div></div>`;
  }).join("")}</div>`;
}
// Kopf des Chats: Zurück, dann Bild und Name zum Antippen (Gruppen-Info bzw. Profil)
const chatHead = c => `<button data-close aria-label="Zurück" style="width:44px;height:44px;display:grid;place-items:center;flex:none;margin-left:-6px">${ic("back")}</button><button class="chtitle" ${c.dm ? `data-prof="${esc(chatName(c))}" aria-label="Profil von ${esc(chatName(c))} öffnen"` : `data-ginfo aria-label="${esc(c.n)}: Gruppen-Info mit Mitgliedern öffnen"`}>${chatAv(c)}<span class="m"><b>${esc(chatName(c))}</b><span class="note">${c.dm ? "Einzelchat" : c.members.map(m => m == ACC.name ? "Du" : esc(m)).join(", ")}</span></span>${c.dm ? "" : ic("info",20)}</button>${c.dm ? `<button class="chip" data-prof="${esc(chatName(c))}">Profil</button>` : ""}`;
function dChat() {
  const c = CHAT;
  if (!c) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  const side = MQX.matches && !c.dm && sheetKind() == "md", main = `<div class="chathead" id="chhead">${chatHead(c)}</div>
  <div id="chatbody">${chatBody(c)}</div>
  <div class="chfoot"><div id="chfind" class="chfind" hidden><div class="search">${ic("search",18)}<input id="chq" type="text" placeholder="Film oder Serie suchen und schicken" autocomplete="off" enterkeyhint="search"><button type="button" data-chfind aria-label="Schließen">${ic("x",18)}</button></div><div id="chres" class="list"></div></div><div id="chemo" class="chemo" hidden></div>
  <form class="compose" id="cf"><button type="button" class="cfind" data-chfind aria-label="Film suchen und schicken">${ic("clap",22)}</button><div class="cin"><input id="cm" placeholder="Nachricht schreiben …" autocomplete="off" maxlength="1000"><button type="button" class="cemo" data-chemo aria-label="Emojis" aria-expanded="false" aria-controls="chemo">${ic("smile",22)}</button></div><button class="btn" aria-label="Senden">${ic("send",18)}</button></form></div>`;
  return side ? `<div class="ch3"><div class="chm">${main}</div><aside class="chs" id="chside" aria-label="Gruppen-Info">${ginfoBody()}</aside></div>` : main;
}
/* ---------- Emojis im Chat: eigene Auswahl, damit es auf jedem Gerät geht (auch ohne Emoji-Taste) ---------- */
const EMO = [
  ["Smileys", "😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 🤗 🤭 🤫 🤔 😐 😑 😶 🙄 😏 😬 😴 🤤 😮 😲 😳 🥺 😢 😭 😱 😨 😰 😥 😓 😤 😠 😡 🤬 🤯 😎 🤓 🥳 🥱 🤢 🤮 🤧 😷 😈 👻 💀 🤡 💩 🙈 🙉 🙊"],
  ["Gesten", "👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👋 🙌 👏 🤝 🙏 💪 👀 🤷 🤦 🙋 💁 🙅 🙆"],
  ["Herzen und Feiern", "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 💕 💞 💓 💗 💖 💘 💝 💯 ✨ 🔥 ⭐ 🌟 💫 🎉 🎊 🥂 🍻"],
  ["Film und Serien", "🎬 🎥 📽️ 🎞️ 🍿 📺 🎭 🎟️ 🎫 🏆 🥇 🎤 🎧 🎵 👽 🤖 🧟 🧛 🧙 🦸 🦹 🕵️ 🤠 👑 💣 🔪 🩸 🚀 🛸 🦖 🐉 ⚔️"],
  ["Essen und Trinken", "🍕 🍔 🍟 🌭 🌮 🌯 🍣 🍜 🍝 🍦 🍩 🍪 🍫 🍬 🧁 🥤 🍺 🍷 🍸 ☕"],
  ["Sonstiges", "🛋️ 🏠 🌙 ☀️ 🌧️ ❄️ ⏰ 📅 ✅ ❌ ❓ ❗ 💤 🎮 ⚽ 🐶 🐱 🦊 🐻 🐼"],
];
const EMOSET = new Set(EMO.flatMap(c => c[1].split(" ")));
const emoRecent = () => { try { return JSON.parse(localStorage.getItem("shemflix_emo") || "[]").filter(e => EMOSET.has(e)).slice(0, 14); } catch (e) { return []; } };
function emoHtml() {
  const grid = (a, l) => `<div class="emog" role="group" aria-label="${l}">${a.map(e => `<button type="button" data-emo="${e}">${e}</button>`).join("")}</div>`, rec = emoRecent();
  return (rec.length ? `<div class="note">Zuletzt benutzt</div>${grid(rec, "Zuletzt benutzt")}` : "") + EMO.map(([n, e]) => `<div class="note">${n}</div>${grid(e.split(" "), n)}`).join("");
}
/* ---------- GIFs im Chat (GIPHY): Der Dienst verlangt, dass die App direkt bei ihm sucht und „Powered by GIPHY“ zeigt. ----------
   Den Schlüssel gibt unser Server nur Angemeldeten. Ohne Schlüssel bleibt der Reiter „GIFs“ einfach weg. Es werden keine Nutzerkennungen mitgeschickt. */
const GIFOK = /^https:\/\/(?:media\d?|i)\.giphy\.com\/[A-Za-z0-9_\-\/.]{5,240}\.(?:webp|gif)(?:\?[A-Za-z0-9_\-=&.%]{0,300})?$/;
let EMOTAB = "emo", GIFKEY = "", GIFASK = 0, GIFS = [], GIFQ = "", GIFERR = "", GIFBUSY = false, GIFN = 0, gifT = null;
const GIFMEMO = new Map(), GIFON = new Set();   // Treffer dieser Sitzung (spart Abfragen beim Hin- und Hertippen); von Hand gestartete GIFs
const gifResHtml = () => GIFERR ? `<p class="note" role="alert" style="margin:8px 4px">${esc(GIFERR)}</p>` : GIFBUSY && !GIFS.length ? `<p class="note" style="margin:8px 4px">Sucht …</p>` : !GIFS.length ? `<p class="note" style="margin:8px 4px">Keine GIFs gefunden.</p>`
  : `<div class="gifgrid">${GIFS.map((g, i) => `<button type="button" class="gifi" data-gif="${i}" aria-label="GIF senden${g.t ? ": " + esc(g.t) : ""}" style="aspect-ratio:${g.w}/${g.h}"><img src="${esc(g.u)}" alt="" loading="lazy" decoding="async"></button>`).join("")}</div>`;
const gifHtml = () => `<div class="gifs"><label class="search">${ic("search",18)}<span class="sr">GIFs suchen</span><input id="gifq" type="text" placeholder="GIFs suchen" autocomplete="off" autocapitalize="none" enterkeyhint="search" maxlength="50" value="${esc(GIFQ)}"></label><p class="note gifby">Powered by GIPHY</p><div id="gifres" aria-live="polite">${gifResHtml()}</div></div>`;
const gifPaint = () => { const r = $("gifres"); if (r) r.innerHTML = gifResHtml(); };
async function gifLoad(q) {
  const my = ++GIFN, key = q.toLowerCase();
  if (GIFMEMO.has(key)) { GIFS = GIFMEMO.get(key); GIFERR = ""; GIFBUSY = false; return gifPaint(); }
  GIFBUSY = true; GIFERR = ""; if (!q) GIFS = []; gifPaint();
  try {
    const u = new URL("https://api.giphy.com/v1/gifs/" + (q ? "search" : "trending"));
    u.search = new URLSearchParams({api_key:GIFKEY, limit:"24", rating:"pg-13", bundle:"messaging_non_clips", ...(q ? {q, lang:"de"} : {})});
    const r = await fetch(u, {referrerPolicy:"no-referrer"}); if (my != GIFN) return;
    if (r.status == 429) { GIFS = []; GIFERR = "Gerade wurden zu viele GIFs gesucht. Versuch es in ein paar Minuten noch einmal."; }
    else if (r.status == 401 || r.status == 403) { GIFS = []; GIFERR = "GIPHY nimmt den Schlüssel dieser App nicht an."; }
    else if (!r.ok) { GIFS = []; GIFERR = "Die GIF-Suche ist gerade nicht erreichbar."; }
    else {
      const j = await r.json(); if (my != GIFN) return;
      GIFS = (j.data || []).map(g => { const f = g.images?.fixed_width, st = g.images?.fixed_width_still?.url, u = f?.webp || f?.url, w = +f?.width, h = +f?.height; return /^[A-Za-z0-9]{5,40}$/.test(g.id || "") && GIFOK.test(u || "") && w >= 20 && h >= 20 ? {id:g.id, u, w, h, t:String(g.alt_text || g.title || "").slice(0, 120), ...(GIFOK.test(st || "") ? {s:st} : {})} : null; }).filter(Boolean);
      if (GIFMEMO.size > 30) GIFMEMO.clear(); GIFMEMO.set(key, GIFS);
    }
  } catch (e) { if (my != GIFN) return; GIFS = []; GIFERR = "Die GIF-Suche ist gerade nicht erreichbar."; }
  GIFBUSY = false; gifPaint();
}
const panelHtml = () => (GIFKEY ? `<div class="emotabs" role="tablist" aria-label="Emojis oder GIFs">${[["emo", "Emojis"], ["gif", "GIFs"]].map(([k, n]) => `<button type="button" role="tab" aria-selected="${EMOTAB == k}" data-emotab="${k}"${EMOTAB == k ? ' class="a"' : ""}>${n}</button>`).join("")}</div>` : "") + (GIFKEY && EMOTAB == "gif" ? gifHtml() : emoHtml());
const panelDraw = () => { const p = $("chemo"); if (!p) return; p.innerHTML = panelHtml(); p.scrollTop = 0; if (GIFKEY && EMOTAB == "gif" && !GIFS.length && !GIFERR) gifLoad(GIFQ); };
const emoShow = on => {
  const p = $("chemo"); if (!p) return; p.hidden = !on;
  if (on) {
    if ($("chfind") && !$("chfind").hidden) { $("chfind").hidden = true; $("chq").value = ""; CHF = []; }
    panelDraw();
    // Solange kein Schlüssel da ist, höchstens alle fünf Minuten nachfragen: So erscheinen die GIFs auch in einer App, die seit Tagen offen ist, sobald der Schlüssel hinterlegt wurde.
    if (!GIFKEY && ACC && Date.now() - GIFASK > 3e5) { GIFASK = Date.now(); srv("gifKey").then(r => { GIFKEY = r.key || ""; if (GIFKEY && $("chemo") && !$("chemo").hidden) panelDraw(); }).catch(() => { GIFASK = 0; }); }
  }
  document.querySelector(".cemo")?.setAttribute("aria-expanded", !!on);
};
const finePointer = () => matchMedia("(hover:hover) and (pointer:fine)").matches;
// Nachricht nur aus bis zu drei Emojis: größer und ohne Blase, wie man es von Chats kennt
const SEG = typeof Intl != "undefined" && Intl.Segmenter ? new Intl.Segmenter() : null;
const bigEmo = t => { if (!SEG || !t || t.length > 40 || !/^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f\s]+$/u.test(t) || /^[\d\s#*]+$/.test(t)) return false; const n = [...SEG.segment(t.replace(/\s/g, ""))].length; return n > 0 && n <= 3; };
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
      CHF.forEach(DETmeta); if ($("chres")) $("chres").innerHTML = chResHtml();
    } catch (e) { if ($("chres") && $("chq")?.value.trim() == q) $("chres").innerHTML = `<p class="note" role="alert" style="margin:6px 2px">Die Suche hat gerade keine Antwort bekommen. Bitte versuch es noch einmal.</p>`; }
  }, 250);
}
async function openChat(id, fromRoute) {
  if (wide() && !fromRoute && tab != "friends" && ACC) goTab("friends", true);   // am PC liegt der Chat neben der Freundesliste
  CHAT = CHATL?.find(c => c.id == id && c.msgs) || null; CHATOPEN = id;
  if (wide()) { NCPICK = []; GEDIT = false; }   // die Gruppen-Info steht dort gleich daneben
  open(dChat, null, null, fromRoute);
  if (wide()) render();
  // Wer schnell den Chat wechselt, darf nicht die späte Antwort des vorigen sehen: Nur der zuletzt geöffnete (POLLN) darf anzeigen und nachladen.
  const my = ++POLLN;
  const load = async first => { try { const {chat} = await srv("chat", {id}); if (my != POLLN || SENDING[id] && CHAT) return; const same = JSON.stringify(CHAT) == JSON.stringify(chat); CHAT = chat; if (sheetFn == dChat && !same) { const p = $("pane"), atEnd = first || p.scrollTop + p.clientHeight > p.scrollHeight - 80; refreshSheet(); if (atEnd) p.scrollTop = 1e6; } } catch (e) { if (my == POLLN && (first || !e.net)) toast(e.message); } };
  if (CSEEN?.id != id) CSEEN = null;
  await load(true); if (my != POLLN || sheetFn != dChat) return;
  loadSeen();
  let n = 0;
  clearInterval(pollT); pollT = setInterval(() => { if (sheetFn != dChat) return clearInterval(pollT); if (document.hidden) return; load(false); if (++n % 6 == 0) loadSeen(); }, 5000);
}
let POLLN = 0;
const SENDING = {};   // je Chat: wie viele eigene Nachrichten gerade unterwegs sind
const chatSet = c => { if (CHAT?.id == c.id && !SENDING[c.id]) { CHAT = c; if (sheetFn == dChat) refreshSheet(); } };
// Nachricht sofort anzeigen und abschicken. Kommt sie nicht an, verschwindet sie wieder und der Text steht zurück im Feld.
function chatSend(msg, data, text) {
  const id = CHAT.id; CHAT.msgs.push(msg); refreshSheet(); $("pane").scrollTop = 1e6; SENDING[id] = (SENDING[id] || 0) + 1;
  srv("send", {id, ...data}).then(r => { SENDING[id]--; chatSet(r.chat); }, e => {
    SENDING[id]--; toast("Nicht gesendet: " + e.message);
    if (CHAT?.id != id) return;
    CHAT.msgs = CHAT.msgs.filter(m => m != msg); if (sheetFn == dChat) refreshSheet();
    if (text && $("cm") && !$("cm").value) $("cm").value = text;
  });
}
const chatName = c => c.dm ? (c.members.find(m => m != ACC?.name) || "Chat") : c.n;
const chatAv = (c, size = 40) => c.dm ? av(chatName(c), size) : c.img && /^data:image\//.test(c.img) ? `<img class="av" src="${esc(c.img)}" alt="" style="width:${size}px;height:${size}px;object-fit:cover">` : av(c.n, size);
let NCIMG = "";
/* ---------- Bildausschnitt wählen (Profilbild, Gruppenbild): verschieben und zoomen, Ergebnis 256 px ---------- */
// Liefert das fertige Bild als data-URL oder null, wenn abgebrochen wurde.
function cropImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Das Bild konnte nicht gelesen werden")); };
    im.onload = () => {
      const iw = im.naturalWidth, ih = im.naturalHeight, ret = document.activeElement, el = document.createElement("div");
      el.className = "crop"; el.id = "crop"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "croph");
      el.innerHTML = `<div class="cropbox"><h2 id="croph">Ausschnitt wählen</h2><p class="note" id="cropd" style="margin:0">Verschiebe das Bild und zoome, bis es im Kreis passt.</p>
        <div class="cropst" id="cropst" tabindex="0" role="group" aria-label="Bildausschnitt: Pfeiltasten verschieben, Plus und Minus zoomen" aria-describedby="cropd"><img src="${url}" alt="" draggable="false"><span class="cropring" aria-hidden="true"></span></div>
        <div class="cropz"><button type="button" id="cropm" aria-label="Kleiner">${ic("minus",18)}</button><input type="range" id="cropz" min="1" max="4" step="0.01" value="1" aria-label="Zoom"><button type="button" id="cropp" aria-label="Größer">${ic("plus",18)}</button></div>
        <div class="btns"><button type="button" class="btn" id="cropok">Übernehmen</button><button type="button" class="btn g" id="cropno">Abbrechen</button></div></div>`;
      document.body.appendChild(el);
      const st = el.querySelector("#cropst"), img = st.querySelector("img"), zr = el.querySelector("#cropz");
      let z = 1, ox = 0, oy = 0;   // Zoom und Verschiebung der Bildmitte gegenüber der Kreismitte (in Bildschirmpunkten)
      const size = () => st.clientWidth || 1, k0 = () => size() / Math.min(iw, ih);
      const draw = () => {
        const k = k0() * z, mx = Math.max(0, (iw * k - size()) / 2), my = Math.max(0, (ih * k - size()) / 2);
        ox = Math.max(-mx, Math.min(mx, ox)); oy = Math.max(-my, Math.min(my, oy));   // das Bild füllt den Kreis immer ganz aus
        img.style.width = iw * k + "px"; img.style.height = ih * k + "px"; img.style.transform = `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`; zr.value = z;
      };
      // Zoomen um einen Punkt (cx, cy ab Kreismitte): Was dort liegt, bleibt dort.
      const zoom = (nz, cx = 0, cy = 0) => { nz = Math.max(1, Math.min(4, nz)); const f = nz / z; ox = cx - (cx - ox) * f; oy = cy - (cy - oy) * f; z = nz; draw(); };
      const pts = new Map(); let pd = 0;
      st.addEventListener("pointerdown", e => { try { st.setPointerCapture(e.pointerId); } catch (er) {} pts.set(e.pointerId, {x:e.clientX, y:e.clientY}); pd = 0; });
      st.addEventListener("pointermove", e => {
        const p = pts.get(e.pointerId); if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
        if (pts.size == 1) { ox += dx; oy += dy; return draw(); }
        const [a, b] = [...pts.values()], dd = Math.hypot(a.x - b.x, a.y - b.y), r = st.getBoundingClientRect();
        ox += dx / 2; oy += dy / 2;
        if (pd > 0) zoom(z * dd / pd, (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2); else draw();
        pd = dd;
      });
      const up = e => { pts.delete(e.pointerId); pd = 0; };
      st.addEventListener("pointerup", up); st.addEventListener("pointercancel", up);
      st.addEventListener("wheel", e => { e.preventDefault(); const r = st.getBoundingClientRect(); zoom(z * Math.exp(-Math.max(-240, Math.min(240, e.deltaY)) / 400), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }, {passive:false});
      zr.addEventListener("input", () => zoom(+zr.value));
      el.querySelector("#cropm").onclick = () => zoom(z / 1.25); el.querySelector("#cropp").onclick = () => zoom(z * 1.25);
      const done = out => { document.removeEventListener("keydown", key, true); removeEventListener("resize", draw); el.remove(); URL.revokeObjectURL(url); $("sheet").inert = false; if (ret && document.contains(ret)) ret.focus?.({preventScroll:true}); res(out); };
      const key = e => {
        if (e.key == "Escape") { e.preventDefault(); e.stopPropagation(); return done(null); }
        if (e.key == "Tab") {   // Fokus bleibt im Dialog
          e.stopPropagation(); const f = [...el.querySelectorAll("#cropst,button,input")], i = f.indexOf(document.activeElement);
          if (i < 0 || (e.shiftKey && i == 0) || (!e.shiftKey && i == f.length - 1)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
          return;
        }
        if (document.activeElement != st) return;
        const mv = {ArrowLeft:[-16, 0], ArrowRight:[16, 0], ArrowUp:[0, -16], ArrowDown:[0, 16]}[e.key];
        if (mv) { e.preventDefault(); ox += mv[0]; oy += mv[1]; draw(); }
        else if (e.key == "+" || e.key == "=") { e.preventDefault(); zoom(z * 1.15); }
        else if (e.key == "-") { e.preventDefault(); zoom(z / 1.15); }
      };
      el.querySelector("#cropno").onclick = () => done(null);
      el.querySelector("#cropok").onclick = () => {
        const s = 256, k = k0() * z, vis = size() / k, cv = document.createElement("canvas"), x = cv.getContext("2d");
        cv.width = cv.height = s; x.fillStyle = "#fff"; x.fillRect(0, 0, s, s);
        x.drawImage(im, iw / 2 - ox / k - vis / 2, ih / 2 - oy / k - vis / 2, vis, vis, 0, 0, s, s);
        let out = cv.toDataURL("image/jpeg", .82); for (const q of [.7, .55, .4]) if (out.length > 88000) out = cv.toDataURL("image/jpeg", q);   // Obergrenze des Servers
        done(out);
      };
      document.addEventListener("keydown", key, true); addEventListener("resize", draw);
      $("sheet").inert = true; draw(); st.focus({preventScroll:true});
    };
    im.src = url;
  });
}
const imgPicker = (cur, name) => `<label class="imgpick">${cur ? `<img src="${esc(cur)}" alt="">` : `<span class="av" style="width:72px;height:72px;background:var(--card2);color:var(--mute)">${ic("plus",24)}</span>`}<span><b>${name || "Gruppenbild"}</b><span class="note">${cur ? "Tippen zum Ändern" : "Tippen, um ein Bild zu wählen"}</span></span><input type="file" id="${name == "Profilbild" ? "avimg" : "grpimg"}" accept="image/*" hidden></label>`;
function dNewChat() {
  return `<div class="db"><h2>Neue Gruppe</h2>${imgPicker(NCIMG)}
  <input class="field" id="ncn" placeholder="Gruppenname, z. B. Filmabend Freitag" autocomplete="off" value="${esc(NCNAME)}">
  <div><h3>Wen möchtest du einladen?</h3>${FRIENDS?.length ? `<div class="chips" style="flex-wrap:wrap;padding-top:0">${FRIENDS.map(f => `<button class="chip${NCPICK.includes(f) ? " a" : ""}" data-pick="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : `<p class="note">Füge zuerst Freunde hinzu.</p>`}</div>
  <p class="note" style="margin:0">Deine Freunde bekommen eine Einladung und sind erst dabei, wenn sie annehmen.</p>
  <div class="btns"><button class="btn" data-mkchat>Gruppe erstellen und einladen</button><button class="btn g" data-close>Abbrechen</button></div></div>`;
}
let NCNAME = "", NCPICK = [];
// Gruppen-Info: Mitglieder, offene Einladungen, Freunde einladen, verlassen. Wer die Gruppe erstellt hat, kann zusätzlich Name und Bild ändern und Mitglieder entfernen.
let GEDIT = false;
function dGroupInfo() {
  const c = CHAT;
  if (!c) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  return `<div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line)"><button data-backchat aria-label="Zurück zum Chat" style="width:44px;height:44px;display:grid;place-items:center;margin-left:-6px">${ic("back")}</button><b>Gruppen-Info</b></div>
  ` + ginfoBody();
}
function ginfoBody() {
  const c = CHAT, me = ACC.name, own = c.owner == me, inv = Object.entries(c.inv || {}), fr = new Set(FRIENDS || []), sent = REQ.sent || [];
  const others = (FRIENDS || []).filter(f => !c.members.includes(f) && !(c.inv || {})[f]);
  const row = (n, sub, act) => { const tap = fr.has(n); return `<div class="card li gmem">${tap ? `<button class="gm" data-prof="${esc(n)}" aria-label="Profil von ${esc(n)} öffnen">` : `<div class="gm">`}${av(n)}<span class="m"><b>${n == me ? "Du" : esc(n)}</b><span>${sub}</span></span>${tap ? "</button>" : "</div>"}${act || ""}</div>`; };
  return `<div class="db">
  <div class="ginfo-h">${chatAv(c, 88)}<h2>${esc(c.n)}</h2><p class="note" style="margin:0">Gruppe${c.owner ? " · erstellt von " + (own ? "dir" : esc(c.owner)) : ""}</p>${own ? `<button class="chip" data-gedit aria-expanded="${GEDIT}">${GEDIT ? "Bearbeiten schließen" : "Name und Bild ändern"}</button>` : ""}</div>
  ${own && GEDIT ? `<div class="card" style="display:grid;gap:12px;padding:16px">${imgPicker(NCIMG)}<label class="sr" for="egn">Gruppenname</label><input class="field" id="egn" value="${esc(NCNAME)}" placeholder="Gruppenname" autocomplete="off" maxlength="60"><div class="btns"><button class="btn" data-savegrp>Speichern</button></div></div>` : ""}
  <div><h3>Mitglieder</h3><div class="list">${c.members.map(n => row(n, n == c.owner ? "Hat die Gruppe erstellt" : n == me || fr.has(n) ? "" : sent.includes(n) ? "Freundschaftsanfrage gesendet" : "Noch nicht mit dir befreundet",
    own && n != me ? `<button class="chip" data-kick="${esc(n)}">Entfernen</button>` : n != me && !fr.has(n) && !sent.includes(n) ? `<button class="chip" data-addf="${esc(n)}">Anfrage senden</button>` : "")).join("")}</div></div>
  ${inv.length ? `<div><h3>Eingeladen</h3><div class="list">${inv.map(([n, by]) => row(n, "Hat noch nicht geantwortet" + (by != me ? " · eingeladen von " + esc(by) : ""), own || by == me ? `<button class="chip" data-uninv="${esc(n)}">Zurückziehen</button>` : "")).join("")}</div></div>` : ""}
  <div><h3>Freunde einladen</h3>${others.length ? `<div class="chips" style="flex-wrap:wrap;padding-top:0">${others.map(f => `<button class="chip${NCPICK.includes(f) ? " a" : ""}" data-pick="${esc(f)}" aria-pressed="${NCPICK.includes(f)}">${esc(f)}</button>`).join("")}</div>
   <div class="btns" style="margin-top:10px"><button class="btn" data-ginvite${NCPICK.length ? "" : " disabled"}>${ic("send",18)} Einladung senden</button></div><p class="note" style="margin:8px 0 0">Eingeladene sind erst dabei, wenn sie annehmen.</p>` : `<p class="note" style="margin:0">${FRIENDS?.length ? "Alle deine Freunde sind schon dabei oder eingeladen." : "Füge zuerst Freunde hinzu, dann kannst du sie einladen."}</p>`}</div>
  <div><h3>Serien in dieser Gruppe</h3>${gserHtml(c)}</div>
  <div><button class="chip danger" data-leave="${esc(c.id)}">Gruppe verlassen</button>${c.members.length == 1 ? `<p class="note" style="margin:8px 0 0">Du bist allein in der Gruppe. Wenn du gehst, wird sie gelöscht.</p>` : own ? `<p class="note" style="margin:8px 0 0">Wenn du gehst, übernimmt ${esc(c.members.find(m => m != me))} die Gruppe.</p>` : ""}</div>
  </div>`;
}
// Gemeinsamer Serien-Fortschritt: Serien, bei denen mindestens zwei aus der Gruppe dabei sind. Wird erst auf Knopfdruck geholt.
let GSER = null;
function gserHtml(c) {
  const g = GSER?.id == c.id ? GSER : null, me = ACC.name;
  if (!g) return `<p class="note" style="margin:0 0 8px">Seht, wer bei welcher Folge ist und bis wohin ihr ohne Spoiler reden könnt.</p><button class="chip" data-gser>Fortschritt anzeigen</button>`;
  if (g.busy) return `<p class="note" role="status" style="margin:0">Lädt …</p>`;
  if (g.err) return `<p class="note" role="alert" style="margin:0 0 8px">${esc(g.err)}</p><button class="chip" data-gser>Erneut versuchen</button>`;
  if (!g.items.length) return `<p class="note" style="margin:0">Noch keine Serie, bei der mindestens zwei von euch Folgen abgehakt haben. Sichtbar sind du und deine Freunde in dieser Gruppe.</p>`;
  return `<div class="list">${g.items.map(x => { const low = x.who[x.who.length - 1], all = x.who.every(w => w.done);
    return `<div class="card gser"><button class="li" data-open="${esc(x.m.id)}" aria-label="${esc(x.m.t)} öffnen"><span style="width:52px;flex:none">${poster(x.m)}</span><span class="m"><b>${esc(x.m.t)}</b><span>${all ? "Alle sind durch" : low.e == 0 && low.n == 0 ? "" : `Alle haben gesehen bis: ${esc(epTxt({...low, done:false}))}`}</span></span></button>
     <ul>${x.who.map(w => `<li><span>${w.f == me ? "Du" : esc(w.f)}</span><span class="note">${esc(epTxt(w))}${w.st && !w.done ? " · " + STN[w.st].toLowerCase() : ""}</span></li>`).join("")}</ul></div>`; }).join("")}</div>
   <p class="note" style="margin:8px 0 0">Sichtbar sind du und deine Freunde in dieser Gruppe.</p>`;
}
// Sterne zum Bewerten in der Gruppe
function grateHtml(x, i, st) {
  const gr = x.gr || {}, mine = gr[ACC.name] || 0, vals = Object.values(gr), avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 : 0;
  return `<div class="grate"><span class="note" style="${st}">${mine ? "Deine Bewertung:" : "Schon gesehen? Bewerte:"}</span><div class="rate sm">${[1,2,3,4,5].map(n => `<button data-grate="${i}" data-n="${n}" class="${mine >= n ? "f" : mine >= n - .5 ? "h" : ""}" aria-label="${n} Sterne">★</button>`).join("")}</div>
  ${vals.length ? `<div class="note" style="${st}">Gruppe Ø ${String(avg).replace(".", ",")} · ${Object.entries(gr).map(([n, r]) => (n == ACC.name ? "du" : esc(n)) + " " + String(r).replace(".", ",")).join(", ")}</div>` : ""}</div>`;
}
/* „Zusammen geschaut“: Ein Vorschlag zählt erst, wenn alle im Chat ihn gesehen haben, also im eigenen Konto als gesehen abgehakt oder hier bewertet.
   Der Server prüft das (chatSeen) und merkt es sich am Vorschlag (tg). CSEEN hält, wer laut Server schon gesehen hat. */
let CSEEN = null;
function seenNames(c, x) {
  const s = new Set([...(CSEEN?.id == c.id ? CSEEN.seen[x.film] || [] : []), ...Object.keys(x.gr || {})].filter(n => c.members.includes(n)));
  if (S.w[x.film] && !privOn()) s.add(ACC.name);
  return s;
}
const seenAll = (c, x) => !!x.tg || (c.members.length > 1 && c.members.every(n => seenNames(c, x).has(n)));
function seenLine(c, x, st) {
  if (seenAll(c, x)) return `<div class="note seenl" style="${st}">${ic("check",14)} Zusammen geschaut</div>`;
  const s = seenNames(c, x), me = ACC.name, nm = n => n == me ? "du" : esc(n), first = a => [...a].sort((p, q) => (q == me) - (p == me));
  // Privates Profil: Was man gesehen hat, bleibt verborgen. Für die Runde zählt dann erst die Bewertung hier im Chat.
  const hint = S.w[x.film] && privOn() && !x.gr?.[me] ? `<div class="note seenl" style="${st}">Dein Profil ist privat. Vergib hier Sterne, damit es für alle als gesehen zählt.</div>` : "";
  if (!s.size) return hint;
  const miss = first(c.members.filter(n => !s.has(n)));
  return `<div class="note seenl" style="${st}">Gesehen: ${first(s).map(nm).join(", ")} · noch nicht: ${miss.length > 3 ? miss.length + " Personen" : miss.map(nm).join(", ")}</div>${hint}`;
}
async function loadSeen() {
  const c = CHAT; if (!c || !ACC || !c.msgs.some(x => x.film)) return;
  try {
    const r = await srv("chatSeen", {id:c.id, mine:privOn() ? [] : [...new Set(c.msgs.filter(x => x.film && S.w[x.film]).map(x => x.film))]});
    if (CHAT?.id != c.id) return;
    CSEEN = {id:c.id, seen:r.seen || {}};
    if (!SENDING[r.chat.id] && r.chat.msgs.length >= CHAT.msgs.length) CHAT = r.chat;
    syncGroupList(CHAT); if (sheetFn == dChat) refreshSheet();
  } catch (e) {}
}
function groupWatched(c) {
  const seen = new Set(), w = c.msgs.filter(x => x.film && seenAll(c, x) && !seen.has(x.film) && seen.add(x.film));
  if (!w.length) return "";
  // Bewertungen zu einem Titel zusammennehmen (er kann mehrmals vorgeschlagen worden sein)
  const avg = id => { const v = c.msgs.filter(x => x.film == id).flatMap(x => Object.values(x.gr || {})); return v.length ? "Ø " + String(Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10).replace(".", ",") + " ★" : ""; };
  return `<div style="padding:10px 16px 0"><div class="note" style="margin-bottom:6px">Zusammen geschaut</div>${rowWrap("zusammen", "Zusammen geschaut", w.map(x => { const m = meta(x.film) || x.m; return m ? tile(m, avg(x.film)) : ""; }).join(""))}</div>`;
}
// Die Liste „Mit … geschaut“ enthält die Vorschläge aus dem Chat, die alle gesehen haben. Selbst hinzugefügte Titel bleiben stehen.
function syncGroupList(c) {
  const tog = [...new Set(c.msgs.filter(x => x.film && x.tg).map(x => x.film))], prop = new Set(c.msgs.filter(x => x.film).map(x => x.film));
  let l = S.lists.find(l => l.id == "grp_" + c.id);
  if (!l && !tog.length) return;
  if (!l) l = groupList(c);
  const before = l.items.join();
  l.items = [...l.items.filter(id => !prop.has(id) || tog.includes(id)), ...tog.filter(id => !l.items.includes(id))];
  for (const id of tog) if (!S.meta[id]) { const m = meta(id) || c.msgs.find(x => x.film == id)?.m; if (m) remember({b:"", ...m}); }
  if (l.items.join() != before) { save(); if (tab == "lists") render(); }
}
function groupList(c) {
  const id = "grp_" + c.id;
  let l = S.lists.find(l => l.id == id);
  if (!l) { l = {id, n:"Mit „" + chatName(c) + "“ geschaut", pub:false, items:[]}; S.lists.push(l); }
  else l.n = "Mit „" + chatName(c) + "“ geschaut";
  return l;
}

// Eigenes Profil: wird direkt aus den Daten auf diesem Gerät gebildet (geht auch ohne Konto). Profile von Freunden liefert der Server im selben Format.
function ownProfile() {
  const rated = Object.entries(S.r).filter(e => S.meta[e[0]] && e[1] > 0), dist = Array(10).fill(0), gc = {};
  for (const [, r] of rated) { const i = Math.round(r * 2) - 1; if (i >= 0 && i < 10) dist[i]++; }
  for (const id of new Set([...Object.keys(S.w), ...Object.keys(S.r)])) for (const g of S.meta[id]?.g || []) gc[g] = (gc[g] || 0) + 1;
  const m = id => S.meta[id];
  return {own:true, name:ACC?.name || "", seen:Object.keys(S.w).length, rated:rated.length, avg:rated.length ? rated.reduce((a, e) => a + e[1], 0) / rated.length : 0, dist,
    genres:Object.entries(gc).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([g, n]) => [+g, n]),
    favs:favIds("movie").map(m).filter(Boolean).slice(0, 4), favTv:favIds("tv").map(m).filter(Boolean).slice(0, 4),
    recent:Object.keys(S.w).filter(m).sort((a, b) => S.w[b] - S.w[a]).slice(0, 12).map(id => ({...m(id), r:S.r[id] || 0})),
    top:rated.sort((a, b) => b[1] - a[1] || (S.rt?.[b[0]] || 0) - (S.rt?.[a[0]] || 0)).slice(0, 20).map(([id, r]) => ({...m(id), r})),
    reviews:Object.keys(S.rv || {}).filter(m).sort((a, b) => (S.rv[b].t || 0) - (S.rv[a].t || 0)).slice(0, 15).map(id => { const v = rvOf(id); return {...m(id), r:S.r[id] || 0, x:v.x, l:v.l, sp:v.sp ? 1 : 0, e:v.e || 0, ts:v.t || 0, own:true}; }),
    lists:S.lists.map(l => ({id:l.id, n:l.n, d:l.d || "", num:!!l.num, pub:l.pub, items:listSorted(l)})),
    wl:Object.keys(S.wl).filter(m).sort((a, b) => S.wl[b] - S.wl[a]).slice(0, 30).map(m), match:null};
}
function dProfile() {
  const p = PROF;
  if (!p) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  // Privates Profil: Der Server schickt dann nur den Namen. (Bei „So sehen Freunde dein Profil“ gilt das auch für das eigene.)
  if (p.priv) { const me = p.name == ACC?.name; return `<div style="display:flex;align-items:center;gap:12px;padding:16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:44px;height:44px;display:grid;place-items:center">${ic("back")}</button>${av(p.name, 48)}<div class="m" style="flex:1"><h2 style="font-size:20px">${esc(p.name)}</h2><div class="note">Privates Profil</div></div></div>
  <div class="db"><div class="card privc">${ic("lock",26)}<div><b>${me ? "Dein Profil ist privat." : "Dieses Profil ist privat."}</b><p class="note" style="margin:4px 0 0">${me ? "Freunde sehen nur deinen Namen und dein Bild. Was du gesehen und bewertet hast, deine Kritiken, Listen und deine Merkliste siehst nur du." : esc(p.name) + " zeigt Freunden nicht, was gesehen und bewertet wurde. Schreiben und gemeinsam abstimmen könnt ihr wie gewohnt."}</p></div></div>
  ${me ? `<button class="btn g" data-myprof>Zu meinem Profil</button>` : `<div class="btns"><button class="chip" data-unfriend="${esc(p.name)}">Als Freund entfernen</button><button class="chip danger" data-block="${esc(p.name)}">Blockieren</button></div>`}
  </div>`; }
  const own = !!p.own, dist = p.dist || [], dmax = Math.max(1, ...dist), gs = (p.genres || []).filter(g => GN[g[0]]), gmax = gs[0]?.[1] || 1;
  const row = (h, ms, sub) => `<div><h3>${h}</h3>${rowWrap("p-" + slug(h.replace(/<[^>]*>/g, "")), h.replace(/<[^>]*>/g, ""), ms.map(m => tile(m, sub ? sub(m) : "")).join(""))}</div>`;
  const distTxt = dist.map((n, i) => n ? `${n} mal ${String((i + 1) / 2).replace(".", ",")} Sterne` : "").filter(Boolean).join(", ");
  const rvs = (p.reviews || []).filter(m => own || !hid(p.name, m.id)), lists = p.lists.filter(l => own || !hid(p.name, "L" + l.id));
  return `<div style="display:flex;align-items:center;gap:12px;padding:16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:44px;height:44px;display:grid;place-items:center">${ic("back")}</button>${p.name ? av(p.name, 48) : ""}<div class="m" style="flex:1"><h2 style="font-size:20px">${own ? "Mein Profil" : esc(p.name)}</h2><div class="note">${p.seen} gesehen · ${p.rated || 0} bewertet${p.avg ? " · Schnitt " + fmtV(p.avg) + " von 5" : ""}</div></div></div>
  <div class="db">
  ${own ? `<p class="note" style="margin:0">${!ACC ? "Dein Profil auf diesem Gerät. Mit einem Konto können Freunde es sehen." : S.priv ? "Dein Profil ist privat. Freunde sehen nur deinen Namen und dein Bild." : "So sehen dich deine Freunde. Private Listen" + (S.wlPub ? "" : " und deine Merkliste") + " siehst nur du."}</p>` : ""}
  ${own && ACC ? `<button class="li card" data-priv role="switch" aria-checked="${!!S.priv}"><div class="m"><b>Profil privat</b><span>${S.priv ? "Nur du siehst, was du gesehen und bewertet hast. Das gilt auch für Kritiken, Listen und deine Merkliste." : "Aus: Freunde sehen, was du gesehen und bewertet hast"}</span></div><span class="sw${S.priv ? " on" : ""}"></span></button>` : ""}
  ${p.match != null ? `<div class="card" style="display:flex;gap:16px;align-items:center"><b class="big">${p.match}%</b><div><b>Ihr habt eine Übereinstimmung von ${p.match} Prozent.</b><div class="note">${p.common >= 3 ? `${p.common} gemeinsam bewertete Titel${p.dev != null ? `, im Schnitt ${fmtV(p.dev)} Sterne Abweichung` : ""}.` : "Geschätzt aus euren Lieblingsgenres, weil ihr noch keine drei Titel beide bewertet habt."}</div></div></div>` : ""}
  <div><h3>Lieblingsfilme</h3>${p.favs?.length ? `<div class="fav4">${p.favs.map(m => tile(m)).join("")}</div>` : `<p class="note" style="margin:0">${own ? "Noch keine. Tippe bei einem Film auf das Herz. Die ersten vier deiner Lieblingsfilme stehen hier." : "Noch keine Lieblingsfilme."}</p>`}</div>
  ${p.favTv?.length || own ? `<div><h3>Lieblingsserien</h3>${p.favTv?.length ? `<div class="fav4">${p.favTv.map(m => tile(m)).join("")}</div>` : `<p class="note" style="margin:0">Noch keine. Tippe bei einer Serie auf das Herz. Die ersten vier deiner Lieblingsserien stehen hier.</p>`}</div>` : ""}
  ${p.recent?.length ? row("Zuletzt gesehen", p.recent, m => m.r ? stars(m.r) : "") : ""}
  <div><h3>Bewertungen</h3>${p.rated ? `<div class="months dist" role="img" aria-label="Verteilung der Bewertungen: ${distTxt}">${dist.map((n, i) => `<div><b>${n || ""}</b><i style="height:${n / dmax * 78}%"></i><span>${i % 2 ? (i + 1) / 2 : i ? String((i + 1) / 2).replace(".5", "½") : "½"}</span></div>`).join("")}</div><p class="note" style="margin:6px 0 0">Sterne von ½ bis 5, darüber die Anzahl der Titel.</p>` : `<p class="note" style="margin:0">Noch nichts bewertet.</p>`}</div>
  ${p.top?.length ? row("Am besten bewertet", p.top, m => stars(m.r)) : ""}
  ${gs.length ? `<div><h3>Häufigste Genres</h3>${gs.map(([g, n]) => `<div class="hb"><span>${esc(GN[g])}</span><i style="width:${n / gmax * 100}%"></i><b>${n}</b></div>`).join("")}</div>` : ""}
  ${rvs.length ? `<div><h3>Kritiken</h3><div class="list">${rvs.map(m => `<div class="card li" style="align-items:flex-start"><button data-open="${esc(m.id)}" aria-label="${esc(m.t)} öffnen" style="width:52px;flex:none">${poster(m)}</button><div class="m"><button data-open="${esc(m.id)}" class="rvt"><b>${esc(m.t)}</b>${m.r ? stars(m.r) : ""}</button>${rvHtml(p.name + m.id, own ? {...m, sp:0} : m, own ? null : m.id)}${own && m.sp ? `<p class="note" style="margin:2px 0 0">Als Spoiler markiert</p>` : ""}${soRow(p.name, m.id)}</div></div>`).join("")}</div></div>` : ""}
  ${p.forMe?.length ? row(`Tipps von ${esc(p.name)} für dich`, p.forMe, m => stars(m.r)) : ""}
  ${p.both?.length ? row("Wollt ihr beide sehen", p.both) : ""}
  ${lists.map(l => `<div><h3>${esc(l.n)}${own ? ` <span class="note">· ${l.pub ? (privOn() ? "nur für dich, solange dein Profil privat ist" : "öffentlich") : "privat"}</span>` : ""}</h3>${l.d ? `<p class="note" style="margin:0 0 8px">${esc(l.d)}</p>` : ""}${l.items.length ? rowWrap("pl-" + esc(l.id || slug(l.n)), l.n, l.items.map((m, i) => tile(m, l.num ? "Platz " + (i + 1) : "")).join("")) : `<p class="note" style="margin:0">Noch leer</p>`}${l.id && (!own || l.pub) ? soRow(p.name, "L" + l.id) : ""}</div>`).join("")}
  ${p.wl ? `<div><h3>Merkliste${own ? ` <span class="note">· ${S.wlPub && !privOn() ? "für Freunde sichtbar" : "privat"}</span>` : ""}</h3>${p.wl.length ? rowWrap("p-merkliste", "Merkliste", p.wl.map(m => tile(m)).join("")) : `<p class="note" style="margin:0">Leer</p>`}</div>` : ""}
  ${own && !privOn() ? `<button class="li card" data-wlpub aria-pressed="${!!S.wlPub}"><div class="m"><b>Merkliste für Freunde sichtbar</b><span>${S.wlPub ? "Freunde sehen auf deinem Profil, was du noch schauen willst" : "Deine Merkliste siehst nur du"}</span></div><span class="sw${S.wlPub ? " on" : ""}"></span></button>` : ""}
  ${!own && p.name != ACC.name ? `<div class="btns"><button class="chip" data-unfriend="${esc(p.name)}">Als Freund entfernen</button><button class="chip danger" data-block="${esc(p.name)}">Blockieren</button></div>` : ""}
  </div>`;
}
let authMode = "register", authErr = "", authBusy = false, PWSHOW = false;
function dAuth() {
  const reg = authMode == "register";
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:30px">${reg ? "Konto erstellen" : "Willkommen zurück"}</h2>
  <p class="note" style="margin:0">${reg ? "Deine bisherigen Bewertungen, Listen und die Merkliste von diesem Gerät werden übernommen und ab dann auf all deinen Geräten synchronisiert. Außerdem kannst du Freunde hinzufügen." : "Melde dich mit deinem Benutzernamen an. Deine Daten werden dann mit diesem Gerät abgeglichen."}</p>
  ${NOSETUP ? `<p class="card note">Konten sind gleich startklar. Es fehlt noch der Speicher bei Vercel.</p>` : ""}
  <form id="authf" style="display:grid;gap:10px">
   <label class="sr" for="au">Benutzername</label><input class="field" id="au" placeholder="Benutzername" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required>
   <label class="sr" for="ap">Passwort</label><div class="pw"><input class="field" id="ap" type="${PWSHOW ? "text" : "password"}" placeholder="Passwort${reg ? " (mind. 8 Zeichen)" : ""}" autocomplete="${reg ? "new-password" : "current-password"}" autocapitalize="none" autocorrect="off" spellcheck="false" required><button type="button" data-pwshow aria-label="${PWSHOW ? "Passwort verbergen" : "Passwort anzeigen"}">${ic(PWSHOW ? "eyeoff" : "eye", 20)}</button></div>
   ${authErr ? `<p class="errt" role="alert">${ic("info",18)} ${esc(authErr)}</p>` : ""}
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
  <button class="btn g" data-export>Meine Daten exportieren</button>
  <button class="btn g" data-subs>Meine Abos</button>
  ${STANDALONE ? "" : `<button class="btn g" data-home>Als App auf den Home-Bildschirm</button>`}
  ${BLOCKS.length ? `<button class="btn g" data-blocks>Blockierte Personen (${BLOCKS.length})</button>` : ""}
  ${ADMIN ? `<button class="btn g" data-reports>Meldungen ansehen</button><button class="btn g" data-ki>KI-Kosten ansehen</button><button class="btn g" data-rst>Empfehlungen auswerten</button>` : ""}
  <button class="btn g" data-logout>Abmelden</button>
  <button class="dangerl" data-delacc>Konto löschen</button></div>`;
const xBtn = () => `<button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>`;
const dBlocks = () => `<div class="db" style="padding-top:22px">${xBtn()}<h2 style="font-size:24px">Blockierte Personen</h2>
  <p class="note" style="margin:0">Wer blockiert ist, kann dir keine Anfrage schicken, dir nicht schreiben und sieht nichts von dir. Nach dem Freigeben seid ihr nicht automatisch wieder befreundet.</p>
  ${BLOCKS.length ? `<div class="list">${BLOCKS.map(n => `<div class="card li gmem"><div class="gm">${av(n)}<span class="m"><b>${esc(n)}</b></span></div><button class="chip" data-unblock="${esc(n)}">Freigeben</button></div>`).join("")}</div>` : `<p class="empty">Niemand ist blockiert.</p>`}
  <button class="btn g" data-acc>Zurück zum Konto</button></div>`;
/* ---------- Kommentare zu einer Kritik oder Liste, Melden ---------- */
let TH = null, REP = null, REPL = null;
const WHYS = [["spoiler","Spoiler ohne Hinweis"],["beleidigung","Beleidigend oder verletzend"],["spam","Spam oder Werbung"],["sonstiges","Etwas anderes"]];
// Woher die Kritik oder Liste stammt, die über den Kommentaren steht
const soCtx = (name, tg) => {
  const own = name == ACC?.name;
  if (tg[0] == "L") { const l = own ? S.lists.find(l => "L" + l.id == tg) : PROF?.name == name ? PROF.lists.find(l => "L" + l.id == tg) : null; return {list:{n:l?.n || "Liste", d:l?.d || "", count:l?.items.length || 0}}; }
  if (own) return {m:meta(tg), r:S.r[tg] || 0, v:{...rvOf(tg), sp:0}};
  const it = FEED?.find(x => x.f == name && x.id == tg) || (PROF?.name == name ? PROF.reviews?.find(m => m.id == tg) : null);
  return {m:meta(tg) || it?.m || (typeof it?.t == "string" ? it : null), r:it?.r || 0, v:it || {}};
};
// Eigener Beitrag ist weg (Kritik gelöscht, Liste gelöscht oder privat): Likes und Kommentare dazu auch
const soGone = tg => { if (!ACC || !SO[soKey(ACC.name, tg)]) return; delete SO[soKey(ACC.name, tg)]; srv("soClear", {tg}).catch(() => {}); };
const thSet = r => { if (!TH) return; TH.data = r; soPut(TH.name, TH.tg, {lk:r.likes.length, me:r.likes.includes(ACC.name) ? 1 : 0, nc:r.comments.length}); refreshSheet(); render(); };
function openThread(key) {
  const [name, tg] = key.split("|");
  const t = TH = {name, tg, ...soCtx(name, tg), data:null};
  open(dThread, null, location.pathname, false, true);   // eigener Schritt: Zurück führt dorthin, wo man herkam (Titel oder Profil)
  srv("soThread", {name, tg}).then(r => { if (TH == t) thSet(r); }).catch(e => toast(e.message));
}
function dThread() {
  const t = TH;
  if (!t) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  const me = ACC.name, own = t.name == me, key = soKey(t.name, t.tg), st = SO[key] || {}, d = t.data;
  const cs = (d?.comments || []).filter(c => !hid(t.name, t.tg, c.id)), ln = d ? [...d.likes.filter(n => n != me), ...(d.likes.includes(me) ? ["dir"] : [])] : [];
  const ctx = t.list ? `<div class="card"><b>${esc(t.list.n)}</b><div class="note">Liste von ${own ? "dir" : esc(t.name)} · ${t.list.count} Titel</div>${t.list.d ? `<p class="note" style="margin:6px 0 0">${esc(t.list.d)}</p>` : ""}</div>`
    : `<div class="card li" style="align-items:flex-start">${t.m ? `<button data-open="${esc(t.tg)}" aria-label="${esc(t.m.t)} öffnen" style="width:52px;flex:none">${poster(t.m)}</button>` : ""}<div class="m"><b>${esc(t.m?.t || "")}</b><span>${own ? "Deine Kritik" : "Kritik von " + esc(t.name)}</span> ${t.r ? stars(t.r) : ""}${rvHtml(t.name + t.tg, t.v, own ? null : t.tg)}</div></div>`;
  return `<div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:44px;height:44px;display:grid;place-items:center;margin-left:-6px">${ic("back")}</button><h2 style="flex:1;font:inherit;font-weight:700">Kommentare</h2></div>
  <div class="db">${ctx}
  ${own && !ln.length ? "" : `<div class="sor" style="margin:0">${own ? "" : `<button class="sob${st.me ? " on" : ""}" data-solike="${esc(key)}" aria-pressed="${!!st.me}">${ic("heart",16)}<span>Gefällt mir</span></button>`}<span class="note" aria-live="polite">${ln.length > 1 || (ln.length && ln[0] != "dir") ? "Gefällt " + esc(ln.length > 1 ? ln.slice(0, -1).join(", ") + " und " + ln[ln.length - 1] : ln[0]) : ""}</span></div>`}
  <div>${!d ? `<p class="note" style="margin:0">Lädt …</p>` : cs.length ? `<ul class="cmts">${cs.map(c => `<li>${av(c.f, 32)}<div class="m"><b>${c.f == me ? "Du" : esc(c.f)}</b> <span class="note">${agoT(c.t)}</span><p>${esc(c.x)}</p></div><span class="cact">${c.f != me ? `<button class="lk sm" data-sorep="${c.id}" data-who="${esc(c.f)}">Melden</button>` : ""}${c.f == me || own ? `<button class="chip" data-sodel="${c.id}" aria-label="Kommentar von ${c.f == me ? "dir" : esc(c.f)} löschen">${ic("x",14)}</button>` : ""}</span></li>`).join("")}</ul>` : `<p class="note" style="margin:0">Noch keine Kommentare.</p>`}</div>
  <form id="sof" class="sof"><label class="sr" for="sox">Kommentar schreiben</label><input class="field" id="sox" maxlength="300" placeholder="Kommentar schreiben …" autocomplete="off" enterkeyhint="send"><button class="btn" aria-label="Kommentar senden">${ic("send",18)}</button></form>
  ${own ? "" : `<p style="margin:0"><button class="lk sm" data-sorep="" data-who="${esc(t.name)}">${t.list ? "Liste" : "Kritik"} melden</button></p>`}
  </div>`;
}
function dReport() {
  const r = REP;
  if (!r) return `<div class="db"><p class="empty">Lädt …</p></div>`;
  return `<div class="db" style="padding-top:22px"><h2 style="font-size:24px">Melden</h2>
  <p style="margin:0">${r.cid ? "Kommentar" : r.tg[0] == "L" ? "Liste" : "Kritik"} von <b>${esc(r.who)}</b>. Warum möchtest du das melden?</p>
  <div class="list">${WHYS.map(([k, n]) => `<button class="btn g" data-repwhy="${k}" style="justify-content:flex-start">${n}</button>`).join("")}</div>
  <button class="li card" data-repblock role="switch" aria-checked="${!!r.block}"><div class="m"><b>${esc(r.who)} außerdem blockieren</b><span>Ihr seid dann nicht mehr befreundet und seht nichts mehr voneinander</span></div><span class="sw${r.block ? " on" : ""}"></span></button>
  <p class="note" style="margin:0">Tippe auf einen Grund, dann wird gemeldet. Der Beitrag ist danach für dich ausgeblendet, die Meldung wird für den Betreiber der App gespeichert.</p>
  <div class="btns"><button class="btn g" data-repcancel>Abbrechen</button></div></div>`;
}
const dReports = () => `<div class="db" style="padding-top:22px">${xBtn()}<h2 style="font-size:24px">Meldungen</h2>
  ${REPL == null ? `<p class="empty">Lädt …</p>` : REPL.length ? `<div class="list">${REPL.map(r => `<div class="card" style="display:grid;gap:8px"><div><b>${esc(r.by)}</b> meldet ${r.kind == "kommentar" ? "einen Kommentar" : r.kind == "liste" ? "eine Liste" : "eine Kritik"} von <b>${esc(r.about)}</b><div class="note">${esc(WHYS.find(w => w[0] == r.why)?.[1] || r.why)} · ${agoT(r.t)}${r.tg[0] != "L" && meta(r.tg) ? " · " + esc(meta(r.tg).t) : ""}</div></div><p class="rvq" style="margin:0">„${esc(r.text)}“</p><div class="btns"><button class="btn g" data-repdone="${esc(r.id)}">Nichts tun</button><button class="btn g" data-repdone="${esc(r.id)}" data-rm="1">${r.kind == "kommentar" ? "Kommentar löschen" : "Für alle ausblenden"}</button></div></div>`).join("")}</div>` : `<p class="empty">Keine offenen Meldungen.</p>`}
  <button class="btn g" data-acc>Zurück zum Konto</button></div>`;
/* ---------- Auswertung der Empfehlungen (nur Admin) ---------- */
// Der Server hält nur Summen je Tag (90 Tage): wie oft welche Art von Empfehlung gezeigt, geöffnet, gemerkt und gesehen wurde. Keine Namen, keine Titel.
let RST = null, RSTN = 30;
const RSTL = {fuerdich:"Für dich", beliebt:"Beliebte Empfehlungen", tipps:"Tipps für dich", finder:"Finde in 30 Sekunden", oscar:"Oscar-Gewinner", genre:"Genre zu einem Liebling", regie:"Mehr von (Regie)",
  besetzung:"Mit (Besetzung)", jahrzehnt:"Jahrzehnt für dich", kurz:"Kurz und gut", abo:"Bei deinem Abo", freunde:"Von Freunden", allgemein:"Allgemeine Reihen"};
const RSTS = {beliebt:"ohne eigene Bewertungen", tipps:"von der KI", allgemein:"Angesagt und Co., zum Vergleich"};
const loadRst = () => srv("recStats").then(r => { RST = r; }).catch(e => { RST = {err:e.message}; }).finally(() => { if (sheetFn == dRst) refreshSheet(); });
function dRst() {
  const top = `<div class="db" style="padding-top:22px">${xBtn()}<h2 style="font-size:24px">Auswertung der Empfehlungen</h2>`, back = `<button class="btn g" data-acc>Zurück zum Konto</button></div>`;
  if (!RST) return top + `<p class="empty">Lädt …</p>` + back;
  if (RST.err) return top + `<div class="card errb" role="alert"><span>${esc(RST.err)}</span><button class="btn g" data-rst>${ic("refresh",18)} Erneut versuchen</button></div>` + back;
  const from = new Date(Date.now() - (RSTN - 1) * 864e5).toISOString().slice(0, 10), sum = {};
  for (const x of RST.days) if (x.d >= from) for (const k in x.n) sum[k] = (sum[k] || 0) + x.n[k];
  const rows = Object.keys(RSTL).map(s => ({s, z:sum[s + "|z"] || 0, o:sum[s + "|o"] || 0, m:sum[s + "|m"] || 0, g:sum[s + "|g"] || 0})).filter(r => r.z || r.o || r.m || r.g);
  const all = rows.filter(r => r.s != "allgemein").reduce((a, r) => { a.z += r.z; a.o += r.o; a.m += r.m; a.g += r.g; return a; }, {z:0, o:0, m:0, g:0});
  // Quote erst ab 20 gezeigten Reihen: Darunter sagt sie nichts
  const rate = r => r.z >= 20 ? `<span>${(r.o / r.z * 100).toLocaleString("de-DE", {maximumFractionDigits:0})} Öffnungen je 100 gezeigte</span>` : "";
  const first = RST.days.length ? RST.days[RST.days.length - 1].d : "";
  return top + `<p class="note" style="margin:0">Gezählt wird ohne Namen und ohne Titel, nur als Summe je Tag. Die Zahlen werden nach ${RST.tage || 90} Tagen gelöscht. Bei wenigen Nutzern sind sie klein und schwanken stark.</p>
  <div class="chips" role="group" aria-label="Zeitraum" style="padding:0">${[7, 30, 90].map(n => `<button class="chip${RSTN == n ? " a" : ""}" data-rstn="${n}" aria-pressed="${RSTN == n}">${n} Tage</button>`).join("")}</div>
  ${rows.length ? `<div class="card dst"><dl class="dnum kin q4">${[["Gezeigt", all.z], ["Geöffnet", all.o], ["Gemerkt", all.m], ["Gesehen", all.g]].map(([t, n]) => `<div><dt>${t}</dt><dd>${fmtN(n)}</dd></div>`).join("")}</dl></div>
  <div><h3>Nach Art der Empfehlung</h3><div class="kiw"><table class="kit"><thead><tr><th scope="col">Empfehlung</th><th scope="col">Gezeigt</th><th scope="col">Geöffnet</th><th scope="col">Gemerkt</th><th scope="col">Gesehen</th></tr></thead><tbody>${rows.map(r => `<tr><th scope="row">${esc(RSTL[r.s])}${RSTS[r.s] ? `<span>${esc(RSTS[r.s])}</span>` : ""}${rate(r)}</th><td>${fmtN(r.z)}</td><td>${fmtN(r.o)}</td><td>${fmtN(r.m)}</td><td>${fmtN(r.g)}</td></tr>`).join("")}</tbody></table></div>
  <p class="note"><b>Gezeigt:</b> Die Reihe oder der große Titel oben war bei einem Besuch im Bild. <b>Geöffnet:</b> Ein Titel daraus wurde angetippt. <b>Gemerkt:</b> Ein solcher Titel kam danach auf die Merkliste. <b>Gesehen:</b> Er wurde später als gesehen markiert, frühestens 20 Minuten nach dem Öffnen. Wer sofort abhakt, kannte ihn schon, das zählt nicht. Eine Quote steht erst ab 20 gezeigten Reihen dabei. Die Summe oben lässt die allgemeinen Reihen weg.${first ? ` Älteste Zahlen: ${esc(new Date(first + "T12:00:00Z").toLocaleDateString("de-DE", {day:"2-digit", month:"2-digit", year:"numeric", timeZone:"UTC"}))}.` : ""}</p></div>`
  : `<p class="empty">In diesem Zeitraum gibt es noch keine Zahlen.</p>`}` + back;
}
/* ---------- KI-Kosten (nur Admin) ---------- */
// Der Server zählt bei jedem KI-Abruf die Tokens mit (90 Tage). Hier stehen daraus geschätzte Kosten und die Tageslimits.
let KI = null, KIL = {}, KIBUSY = false;
const KIN = {tips:"Tipps für dich", imp:"Notizen-Import", fix:"Tippfehler-Suche"};
const KIM = {"claude-opus-5-5":"Claude Opus 5.5", "claude-opus-5":"Claude Opus 5", "claude-opus-4-8":"Claude Opus 4.8", "claude-haiku-5-5":"Claude Haiku 5.5"};
const fmtN = n => Math.round(n || 0).toLocaleString("de-DE");
const fmtUsd = v => !v ? "0,00 $" : v < .005 ? "unter 1 Cent" : v.toLocaleString("de-DE", {minimumFractionDigits:2, maximumFractionDigits:2}) + " $";
const fmtCt = v => { const c = v * 100; return (c >= 10 ? Math.round(c).toLocaleString("de-DE") : c.toLocaleString("de-DE", {maximumSignificantDigits:2})) + " Cent"; };
const loadKi = () => srv("kiStats").then(r => { KI = r; }).catch(e => { KI = {err:e.message}; }).finally(() => { if (sheetFn == dKi) refreshSheet(); });
function dKi() {
  const top = `<div class="db" style="padding-top:22px">${xBtn()}<h2 style="font-size:24px">KI-Kosten</h2>`, back = `<button class="btn g" data-acc>Zurück zum Konto</button></div>`;
  if (!KI) return top + `<p class="empty">Lädt …</p>` + back;
  if (KI.err) return top + `<div class="card errb" role="alert"><span>${esc(KI.err)}</span><button class="btn g" data-ki>${ic("refresh",18)} Erneut versuchen</button></div>` + back;
  const sum = rows => rows.reduce((a, r) => { a.n += r.n; a.usd += r.usd; return a; }, {n:0, usd:0});
  const span = n => { const from = new Date(Date.now() - (n - 1) * 864e5).toISOString().slice(0, 10); return sum(KI.days.filter(x => x.d >= from).flatMap(x => x.rows)); };
  const t1 = span(1), t7 = span(7), t30 = span(30), calls = n => n == 1 ? "1 Abruf" : fmtN(n) + " Abrufe";
  // je Funktion und Modell über 30 Tage
  const by = {}; for (const x of KI.days) for (const r of x.rows) { const k = r.kind + "|" + r.model, o = by[k] || (by[k] = {kind:r.kind, model:r.model, n:0, in:0, out:0, cr:0, cw:0, usd:0, known:r.known}); for (const f of ["n", "in", "out", "cr", "cw", "usd"]) o[f] += r[f]; }
  const fn = Object.values(by).sort((a, b) => b.usd - a.usd), unknown = fn.some(r => !r.known);
  const dayT = d => new Date(d + "T12:00:00Z").toLocaleDateString("de-DE", {weekday:"short", day:"2-digit", month:"2-digit", timeZone:"UTC"});
  const L = KI.limits, inp = (k, who) => `<input class="field" type="number" inputmode="numeric" min="0" step="1" data-kil="${k}" value="${esc(String(KIL[k] ?? L[k]))}" aria-label="${esc(KIN[k.replace("All", "")] + ": " + who)}">`;
  return top + `<p class="note" style="margin:0">Geschätzt aus den gezählten Tokens und den Listenpreisen von Anthropic (Stand ${esc(KI.stand)}), in US-Dollar. Was wirklich abgebucht wird, steht in der Claude Console.</p>
  <div class="card dst"><dl class="dnum kin">${[["Heute", t1], ["7 Tage", t7], ["30 Tage", t30]].map(([t, x]) => `<div><dt>${t} · ${calls(x.n)}</dt><dd>${x.usd > 0 && x.usd < .005 ? "&lt; 0,01 $" : fmtUsd(x.usd)}</dd></div>`).join("")}</dl></div>
  ${fn.length ? `<div><h3>Nach Funktion, letzte 30 Tage</h3><div class="kiw"><table class="kit"><thead><tr><th scope="col">Funktion</th><th scope="col">Abrufe</th><th scope="col">Kosten</th></tr></thead><tbody>${fn.map(r => `<tr><th scope="row">${esc(KIN[r.kind] || r.kind)}<span>${esc(KIM[r.model] || r.model)}${r.known ? "" : " (Preis unbekannt)"} · ${fmtCt(r.usd / (r.n || 1))} je Abruf</span><span>Tokens: ${fmtN(r.in + r.cr + r.cw)} Eingabe, ${fmtN(r.out)} Ausgabe${r.cr || r.cw ? `, davon ${fmtN(r.cr)} aus dem Cache` : ""}</span></th><td>${fmtN(r.n)}</td><td>${fmtUsd(r.usd)}</td></tr>`).join("")}</tbody></table></div>${unknown ? `<p class="note">Für ein Modell fehlt der Preis in der Liste. Es ist mit dem teuersten Preis gerechnet.</p>` : ""}</div>
  <div><h3>Nach Tag</h3><div class="kiw"><table class="kit"><thead><tr><th scope="col">Tag</th><th scope="col">Abrufe</th><th scope="col">Kosten</th></tr></thead><tbody>${KI.days.slice(0, 14).map(x => { const t = sum(x.rows); return `<tr><th scope="row">${esc(dayT(x.d))}</th><td>${fmtN(t.n)}</td><td>${fmtUsd(t.usd)}</td></tr>`; }).join("")}</tbody></table></div><p class="note">Die Tage zählen nach Weltzeit: Ein neuer Tag beginnt um 1 Uhr deutscher Zeit, im Sommer um 2 Uhr.</p></div>`
  : `<p class="empty">Seit dem Start der Zählung gab es noch keinen KI-Abruf.</p>`}
  <div><h3>Tageslimits</h3><p class="note" style="margin:0 0 10px">Wie oft die KI an einem Tag laufen darf. Die Zahl für alle zusammen schützt, falls jemand viele Konten anlegt. 0 schaltet eine Funktion ab.</p>
  <div class="kil" role="group" aria-label="Tageslimits"><span></span><b>je Person</b><b>alle zusammen</b>
  ${["tips", "imp", "fix"].map(k => `<span>${KIN[k]}<small>heute ${fmtN(KI.used?.[k])} von ${fmtN(L[k + "All"])}</small></span>${inp(k, k == "fix" ? "je Gerät und Tag" : "je Person und Tag")}${inp(k + "All", "alle zusammen je Tag")}`).join("")}</div>
  <p class="note">Bei der Tippfehler-Suche zählt das Gerät, weil sie auch ohne Konto geht.</p>
  <button class="btn" data-kisave${KIBUSY ? ' aria-disabled="true"' : ""}>${KIBUSY ? "Speichert …" : "Limits speichern"}</button></div>` + back;
}
/* ---------- Gemeinsame Listen ---------- */
let SLO = {id:null, mem:false}, NLNAME = "";
const slKnow = l => l.items.forEach(x => { if (!meta(x.m.id)) DETmeta(x.m); });
const slPut = l => { SL = (SL || []).some(x => x.id == l.id) ? SL.map(x => x.id == l.id ? l : x) : [l, ...(SL || [])]; slKnow(l); };
const slSet = r => { SL = r.lists || []; SLINV = r.invites || []; SL.forEach(slKnow); };
async function loadShared() { if (!ACC) return; try { slSet(await srv("slists")); } catch (e) { SL = SL || []; } renderSoon(); refreshSheet(); }
const slCard = l => { const o = l.members.filter(m => m != ACC?.name); return `<button class="card li" data-slist="${esc(l.id)}"><div style="display:flex">${l.items.slice(0, 3).map((x, k) => `<div style="width:44px;margin-left:${k ? -18 : 0}px">${poster(x.m)}</div>`).join("") || `<div class="av" style="background:var(--card2);color:var(--mute)">${ic("list",20)}</div>`}</div><div class="m"><b>${esc(l.n)}</b><span>${l.items.length} Titel · gemeinsam${o.length ? " mit " + esc(o.slice(0, 2).join(", ")) + (o.length > 2 ? " und " + (o.length - 2) + " weiteren" : "") : ""}</span></div>${ic("users",18)}</button>`; };
const slInvCard = g => `<div class="card reqc"><div class="li"><div class="av" style="background:var(--card2);color:var(--mute)">${ic("users",20)}</div><div class="m"><b>${esc(g.n)}</b><span>${esc(g.by)} lädt dich ein, diese Liste gemeinsam zu füllen · ${g.count} Titel</span></div></div><div class="reqb"><button class="btn" data-slinv="${esc(g.id)}" data-yes="1">${ic("check",18)} Mitmachen</button><button class="btn g" data-slinv="${esc(g.id)}">Ablehnen</button></div></div>`;
function dShared(id) {
  const l = (SL || []).find(l => l.id == id);
  if (!l) return `<div class="db"><p class="empty">${SL ? "Diese Liste gibt es nicht mehr." : "Lädt …"}</p><div class="btns"><button class="btn g" data-close>Schließen</button></div></div>`;
  const me = ACC.name, own = l.owner == me, inv = Object.entries(l.inv || {}), others = (FRIENDS || []).filter(f => !l.members.includes(f) && !(l.inv || {})[f]);
  const row = (n, sub, act) => `<div class="card li gmem"><div class="gm">${av(n)}<span class="m"><b>${n == me ? "Du" : esc(n)}</b><span>${sub}</span></span></div>${act || ""}</div>`;
  const cover = l.items[0]?.m;
  return `<div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:44px;height:44px;display:grid;place-items:center;margin-left:-6px">${ic("back")}</button><h2 style="flex:1;font:inherit;font-weight:700">Gemeinsame Liste<span class="sr">: ${esc(l.n)}</span></h2></div>
  <div class="db">
  <div class="lhead">${cover ? `<div class="lcover">${poster(cover)}</div>` : ""}<div class="lmeta">${own ? `<label class="sr" for="sln">Name der Liste</label><input class="field" id="sln" data-l="${esc(id)}" value="${esc(l.n)}" maxlength="80" autocomplete="off"><label class="sr" for="sld">Beschreibung</label><textarea class="field" id="sld" data-l="${esc(id)}" rows="2" maxlength="280" placeholder="Beschreibung (optional)">${esc(l.d || "")}</textarea>` : `<p class="slname">${esc(l.n)}</p>${l.d ? `<p class="note" style="margin:0">${esc(l.d)}</p>` : ""}`}</div></div>
  <div class="chips lfil"><button class="chip${SLO.mem ? " a" : ""}" data-slmem aria-expanded="${!!SLO.mem}">${ic("users",16)} ${l.members.length} ${l.members.length == 1 ? "Mitglied" : "Mitglieder"}${inv.length ? " · " + inv.length + " eingeladen" : ""}</button></div>
  ${SLO.mem ? `<div class="lopt" role="group" aria-label="Mitglieder">
   <div class="list">${l.members.map(n => row(n, n == l.owner ? "Hat die Liste erstellt" : "", own && n != me ? `<button class="chip" data-slkick="${esc(n)}">Entfernen</button>` : "")).join("")}${inv.map(([n, by]) => row(n, "Eingeladen" + (by != me ? " von " + esc(by) : "") + ", hat noch nicht geantwortet", own || by == me ? `<button class="chip" data-sluninv="${esc(n)}">Zurückziehen</button>` : "")).join("")}</div>
   ${others.length ? `<div><p class="note" style="margin:0 0 6px">Freunde einladen</p><div class="chips" style="flex-wrap:wrap;padding-top:0">${others.map(f => `<button class="chip${NCPICK.includes(f) ? " a" : ""}" data-pick="${esc(f)}" aria-pressed="${NCPICK.includes(f)}">${esc(f)}</button>`).join("")}</div><div class="btns" style="margin-top:10px"><button class="btn" data-slinvite${NCPICK.length ? "" : " disabled"}>${ic("send",18)} Einladung senden</button></div></div>` : ""}
   <div><button class="chip danger" data-slleave>Liste verlassen</button><p class="note" style="margin:8px 0 0">${l.members.length == 1 ? "Du bist allein in der Liste. Wenn du gehst, wird sie gelöscht." : own ? `Wenn du gehst, übernimmt ${esc(l.members.find(m => m != me))} die Liste.` : "Für die anderen bleibt die Liste bestehen."}</p></div></div>` : ""}
  <p class="note" style="margin:0">Alle Mitglieder können Titel hinzufügen und entfernen.</p>
  <div class="list">${l.items.length ? l.items.map(x => `<div class="li lrow"><button class="li" data-open="${esc(x.m.id)}" style="flex:1;min-width:0">${poster(x.m)}<div class="m"><b>${esc(x.m.t)}</b><span>${esc([x.m.y, kindName(x.m)].filter(Boolean).join(" · "))}${x.by ? " · von " + (x.by == me ? "dir" : esc(x.by)) : ""}</span></div></button><button class="chip" data-slrm="${esc(x.m.id)}" aria-label="${esc(x.m.t)} aus der Liste entfernen">${ic("x",14)}</button></div>`).join("") : `<p class="empty">Noch leer. Öffne einen Film oder eine Serie und tippe bei „In Listen“ auf diese Liste.</p>`}</div></div>`;
}
let DELERR = "", DELBUSY = false;
const dDelete = () => `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Konto löschen</h2>
  <p style="margin:0">Damit wird dein Konto <b>${esc(ACC?.name || "")}</b> endgültig gelöscht. Das lässt sich nicht rückgängig machen.</p>
  <div><p style="margin:0 0 4px">Gelöscht werden:</p><ul class="dellist"><li>deine Bewertungen, Kurzkritiken, Listen und die Merkliste</li><li>deine Freunde, Anfragen und Einzelchats</li><li>deine Nachrichten, Stimmen und Bewertungen in Gruppen</li><li>deine Likes und Kommentare</li><li>dein Profilbild und deine Mitteilungen</li></ul></div>
  <p class="note" style="margin:0">Auch die Daten auf diesem Gerät werden entfernt. Dein Benutzername wird danach wieder frei.</p>
  <form id="delf" style="display:grid;gap:10px">
   <label for="dp"><b>Zur Bestätigung dein Passwort</b></label>
   <input class="field" id="dp" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" required>
   ${DELERR ? `<p class="errt" role="alert">${ic("info",18)} ${esc(DELERR)}</p>` : ""}
   <button class="btn danger" ${DELBUSY ? "disabled" : ""}>${DELBUSY ? "Wird gelöscht …" : "Konto endgültig löschen"}</button>
  </form>
  <button class="btn g" data-acc>Abbrechen</button></div>`;
// Eigene Liste: Name, Beschreibung, Titelbild, öffentlich/privat, nummeriert, Sortierung, Filter, Reihenfolge ändern, duplizieren.
// Filter gelten nur für die Ansicht (LF), Sortierung und alles andere gehört zur Liste und wird gespeichert.
const LSORT = [["", "Eigene Reihenfolge"], ["t", "Titel A bis Z"], ["r", "Meine Bewertung"], ["y", "Jahr, neueste zuerst"]];
let LF = {id:null}, LORD = false, LBUSY = false, ldT = null;
const listSorted = l => { const ms = l.items.map(i => S.meta[i]).filter(Boolean); return l.s == "t" ? [...ms].sort((a, b) => a.t.localeCompare(b.t, "de")) : l.s == "r" ? [...ms].sort((a, b) => (S.r[b.id] || 0) - (S.r[a.id] || 0)) : l.s == "y" ? [...ms].sort((a, b) => (+b.y || 0) - (+a.y || 0)) : ms; };
const listShown = l => listSorted(l).filter(m => (!LF.kind || m.k == LF.kind) && (!LF.unseen || !S.w[m.id]) && (!LF.genre || (m.g || []).includes(LF.genre)) && (!LF.subs || (PV[m.id] || []).some(p => S.subs.includes(p.id))) && (!LF.short || m.k == "tv" || (m.rn > 0 && m.rn < 120)));
// Laufzeit und Anbieter kennt die App nur von Titeln, die schon einmal geöffnet waren. Für die Filter „In meinen Abos“ und „Unter 2 Std.“ wird der Rest nachgeladen (höchstens fünf gleichzeitig).
async function listInfo(l) {
  const todo = l.items.filter(id => S.meta[id] && (!PV[id] || (S.meta[id].k != "tv" && S.meta[id].rn == null)));
  if (!todo.length || LBUSY) return;
  LBUSY = true; refreshSheet();
  const one = async id => { try { const d = await api(kindOf(id) + "/" + numOf(id), {append_to_response:"watch/providers"}); PV[id] = pvOf(d["watch/providers"]?.results?.DE); if (S.meta[id]) { S.meta[id].rn = d.runtime || 0; S.meta[id].er = d.episode_run_time?.[0] || 0; } } catch (e) { PV[id] = PV[id] || []; } };
  const q = [...todo]; await Promise.all(Array.from({length:5}, async () => { while (q.length) await one(q.shift()); }));
  LBUSY = false; save(); refreshSheet();
}
function dList(lid) {
  const l = S.lists.find(l => l.id == lid);
  if (!l) return `<div class="db"><p class="empty">Diese Liste gibt es nicht mehr.</p><div class="btns"><button class="btn g" data-close>Schließen</button></div></div>`;
  if (LF.id != lid) { LF = {id:lid, kind:"", unseen:false, subs:false, short:false, genre:0, fo:false, oo:false}; LORD = false; }
  const all = listSorted(l), ms = listShown(l), nf = (LF.kind ? 1 : 0) + (LF.unseen ? 1 : 0) + (LF.subs ? 1 : 0) + (LF.short ? 1 : 0) + (LF.genre ? 1 : 0), filtered = nf > 0, canOrd = !l.s && !filtered && all.length > 1, ord = LORD && canOrd;
  const rank = new Map(all.map((m, i) => [m.id, i + 1])), genres = [...new Set(all.flatMap(m => m.g || []))].filter(g => GN[g]).sort((a, b) => GN[a].localeCompare(GN[b], "de"));
  const cover = S.meta[l.c] && l.items.includes(l.c) ? S.meta[l.c] : all[0];
  const chip = (k, on, t) => `<button class="chip${on ? " a" : ""}" data-lf="${k}" aria-pressed="${!!on}">${t}</button>`;
  // Damit die Titel schnell zu sehen sind, liegen Filter und Darstellung hinter zwei kleinen Knöpfen.
  return `<div style="display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line)"><button data-close aria-label="Zurück" style="width:44px;height:44px;display:grid;place-items:center;margin-left:-6px">${ic("back")}</button><h2 style="flex:1;font:inherit;font-weight:700">Liste<span class="sr">: ${esc(l.n)}</span></h2><button class="chip" data-duplist="${lid}">Duplizieren</button><button class="chip" data-dellist="${lid}">Löschen</button></div>
  <div class="db">
  <div class="lhead">${cover ? `<div class="lcover">${poster(cover)}</div>` : ""}<div class="lmeta"><label class="sr" for="ln">Name der Liste</label><input class="field" id="ln" data-l="${lid}" value="${esc(l.n)}" maxlength="80" autocomplete="off"><label class="sr" for="ld">Beschreibung</label><textarea class="field" id="ld" data-l="${lid}" rows="2" maxlength="280" placeholder="Beschreibung (optional)">${esc(l.d || "")}</textarea></div></div>
  <button class="li card" data-pub="${lid}" role="switch" aria-checked="${!!l.pub}"><div class="m"><b>Öffentlich</b><span>${l.pub ? (privOn() ? "Dein Profil ist privat. Deshalb siehst im Moment nur du diese Liste." : "Freunde sehen die Liste in deinem Profil") : "Nur du siehst diese Liste"}</span></div><span class="sw${l.pub ? " on" : ""}"></span></button>
  ${all.length > 1 ? `<div class="lbar"><label for="ls">Sortieren</label><select class="field" id="ls" data-l="${lid}">${LSORT.map(([v, n]) => `<option value="${v}"${(l.s || "") == v ? " selected" : ""}>${n}</option>`).join("")}</select></div>` : ""}
  <div class="chips lfil">${all.length > 1 ? `<button class="chip${filtered ? " a" : ""}" data-lfo aria-expanded="${!!LF.fo}">Filter${nf ? " · " + nf : ""}</button>` : ""}${canOrd || ord ? `<button class="chip${ord ? " a" : ""}" data-lord aria-pressed="${ord}">${ord ? "Fertig" : "Reihenfolge ändern"}</button>` : ""}<button class="chip" data-loo aria-expanded="${!!LF.oo}">Darstellung</button></div>
  ${LF.fo && all.length > 1 ? `<div class="chips lfil" role="group" aria-label="Liste filtern">${chip("movie", LF.kind == "movie", "Filme")}${chip("tv", LF.kind == "tv", "Serien")}${chip("unseen", LF.unseen, "Noch nicht gesehen")}${S.subs?.length ? chip("subs", LF.subs, "In meinen Abos") : ""}${chip("short", LF.short, "Unter 2 Std.")}${genres.length > 1 ? `<select class="field" id="lg" aria-label="Nach Genre filtern"><option value="0">Alle Genres</option>${genres.map(g => `<option value="${g}"${LF.genre == g ? " selected" : ""}>${esc(GN[g])}</option>`).join("")}</select>` : ""}${filtered ? `<button class="chip" data-lfx>Filter zurücksetzen</button>` : ""}</div>` : ""}
  ${LF.oo ? `<div class="lopt" role="group" aria-label="Darstellung">${all.length > 1 ? `<div class="lbar"><label for="lc">Titelbild</label><select class="field" id="lc" data-l="${lid}"><option value="">Erster Titel der Liste</option>${all.map(m => `<option value="${m.id}"${l.c == m.id ? " selected" : ""}>${esc(m.t)}</option>`).join("")}</select></div>` : ""}
  <button class="li card" data-lnum="${lid}" role="switch" aria-checked="${!!l.num}"><div class="m"><b>Nummeriert</b><span>${l.num ? "Rangliste mit Platz 1, 2, 3 …" : "Ohne Platzierung"}</span></div><span class="sw${l.num ? " on" : ""}"></span></button></div>` : ""}
  ${LBUSY ? `<p class="note" role="status" style="margin:0">Prüft Laufzeiten und Anbieter …</p>` : filtered ? `<p class="note" role="status" style="margin:0">${ms.length} von ${all.length} Titeln passen${LF.short && all.some(m => m.k != "tv" && !(m.rn > 0)) ? ". Bei manchen Filmen ist keine Laufzeit bekannt, sie fehlen hier" : ""}.</p>` : ""}
  <div class="list">${ms.length ? ms.map(m => { const n = rank.get(m.id); return `<div class="li lrow">${l.num ? `<span class="lno" aria-label="Platz ${n}">${n}</span>` : ""}<button class="li" data-open="${m.id}" style="flex:1;min-width:0">${poster(m)}<div class="m"><b>${esc(m.t)}</b><span>${S.r[m.id] ? stars(S.r[m.id]) : esc([m.y, kindName(m)].filter(Boolean).join(" · "))}</span></div></button>${ord ? `<button class="chip" data-lmv="${m.id}" data-dir="-1" aria-label="${esc(m.t)} nach oben"${n == 1 ? " disabled" : ""}>${ic("arrup",16)}</button><button class="chip" data-lmv="${m.id}" data-dir="1" aria-label="${esc(m.t)} nach unten"${n == all.length ? " disabled" : ""}>${ic("arrdn",16)}</button>` : `<button class="chip" data-tl="${lid}" data-f="${m.id}" aria-label="${esc(m.t)} aus der Liste entfernen">${ic("x",14)}</button>`}</div>`; }).join("") : all.length ? `<p class="empty">Kein Titel passt zu diesen Filtern.</p>` : `<p class="empty">Leer. Öffne einen Film und tippe bei „In Listen“ auf diese Liste.</p>`}</div></div>`;
}
const dNewList = () => `<div class="db"><h2>Neue Liste</h2><label class="sr" for="nl">Name der Liste</label><input class="field" id="nl" placeholder="z. B. Beste Filme 2026" autocomplete="off" maxlength="80" value="${esc(NLNAME)}">
  ${ACC && FRIENDS?.length ? `<div><h3>Gemeinsam mit Freunden? <span class="note">(optional)</span></h3><div class="chips" style="flex-wrap:wrap;padding-top:0">${FRIENDS.map(f => `<button class="chip${NCPICK.includes(f) ? " a" : ""}" data-pick="${esc(f)}" aria-pressed="${NCPICK.includes(f)}">${esc(f)}</button>`).join("")}</div><p class="note" style="margin:8px 0 0">${NCPICK.length ? "Die Ausgewählten bekommen eine Einladung. Wer annimmt, kann ebenfalls Titel hinzufügen und entfernen." : "Wählst du Freunde aus, wird daraus eine gemeinsame Liste, die ihr zusammen füllt."}</p></div>` : ""}
  <div class="btns"><button class="btn" data-mklist>${NCPICK.length ? "Anlegen und einladen" : "Anlegen"}</button><button class="btn g" data-close>Abbrechen</button></div></div>`;

/* ---------- Abos ---------- */
const PV = {};      // Anbieter je Titel (DE): [{id, n}]
let PROVS = null;   // Liste der Streamingdienste in DE
// Varianten (mit Werbung, Amazon Channel) zählen wie das normale Abo
const PV_ALIAS = {1796:8, 2100:9, 613:9, 1825:1899, 582:531, 2578:2750, 2412:178, 421:304, 2660:30, 1968:283};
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
// S.ep[id] = {s, e, n, done, t}: letzte gesehene Folge. S.st[id] = "p" (pausiert) oder "a" (abgebrochen). S.sr[id] = {Staffel: Sterne}.
const STN = {p:"Pausiert", a:"Abgebrochen"};
const epTxt = e => !e ? "Noch nicht angefangen" : e.done ? "Alles gesehen" : e.e == 0 ? `Bereit für Staffel ${e.s}` : `Staffel ${e.s}, Folge ${e.e}`;
// Serien, bei denen man mittendrin ist: zuletzt geschaute zuerst
const watching = () => Object.entries(S.ep || {}).filter(([id, e]) => S.meta[id] && !e.done).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
let SROPEN = null;
function progressHtml(id, d) {
  const ss = d.seasons.filter(x => x.season_number > 0 && x.episode_count > 0), e = S.ep[id], st = S.st?.[id] || "", sr = S.sr?.[id] || {};
  const total = ss.reduce((a, x) => a + x.episode_count, 0), done = e ? e.n : 0, left = Math.max(0, total - done);
  const rt = d.episode_run_time?.[0] || d.last_episode_to_air?.runtime || 0;   // Länge einer Folge, falls TMDB sie kennt
  const nx = d.next_episode_to_air, cur = e ? ss.find(x => x.season_number == e.s) : null;
  const srs = ss.map(x => sr[x.season_number]).filter(Boolean), avg = srs.length ? srs.reduce((a, x) => a + x, 0) / srs.length : 0, so = SROPEN == id;
  return `<div><h3>Dein Fortschritt</h3><div class="card" style="display:grid;gap:10px">
   <div><b>${epTxt(e)}</b><span class="note"> · ${done} von ${total} Folgen${st && e && !e.done ? " · " + STN[st].toLowerCase() : ""}</span></div>
   <div class="bar"><i style="width:${total ? Math.min(100, done / total * 100) : 0}%"></i></div>
   ${e && !e.done && left && rt ? `<p class="note" style="margin:0">Noch ${left} ${left == 1 ? "Folge" : "Folgen"}, das sind etwa ${hm(left * rt)}.</p>` : ""}
   <div class="btns"><button class="btn" data-ep="${id}" data-d="1">${ic("plus",18)} Folge gesehen</button>${e ? `<button class="btn g" data-ep="${id}" data-d="-1">Eine zurück</button>` : ""}${cur && !e.done ? `<button class="btn g" data-ep="${id}" data-d="season">Staffel fertig</button>` : ""}</div>
   ${e && !e.done ? `<div class="chips" style="padding:0;flex-wrap:wrap" role="group" aria-label="Status der Serie">${["p", "a"].map(k => `<button class="chip${st == k ? " a" : ""}" data-sst="${k}" data-id="${id}" aria-pressed="${st == k}">${st == k ? "✓ " : ""}${STN[k]}</button>`).join("")}</div>${st ? `<p class="note" style="margin:0">${st == "p" ? "Pausierte Serien stehen nicht mehr unter „Weiterschauen“." : "Abgebrochene Serien tauchen nicht mehr unter „Weiterschauen“ und in der „Bibliothek“ auf."} Mit „Folge gesehen“ geht es normal weiter.</p>` : ""}` : ""}
   ${nx ? `<p class="note" style="margin:0">Nächste neue Folge: Staffel ${nx.season_number}, Folge ${nx.episode_number} am ${esc(fmtDate(nx.air_date))}</p>` : d.status == "Ended" || d.status == "Canceled" ? `<p class="note" style="margin:0">Die Serie ist abgeschlossen.</p>` : `<p class="note" style="margin:0">Noch kein Termin für neue Folgen.</p>`}
   <div class="srh"><button class="chip" data-sropen="${id}" aria-expanded="${so}">${so ? "Staffeln einklappen" : srs.length ? `Staffeln bewerten (${srs.length} von ${ss.length})` : "Staffeln einzeln bewerten"}</button>${avg ? `<span class="note">Schnitt deiner Staffeln: ${fmtV(avg)} Sterne</span>` : ""}</div>
   ${so ? `<ul class="srl">${ss.map(x => { const n0 = x.season_number, r = sr[n0] || 0; return `<li><span id="srl${n0}"><b>Staffel ${n0}</b><span class="note"> · ${x.episode_count} ${x.episode_count == 1 ? "Folge" : "Folgen"}${r ? " · " + fmtS(r) + " Sterne" : ""}</span></span><div class="rate" role="group" aria-labelledby="srl${n0}">${[1,2,3,4,5].map(n => `<button data-srate="${id}" data-s="${n0}" data-n="${n}" class="${r >= n ? "f" : r >= n - .5 ? "h" : ""}" aria-label="${n} ${n == 1 ? "Stern" : "Sterne"}" aria-pressed="${r >= n - .5}">★</button>`).join("")}</div></li>`; }).join("")}</ul><p class="note" style="margin:0">Nochmal tippen für halbe Sterne, ein drittes Mal nimmt die Bewertung weg.</p>` : ""}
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
  e.t = Date.now(); e.tot = ss.reduce((a, x) => a + x.episode_count, 0); keep(id); S.ep[id] = e;
  if (S.st?.[id]) delete S.st[id];   // wer weiterschaut, hat nicht mehr pausiert oder abgebrochen
  if (e.n == 1 && !S.w[id]) toast("Viel Spaß mit der Serie!");
  if (e.done && !S.w[id]) { S.w[id] = Date.now(); toast("Serie komplett geschaut. Wie fandest du sie?"); }
  upd();
}

/* ---------- Neuigkeiten: neu in den eigenen Abos, neue Staffeln ---------- */
// Einmal am Tag beim Öffnen der App. Merkliste: Läuft ein Titel neu bei einem der eigenen Abos (Deutschland, laut JustWatch über TMDB)?
// Serien, die man schaut oder gesehen hat: Ist eine neue Staffel da oder steht ihr Starttermin fest?
// Verglichen wird mit dem zuletzt gemerkten Stand: S.av = {Titel: [Abo-Anbieter]}, S.avs = Abos bei der letzten Prüfung, S.sn = {Serie: {n: Staffeln, a: angekündigte Staffel}}.
// Gemeldet wird nur, was sich seitdem geändert hat. S.nw = offene Hinweise [{id, k: "av" | "se" | "sd", x, d, t}].
async function checkNews(force) {
  const day = isoDay(Date.now());
  try { if (!force && localStorage.getItem("shemflix_news") == day) return; } catch (e) {}
  const news = [], known = (id, k, x) => (S.nw || []).some(n => n.id == id && n.k == k && n.x == x); let tried = 0, got = 0;
  const subs = [...(S.subs || [])].sort((a, b) => a - b).join(",");
  if (S.subs?.length) {
    // Haben sich die Abos geändert, wird nur der neue Stand gemerkt (sonst gälte alles beim neuen Anbieter als „neu“)
    const av = S.avs === subs ? {...(S.av || {})} : {}, ids = Object.keys(S.wl).filter(id => S.meta[id]).sort((a, b) => S.wl[b] - S.wl[a]).slice(0, 40);
    await Promise.all(ids.map(async id => {
      let pv; tried++; try { pv = pvOf((await api(kindOf(id) + "/" + numOf(id) + "/watch/providers")).results?.DE); got++; } catch (e) { return; }
      const mine = pv.filter(p => S.subs.includes(p.id)), old = av[id];
      if (old) for (const p of mine) if (!old.includes(p.id) && !known(id, "av", p.n)) news.push({id, k:"av", x:p.n, t:Date.now()});
      av[id] = mine.map(p => p.id);
    }));
    for (const id of Object.keys(av)) if (!S.wl[id]) delete av[id];
    S.av = av; S.avs = subs;
  }
  const last = id => Math.max(S.ep?.[id]?.t || 0, S.w[id] || 0);
  const tv = [...new Set([...Object.keys(S.ep || {}).filter(id => S.st?.[id] != "a"), ...Object.keys(S.w).filter(id => id[0] == "t")])].filter(id => S.meta[id]).sort((a, b) => last(b) - last(a)).slice(0, 30);
  const sn = {...(S.sn || {})}, today = TODAY();
  await Promise.all(tv.map(async id => {
    let d; tried++; try { d = await api("tv/" + numOf(id)); got++; } catch (e) { return; }
    const aired = (d.seasons || []).filter(x => x.season_number > 0 && x.episode_count > 0 && x.air_date && x.air_date <= today).reduce((a, x) => Math.max(a, x.season_number), 0);
    const nx = d.next_episode_to_air, ann = nx && nx.episode_number == 1 && nx.season_number > aired && nx.air_date ? nx.season_number : 0, old = sn[id];
    if (old) {
      if (aired > old.n) { if (!known(id, "se", "Staffel " + aired)) news.push({id, k:"se", x:"Staffel " + aired, t:Date.now()}); }
      else if (ann > (old.a || 0) && !known(id, "sd", "Staffel " + ann)) news.push({id, k:"sd", x:"Staffel " + ann, d:nx.air_date, t:Date.now()});
    }
    sn[id] = {n:aired, a:Math.max(ann, old?.a || 0)};
  }));
  for (const id of Object.keys(sn)) if (!tv.includes(id)) delete sn[id];
  S.sn = sn;
  // Personen, denen du folgst: neue und angekündigte Filme (für Serien kennt TMDB diese Abfrage nicht)
  await Promise.all(fpList().slice(0, 15).map(async ([pid, x]) => {
    tried++; try { const got1 = await fpNews(pid, x); got++; for (const n of got1) if (!known(n.id, n.k, n.x)) news.push(n); } catch (e) {}
  }));
  if (tried && !got) return;   // offline: beim nächsten Öffnen nochmal versuchen
  try { localStorage.setItem("shemflix_news", day); } catch (e) {}
  if (news.length) S.nw = [...news, ...(S.nw || [])].slice(0, 20);
  save(); if (news.length) render();
}
const newsTxt = x => x.k == "av" ? `Jetzt bei ${x.x}, in deinem Abo` : x.k == "se" ? `${x.x} ist da` : x.k == "pa" ? `Neuer Film ${x.v || "mit"} ${x.x}, erscheint am ${fmtDate(x.d)}` : x.k == "pn" ? `Neuer Film ${x.v || "mit"} ${x.x}, jetzt erschienen` : `${x.x} startet am ${fmtDate(x.d)}`;
const newsHtml = () => {
  const nw = (S.nw || []).filter(x => meta(x.id)); if (!nw.length) return "";
  return `<section aria-labelledby="h-news"><div class="sec"><div><h2 id="h-news">Neu für dich</h2></div>${nw.length > 1 ? `<button class="chip" data-newsoff="all">Alle ausblenden</button>` : ""}</div><div class="list">${nw.slice(0, 6).map(x => { const m = meta(x.id), key = esc(x.id + "|" + x.k);
    return `<div class="card li nwc"><button class="li" data-open="${esc(x.id)}" data-news="${key}"${x.k == "av" ? " data-where" : ""}><span style="width:52px;flex:none">${poster(m)}</span><span class="m"><b>${esc(m.t)}</b><span>${esc(newsTxt(x))}</span></span></button><button class="nwx" data-newsoff="${key}" aria-label="Hinweis zu ${esc(m.t)} ausblenden">${ic("x",16)}</button></div>`; }).join("")}</div>
   ${nw.slice(0, 6).some(x => x.k == "av") ? `<p class="note" style="margin:8px 2px 0">Angebote gelten für Deutschland laut JustWatch. Sie können sich ändern und regional abweichen.</p>` : ""}${nw.slice(0, 6).some(x => x.k == "pa" || x.k == "pn") ? `<p class="note" style="margin:8px 2px 0">Termine laut TMDB. Der Start in Deutschland kann abweichen.</p>` : ""}</section>`;
};

/* ---------- Was schauen wir heute? ---------- */
// Jede Auswahl: [Name, Film-Genre-IDs, Serien-Genre-IDs]
const MOODS = [["Lustig",[35],[35]],["Spannend",[53,80],[80,9648]],["Gefühlvoll",[18,10749],[18]],["Actionreich",[28,12],[10759]],["Gruselig",[27],[9648]],["Fantastisch",[878,14],[10765]],["Zum Nachdenken",[99,36],[99,18]],["Leicht & entspannt",[10751,16,35],[10751,16,35]]];
const GENRES = [["Action",[28],[10759]],["Abenteuer",[12],[10759]],["Animation",[16],[16]],["Komödie",[35],[35]],["Krimi",[80],[80]],["Doku",[99],[99]],["Drama",[18],[18]],["Familie",[10751],[10751]],["Fantasy",[14],[10765]],["Historie",[36],[10768]],["Horror",[27],[9648]],["Mystery",[9648],[9648]],["Liebe",[10749],[18]],["Science-Fiction",[878],[10765]],["Thriller",[53],[80,9648]],["Krieg",[10752],[10768]],["Western",[37],[37]],["Musik",[10402],[]],["Reality",[],[10764]]];
const TIMES = [["Bis 1,5 Std", 95, 35],["Bis 2 Std", 125, 65],["Egal", 0, 0]];
const WHO = ["Allein", "Zu zweit", "In der Gruppe"];
let TN = {kinds:["movie"], moods:[], genres:[], time:2, who:0, likes:[], q:"", sugg:null, res:null, pool:[], busy:false, note:""};
const tog = (arr, v) => arr.includes(v) ? arr.filter(x => x != v) : [...arr, v];
const tnIds = k => { const col = k == "movie" ? 1 : 2; return [...new Set([...TN.moods.map(i => MOODS[i][col]), ...TN.genres.map(i => GENRES[i][col])].flat())]; };
// Ähnlichkeit zu Titeln, die man hoch bewertet hat
// Ergebnis: vorgeschlagener Titel → der eigene Titel, dem er ähnelt
async function likedSimilar() {
  const liked = Object.entries(S.r).filter(e => e[1] >= 4 && S.meta[e[0]]).sort((a, b) => b[1] - a[1] || (S.rt?.[b[0]] || 0) - (S.rt?.[a[0]] || 0)).slice(0, 5).map(e => e[0]);
  const map = new Map();
  await Promise.all(liked.map(id => api(kindOf(id) + "/" + numOf(id) + "/recommendations").then(d => list(d, kindOf(id)).forEach(m => { if (!map.has(m.id)) map.set(m.id, id); })).catch(() => {})));
  return map;
}
async function rollTonight() {
  TN.busy = true; TN.res = null; TN.note = ""; refreshSheet();
  const kinds = TN.kinds.length ? TN.kinds : ["movie", "tv"], useSubs = S.subs?.length && S.onlySubs;
  await loadHidden().catch(() => {});
  const pool = new Map(), add = (m, extra = {}) => { if (!m.p || recSkip(m.id) || !released(m) || !kinds.includes(m.k)) return; const o = pool.get(m.id) || {m, like:null, sub:false}; Object.assign(o, extra); pool.set(m.id, o); };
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
      variants.forEach((v, vi) => [1, 2].forEach(page => jobs.push(api("discover/" + k, {...v, page}).then(d => list(d, k).forEach(m => add(m, vi == 0 && useSubs ? {sub:true, disc:true} : {disc:true}))).catch(() => {}))));
    }
    await Promise.all(jobs);
    // Nach eigenem Geschmack ordnen
    const g = taste(), sim = await likedSimilar(), fav = new Set((FEED || []).filter(x => x.r >= 4).map(x => x.id));
    const likedG = new Set(TN.likes.flatMap(l => l.g || []));
    let r = [...pool.values()].map(o => {
      const m = o.m, want = tnIds(m.k), hits = want.filter(x => m.g.includes(x)).length;
      const gs = m.g.reduce((a, x) => a + (g[x] || 0), 0), top = m.g.filter(x => (g[x] || 0) > 0 && GN[x]).sort((a, b) => g[b] - g[a])[0];
      const simT = sim.has(m.id) ? S.meta[sim.get(m.id)]?.t : "";
      const why = o.like ? "Ähnlich wie " + o.like : simT ? "Ähnlich wie " + simT + ", das du mochtest" : fav.has(m.id) ? "Deine Freunde lieben ihn" : top ? "Passt zu deiner Vorliebe für " + GN[top] : "Sehr gut bewertet: ★ " + m.v;
      const score = gs * 1.2 + (o.like ? 4 : 0) + (sim.has(m.id) ? 2.5 : 0) + (fav.has(m.id) ? 1.5 : 0) + hits * 1.5 - (want.length && !hits ? 3 : 0)
        + m.g.filter(x => likedG.has(x)).length * .5 + (o.sub ? 1.5 : 0) + m.v * .8 + Math.random() * 1.2
        + (TN.who ? Math.log10(m.vc + 1) * .7 - (TN.who == 2 && m.g.includes(27) ? 1.5 : 0) : 0);   // zu zweit/Gruppe: eher Titel, die vielen gefallen
      const ctx = {like:o.like || "", hits:[...new Set(want.filter(x => m.g.includes(x)).map(x => GN[x]).filter(Boolean))], time:o.disc && TIMES[TN.time][1] ? TIMES[TN.time][0] : "", who:TN.who};
      return {m, score, why, sub:o.sub, ctx, seeds:simT ? [{id:sim.get(m.id)}] : [], friends:(FEED || []).filter(x => x.id == m.id && x.r >= 4).map(x => ({f:x.f, r:x.r}))};
    }).sort((a, b) => b.score - a.score).slice(0, 18);
    if (useSubs) {
      await Promise.all(r.map(async x => { x.on = await subName(x.m.id); }));
      const inSub = r.filter(x => x.on);
      if (inSub.length >= 3) r = inSub; else if (r.length) TN.note = "In deinen Abos gab es nicht genug Passendes, daher auch andere Anbieter.";
    }
    const top = r.slice(0, 7);
    for (let i = top.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [top[i], top[j]] = [top[j], top[i]]; }
    const pick = top.slice(0, 3).sort((a, b) => b.score - a.score), rest = r.filter(x => !pick.includes(x));
    const fin = x => { REC[x.m.id] = {why:x.why, ctx:x.ctx, seeds:x.seeds, friends:x.friends, sub:x.on || null}; return Object.assign(x.m, {why:x.why, on:x.on || null}); };
    TN.res = pick.map(fin); TN.pool = rest.map(fin); if (TN.res.length) stAdd("finder", "z");
    [...TN.res, ...TN.pool].forEach(DETmeta);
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
  const chip = (attr, v, on, txt) => `<button class="chip${on ? " a" : ""}" ${attr}="${v}" aria-pressed="${on}">${on ? "✓ " : ""}${txt}</button>`;
  const step = (n, t, body, hint) => `<fieldset class="step"><legend><span class="stn" aria-hidden="true">${n}</span>${t}</legend>${body}${hint ? `<p class="note" style="margin:4px 0 0">${hint}</p>` : ""}</fieldset>`;
  const chips = h => `<div class="chips" style="padding-top:0;flex-wrap:wrap">${h}</div>`;
  const provs = (PROVS || []).slice(0, 10);
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Was schauen wir heute?</h2><p class="note" style="margin:0">Ein paar Fragen, dann bekommst du drei Vorschläge mit Begründung. Mehrfachauswahl ist möglich.</p>
  ${step(1, "Worauf habt ihr Lust?", chips(MOODS.map((m, i) => chip("data-tm", i, TN.moods.includes(i), m[0])).join("")))}
  ${step(2, "Wie viel Zeit habt ihr?", chips(TIMES.map((t, i) => chip("data-tt", i, TN.time == i, t[0])).join("")), "Bei Serien heißt das: Folgen mit ungefähr 30 bzw. 60 Minuten.")}
  ${step(3, "Film oder Serie?", chips(chip("data-tk", "movie", TN.kinds.includes("movie"), "Film") + chip("data-tk", "tv", TN.kinds.includes("tv"), "Serie")))}
  ${step(4, "Lieblingsgenres (optional)", chips(GENRES.map((g, i) => chip("data-tg", i, TN.genres.includes(i), g[0])).join("")))}
  ${step(5, "Wer schaut mit?", chips(WHO.map((w, i) => chip("data-twho", i, TN.who == i, w)).join("")), TN.who ? "Wir bevorzugen Titel, die vielen gefallen." : "")}
  ${step(6, "Welche Streaming-Dienste habt ihr?", PROVS == null ? `<p class="note">Lädt …</p>` : `<div class="subs">${provs.map(p => `<button class="sub${S.subs.includes(p.provider_id) ? " on" : ""}" data-sub="${p.provider_id}" aria-pressed="${S.subs.includes(p.provider_id)}"><img src="${IMG}w92${esc(p.logo_path)}" alt="" width="30" height="30">${esc(p.provider_name)}</button>`).join("")}</div>
     ${S.subs.length ? `<button class="li card" data-onlysubs style="margin-top:8px"><span class="m"><b>Nur was in unseren Abos läuft</b><span>${S.onlySubs ? "An" : "Aus: alle Anbieter"}</span></span><span class="sw${S.onlySubs ? " on" : ""}" aria-hidden="true"></span></button>` : ""}`, "Gilt für Deutschland. Deine Auswahl wird auch unter „Meine Abos“ gespeichert.")}
  <details class="step"${TN.likes.length ? " open" : ""}><summary>Ähnlich wie ein bestimmter Titel? (optional)</summary>
   ${TN.likes.length ? chips(TN.likes.map(l => `<button class="chip a" data-tnunlike="${l.id}" aria-label="${esc(l.t)} entfernen">${esc(l.t)} ${ic("x",14)}</button>`).join("")) : ""}
   <label class="search" style="margin-top:6px">${ic("search",20)}<span class="sr">Titel eingeben</span><input id="tnq" type="search" placeholder="Film oder Serie eintippen" value="${esc(TN.q)}" autocomplete="off" enterkeyhint="search"></label>
   <div id="tnsugg" class="list" style="margin-top:6px">${suggHtml()}</div></details>
  <button class="btn big" data-roll ${TN.busy ? "disabled" : ""}>${ic("dice",18)} ${TN.busy ? "Sucht passende Titel …" : TN.res ? "Drei neue Vorschläge" : "3 Vorschläge zeigen"}</button>
  <div id="tnres" aria-live="polite">
  ${TN.note ? `<p class="note" style="margin:0">${esc(TN.note)}</p>` : ""}
  ${TN.res ? (TN.res.length ? `<h3 class="sr">Deine Vorschläge</h3><div class="list">${TN.res.map((m, i) => `<article class="card tnr" aria-label="${esc(m.t)}"><a class="tnp" href="${hrefOf(m)}" data-open="${m.id}" tabindex="-1" aria-hidden="true">${poster(m, "", "80px")}</a><div class="m"><h4><a href="${hrefOf(m)}" data-open="${m.id}">${esc(m.t)}</a></h4><p class="tm">${esc([m.y, kindName(m), m.g.map(g => GN[g]).filter(Boolean).slice(0, 2).join(", ")].filter(Boolean).join(" · "))}${m.v ? " · " + scoreTxt(m.v) : ""}</p>${m.why ? `<p class="whyb">${esc(m.why)}</p>` : ""}${m.on ? `<p class="note" style="color:var(--acc2);margin:0">In deinem Abo: ${esc(m.on)}</p>` : ""}<p class="note" style="margin:2px 0 0">${esc(cut(m.s || "", 140))}</p>
     <div class="btns sm"><a class="btn" href="${hrefOf(m)}" data-open="${m.id}" data-where>Wo ansehen?</a><button class="btn g" data-wl="${m.id}" aria-pressed="${!!S.wl[m.id]}">${S.wl[m.id] ? "Gemerkt" : "Merken"}</button><button class="chip" data-tnseen="${i}">Schon gesehen</button><button class="chip" data-ni="${m.id}" data-tni="${i}">Nicht interessiert</button><button class="chip" data-tnnext="${i}"${TN.pool.length ? "" : " disabled"}>Neuer Vorschlag</button></div></div></article>`).join("")}</div>
   ${ACC && CHATL?.length ? `<div><h3>Gruppe abstimmen lassen</h3><div class="chips" style="padding-top:0;flex-wrap:wrap">${CHATL.map(c => `<button class="chip" data-tnshare="${esc(c.id)}">${ic("send",14)} ${esc(chatName(c))}</button>`).join("")}</div></div>` : ""}` : `<p class="empty">Nichts Passendes gefunden. Probier eine andere Auswahl.</p>`) : ""}
  </div></div>`;
}
// Einzelnen Vorschlag austauschen
function tnNext(i) { const n = TN.pool.shift(); if (!n) return toast("Keine weiteren Vorschläge, würfle neu"); TN.res[i] = n; refreshSheet(); }
// „Schon gesehen“ bei einem Vorschlag: abhaken, der nächste rückt nach
function tnSeen(i) {
  const m = TN.res?.[i]; if (!m) return; remember(m);
  const wl = S.wl[m.id]; S.w[m.id] = Date.now(); delete S.wl[m.id]; const un = tnDrop(m.id); H.recsDirty = true; upd();
  toast("Abgehakt. Bewerten kannst du ihn auf seiner Seite", () => { delete S.w[m.id]; if (wl) S.wl[m.id] = wl; un(); upd(); });
}
// „Nicht interessiert“: wird nicht mehr vorgeschlagen, mit Rückgängig
function notInterested(id, i) {
  keep(id); (S.ni = S.ni || {})[id] = Date.now(); const old = i != null ? TN.res[i] : null; save(); H.recsDirty = true;
  if (i != null) { const n = TN.pool.shift(); if (n) TN.res[i] = n; else TN.res.splice(i, 1); refreshSheet(); }
  toast("Wird nicht mehr vorgeschlagen", () => { delete S.ni[id]; save(); if (old && i != null) { if (TN.res[i] && TN.res[i] != old) TN.pool.unshift(TN.res[i]); TN.res[i] = old; refreshSheet(); } toast("Wiederhergestellt"); });
}
let PERSON = null;
function dPerson() {
  const p = PERSON;
  if (!p) return navBtns() + `<div class="db navp"><h2>Lädt …</h2>${skel(4)}</div>`;
  if (p._err) return navBtns() + `<div class="db navp"><h2>Konnte nicht geladen werden</h2><p class="note">Bitte versuch es gleich nochmal.</p></div>`;
  const cr = uniq([...(p.combined_credits?.cast || []), ...(p.combined_credits?.crew || [])].sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).map(r => norm(r)).filter(m => m && m.p)).slice(0, 40);
  cr.forEach(DETmeta);
  const dept = fpDept(p.known_for_department), fol = !!S.fp?.[p.id];
  return navBtns() + `<div class="db navp"><div class="li">${p.profile_path ? `<img class="pimg" src="${IMG}w185${esc(p.profile_path)}" alt="" width="72" height="72">` : ""}<div class="m"><h2>${esc(p.name)}</h2><span>${esc([dept, p.birthday ? "geboren " + fmtDate(p.birthday) : ""].filter(Boolean).join(" · "))}</span></div></div>
   ${p.biography ? `<p style="margin:0">${esc(cut(p.biography, 420))}</p>` : ""}
   <div class="chips" style="padding:0;flex-wrap:wrap"><button class="chip${fol ? " a" : ""}" data-follow="${p.id}" aria-pressed="${fol}">${fol ? "✓ Du folgst" : "+ Folgen"}</button>${fol ? "" : `<button class="chip${S.hp?.[p.id] ? " a" : ""}" data-hideperson="${p.id}" aria-pressed="${!!S.hp?.[p.id]}">${S.hp?.[p.id] ? "✓ In Empfehlungen ausgeblendet" : "In Empfehlungen ausblenden"}</button>`}</div>
   ${fol ? `<p class="note" style="margin:0">Neue Filme ${p.known_for_department == "Directing" ? "von" : "mit"} ${esc(p.name)} erscheinen auf Start unter „Neu für dich“. Alle, denen du folgst, stehen in der „Bibliothek“.</p>` : ""}
   <h3>Bekannt aus</h3>${cr.length ? `<div class="grid">${cr.map(m => tile(m)).join("")}</div>` : `<p class="note">Keine Titel gefunden.</p>`}</div>`;
}

/* ---------- Gemeinsam abstimmen (Runden für den Filmabend) ---------- */
// Ablauf: Runde erstellen → Link teilen → jeder gibt Stimmung, Zeit und Genres an → verdeckt mit Ja/Vielleicht/Nein abstimmen
// → Treffer auswerten (ein Nein ist ein Veto, bei Gleichstand entscheidet das Los) → Gewinner gemeinsam bewerten.
let ROOMS = null, ROOM = null, RKIND = "movie", RBUSY = "", RPT = null, RLINK = false, RSTAT = null, RSTOPEN = false;
const RINFO = {}, RVP = {};   // aufgeklappte Infos; Stimmen, die gerade unterwegs sind
const pendRoom = v => { try { if (v === undefined) { const x = sessionStorage.getItem("shemflix_room"); sessionStorage.removeItem("shemflix_room"); return x; } sessionStorage.setItem("shemflix_room", v); } catch (e) {} return null; };
async function loadRooms() { if (!ACC) return; try { const x = await srv("rooms"); ROOMS = x.rooms; RSTAT = x.stats || null; (RSTAT?.last || []).forEach(DETmeta); } catch (e) { ROOMS = ROOMS || []; } renderSoon(); }
const RCODE = /^[ACDEFGHJKMNPQRTUVWXY34679]{6}$/;   // Einladungscode, Zeichenvorrat wie auf dem Server (CODE_ABC)
const codeTxt = c => c.slice(0, 3) + " " + c.slice(3);
const roomUrl = c => location.origin + "/abstimmen/" + c;   // c: Code, bei Links von früher die Kennung der Runde
const copyTxt = async (x, ok) => { try { await navigator.clipboard.writeText(x); toast(ok); } catch (e) { toast("Kopieren ging nicht. Halte den Text gedrückt, um ihn zu markieren."); } };
const nameOf = m => m == ACC?.name ? "Du" : esc(m);
const roomState = r => r.phase == "prefs" ? "Wünsche werden gesammelt" : r.phase == "vote" ? "Abstimmung läuft" : r.winner ? "Ihr schaut: " + r.winner.t : "Entschieden";
const VOTEINV = `<ol class="steps"><li><b>Sag, worauf du Lust hast:</b> Stimmung, Zeit und Genres.</li><li><b>Stimm verdeckt ab</b> mit Ja, Vielleicht oder Nein. Niemand sieht deine Stimmen.</li><li><b>Die App zeigt den Gewinner.</b> Bei Gleichstand entscheidet das Los.</li></ol>`;
const VOTEHOW = `<ol class="steps"><li><b>Runde erstellen</b> und Code oder Link an alle schicken.</li><li><b>Jeder sagt, worauf er Lust hat:</b> Stimmung, Zeit und Genres.</li><li><b>Verdeckt abstimmen</b> mit Ja, Vielleicht oder Nein. Ein Nein ist ein Veto.</li><li><b>Die App zeigt eure Treffer.</b> Bei Gleichstand entscheidet das Los.</li></ol>`;
function pVote() {
  const h1 = `<h1 class="sr">Gemeinsam abstimmen</h1><div class="sec"><div><h2>Gemeinsam abstimmen</h2><p>Der Film für heute Abend, ohne lange Diskussion</p></div></div>`;
  if (!ACC) {
    const inv = pendRoomPeek(), web = inv && !STANDALONE, code = web && RCODE.test(inv);
    // Auf dem iPhone öffnet ein Link immer den Browser, nie die App vom Home-Bildschirm. Deshalb hier der Weg zurück in die App, ohne zweite Anmeldung.
    const app = !web ? "" : `<div class="card joinc" style="margin-bottom:14px"><h3>Du hast Shemflix schon als App?</h3><p class="note" style="margin:0">Dann brauchst du dich hier nicht anzumelden. Öffne die App, tippe auf <b>Abstimmen</b> und ${code ? "gib diesen Code ein" : "füge dort den Link ein"}:</p>${code ? `<p class="rcode" aria-label="Code ${inv.split("").join(" ")}">${codeTxt(inv)}</p>` : ""}<div><button class="btn" data-pcopy>${code ? "Code kopieren" : "Link kopieren"}</button></div></div>`;
    return head() + h1 + app + `<div class="card joinc"><h3>${web ? "Noch keine App? Mach hier mit" : inv ? "Du wurdest zu einer Runde eingeladen" : "So funktioniert es"}</h3>${inv ? `<p class="note" style="margin:0">Melde dich an oder erstelle ein kostenloses Konto, dann bist du sofort dabei.</p>` : ""}${inv ? VOTEINV : VOTEHOW}<div><button class="btn${web ? " g" : ""}" data-auth>${inv ? "Anmelden und mitmachen" : "Kostenloses Konto erstellen"}</button></div></div>` + credit;
  }
  const rs = ROOMS || [], open = rs.filter(r => r.phase != "done"), done = rs.filter(r => r.phase == "done");
  const item = r => `<button class="card li${wide() && sheetFn == dRoom && sheetId == r.id ? " cur" : ""}" data-room="${r.id}">${r.winner?.p ? poster(r.winner) : av(r.n, 40)}<div class="m"><b>${esc(r.n)}</b><span>${esc(roomState(r))} · ${r.members.length == 1 ? "nur du" : r.members.length + " dabei"}</span></div>${r.todo ? `<span class="pilltag">Du bist dran</span>` : ""}</button>`;
  const formsH = `<div class="card addf"><div><h3 id="nr-h">Neue Runde</h3>${rs.length ? "" : `<p class="note">Gib der Runde einen Namen, danach bekommst du einen Code und einen Link für die anderen.</p>`}</div>
    <form id="nrf" aria-labelledby="nr-h"><label class="search" for="nrn">${ic("vote",20)}<span class="sr">Name der Runde</span><input id="nrn" placeholder="Name, z. B. Samstagabend" autocomplete="off" maxlength="40" enterkeyhint="go"></label><button class="btn">${ic("plus",18)} Runde erstellen</button></form></div>
    <div class="card addf"><h3 id="rc-h">Mit Code beitreten</h3>
    <form id="rcf" class="rcf" aria-labelledby="rc-h"><label class="search" for="rci"><span class="sr">Code der Runde</span><input id="rci" placeholder="z. B. K7M 4QP" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go"></label><button class="btn">Beitreten</button></form></div>`;
  if (wide()) {
    // PC und iPad quer: links neue Runde, Code und die Runden; rechts die geöffnete Runde, sonst die Zahlen
    const cur = sheetFn == dRoom;
    return head() + `<h1 class="sr">Gemeinsam abstimmen</h1><div class="md2"><div class="mdl" aria-label="Runden"><div class="sec"><div><h2>Gemeinsam abstimmen</h2><p>Der Film für heute Abend, ohne lange Diskussion</p></div></div>` + formsH +
     (ROOMS == null ? skelList() : (open.length ? `<div class="sec"><h2>Laufende Runden</h2></div><div class="list">${open.map(item).join("")}</div>` : "") + (done.length ? `<div class="sec"><h2>Entschieden</h2></div><div class="list">${done.map(item).join("")}</div>` : "")) +
     `</div><div class="mdr"${cur ? " inert" : ""}>` + (ROOMS == null ? "" : (rs.length ? `<div class="card mdhint">${ic("vote",26)}<div><b>Wähle links eine Runde</b><p class="note">Sie öffnet sich hier daneben. Oder erstelle links eine neue.</p></div></div>` : "") + statHtml() +
      (rs.length ? "" : `<div class="sec"><h2>So funktioniert es</h2></div><div class="card">${VOTEHOW}</div>`)) + `</div></div>`;
  }
  return head() + h1 +
   formsH +
   (ROOMS == null ? skelList() : (open.length ? `<div class="sec"><h2>Laufende Runden</h2></div><div class="list">${open.map(item).join("")}</div>` : "") +
    (done.length ? `<div class="sec"><h2>Entschieden</h2></div><div class="list">${done.map(item).join("")}</div>` : "") + statHtml() +
    (rs.length ? "" : `<div class="sec"><h2>So funktioniert es</h2></div><div class="card">${VOTEHOW}</div>`)) + credit;
}
// Entscheidungen in Zahlen: Der Server zählt für jedes Konto mit, wie die eigenen Runden ausgegangen sind. Fremde Stimmen stecken nicht darin.
const HOWN = [["klar", "Klarer Sieger"], ["los", "Per Los"], ["kompromiss", "Kompromiss"], ["zufall", "Überraschung"]];
const dayShort = t => { const d = new Date(t); return d.toLocaleDateString("de-DE", d.getFullYear() == new Date().getFullYear() ? {day:"numeric", month:"short"} : {day:"numeric", month:"short", year:"numeric"}); };
function statHtml() {
  const s = RSTAT; if (!s?.n) return "";
  const [wy, wm, wn] = s.won, nw = wy + wm + wn, [ay, am, an] = s.a, na = ay + am + an, mal = n => n == 1 ? "einmal" : n + " mal";
  const hb = rows => { const max = Math.max(1, ...rows.map(r => r[1])); return rows.filter(r => r[1]).map(([t, n]) => `<div class="hb"><span>${esc(t)}</span><i style="width:${n / max * 100}%"></i><b>${n}</b></div>`).join(""); };
  const gs = s.genres.filter(g => GN[g[0]]).slice(0, 4).map(g => [GN[g[0]], g[1]]);
  const kinds = [s.kinds[0] ? s.kinds[0] + (s.kinds[0] == 1 ? " Film" : " Filme") : "", s.kinds[1] ? s.kinds[1] + (s.kinds[1] == 1 ? " Serie" : " Serien") : ""].filter(Boolean).join(" und ");
  const wonTxt = [wy ? `${mal(wy)} gewann ein Titel mit deinem Ja` : "", wm ? `${mal(wm)} einer mit deinem Vielleicht` : "", wn ? `${mal(wn)} einer trotz deines Neins (als bester Kompromiss)` : ""].filter(Boolean).join(", ");
  return `<div class="sec"><div><h2>Entscheidungen in Zahlen</h2><p>Nur du siehst diese Zahlen</p></div></div>
  <div class="card dst"><dl class="dnum"><div><dt>${s.n == 1 ? "Entscheidung" : "Entscheidungen"}</dt><dd>${s.n}</dd></div>${nw ? `<div><dt>Dein Ja hat gewonnen</dt><dd>${wy} von ${nw}</dd></div>` : ""}${s.rated ? `<div><dt>Sterne gabst du den Gewinnern im Schnitt</dt><dd>${fmtV(s.avg)}</dd></div>` : ""}</dl>
   <div><h3>Zuletzt entschieden</h3>${rowWrap("entschieden", "Zuletzt entschieden", s.last.map(m => tile(m, esc(dayShort(m.d)) + (m.h == "zufall" ? " · Überraschung" : m.h == "los" ? " · per Los" : ""))).join(""))}</div>
   <div><button class="chip" data-rstopen aria-expanded="${RSTOPEN}">${RSTOPEN ? "Weniger Zahlen" : "Mehr Zahlen"}</button></div>
   ${RSTOPEN ? `<div><h3>So wurde entschieden</h3>${hb(HOWN.map(([k, t]) => [t, s.how[k] || 0]))}<p class="note">Klarer Sieger: ein Titel lag allein vorn. Per Los: Gleichstand. Kompromiss: jeder Titel hatte ein Veto. Überraschung: ohne Abstimmung gezogen.</p></div>
   ${nw ? `<div><h3>Deine Stimme und der Gewinner</h3><p style="margin:0">In ${nw == 1 ? "einer Abstimmung" : nw + " Abstimmungen"} mit anderen: ${wonTxt}.</p></div>` : ""}
   ${na ? `<div><h3>So stimmst du ab</h3>${hb([["Ja", ay], ["Vielleicht", am], ["Nein", an]])}<p class="note">Bei ${Math.round(ay / na * 100)} Prozent der Vorschläge sagst du Ja${an ? `, bei ${Math.round(an / na * 100)} Prozent legst du ein Veto ein` : ""}.</p></div>` : ""}
   ${gs.length ? `<div><h3>Das gewinnt bei euch</h3>${hb(gs)}${kinds ? `<p class="note">Bisher ${kinds}.</p>` : ""}</div>` : ""}
   <p class="note" style="margin:0">Gezählt seit dem ${new Date(s.since).toLocaleDateString("de-DE", {day:"numeric", month:"long", year:"numeric"})}. Die Zahlen bleiben, auch wenn eine Runde neu gestartet oder gelöscht wird.</p>` : ""}
  </div>`;
}
const pendRoomPeek = () => { try { return sessionStorage.getItem("shemflix_room"); } catch (e) { return null; } };
const skelList = () => `<div class="list" aria-hidden="true">${[1, 2].map(() => `<div class="card li"><div class="av sk" style="width:40px;height:40px"></div><div class="m"><b class="sk" style="display:block;width:50%;height:14px;border-radius:6px"></b></div></div>`).join("")}</div>`;
// Runde öffnen (über die Liste oder über den Einladungslink). Wer noch nicht dabei ist, tritt bei.
async function openRoom(id, fromRoute) {
  if (!ACC) { pendRoom(id); tab = "vote"; if (location.pathname != "/abstimmen") history.replaceState(null, "", "/abstimmen"); return render(); }
  if (ROOM?.id != id) { ROOM = null; RLINK = false; } RBUSY = "";
  if (wide() && !fromRoute && tab != "vote") goTab("vote", true);   // am PC liegt die Runde neben der Liste der Runden
  open(dRoom, id, "/abstimmen/" + id, fromRoute);
  if (wide()) render();
  const my = ++POLLN;
  const load = async first => {
    try {
      const {room} = await srv("room", {id, join:first});
      if (my != POLLN) return;
      // eigene Eingaben, die noch unterwegs sind, nicht mit dem älteren Stand überschreiben
      if (ROOM?.id == id) { if (RPT && ROOM.prefs[ACC.name]) room.prefs[ACC.name] = ROOM.prefs[ACC.name]; for (const [f, v] of Object.entries(RVP)) { if (v == null) delete room.votes[f]; else room.votes[f] = v; } }
      const same = JSON.stringify(ROOM) == JSON.stringify(room); ROOM = room; room.cands.forEach(DETmeta);
      if (sheetFn == dRoom && sheetId == id && !same) refreshSheet();
      if (first) loadRooms();
    } catch (e) { if (first && my == POLLN) { ROOM = {id, _err:e.message}; if (sheetFn == dRoom) refreshSheet(); } }
  };
  await load(true); if (my != POLLN) return;
  // Nachsehen, ob sich etwas getan hat: alle 5 Sekunden, nach der Entscheidung seltener (dann ändern sich nur noch Bewertungen). Im Hintergrund gar nicht.
  let n = 0; clearInterval(pollT);
  pollT = setInterval(() => { if (sheetFn != dRoom || sheetId != id) return clearInterval(pollT); if (document.hidden || (ROOM?.phase == "done" && ++n % 2)) return; load(false); }, 5000);
}
// Mit Code oder Link beitreten. Bleibt in der App, eine Anmeldung im Browser ist nicht nötig.
async function joinCode(code) {
  if (!ACC) { pendRoom(code); tab = "vote"; return render(); }
  const {room} = await srv("room", {code, join:true});
  ROOM = room; RLINK = false; return void openRoom(room.id);
}
const goRoom = x => RCODE.test(x) ? joinCode(x).catch(e => toast(e.message)) : openRoom(x);
// Eingabe lesen: Code (auch klein oder mit Leerzeichen) oder ein eingefügter Einladungslink
function readCode(v) {
  const x = v.match(/abstimmen\/([a-z0-9]+)/i)?.[1] || v.replace(/[^a-z0-9]/gi, "");
  return RCODE.test(x.toUpperCase()) ? x.toUpperCase() : /^[a-f0-9]{16}$/.test(x) ? x : "";
}
// Vorschläge aus den Wünschen aller bilden. Maximale Laufzeit: die strengste Angabe zählt. Keine Alters- oder Kinderfilter.
async function roomCands(r, kind) {
  const col = kind == "movie" ? 1 : 2, ps = r.members.map(m => r.prefs[m]).filter(Boolean);
  const want = ps.map(p => [...new Set([...p.moods.map(i => MOODS[i]?.[col] || []), ...p.genres.map(i => GENRES[i]?.[col] || [])].flat())]);
  const cnt = {}; want.forEach(w => w.forEach(g => cnt[g] = (cnt[g] || 0) + 1));
  const ids = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 6);
  const lim = ps.map(p => TIMES[p.time]?.[col] || 0).filter(Boolean), max = lim.length ? Math.min(...lim) : 0;
  const base = {sort_by:"popularity.desc", "vote_average.gte":6.5, "vote_count.gte":kind == "movie" ? 400 : 150, ...(max ? {"with_runtime.lte":max} : {})};
  const pool = new Map(), add = d => list(d, kind).forEach(m => { if (m.p && released(m) && !S.w[m.id] && !S.ni?.[m.id]) pool.set(m.id, m); });
  // je Wunsch-Genre eine Abfrage: so ist für jeden etwas dabei
  await Promise.all((ids.length ? ids : [""]).flatMap(g => [1, 2].map(page => api("discover/" + kind, {...base, ...(g ? {with_genres:g} : {}), page}).then(add).catch(() => {}))));
  return [...pool.values()].map(m => { const fit = want.filter(w => !w.length || w.some(g => m.g.includes(+g))).length; return {m, fit, sc:fit * 3 + m.v * .6 + Math.log10(m.vc + 1) * .4 + Math.random() * 1.5}; })
    .sort((a, b) => b.sc - a.sc).slice(0, 10).map(x => ({...x.m, fit:x.fit}));
}
async function roomStart(surprise) {
  const r = ROOM; if (!r || RBUSY) return;
  RBUSY = surprise ? "surprise" : "start"; refreshSheet();
  try {
    if (r.phase == "vote") ROOM = (await srv("roomFinish", {id:r.id, surprise:true})).room;
    else { const cands = await roomCands(r, RKIND); ROOM = (await srv("roomStart", {id:r.id, cands, kind:RKIND, surprise})).room; }
    ROOM.cands.forEach(DETmeta); loadRooms();
  } catch (e) { toast(e.message); }
  RBUSY = ""; refreshSheet(); $("pane").scrollTop = 0;
}
function roomPref(key, i) {
  const me = ACC.name, p = ROOM.prefs[me] = ROOM.prefs[me] || {moods:[], genres:[], time:2};
  if (key == "time") p.time = i; else p[key] = tog(p[key], i);
  refreshSheet(); clearTimeout(RPT);
  const id = ROOM.id, t = RPT = setTimeout(() => { srv("roomPrefs", {id, prefs:p}).catch(e => toast(e.message)).finally(() => { if (RPT == t) RPT = null; loadRooms(); }); }, 500);
}
function roomVote(film, v) {
  const cur = ROOM.votes[film]; if (cur === v) v = null;   // nochmal tippen nimmt die Stimme zurück
  if (v == null) delete ROOM.votes[film]; else ROOM.votes[film] = v;
  RVP[film] = v; if (v == null || !ROOM.cands.every(m => ROOM.votes[m.id] != null)) ROOM.tally = null;
  refreshSheet();
  const id = ROOM.id;
  srv("roomVote", {id, film, v}).then(x => { if (RVP[film] === v) delete RVP[film]; if (ROOM?.id == id && !Object.keys(RVP).length) { ROOM = x.room; refreshSheet(); if (ROOM.tally) loadRooms(); } }).catch(e => { delete RVP[film]; toast(e.message); });
}
function dRoom() {
  const r = ROOM, x = `<button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>`;
  if (!r) return `<div class="db" style="padding-top:22px">${x}<h2>Lädt …</h2>${skelList()}</div>`;
  if (r._err) return `<div class="db" style="padding-top:22px">${x}<h2>Runde nicht gefunden</h2><p class="note">${esc(r._err)}</p></div>`;
  const me = ACC.name, own = r.owner == me, n = r.members.length, c = r.cands, mine = r.votes, nv = c.filter(m => mine[m.id] != null).length;
  const chip = (attr, v, on, txt) => `<button class="chip${on ? " a" : ""}" ${attr}="${v}" aria-pressed="${on}">${on ? "✓ " : ""}${txt}</button>`;
  const chips = h => `<div class="chips" style="padding-top:0;flex-wrap:wrap">${h}</div>`;
  const top = `<div class="db" style="padding-top:22px">${x}<div><h2 style="font-size:28px;padding-right:44px">${esc(r.n)}</h2><ol class="rsteps" aria-label="Ablauf">${["Wünsche", "Abstimmen", "Ergebnis"].map((t, i) => { const at = ["prefs", "vote", "done"].indexOf(r.phase); return `<li${i == at ? ' class="a" aria-current="step"' : i < at ? ' class="d"' : ""}>${i < at ? ic("check",12) : `<span aria-hidden="true">${i + 1}</span>`} ${t}</li>`; }).join("")}</ol></div>`;
  const leave = `<div><button class="chip" data-rleave>Runde verlassen</button></div>`;
  if (r.phase == "prefs") {
    const p = r.prefs[me] || {moods:[], genres:[], time:2}, ready = r.members.filter(m => r.prefs[m]);
    return top + `
    <div class="card rinv"><b>Lade die anderen ein</b><p class="note" style="margin:2px 0 10px">In der App unter „Abstimmen“ diesen Code eingeben oder den Link öffnen. Bis zu 12 Personen.</p><p class="rcode" aria-label="Code ${r.code.split("").join(" ")}">${codeTxt(r.code)}</p><div class="btns sm" style="margin:0"><button class="btn" data-rshare>${ic("send",18)} Link teilen</button><button class="btn g" data-rcopy>Code kopieren</button></div>${RLINK ? `<p class="rlink" aria-label="Link zur Runde">${esc(roomUrl(r.code))}</p>` : ""}</div>
    <fieldset class="step"><legend><span class="stn" aria-hidden="true">1</span>Worauf hast du Lust?</legend>${chips(MOODS.map((m, i) => chip("data-rpm", i, p.moods.includes(i), m[0])).join(""))}</fieldset>
    <fieldset class="step"><legend><span class="stn" aria-hidden="true">2</span>Wie lang darf es höchstens dauern?</legend>${chips(TIMES.map((t, i) => chip("data-rpt", i, p.time == i, t[0])).join(""))}<p class="note" style="margin:4px 0 0">Für die Runde zählt die kürzeste Angabe.</p></fieldset>
    <fieldset class="step"><legend><span class="stn" aria-hidden="true">3</span>Genres (optional)</legend>${chips(GENRES.map((g, i) => chip("data-rpg", i, p.genres.includes(i), g[0])).join(""))}</fieldset>
    <p class="note" style="margin:0" aria-live="polite">${r.prefs[me] ? "Deine Wünsche sind gespeichert. Du kannst sie bis zum Start ändern." : "Tippe an, was für dich passt."}</p>
    <div><h3>Wer ist dabei?</h3><ul class="rmem">${r.members.map(m => `<li>${av(m, 32)}<span><b>${nameOf(m)}</b>${m == r.owner ? " · leitet die Runde" : ""}</span><span class="note">${r.prefs[m] ? "✓ Wünsche da" : "wählt noch"}</span></li>`).join("")}</ul></div>
    ${own ? `<div class="card rctl"><b>Bereit?</b><p class="note" style="margin:2px 0 8px">${ready.length} von ${n} ${n == 1 ? "Person hat" : "haben"} Wünsche abgegeben. Wer fehlt, zählt bei den Vorschlägen nicht mit.</p>
      ${chips(chip("data-rkind", "movie", RKIND == "movie", "Film") + chip("data-rkind", "tv", RKIND == "tv", "Serie"))}
      <div class="btns" style="margin-top:10px"><button class="btn big" data-rstart ${RBUSY ? "disabled" : ""}>${ic("vote",18)} ${RBUSY == "start" ? "Sucht passende Titel …" : "Abstimmung starten"}</button><button class="btn g big" data-rsurprise ${RBUSY ? "disabled" : ""}>${ic("dice",18)} ${RBUSY == "surprise" ? "Zieht einen Titel …" : "Überrasch uns"}</button></div></div>`
     : `<p class="card" style="margin:0">${esc(r.owner)} startet die Abstimmung, sobald alle so weit sind.</p>`}
    ${leave}</div>`;
  }
  const T = r.tally ? Object.fromEntries(r.tally.map(t => [t.id, t])) : null, np = r.members.filter(m => r.prefs[m]).length;
  const cnt = t => [t.yes ? t.yes + " Ja" : "", t.maybe ? t.maybe + " Vielleicht" : "", t.no ? t.no + (t.no == 1 ? " Veto" : " Vetos") : ""].filter(Boolean).join(" · ") || "Keine Stimmen";
  const line = m => esc([m.y, m.g.map(g => GN[g]).filter(Boolean).slice(0, 2).join(", ")].filter(Boolean).join(" · ")) + (m.v ? " · " + scoreTxt(m.v) : "");
  if (r.phase == "vote") {
    const wait = r.members.filter(m => (r.voted[m] || 0) < c.length), info = m => { const d = DET[m.id]; if (!RINFO[m.id]) return ""; if (!d) return `<p class="note" style="margin:8px 0 0">Lädt …</p>`; if (d._err) return `<p class="note" style="margin:8px 0 0">Infos konnten nicht geladen werden.</p>`;
      const fl = d["watch/providers"]?.results?.DE?.flatrate?.slice(0, 3).map(p => p.provider_name) || [], len = m.k == "tv" ? (d.number_of_seasons ? d.number_of_seasons + (d.number_of_seasons == 1 ? " Staffel" : " Staffeln") : "") : d.runtime ? hm(d.runtime) : "";
      return `<div class="rinfo">${len ? `<p><b>${len}</b></p>` : ""}<p>${esc(cut(d.overview || "Keine Inhaltsangabe vorhanden.", 320))}</p>${fl.length ? `<p class="note">Im Abo in Deutschland bei ${esc(fl.join(", "))} (laut JustWatch, kann abweichen)</p>` : ""}</div>`; };
    return top + `
    <p style="margin:0">Stimm für jeden Titel ab. <b>Niemand sieht deine Stimmen</b>, und die Auswertung erscheint erst, wenn du alles bewertet hast. Ein Nein ist ein Veto: Der Titel fällt raus.</p>
    <div class="rprog"><p aria-live="polite"><b>${nv} von ${c.length}</b> bewertet${nv == c.length ? ". Fertig, danke!" : ""}</p><div class="rbar" aria-hidden="true"><i style="width:${c.length ? nv / c.length * 100 : 0}%"></i></div></div>
    <div class="list">${c.map(m => `<article class="card rc" aria-label="${esc(m.t)}"><div class="tnr"><div class="tnp" aria-hidden="true">${poster(m, "", "80px")}</div><div class="m"><h4>${esc(m.t)}</h4><p class="tm">${line(m)}</p>${np > 1 && m.fit ? `<p class="whyb">${m.fit >= np ? "Passt zu den Wünschen von allen" : `Passt zu den Wünschen von ${m.fit} von ${np}`}</p>` : ""}${T ? `<p class="rcnt">${ic("chart",14)} ${cnt(T[m.id] || {})}</p>` : ""}<button class="chip rmore" data-rinfo="${m.id}" aria-expanded="${!!RINFO[m.id]}">${RINFO[m.id] ? "Weniger" : "Mehr Infos"}</button></div></div>${info(m)}
      <div class="rvote" role="group" aria-label="Deine Stimme für ${esc(m.t)}">${[[2, "Ja", "check"], [1, "Vielleicht", "ask"], [0, "Nein", "x"]].map(([v, t, i]) => `<button class="rv${mine[m.id] === v ? " on v" + v : ""}" data-rv="${m.id}" data-v="${v}" aria-pressed="${mine[m.id] === v}">${ic(i,16)} ${t}</button>`).join("")}</div></article>`).join("")}</div>
    <div><h3>Stand</h3><ul class="rmem">${r.members.map(m => `<li>${av(m, 32)}<span><b>${nameOf(m)}</b></span><span class="note">${(r.voted[m] || 0) >= c.length ? "✓ fertig" : (r.voted[m] || 0) + " von " + c.length}</span></li>`).join("")}</ul></div>
    ${own ? `<div class="card rctl"><b>Gewinner festlegen</b><p class="note" style="margin:2px 0 8px">${wait.length ? "Noch nicht fertig: " + wait.map(nameOf).join(", ") + ". Du kannst trotzdem schon auswerten." : "Alle haben abgestimmt."} Bei Gleichstand entscheidet das Los.</p>
      <div class="btns"><button class="btn big" data-rfinish ${RBUSY ? "disabled" : ""}>${ic("award",18)} Gewinner festlegen</button><button class="btn g big" data-rsurprise ${RBUSY ? "disabled" : ""}>${ic("dice",18)} Überrasch uns</button></div></div>`
     : `<p class="card" style="margin:0">${esc(r.owner)} legt den Gewinner fest, sobald alle abgestimmt haben.</p>`}
    ${leave}</div>`;
  }
  // Ergebnis
  const w = c.find(m => m.id == r.winner) || c[0], rs = Object.entries(r.rate || {}), avg = rs.length ? rs.reduce((a, e) => a + e[1], 0) / rs.length : 0, my = r.rate?.[me] || 0;
  const how = {klar:"Klarer Sieger eurer Abstimmung.", los:`Gleichstand zwischen ${r.tied} Titeln. Das Los hat entschieden.`, kompromiss:"Jeder Titel hatte mindestens ein Veto. Das ist der beste Kompromiss.", zufall:"Überraschung: zufällig aus euren Vorschlägen gezogen."}[r.how] || "";
  return top + `
    <article class="card rwin" aria-label="Gewinner"><div class="tnr"><a class="tnp" href="${hrefOf(w)}" data-open="${w.id}" tabindex="-1" aria-hidden="true">${poster(w, "", "110px")}</a><div class="m"><p class="note" style="margin:0">Ihr schaut</p><h3 style="font-size:24px;margin:2px 0 4px"><a href="${hrefOf(w)}" data-open="${w.id}" style="text-decoration:none">${esc(w.t)}</a></h3><p class="tm">${line(w)}</p><p class="whyb">${how}</p>
      <div class="btns sm"><a class="btn" href="${hrefOf(w)}" data-open="${w.id}" data-where>Wo ansehen?</a><button class="btn g" data-wl="${w.id}" aria-pressed="${!!S.wl[w.id]}">${S.wl[w.id] ? "Gemerkt" : "Merken"}</button></div></div></div></article>
    <div><h3 id="rr-h">Gemeinsam bewerten</h3><p class="note" style="margin:0 0 6px">Nach dem Schauen: Wie fandet ihr ihn? Deine Sterne landen auch in deinen Bewertungen.</p>
      <div class="rate" role="group" aria-labelledby="rr-h">${[1,2,3,4,5].map(k => `<button data-rrate="${k}" class="${my >= k ? "f" : my >= k - .5 ? "h" : ""}" aria-label="${k} ${k == 1 ? "Stern" : "Sterne"}" aria-pressed="${my >= k - .5}">★</button>`).join("")}</div>
      ${rs.length ? `<p style="margin:8px 0 0"><b>Schnitt der Runde: ${fmtV(avg)} von 5</b> <span class="note">(${rs.length} ${rs.length == 1 ? "Bewertung" : "Bewertungen"})</span></p><ul class="rmem">${rs.map(([m, v]) => `<li>${av(m, 32)}<span><b>${nameOf(m)}</b></span>${stars(v)}</li>`).join("")}</ul>` : ""}</div>
    ${T && r.how != "zufall" ? `<div><h3>So habt ihr abgestimmt</h3><ol class="rres">${[...r.tally].sort((a, b) => (b.id == r.winner) - (a.id == r.winner)).map(t => { const m = c.find(z => z.id == t.id); return m ? `<li${t.id == r.winner ? ' class="w"' : ""}><span><b>${esc(m.t)}</b>${t.id == r.winner ? " · Gewinner" : t.no ? " · raus wegen Veto" : ""}</span><span class="note">${cnt(t)}</span></li>` : ""; }).join("")}</ol><p class="note" style="margin:6px 0 0">Wer wie gestimmt hat, bleibt geheim.</p></div>` : ""}
    ${own ? `<div><button class="btn g" data-ragain>${ic("refresh",18)} Neue Runde mit denselben Leuten</button></div>` : ""}
    ${leave}</div>`;
}

/* ---------- Import ---------- */
let IMP = {tab:"notes", text:"", busy:"", err:"", items:null, done:0, info:false, scale:0};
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
  // Spalten aus dem eigenen Export (und was andere Seiten Vergleichbares liefern)
  tmdb:["tmdb-id","tmdb id","tmdb_id","tmdbid","tmdb"],
  status:["status"],
  lists:["listen","lists","liste"],
  seen:["gesehen am","watched date","date watched"],
  rx:["kurzreaktion"],
  rl:["rezension","review"],
  sp:["spoiler","spoilers","contains spoilers"],
};
// Beim Export bekommt Text, den eine Tabellen-App als Formel lesen könnte, ein ' davor; beim Einlesen kommt es wieder weg.
const unq = v => v.replace(/^'(?=[=+\-@])/, "");
const impDay = v => { let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) { const g = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); if (g) m = [0, g[3], g[2], g[1]]; } if (!m) return 0; const t = new Date(+m[1], +m[2] - 1, +m[3], 12).getTime(); return t > 0 && t <= Date.now() ? t : 0; };
const icol = (row, k) => { const hit = Object.keys(row).find(h => IMPCOLS[k].includes(h.trim().toLowerCase())); return hit ? String(row[hit]).trim() : ""; };
async function aiRead(text) {
  if (!ACC) throw new Error("Dieses Format kann ich nur mit Konto lesen (dann hilft die KI). Erstelle oben rechts ein Konto und versuch es nochmal.");
  const r = await fetch("/api/import", {method:"POST", headers:{"Content-Type":"application/json", Authorization:"Bearer " + ACC.token}, body:JSON.stringify({text:text.slice(0, 30000)})});
  const j = await r.json().catch(() => ({error:"Keine Verbindung"}));
  if (!r.ok) throw new Error(j.error || "Fehler");
  return j.items.map(x => ({...x, lists:x.list ? [x.list] : []}));
}
async function readFiles(files) {
  IMP.busy = "Datei wird gelesen …"; IMP.err = ""; IMP.items = null; IMP.scale = 0; refreshSheet();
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
        if (at >= 0) { for (const r of tableFrom(rows.slice(at))) { const o = by.get(key(r.Name, parseInt(r.Year) || null)); put(r.Name, r.Year, {lists:[...(o?.lists || []), ln], ...(o ? {} : {status:"none"})}); } continue; }
      }
      if (!/\.csv$/i.test(name)) { if (/\.(json|txt)$/i.test(name) && t.trim()) rest.push(t); continue; }
      const sep = (t.split("\n")[0].match(/;/g) || []).length > (t.split("\n")[0].match(/,/g) || []).length;
      const rows = tableFrom(csvRows(t, sep ? ";" : ","));
      if (!rows.length || !icol(rows[0], "title") && !icol(rows[0], "imdb")) { if (t.trim()) rest.push(t); continue; }
      const nums = rows.map(r => parseFloat(icol(r, "rating").replace(",", "."))).filter(n => n > 0), max = Math.max(0, ...nums);
      const scale = max > 10 ? 20 : max > 5 ? 2 : 1; // 100er-, 10er- oder 5er-Skala
      if (nums.length) IMP.scale = Math.max(IMP.scale, scale);
      const hasSt = Object.keys(rows[0]).some(h => IMPCOLS.status.includes(h.trim().toLowerCase())); // eigene Tabelle mit Spalte „Status“: leer heißt „nur in Listen“
      for (const r of rows) {
        const tt = icol(r, "type").toLowerCase(), imdb = (icol(r, "imdb").match(/tt\d+/) || [])[0], tmdb = (icol(r, "tmdb").match(/^\d{1,9}$/) || [])[0];
        const rv = parseFloat(icol(r, "rating").replace(",", ".")), rating = rv > 0 ? Math.min(5, Math.max(0.5, Math.round(rv / scale * 2) / 2)) : null;
        const n = unq(icol(r, "title")), o = by.get(key(n, parseInt(icol(r, "year")) || null));
        const isWl = wl || /merk|watchlist|want|plan/.test(icol(r, "status").toLowerCase());
        if (isWl && o && o.status != "none") continue;
        const seen = impDay(icol(r, "seen")), rx = unq(icol(r, "rx")).slice(0, RVMAX), rl = unq(icol(r, "rl")).slice(0, RVLMAX), sp = /^(ja|yes|true|1|x)$/i.test(icol(r, "sp"));
        const ls = icol(r, "lists").split("|").map(x => x.trim().slice(0, 60)).filter(Boolean);
        put(n, icol(r, "year"), {...(imdb ? {imdb} : {}), ...(tmdb ? {tmdb} : {}), ...(/tv|serie|show|episode/.test(tt) ? {type:"tv"} : /movie|film/.test(tt) ? {type:"movie"} : {}), ...(rating ? {rating} : {}), status:isWl ? "watchlist" : hasSt && !icol(r, "status") && !rating && !seen && o?.status != "watched" ? "none" : "watched",
          ...(seen ? {seen} : {}), ...(rx ? {rx} : {}), ...(rl ? {rl} : {}), ...(sp ? {sp:1} : {}), ...(ls.length ? {lists:[...new Set([...(o?.lists || []), ...ls])]} : {})});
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
  IMP.busy = "Die KI liest deine Notizen … (bei langen Listen bis zu 1–2 Minuten)"; IMP.err = ""; IMP.items = null; IMP.scale = 0; refreshSheet();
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
    if (x.tmdb && (x.type == "movie" || x.type == "tv")) { try { x.m = norm(await api(x.type + "/" + x.tmdb), x.type) || undefined; } catch (e) {} }
    if (!x.m && x.imdb) { try { const f = await api("find/" + x.imdb, {external_source:"imdb_id"}); x.m = list({results:f.movie_results}, "movie")[0] || list({results:f.tv_results}, "tv")[0]; } catch (e) {} }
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
    if (x.status == "watched") o.status = "watched"; else if (x.status == "watchlist" && o.status == "none") o.status = "watchlist";
    o.lists = [...new Set([...(o.lists || []), ...(x.lists || [])])];
    for (const k of ["seen", "rx", "rl", "sp"]) if (x[k] && !o[k]) o[k] = x[k];
  }
  // Was ist schon da? Einträge, die nichts Neues bringen, sind zuerst abgewählt.
  for (const x of out) if (x.m) { x.dup = impDiff(x); if (x.dup && !x.dup.length) x.on = false; }
  IMP.items = out;
  IMP.busy = ""; refreshSheet();
}
// null: Titel ist neu. Sonst die Liste dessen, was der Import an einem vorhandenen Titel ändern würde (leer = nichts).
function impDiff(x) {
  const id = x.m.id; if (!S.w[id] && !S.wl[id] && !S.r[id] && !S.lists.some(l => l.items.includes(id))) return null;
  const f = r => String(r).replace(".", ","), ch = [];
  if (x.rating && S.r[id] != x.rating) ch.push(S.r[id] ? `Bewertung ${f(S.r[id])} → ${f(x.rating)} Sterne` : `Bewertung ${f(x.rating)} Sterne kommt dazu`);
  if (x.status == "watched" && !S.w[id]) ch.push("wird als gesehen markiert");
  if (x.status == "watchlist" && !S.w[id] && !S.wl[id]) ch.push("kommt auf die Merkliste");
  const nl = (x.lists || []).filter(ln => !S.lists.find(l => l.n.toLowerCase() == ln.toLowerCase())?.items.includes(id));
  if (nl.length) ch.push("kommt in " + nl.map(n => "„" + n + "“").join(", "));
  if ((x.rx || x.rl) && !S.rv?.[id]) ch.push("Rezension kommt dazu");
  return ch;
}
function applyImport() {
  const now = Date.now(), sel = IMP.items.filter(x => x.on && x.m), u = {t:now, n:0, ids:{}, add:{}, nl:[]};
  const snap = id => ({w:S.w[id] ?? null, wl:S.wl[id] ?? null, r:S.r[id] ?? null, rt:S.rt?.[id] ?? null});
  for (const x of sel) {
    const id = x.m.id, b = u.ids[id]?.b || snap(id); remember(x.m);
    if (x.status == "none" && !x.rating) {}
    else if (x.status == "watchlist" && !S.w[id]) S.wl[id] = S.wl[id] || now;
    else { S.w[id] = S.w[id] || x.seen || now; delete S.wl[id]; }
    if (x.rating) { S.r[id] = x.rating; (S.rt = S.rt || {})[id] = S.rt[id] || now; }
    let rv = u.ids[id]?.rv || 0;
    if ((x.rx || x.rl) && !S.rv?.[id]) { (S.rv = S.rv || {})[id] = {x:x.rx || "", t:now, ...(x.rl ? {l:x.rl} : {}), ...(x.sp ? {sp:1} : {})}; rv = 1; }
    for (const ln of x.lists || []) {
      let l = S.lists.find(l => l.n.toLowerCase() == ln.toLowerCase());
      if (!l) { l = {id:"l" + now + Math.random().toString(36).slice(2, 6), n:ln, pub:false, items:[]}; S.lists.push(l); u.nl.push(l.id); }
      // Eine Serie gehört nicht in die Lieblingsfilme (und umgekehrt), auch wenn eine ältere Datei das so sagt
      if (favKind(l) && favKind(l) != kindOf(id)) { const had = favList(kindOf(id)); l = favList(kindOf(id), true); if (!had) u.nl.push(l.id); }
      if (!l.items.includes(id)) { l.items.push(id); (u.add[l.id] = u.add[l.id] || []).push(id); }
    }
    u.ids[id] = {b, a:snap(id), rv};
  }
  u.n = Object.keys(u.ids).length;
  // Merkzettel für „Rückgängig“ (bleibt eine Woche auf diesem Gerät)
  try { localStorage.setItem("shemflix_impundo", JSON.stringify(u)); } catch (e) { try { localStorage.removeItem("shemflix_impundo"); } catch (e2) {} }
  H.recsDirty = true; save(); IMP = {tab:IMP.tab, text:"", busy:"", err:"", items:null, done:0, info:false, scale:0};
  goTab("lists"); toast(u.n + " Titel eingetragen", undoImport);
}
const impUndo = () => { try { const u = JSON.parse(localStorage.getItem("shemflix_impundo") || "null"); if (u && Date.now() - u.t < 7 * 864e5) return u; if (u) localStorage.removeItem("shemflix_impundo"); } catch (e) {} return null; };
// Nimmt den letzten Import zurück. Was du seitdem selbst an einem Titel geändert hast, bleibt stehen.
function undoImport() {
  const u = impUndo(); if (!u) return;
  const back = (k, id, o) => { if ((S[k]?.[id] ?? null) !== o.a[k]) return; if (o.b[k] == null) { if (S[k]) delete S[k][id]; } else (S[k] = S[k] || {})[id] = o.b[k]; };
  for (const [id, o] of Object.entries(u.ids)) {
    back("r", id, o); back("rt", id, o);
    if (!(S.r[id] && o.b.w == null)) back("w", id, o);
    if (S.w[id]) { if (S.wl[id] === o.a.wl || o.a.wl == null) delete S.wl[id]; } else back("wl", id, o);
    if (o.rv && S.rv?.[id]?.t == u.t && !S.rv[id].e) delete S.rv[id];
  }
  for (const [lid, ids] of Object.entries(u.add)) { const l = S.lists.find(l => l.id == lid); if (l) l.items = l.items.filter(i => !ids.includes(i)); }
  S.lists = S.lists.filter(l => !(u.nl.includes(l.id) && !l.items.length));
  try { localStorage.removeItem("shemflix_impundo"); } catch (e) {}
  H.recsDirty = true; upd(); toast("Import rückgängig gemacht");
}

/* ---------- Export ---------- */
// Eine Tabelle (CSV) mit allem, was du eingetragen hast: Bewertungen, Rezensionen, Listen, Merkliste.
// Semikolon als Trenner und Kennung am Anfang, damit Excel und Numbers sie direkt richtig öffnen. Der Import liest dieselbe Datei wieder ein.
const EXPCOLS = ["Titel", "Jahr", "Typ", "Status", "Bewertung", "Gesehen am", "Kurzreaktion", "Rezension", "Spoiler", "Listen", "TMDB-ID"];
const csvCell = v => { v = String(v ?? ""); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const csvText = rows => "\uFEFF" + rows.map(r => r.map(csvCell).join(";")).join("\r\n") + "\r\n";
function exportRows() {
  const ids = [...new Set([...Object.keys(S.w), ...Object.keys(S.wl), ...Object.keys(S.r), ...Object.keys(S.rv || {}), ...S.lists.flatMap(l => l.items)])].filter(id => S.meta[id]);
  return ids.sort((a, b) => S.meta[a].t.localeCompare(S.meta[b].t, "de")).map(id => { const m = S.meta[id], v = S.rv?.[id] || {};
    return [m.t, m.y || "", m.k == "tv" ? "Serie" : "Film", S.w[id] ? "Gesehen" : S.wl[id] ? "Merkliste" : "", S.r[id] ? String(S.r[id]).replace(".", ",") : "", S.w[id] ? isoDay(S.w[id]) : "", v.x || "", v.l || "", v.sp ? "ja" : "", S.lists.filter(l => l.items.includes(id)).map(l => l.n.replace(/\|/g, "/")).join(" | "), numOf(id)]; });
}
// Am iPhone und iPad über „Teilen“ (dort klappt „In Dateien sichern“ auch in der Home-Bildschirm-App), sonst als normaler Download.
async function saveFile(name, text) {
  const file = new File([text], name, {type:"text/csv"});
  if (IOS && navigator.canShare?.({files:[file]})) { try { await navigator.share({files:[file]}); return true; } catch (e) { if (e.name == "AbortError") return false; } }
  const a = document.createElement("a"), url = URL.createObjectURL(file); a.href = url; a.download = name; a.style.display = "none"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); return true;
}
async function exportData() {
  const rows = exportRows();
  if (!rows.length) return toast("Noch nichts zum Exportieren");
  if (await saveFile("shemflix-export-" + isoDay(Date.now()) + ".csv", csvText([EXPCOLS, ...rows]))) toast(rows.length + " Titel exportiert");
}
// Vorlage für eine eigene Tabelle: dieselben Spalten wie der Export, mit zwei Beispielzeilen
const exportTemplate = () => saveFile("shemflix-vorlage.csv", csvText([EXPCOLS, ["Inception", "2010", "Film", "Gesehen", "4,5", "2024-03-05", "Immer wieder gut", "", "", "Lieblingsfilme", ""], ["Dark", "2017", "Serie", "Merkliste", "", "", "", "", "", "", ""]]));
function impInfo() {
  return `<div class="card infobox">
  <p><b>Was passiert beim Import?</b> Shemflix liest deine Filme und Serien ein, sucht jeden Titel in der Filmdatenbank und zeigt dir eine Vorschau. Erst wenn du auf „Titel eintragen“ tippst, wird etwas gespeichert. Bewertungen landen bei deinen Bewertungen, gesehene Titel bei „Gesehen“, offene bei der Merkliste und benannte Listen werden zu deinen Listen.</p>
  <p><b>1. Aus Notizen</b><br>Für alles, was du dir selbst aufgeschrieben hast, z. B. in der Notizen-App von iPhone oder iPad. Notiz öffnen, lange tippen → „Alles auswählen“ → „Kopieren“, dann hier einfügen. Die Schreibweise ist egal: „Inception 9/10“, „Dune ★★★★½“, „Barbie – mega“. Überschriften wie „Lieblingsfilme“ werden zu Listen, „Will ich sehen“ kommt auf die Merkliste. Das Lesen übernimmt eine KI, dafür brauchst du ein Konto. Der Text wird nur zum Auslesen verwendet und nicht gespeichert.</p>
  <p><b>2. Aus Datei (andere Apps und Seiten)</b><br>Wenn du schon eine andere Film-App benutzt hast, kannst du dort deine Daten exportieren und die Datei hier hochladen. Beispiele:</p>
  <ul>
   <li><b>Letterboxd:</b> letterboxd.com → Settings → Data → „Export your data“. Die ZIP-Datei direkt hier auswählen.</li>
   <li><b>IMDb:</b> „Your Ratings“ oder „Watchlist“ öffnen → Export. Du bekommst eine CSV-Datei.</li>
   <li><b>Trakt, TV Time, Serializd und andere:</b> in den Einstellungen nach „Export“ oder „Daten herunterladen“ suchen.</li>
   <li><b>Eigene Tabelle:</b> z. B. aus Numbers oder Excel als CSV gespeichert, mit Spalten wie „Titel“, „Jahr“, „Bewertung“. Eine Vorlage findest du unter „Aus Datei“.</li>
   <li><b>Shemflix selbst:</b> Die Datei aus „Meine Daten exportieren“ kannst du hier wieder einlesen, z. B. in einem neuen Konto.</li>
  </ul>
  <p>Bewertungen werden automatisch umgerechnet, egal ob 5 Sterne, 10 Punkte oder 100 Prozent. Kennt Shemflix ein Format nicht, liest die KI die Datei (mit Konto).</p>
  <p><b>Gut zu wissen:</b> Du kannst mehrmals importieren, doppelte Titel entstehen nicht. Die Vorschau zeigt, welche Titel du schon hast und was sich bei ihnen ändern würde. Tippe einen Eintrag an, um ihn auszulassen. Einen Import kannst du danach eine Woche lang hier wieder rückgängig machen.</p>
  </div>`;
}
function dImport() {
  const it = IMP.items, ok = it?.filter(x => x.m).length || 0, sel = it?.filter(x => x.on && x.m).length || 0;
  const dups = it?.filter(x => x.m && x.dup) || [], dupCh = dups.filter(x => x.dup.length), u = !it && !IMP.busy ? impUndo() : null;
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:28px">Filme importieren</h2>
  ${!it ? `<button class="infob${IMP.info ? " a" : ""}" data-impinfo>${ic("info",18)} So funktioniert der Import</button>
  ${IMP.info ? impInfo() : ""}
  <div class="chips" style="padding-top:0">${[["notes","Aus Notizen"],["lb","Aus Datei (andere Apps & Seiten)"]].map(t => `<button class="chip${IMP.tab == t[0] ? " a" : ""}" data-imptab="${t[0]}">${t[1]}</button>`).join("")}</div>
  ${IMP.tab == "notes" ? `<p class="note" style="margin:0">Öffne deine Notizen-App, markiere alles (lange tippen → „Alles auswählen“), kopiere es und füge es hier ein. Egal wie du es geschrieben hast, z. B. „Inception 9/10“, „Dune ★★★★½“ oder Überschriften wie „Lieblingsfilme“ und „Will ich sehen“. Die KI erkennt Titel, Bewertungen und Listen.</p>
   <textarea class="field" id="impt" rows="9" placeholder="Hier deine Notizen einfügen …">${esc(IMP.text)}</textarea>
   <button class="btn" data-readnotes ${IMP.busy ? "disabled" : ""}>${ic("upload",18)} Notizen einlesen</button>` :
   `<p class="note" style="margin:0">Fast jede Film-Seite oder -App kann deine Daten als Datei herausgeben (meist unter Einstellungen → „Daten exportieren“ oder „Export“). Diese Datei wählst du hier aus, z. B. von Letterboxd, IMDb, Trakt, TV Time oder Serializd. Auch eigene Tabellen (CSV) gehen. Genaueres steht oben unter „So funktioniert der Import“.</p>
   <label class="btn" style="justify-content:center">${ic("upload",18)} Datei wählen (ZIP, CSV, JSON, TXT)<input type="file" id="lbfile" accept=".zip,.csv,.json,.txt,text/csv,application/json,text/plain,application/zip" multiple hidden></label>
   <p class="note" style="margin:0">Eigene Tabelle anlegen? <button class="lk" data-imptpl>Vorlage herunterladen</button></p>`}
  ${u ? `<div class="card impu"><div class="m"><b>Letzter Import</b><span class="note">${u.n} Titel, ${new Date(u.t).toLocaleString("de-DE", {day:"numeric", month:"long", hour:"2-digit", minute:"2-digit"})} Uhr</span></div><button class="chip" data-impundo>Rückgängig machen</button></div>` : ""}` : ""}
  ${IMP.busy ? `<p class="card">${esc(IMP.busy)}</p>` : ""}
  ${IMP.err ? `<p style="color:var(--acc);margin:0">${esc(IMP.err)}</p>` : ""}
  ${it && !IMP.busy ? `<p style="margin:0"><b>${ok} von ${it.length} Titeln gefunden.</b>${dups.length ? ` ${dups.length == 1 ? "Einen davon hast du schon" : dups.length + " davon hast du schon"}${dupCh.length ? "" : ", der Import ändert daran nichts"}.` : ""} <span class="note">Prüf kurz die Liste. Tippe einen Eintrag an, um ihn ab- oder wieder anzuwählen.</span></p>
   ${IMP.scale > 1 ? `<p class="note" style="margin:0">Bewertungen wurden von ${IMP.scale == 20 ? "100" : "10"} Punkten auf 5 Sterne umgerechnet.</p>` : ""}
   ${dupCh.length ? `<div><button class="chip" data-impdup aria-pressed="${!dupCh.some(x => x.on)}">${dupCh.some(x => x.on) ? "Vorhandene auslassen" : "Vorhandene mitnehmen"}</button></div>` : ""}
   <div class="list imp">${it.map((x, i) => x.m ? `<button class="li card${x.on ? "" : " off"}" data-impx="${i}" aria-pressed="${!!x.on}">${poster(x.m)}<div class="m"><b>${esc(x.m.t)}</b><span>${esc([x.m.y, kindName(x.m)].filter(Boolean).join(" · "))}${x.m.t.toLowerCase() != x.title.toLowerCase() ? ` · aus „${esc(x.title)}“` : ""}</span><span>${x.status == "watchlist" ? "Merkliste" : x.rating ? stars(x.rating) : x.status == "none" ? "Nur in Listen" : "Gesehen"}${x.lists?.length ? " · " + esc(x.lists.join(", ")) : ""}</span>${x.dup ? `<span class="dupn">Schon vorhanden: ${x.dup.length ? esc(x.dup.join(", ")) : "nichts Neues"}</span>` : ""}</div>${x.on ? ic("check",20) : ""}</button>` : `<div class="li card off"><div class="m"><b>${esc(x.title)}</b><span>Nicht gefunden</span></div></div>`).join("")}</div>
   <div class="btns" style="position:sticky;bottom:0;background:var(--bg);padding:8px 0"><button class="btn" data-impapply ${sel ? "" : "disabled"}>${sel} Titel eintragen</button><button class="btn g" data-impreset>Neu anfangen</button></div>` : ""}
  ${!ACC && !it ? `<p class="note">Tipp: Mit einem Konto sind deine Daten danach auf jedem Gerät da. <button class="chip" data-auth>Konto erstellen</button></p>` : ""}
  </div>`;
}

/* ---------- Jahresrückblick ---------- */
// Der Rückblick besteht aus Karten, die als Bild gezeichnet werden (1080 × 1350). Was man sieht, ist genau das, was man teilt.
// Gezählt wird nur, was als gesehen abgehakt ist (mit seinem Datum) und was bewertet wurde.
const MN = ["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"], MNL = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];
let YEAR = 0, YIMG = {key:"", cards:null, busy:false};
function yearStats(yr) {
  const a = new Date(yr, 0, 1).getTime(), b = new Date(yr + 1, 0, 1).getTime(), cur = yr == new Date().getFullYear();
  const ids = Object.keys(S.w).filter(id => S.w[id] >= a && S.w[id] < b && S.meta[id]);
  const films = ids.filter(id => S.meta[id].k != "tv"), series = ids.filter(id => S.meta[id].k == "tv");
  // Folgen: mit Zeitstempel nur die aus diesem Jahr, ältere Einträge ohne Zeitstempel zählen zum laufenden Jahr
  const epIds = Object.keys(S.ep || {}).filter(id => S.meta[id] && (S.ep[id].t ? S.ep[id].t >= a && S.ep[id].t < b : cur));
  const mins = films.reduce((x, id) => x + (S.meta[id].rn || 110), 0) + epIds.reduce((x, id) => x + S.ep[id].n * (S.meta[id].er || 45), 0);
  const gc = {}; for (const id of ids) for (const g of S.meta[id].g || []) gc[g] = (gc[g] || 0) + 1;
  const rated = ids.filter(id => S.r[id]), months = Array.from({length:12}, (_, m) => ids.filter(id => new Date(S.w[id]).getMonth() == m).length), mmax = Math.max(...months);
  return {yr, ids, films:films.length, series:series.length + epIds.filter(id => !series.includes(id)).length, hours:Math.round(mins / 60), any:!!(ids.length || epIds.length),
    nr:rated.length, avg:rated.length ? rated.reduce((x, id) => x + S.r[id], 0) / rated.length : 0,
    gs:Object.entries(gc).filter(e => GN[e[0]]).sort((x, y) => y[1] - x[1]).slice(0, 5).map(e => [GN[e[0]], e[1]]),
    top:rated.slice().sort((x, y) => S.r[y] - S.r[x] || S.w[y] - S.w[x]).slice(0, 10), months, best:mmax > 0 ? months.indexOf(mmax) : -1};
}
// Welche Karten es gibt, mit dem Text, den Screenreader statt des Bildes vorlesen
function yearCards(st) {
  const c = [{k:"zahlen", t:"Mein Jahr in Zahlen", alt:`${st.films} ${st.films == 1 ? "Film" : "Filme"}, ${st.series} ${st.series == 1 ? "Serie" : "Serien"}, etwa ${st.hours} ${st.hours == 1 ? "Stunde" : "Stunden"}${st.nr ? `. Im Schnitt ${fmtV(st.avg)} Sterne bei ${st.nr} ${st.nr == 1 ? "Bewertung" : "Bewertungen"}` : ""}.`}];
  if (st.gs.length) c.push({k:"genres", t:"Meine Lieblingsgenres", alt:st.gs.map(g => `${g[0]}: ${g[1]} Titel`).join(", ") + "."});
  if (st.top.length) c.push({k:"highlights", t:"Meine Highlights", alt:st.top.slice(0, 5).map((id, n) => `${n + 1}. ${S.meta[id].t}, ${fmtS(S.r[id])} Sterne`).join(". ") + "."});
  if (st.ids.length) c.push({k:"monate", t:"Mein Jahr nach Monaten", alt:(st.best > -1 ? `Stärkster Monat: ${MNL[st.best]} mit ${st.months[st.best]} Titeln. ` : "") + st.months.map((n, m) => `${MN[m]} ${n}`).join(", ") + "."});
  return c;
}
const YC = {bg:"#1a1612", card:"#2a231d", ink:"#ede5d8", mute:"#a6988a", sand:"#d3bf9f", gold:"#d8b47c", olive:"#b2b78f"};
const ycFit = (x, text, max) => { text = String(text); if (x.measureText(text).width <= max) return text; while (text.length > 1 && x.measureText(text + "…").width > max) text = text.slice(0, -1); return text.trimEnd() + "…"; };
const ycRound = (x, l, t, w, h, r) => { r = Math.min(r, w / 2, h / 2); x.beginPath(); x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r); x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath(); };
const ycImg = src => new Promise(ok => { const i = new Image(); i.crossOrigin = "anonymous"; const t = setTimeout(() => ok(null), 2500); i.onload = () => { clearTimeout(t); ok(i); }; i.onerror = () => { clearTimeout(t); ok(null); }; i.src = src; });
async function drawYearCard(st, card) {
  const W = 1080, H = 1350, cv = document.createElement("canvas"); cv.width = W; cv.height = H; const x = cv.getContext("2d");
  const head = "Archivo, system-ui, sans-serif", body = '"Instrument Sans", system-ui, sans-serif';
  x.fillStyle = YC.bg; x.fillRect(0, 0, W, H);
  let g = x.createRadialGradient(900, 140, 0, 900, 140, 700); g.addColorStop(0, "rgba(216,180,124,.30)"); g.addColorStop(1, "rgba(216,180,124,0)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
  g = x.createRadialGradient(100, 1300, 0, 100, 1300, 620); g.addColorStop(0, "rgba(178,183,143,.16)"); g.addColorStop(1, "rgba(178,183,143,0)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.textBaseline = "alphabetic"; x.textAlign = "left";
  x.fillStyle = YC.mute; x.font = `600 34px ${body}`; x.fillText(`Rückblick ${st.yr}`, 80, 130);
  let fs = 78; x.font = `900 ${fs}px ${head}`; while (fs > 52 && x.measureText(card.t).width > W - 160) { fs -= 2; x.font = `900 ${fs}px ${head}`; }   // lange Überschriften etwas kleiner
  x.fillStyle = YC.ink; x.fillText(ycFit(x, card.t, W - 160), 80, 225);
  // Fuß: Schriftzug mit Punkt
  x.font = `900 46px ${head}`; x.fillStyle = YC.ink; x.fillText("shemflix", 80, 1272); const lw = x.measureText("shemflix").width; x.fillStyle = YC.gold; x.beginPath(); x.arc(80 + lw + 12, 1264, 7, 0, 7); x.fill();
  if (card.k == "zahlen") {
    [[st.films, st.films == 1 ? "Film" : "Filme"], [st.series, st.series == 1 ? "Serie" : "Serien"], [st.hours, st.hours == 1 ? "Stunde" : "Stunden"]].forEach(([n, lab], k) => {
      const y = 480 + k * 235; x.fillStyle = k == 2 ? YC.gold : YC.sand; x.font = `900 190px ${head}`; x.fillText(String(n), 80, y);
      const nw = x.measureText(String(n)).width; x.fillStyle = YC.ink; x.font = `600 54px ${body}`; x.fillText(lab, 80 + nw + 28, y - 8);
    });
    if (st.nr) { x.fillStyle = YC.mute; x.font = `500 40px ${body}`; x.fillText(ycFit(x, `Im Schnitt ${fmtV(st.avg)} Sterne bei ${st.nr} ${st.nr == 1 ? "Bewertung" : "Bewertungen"}`, W - 160), 80, 1090); }
  } else if (card.k == "genres") {
    const max = st.gs[0][1];
    st.gs.forEach(([name, n], k) => {
      const y = 370 + k * 165; x.fillStyle = YC.ink; x.font = `700 52px ${body}`; x.fillText(ycFit(x, name, 720), 80, y);
      x.textAlign = "right"; x.fillStyle = YC.sand; x.font = `900 52px ${head}`; x.fillText(String(n), W - 80, y); x.textAlign = "left";
      x.fillStyle = YC.card; ycRound(x, 80, y + 26, W - 160, 26, 13); x.fill();
      x.fillStyle = k ? YC.sand : YC.gold; ycRound(x, 80, y + 26, Math.max(26, (W - 160) * n / max), 26, 13); x.fill();
    });
  } else if (card.k == "highlights") {
    const top = st.top.slice(0, 5), imgs = await Promise.all(top.map(id => S.meta[id].p ? ycImg(IMG + "w185" + S.meta[id].p) : null));
    top.forEach((id, k) => {
      const y = 300 + k * 178, m = S.meta[id], im = imgs[k];
      x.fillStyle = YC.card; ycRound(x, 80, y, W - 160, 158, 28); x.fill();
      x.fillStyle = k ? YC.mute : YC.gold; x.font = `900 64px ${head}`; x.fillText(String(k + 1), 112, y + 102);
      let tx = 190;
      if (im) { x.save(); ycRound(x, 190, y + 14, 87, 130, 12); x.clip(); x.drawImage(im, 190, y + 14, 87, 130); x.restore(); tx = 305; }
      x.fillStyle = YC.ink; x.font = `700 44px ${body}`; x.fillText(ycFit(x, m.t, W - 110 - tx), tx, y + 72);
      x.fillStyle = YC.gold; x.font = `600 38px ${body}`; x.fillText(`★ ${fmtS(S.r[id])}`, tx, y + 124);
      const sw = x.measureText(`★ ${fmtS(S.r[id])}`).width; x.fillStyle = YC.mute; x.fillText(ycFit(x, [m.y, m.k == "tv" ? "Serie" : "Film"].filter(Boolean).join(" · "), W - 130 - tx - sw), tx + sw + 24, y + 124);
    });
  } else {
    const max = Math.max(1, ...st.months), bw = (W - 160 - 11 * 14) / 12, base = 1040, top = 420;
    if (st.best > -1) { x.fillStyle = YC.mute; x.font = `500 40px ${body}`; x.fillText(`Stärkster Monat: ${MNL[st.best]} mit ${st.months[st.best]} ${st.months[st.best] == 1 ? "Titel" : "Titeln"}`, 80, 320); }
    st.months.forEach((n, m) => {
      const l = 80 + m * (bw + 14), h = Math.max(8, (base - top) * n / max);
      x.fillStyle = m == st.best ? YC.gold : n ? YC.sand : YC.card; ycRound(x, l, base - h, bw, h, 12); x.fill();
      x.textAlign = "center"; x.fillStyle = YC.mute; x.font = `600 28px ${body}`; x.fillText(MN[m], l + bw / 2, base + 48);
      if (n) { x.fillStyle = YC.ink; x.font = `700 30px ${body}`; x.fillText(String(n), l + bw / 2, base - h - 16); }
      x.textAlign = "left";
    });
  }
  const blob = await new Promise(ok => cv.toBlob(ok, "image/png"));
  return blob ? {...card, blob, url:URL.createObjectURL(blob)} : null;
}
async function makeYear(st, key) {
  YIMG = {key, cards:null, busy:true};
  try {
    await Promise.all([document.fonts.load("900 78px Archivo"), document.fonts.load('600 40px "Instrument Sans"')]).catch(() => {});
    const cards = []; for (const c of yearCards(st)) { const r = await drawYearCard(st, c); if (r) cards.push(r); }
    if (YIMG.key != key) return cards.forEach(c => URL.revokeObjectURL(c.url));
    YIMG = {key, cards, busy:false};
  } catch (e) { if (YIMG.key == key) YIMG = {key, cards:[], busy:false}; }
  if (sheetFn == dYear) refreshSheet();
}
async function shareYear(i) {
  const c = YIMG.cards?.[i]; if (!c) return;
  const yr = YEAR || new Date().getFullYear(), file = new File([c.blob], `shemflix-${yr}-${c.k}.png`, {type:"image/png"});
  if (navigator.canShare?.({files:[file]})) { try { await navigator.share({files:[file], title:`${c.t} ${yr}`}); return; } catch (e) { if (e.name == "AbortError") return; } }
  const a = document.createElement("a"); a.href = c.url; a.download = file.name; a.style.display = "none"; document.body.appendChild(a); a.click(); a.remove(); toast("Bild gespeichert");
}
function dYear() {
  const now = new Date().getFullYear(), yr = YEAR || now, st = yearStats(yr), prev = yearStats(now - 1).any;
  const cards = st.any ? yearCards(st) : [], key = JSON.stringify([yr, st.films, st.series, st.hours, st.nr, st.avg, st.gs, st.top.slice(0, 5).map(id => [id, S.r[id], S.meta[id].t]), st.months]);
  if (st.any && YIMG.key != key) { (YIMG.cards || []).forEach(c => URL.revokeObjectURL(c.url)); makeYear(st, key); }
  const done = YIMG.key == key && !YIMG.busy ? YIMG.cards : null;
  return `<div class="db" style="padding-top:22px"><button class="x" data-close aria-label="Schließen" style="background:var(--card2);color:var(--ink)">${ic("x",20)}</button>
  <h2 style="font-size:32px">Dein Jahr ${yr}</h2>
  ${prev ? `<div class="chips" style="padding:0" role="group" aria-label="Jahr">${[now, now - 1].map(y => `<button class="chip${y == yr ? " a" : ""}" data-yyear="${y}" aria-pressed="${y == yr}">${y}</button>`).join("")}</div>` : ""}
  ${st.any ? `<p class="note" style="margin:0">Jede Karte kannst du als Bild teilen oder sichern.</p>
  <div class="ycards">${cards.map((c, i) => `<figure class="ycard">${done?.[i] ? `<img src="${done[i].url}" alt="${esc(c.t + " " + yr + ": " + c.alt)}" width="1080" height="1350">` : done ? `<div class="ycph"><p><b>${esc(c.t)}</b><br>${esc(c.alt)}</p></div>` : `<div class="ycph skelb" role="img" aria-label="${esc(c.t)} wird gezeichnet"></div>`}<figcaption><button class="chip" data-yshare="${i}"${done?.[i] ? "" : " disabled"}>${ic("send",14)} Teilen<span class="sr">: ${esc(c.t)}</span></button></figcaption></figure>`).join("")}</div>
  ${st.top.length ? `<div><h3>Deine Highlights</h3>${rowWrap("highlights", "Deine Highlights", st.top.map(id => tile(S.meta[id], stars(S.r[id]))).join(""))}</div>` : ""}
  <p class="note">Stunden sind geschätzt: Filmlänge laut TMDB, bei Serien die gesehenen Folgen.</p>` : `<p class="empty">${yr == now ? "Hake Filme und Serien als gesehen ab, dann entsteht hier dein Rückblick." : "Für dieses Jahr ist nichts als gesehen eingetragen."}</p>`}
  </div>`;
}

/* ---------- KI-Tipps ---------- */
// ready: Der Server hat schon geantwortet, ob es gespeicherte Tipps gibt. at: wann zuletzt nachgesehen wurde.
function aiNew() { return {busy:false, data:null, err:"", ready:false, at:0}; }
let AIR = aiNew();
async function aiAsk(body) {
  const r = await fetch("/api/ai", {method:"POST", headers:{"Content-Type":"application/json", Authorization:"Bearer " + ACC.token}, body:JSON.stringify(body)}).catch(() => { throw Object.assign(new Error("Keine Verbindung"), {net:true}); });
  const j = await r.json().catch(() => ({error:"Die KI ist gerade nicht erreichbar. Bitte später nochmal."}));
  if (!r.ok) throw new Error(j.error || "Fehler");
  return j;
}
function aiTake(A, j) {
  if (!j?.items?.length || j.t <= (A.data?.t || 0)) return false;   // nichts Neueres (auch wenn eine ältere Antwort später eintrifft)
  A.data = j; A.err = ""; j.items.forEach(x => { DETmeta(x.m); if (!REC[x.m.id] || REC[x.m.id].ai) REC[x.m.id] = {why:x.why, ai:1}; });
  return true;
}
// Ein Abruf dauert 20 bis 40 Sekunden. Wer die App dabei schließt, verliert nichts: Der Server rechnet zu Ende und speichert die Tipps.
// Das Gerät merkt sich den laufenden Abruf, damit beim Öffnen nicht die alten Tipps stehen bleiben, sondern auf die neuen gewartet wird.
const AIWMAX = 90000;
const aiWaiting = () => { try { const w = JSON.parse(localStorage.getItem("shemflix_aiw") || "null"); return w && w.u == ACC?.name && Date.now() - w.at < AIWMAX ? w : null; } catch (e) { return null; } };
const aiMark = w => { try { w ? localStorage.setItem("shemflix_aiw", JSON.stringify(w)) : localStorage.removeItem("shemflix_aiw"); } catch (e) {} };
async function aiWait(A) {
  A.busy = true; render();
  for (let w; A == AIR && (w = aiWaiting());) {
    await new Promise(r => setTimeout(r, 5000));
    if (A != AIR) return;
    const j = await aiAsk({cachedOnly:true}).catch(() => null);
    if (A != AIR) return;
    if (j && (j.t || 0) != w.was) { aiTake(A, j); break; }
  }
  if (A != AIR) return;
  if (aiWaiting()) aiMark(null); else { aiMark(null); A.err = "Die neuen Tipps sind nicht angekommen. Bitte nochmal versuchen."; }
  A.busy = false; A.ready = true; A.at = Date.now(); render();
}
// Nachsehen, was gespeichert ist: beim Start und wenn die App wieder nach vorn kommt (vielleicht wurden auf einem anderen Gerät neue geholt). Kostet kein Guthaben.
async function aiCheck() {
  const A = AIR;
  if (!ACC || A.busy || A.asking || (A.ready && Date.now() - A.at < 60000)) return;
  A.asking = true;
  try {
    const j = await aiAsk({cachedOnly:true}), w = aiWaiting();
    if (A != AIR) return;
    const neu = aiTake(A, j), first = !A.ready; A.ready = true; A.at = Date.now();
    if (A.busy) return;   // inzwischen hat jemand „Neue Tipps“ angetippt, das zeichnet selbst
    if (w && (j.t || 0) == w.was) { A.asking = false; return aiWait(A); }
    if (w) aiMark(null);
    if (neu || first) renderSoon();
  } catch (e) { if (A == AIR && !A.ready) { A.ready = true; renderSoon(); } }
  finally { A.asking = false; }
}
async function loadAI(fresh) {
  const A = AIR; if (!ACC || A.busy) return;
  A.busy = true; A.err = ""; aiMark({u:ACC.name, at:Date.now(), was:A.data?.t || 0}); render();
  try { aiTake(A, await aiAsk({fresh})); aiMark(null); }
  catch (e) { if (e.net && navigator.onLine !== false) return aiWait(A); aiMark(null); A.err = e.message; }   // Verbindung mittendrin weg (App im Hintergrund): Der Server arbeitet weiter
  A.busy = false; A.ready = true; A.at = Date.now(); if (A == AIR) render();
}
function aiSection() {
  if (!ACC) return "";
  const d = AIR.data, vis = (d?.items || []).filter(x => !recSkip(x.m.id));
  const err = AIR.err ? `<p class="errt" role="alert" style="margin:0 0 10px">${ic("info",18)} ${esc(AIR.err)}</p>` : "";
  return `<div class="sec"><h2>Tipps für dich</h2>${d?.items?.length && !AIR.busy ? `<button class="chip" data-ai="fresh">Neue Tipps</button>` : ""}</div>` +
   (AIR.busy ? `<div class="card"><b>Die KI schaut sich deinen Geschmack an …</b><p class="note" style="margin:4px 0 0">Das dauert etwa 20 bis 40 Sekunden.</p></div>${skel(4)}`
   : !AIR.ready && !d ? skel(4)
   : d?.items?.length ? `${err}${!vis.length ? `<p class="empty">Diese Tipps hast du alle schon gesehen oder ausgeblendet. Mit „Neue Tipps“ holst du die nächsten.</p>` : `${d.intro ? `<p class="aiintro">${esc(d.intro)}</p>` : ""}${rowWrap("ki", "Tipps für dich", vis.map(x => `<button class="tile wide" data-open="${esc(x.m.id)}">${poster(x.m, "", "(min-width:760px) 230px, 200px")}<div class="t">${esc(x.m.t)}</div><div class="why">${esc(x.why)}</div></button>`).join(""))}`}`
   : `<div class="card" style="display:grid;gap:10px"><span class="note">Eine KI schaut sich an, was du gesehen und bewertet hast, und schlägt dir passende Filme und Serien mit persönlicher Begründung vor.${Object.keys(S.r).length < 3 ? " Tipp: Bewerte vorher ein paar Titel." : ""}</span>${err}<div><button class="btn" data-ai="go">Tipps holen</button></div></div>`);
}

/* ---------- Leiste links (PC, Mac, iPad quer) ----------
   Die fünf Reiter sind dieselben wie am Handy (dort unten) und stehen in derselben Leiste; ab 1024 px rückt sie nach links.
   Dazu kommen dort das Logo, „Filme“ und „Serien“ sowie die angepinnten Chats. */
let SIDEHTML = "", CHATOPEN = null;
function sideSync() {
  const nav = document.querySelector("nav.tabs"), has = !!$("sbx"); if (!nav || has == wide()) return;
  if (has) { nav.querySelector(".sbl")?.remove(); $("sbx").remove(); SIDEHTML = ""; return; }   // am Handy und iPad hoch bleibt die Reiterleiste, wie sie war
  nav.insertAdjacentHTML("afterbegin", `<a class="sbl" href="/" data-tab="start" aria-label="Shemflix, zur Startseite"><span>shemflix</span><b>s</b><i></i></a>`);
  nav.insertAdjacentHTML("beforeend", `<aside class="sbx" id="sbx" aria-label="Entdecken und angepinnte Chats"></aside>`);
}
function sideHtml() {
  if (!wide()) return "";
  const lk = (k, n, i) => `<a href="${TABPATH[k]}" data-tab="${k}"${tab == k ? ' class="a" aria-current="page"' : ""}>${ic(i)}<span>${n}</span></a>`;
  const pins = !ACC ? [] : Object.keys(S.pin || {}).sort((a, b) => pinT(a) - pinT(b)).map(k => {
    const on = c => c && sheetFn == dChat && CHATOPEN == c.id ? " a" : "";
    if (k[0] == "f") { const f = k.slice(2), dm = dmOf(f); return FRIENDS?.includes(f) ? `<button class="sbp${on(dm)}" data-dm="${esc(f)}">${av(f, 32)}<span class="m"><b>${esc(f)}</b><span>${dm?.last ? esc(dmTxt(dm.last)) : "Tippen zum Schreiben"}</span></span></button>` : ""; }
    const c = (CHATL || []).find(c => !c.dm && c.id == k.slice(2)); return c ? `<button class="sbp${on(c)}" data-chat="${esc(c.id)}">${chatAv(c, 32)}<span class="m"><b>${esc(chatName(c))}</b><span>${esc(lastTxt(c.last))}</span></span></button>` : "";
  }).filter(Boolean);
  return `<p class="sbh">Entdecken</p>${lk("movies", "Filme", "clap")}${lk("series", "Serien", "tv")}` + (pins.length ? `<p class="sbh">Angepinnt</p>${pins.join("")}` : "");
}
/* Fenster auf großen Bildschirmen:
   „pg“ = Titel und Personen füllen die Fläche neben der Leiste wie eine eigene Seite (ab 760 px, darunter bleibt das Fenster von unten).
   „md“ = Chat (Reiter Freunde) und Abstimmungsrunde (Reiter Abstimmen) liegen rechts neben ihrer Liste, die Liste bleibt bedienbar (ab 1024 px).
   Alles andere bleibt ein Fenster in der Mitte. */
const sheetKind = () => !sheetFn ? "" : wide() && (sheetFn == dChat && tab == "friends" || sheetFn == dRoom && tab == "vote") ? "md" : tabl() && (isTitle(sheetId) || sheetFn == dPerson) ? "pg" : "";
function shellSync() {
  const k = sheetKind(), sh = $("sheet"), side = !!k && wide();
  sh.classList.toggle("pg", k == "pg"); sh.classList.toggle("md", k == "md");
  $("app").inert = !!sheetFn && k != "md";
  document.querySelector("nav.tabs").inert = !!sheetFn && !side;   // die Leiste links bleibt neben Seiten-Fenstern bedienbar
  $("pane").setAttribute("aria-modal", side ? "false" : "true");
}
// Seiten mit Liste links und Inhalt rechts (Freunde, Abstimmen): Die Spalten scrollen einzeln, die Seite selbst steht still.
const twoPane = () => wide() && !!ACC && (tab == "friends" || tab == "vote");

/* ---------- Rendern ---------- */
const TABS = [["start","Start","home"],["search","Suche","search"],["lists","Bibliothek","list"],["friends","Freunde","chat"],["vote","Abstimmen","vote"]];
const PAGES = {start:pStart, search:pSearch, lists:pLists, friends:pFriends, vote:pVote, movies:pMovies, series:pSeries, all:pAll};
const TITLES = {start:["Shemflix - Filme und Serien gemeinsam entdecken", "Finde passende Filme und Serien nach Stimmung, verfügbarer Zeit und persönlichem Geschmack."], search:["Suche - Shemflix", "Suche nach Filmen, Serien, Personen und Genres."], lists:["Bibliothek - Shemflix"], friends:["Freunde - Shemflix"], vote:["Gemeinsam abstimmen - Shemflix", "Runde erstellen, Link teilen, verdeckt abstimmen: So findet ihr ohne Diskussion den Film für heute Abend."], movies:["Filme entdecken - Shemflix", "Beliebte, top bewertete und kommende Filme."], series:["Serien entdecken - Shemflix", "Beliebte, top bewertete und laufende Serien."]};
// Seitentitel, Beschreibung und Canonical-Adresse passend zur Ansicht
function setMeta(t, desc) {
  document.title = t;
  if (desc) document.querySelector('meta[name=description]')?.setAttribute("content", desc);
  document.querySelector('link[rel=canonical]')?.setAttribute("href", "https://shemflix.vercel.app" + location.pathname);
}
// Pfeile an den Filmreihen (nur mit Maus): nur zeigen, wo es in diese Richtung noch weitergeht
const MOUSE = matchMedia("(hover:hover) and (pointer:fine)");
const arrow1 = r => { const w = r.parentNode; if (!w?.classList.contains("rw")) return; w.classList.toggle("cl", r.scrollLeft > 4); w.classList.toggle("cr", r.scrollLeft < r.scrollWidth - r.clientWidth - 4); };
const arrows = el => { if (MOUSE.matches) el.querySelectorAll(".rw>.row").forEach(arrow1); };
document.addEventListener("scroll", e => { if (MOUSE.matches && e.target.classList?.contains("row")) arrow1(e.target); }, {capture:true, passive:true});
addEventListener("resize", () => arrows(document));
// Neu zeichnen, aber schon geladene Bilder wiederverwenden. Sonst würden Profilbilder und Poster bei jedem Wechsel kurz neu laden (Flackern).
let DONOR = null;   // Nachbarseite beim Wischen: Ihre fertig geladenen Bilder übernimmt die Seite, damit beim Umschalten nichts flackert
let AFTER = null;   // läuft nach jedem Zeichnen der Seite (hält die Nachbarseite beim Wischen aktuell)
function paint(el, html, fresh) {
  const imgs = [...el.querySelectorAll("img")].filter(i => i.complete && i.naturalWidth), had = new Set(imgs);
  const fr = el.querySelector("iframe");
  if (fr ? !keepFrame(el, html, fr) : fresh) el.innerHTML = html;
  else if (!fr) { const t = document.createElement("template"); t.innerHTML = html; morph(el, t.content); }
  const old = new Map();
  for (const i of [...imgs.filter(i => !i.isConnected), ...(DONOR && el.id == "app" ? [...DONOR.querySelectorAll("img")].filter(i => i.complete && i.naturalWidth) : [])]) { const k = i.outerHTML; (old.get(k) || old.set(k, []).get(k)).push(i); }
  if (old.size) for (const i of el.querySelectorAll("img")) { if (had.has(i)) continue; const o = old.get(i.outerHTML)?.pop(); if (o) i.replaceWith(o); }
  arrows(el);
}
/* Nur ändern, was sich geändert hat: Der neue Aufbau (b) wird mit dem stehenden (a) verglichen, gleiche Teile bleiben unberührt.
   Bilder, Scrollposition von Reihen und der Fokus bleiben dadurch von selbst erhalten, und das Zeichnen kostet nur noch einen Bruchteil.
   Eingabefelder: Wer gerade tippt, behält sein Feld. Alle anderen Felder zeigen wieder, was im Aufbau steht. */
const FIELD = /^(INPUT|TEXTAREA|SELECT)$/, WHOLE = /^(IMG|IFRAME|svg)$/;
const fieldsIn = n => FIELD.test(n.nodeName) || !!n.querySelector?.("input,textarea,select");
const keyOf = n => n.nodeType != 1 ? "" : n.id || n.getAttribute("aria-labelledby") || n.getAttribute("href") || n.dataset?.open || n.dataset?.chat || n.dataset?.dm || "";
const alike = (a, b) => a.nodeName == b.nodeName && keyOf(a) == keyOf(b);
const clean = (a, b) => !FIELD.test(a.nodeName) || a == document.activeElement || (a.value == b.value && a.checked == b.checked);
function attrs(a, b) {
  for (const x of [...a.attributes]) if (!b.hasAttribute(x.name)) a.removeAttribute(x.name);
  for (const x of b.attributes) if (a.getAttribute(x.name) !== x.value) a.setAttribute(x.name, x.value);
}
function morph(a, b) {
  let cur = a.firstChild;
  const news = [...b.childNodes];
  for (let i = 0; i < news.length; i++) {
    const n = news[i];
    if (cur && cur.isEqualNode(n) && !fieldsIn(n)) { cur = cur.nextSibling; continue; }
    if (cur && !alike(cur, n)) {
      // Fiel davor etwas weg? Dann steht das Gesuchte weiter hinten.
      let x = cur.nextSibling, k = 0; while (x && k++ < 40 && !(keyOf(n) ? alike(x, n) : x.isEqualNode(n))) x = x.nextSibling;
      if (x && k <= 40) { while (cur != x) { const y = cur.nextSibling; cur.remove(); cur = y; } i--; continue; }
      // Kam etwas dazu? Dann wird der stehende Teil später noch gebraucht.
      const ck = keyOf(cur);
      if (news.slice(i + 1, i + 41).some(m => ck ? alike(cur, m) : cur.isEqualNode(m))) { a.insertBefore(n, cur); continue; }
    }
    if (!cur) { a.appendChild(n); continue; }
    const next = cur.nextSibling;
    if (cur.nodeType == 3 && n.nodeType == 3) cur.data = n.data;
    else if (!alike(cur, n) || cur.nodeType != 1 || WHOLE.test(cur.nodeName)) { if (!cur.isEqualNode(n)) cur.replaceWith(n); }
    else if (FIELD.test(cur.nodeName)) {
      if (cur.isEqualNode(n) ? !clean(cur, n) : cur != document.activeElement || cur.nodeName == "SELECT" || cur.type != n.type || !cur.id) cur.replaceWith(n);
      else attrs(cur, n);
    }
    else { attrs(cur, n); morph(cur, n); }
    cur = next;
  }
  while (cur) { const y = cur.nextSibling; cur.remove(); cur = y; }
}
// Ein laufender Trailer beginnt von vorn, sobald er aus der Seite genommen wird, auch nur für einen Augenblick. Wird das Fenster neu gezeichnet
// (zum Beispiel, weil man während des Trailers Sterne vergibt), bleibt er deshalb samt seinen Eltern stehen und nur alles drumherum wird ersetzt.
// Passt der neue Aufbau nicht zum alten, meldet die Funktion false und es wird wie gewohnt alles neu gezeichnet.
function keepFrame(el, html, fr) {
  const t = document.createElement("template"); t.innerHTML = html;
  const nf = [...t.content.querySelectorAll("iframe")].find(x => x.getAttribute("src") == fr.getAttribute("src")); if (!nf) return false;
  const co = [], cn = [];
  for (let x = fr; x && x != el; x = x.parentNode) co.push(x);
  for (let x = nf; x.parentNode; x = x.parentNode) cn.push(x);
  if (co.length != cn.length || co.some((x, i) => x.tagName != cn[i].tagName)) return false;
  co.forEach((o, i) => {
    const n = cn[i], po = o.parentNode, pn = n.parentNode;
    while (o.previousSibling) o.previousSibling.remove();
    while (o.nextSibling) o.nextSibling.remove();
    while (pn.firstChild != n) po.insertBefore(pn.firstChild, o);
    while (n.nextSibling) po.appendChild(n.nextSibling);
    if (i) { for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name); for (const a of n.attributes) if (o.getAttribute(a.name) != a.value) o.setAttribute(a.name, a.value); }
  });
  return true;
}
// Zeichnet die Seite. Zwei Fälle laufen gebündelt einen Moment später:
// - beim Start, damit die mitgelieferten Startdaten schon in der ersten Darstellung stecken (statt dreimal hintereinander zu zeichnen),
// - solange ein Fenster offen ist: Dann zählt das Fenster, die Seite dahinter folgt gleich danach (Tippen reagiert schneller).
let renderT = null, STARTING = true, soonT = null;
// Für nachkommende Daten: Was fast gleichzeitig eintrifft, wird zusammen gezeichnet. Während eines Wischens zwischen den Reitern wartet das Zeichnen kurz, damit nichts hakt.
function renderSoon() { if (soonT == null) soonT = setTimeout(() => { soonT = null; if (AFTER) return renderSoon(); render(); }, AFTER ? 120 : 40); }
function render() {
  if (STARTING || sheetFn) { if (renderT == null) renderT = setTimeout(renderPage, STARTING ? 0 : 60); return; }
  renderPage();
}
let PAGEKEY = "", TABHTML = "";
function renderPage() {
  clearTimeout(renderT); renderT = null; clearTimeout(soonT); soonT = null; STARTING = false;
  const y = scrollY, f = document.activeElement?.id == "q", keep = tab == "search" ? $("q") : null;
  const aid = tab == "vote" ? "nrn" : "afn", fa = document.activeElement?.id == aid, keepA = tab == "friends" || tab == "vote" ? $(aid) : null;   // angefangener Benutzername bleibt stehen, wenn Daten nachkommen
  // Wird dieselbe Seite neu gezeichnet (z. B. weil Daten nachkommen), bleiben zur Seite gescrollte Reihen, wo sie waren.
  const key = tab + "|" + (tab == "all" ? LISTK : ""), rows = key == PAGEKEY ? [...$("app").querySelectorAll(".row,.chips")].map(r => r.scrollLeft) : null;
  PAGEKEY = key;
  const fsel = rows && $("app").contains(document.activeElement) ? selOf(document.activeElement) : null;   // Tastatur-Fokus merken
  $("app").classList.toggle("two", twoPane());
  SUBSIGN = tab == "start" || tab == "movies" || tab == "series";
  let page; try { page = PAGES[tab](); } finally { SUBSIGN = false; }
  paint($("app"), page + foot(), !rows);
  if (fsel && !sheetFn && !$("app").contains(document.activeElement)) { try { $("app").querySelector(fsel)?.focus({preventScroll:true}); } catch (e) {} }
  if (rows?.some(Boolean)) { const now = $("app").querySelectorAll(".row,.chips"); if (now.length == rows.length) now.forEach((r, i) => { if (rows[i]) r.scrollLeft = rows[i]; }); }
  if (keep && $("q") && $("q") != keep) { $("q").replaceWith(keep); if (f) keep.focus({preventScroll:true}); }
  if (keepA && $(aid) && $(aid) != keepA) { $(aid).replaceWith(keepA); if (fa) keepA.focus({preventScroll:true}); }
  const bt = wide() && (tab == "movies" || tab == "series") ? "" : baseTab();   // links haben Filme und Serien einen eigenen Eintrag
  const th = TABS.map(t => `<a href="${TABPATH[t[0]]}" data-tab="${t[0]}"${t[0] == bt ? ' class="a" aria-current="page"' : ""}>${ic(t[2])}<span>${t[1]}</span>${t[0] == "friends" && (REQ.incoming?.length || 0) + GINV.length ? `<i class="badge" aria-label="${(REQ.incoming?.length || 0) + GINV.length} offene Anfragen und Einladungen">${(REQ.incoming?.length || 0) + GINV.length}</i>` : ""}${t[0] == "lists" && ACC && SLINV.length ? `<i class="badge" aria-label="${SLINV.length} ${SLINV.length == 1 ? "Einladung" : "Einladungen"} zu gemeinsamen Listen">${SLINV.length}</i>` : ""}${t[0] == "vote" && ROOMS?.some(r => r.todo) ? `<i class="badge" aria-label="${ROOMS.filter(r => r.todo).length} Runden warten auf dich">${ROOMS.filter(r => r.todo).length}</i>` : ""}</a>`).join("");
  if (th != TABHTML) $("tabs").innerHTML = TABHTML = th;
  sideSync(); const sx = sideHtml(); if (sx != SIDEHTML && $("sbx")) paint($("sbx"), SIDEHTML = sx);
  if (f && $("q") && document.activeElement != $("q")) { const e = $("q"); e.focus({preventScroll:true}); e.setSelectionRange(e.value.length, e.value.length); }
  if (!sheetFn) { const T = tab == "all" ? [((LD[LISTK] || MINE[LISTK])?.t || "Liste") + " - Shemflix", LD[LISTK]?.sub] : TITLES[tab] || TITLES.start; setMeta(T[0], T[1]); }
  if (scrollY != y) scrollTo(0, y);
  prWatch(); stWatch();
  if (AFTER && !DONOR) AFTER();
}
const refreshSheet = () => { if (sheetFn == dChat && CHAT && $("chatbody")) { if (!!$("chside") != (MQX.matches && !CHAT.dm && sheetKind() == "md")) { $("pane").innerHTML = dChat(); return; } paint($("chatbody"), chatBody(CHAT)); if ($("chside")) paint($("chside"), ginfoBody()); const h = $("chhead"), n = chatHead(CHAT); if (h && h.dataset.v != n) { const fo = h.contains(document.activeElement) ? selOf(document.activeElement) : null; h.innerHTML = n; h.dataset.v = n; if (fo) h.querySelector(fo)?.focus({preventScroll:true}); } return; } if (sheetFn) { const p = $("pane"), t = p.scrollTop, a = document.activeElement, sel = p.contains(a) ? selOf(a) : null, ty = sel && /^(TEXTAREA|INPUT)$/.test(a.tagName) && typeof a.selectionStart == "number" ? [a.value, a.selectionStart, a.selectionEnd] : null; paint(p, sheetFn()); p.scrollTop = t; const h = p.querySelector("h1,h2")?.textContent.trim(); if (h) p.setAttribute("aria-label", h);
  // Wer gerade tippt, behält Text und Schreibmarke, auch wenn währenddessen Daten nachkommen und das Fenster neu gezeichnet wird.
  if (sel && !p.contains(document.activeElement)) { const n = p.querySelector(sel); n?.focus({preventScroll:true}); if (n && ty) try { if (n.value != ty[0]) n.value = ty[0]; n.setSelectionRange(ty[1], ty[2]); } catch {} } } };
// Fenster öffnen: eigener Eintrag im Browser-Verlauf (Zurück schließt es), Fokus ins Fenster, Rest der Seite gesperrt.
let RET = null;
const selOf = el => { if (!el || el == document.body || !el.closest) return null; if (el.id) return "#" + CSS.escape(el.id); const ds = Object.entries(el.dataset || {}).filter(([k]) => k != "sure"); return ds.length ? ds.map(([k, v]) => `[data-${k.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}="${CSS.escape(v)}"]`).join("") : null; };
/* Schritt für Schritt zurück: Wer von einem Titel zum nächsten geht (ähnlicher Titel, Person, Kommentare …), bekommt dafür einen eigenen Eintrag im Verlauf.
   Der Eintrag trägt n (wie viele Fenster übereinanderliegen), k (Schlüssel für VIEWS) und c (ganz unten liegt keine Seite, weil direkt auf dem Titel gestartet wurde).
   VIEWS merkt je Eintrag, was zu sehen war und wie weit gescrollt. Nach einem Neuladen ist es leer, dann zählt die Adresse. */
const VIEWS = new Map(), PREV = new Map();   // PREV: welcher Eintrag liegt darunter
const isTitle = id => /^[mt]\d+$/.test(id || "");
const snap = () => ({fn:sheetFn, id:sheetId, n:DEPTH, y:$("pane").scrollTop, person:PERSON, prof:PROF, th:TH, chat:sheetFn == dChat ? CHAT?.id : null, tab, lk:LISTK});
const keepView = () => { if (sheetFn && VKEY) VIEWS.set(VKEY, snap()); };
// up: eigener Schritt über dem offenen Fenster. Von Titeln und Personen aus gilt das immer, damit z. B. „Konto erstellen“ dorthin zurückführt.
function open(fn, id, path, fromRoute, up) {
  if (!sheetFn) RET = selOf(document.activeElement);
  const st = history.state || {}, k = Date.now().toString(36) + "-" + ++VN;
  if (fromRoute) { if (!st.k) history.replaceState({...st, n:1, k, ...(st.sheet ? {} : {c:1})}, ""); }
  else {
    const push = !sheetFn || !st.sheet || up || isTitle(sheetId) || sheetFn == dPerson, ns = {sheet:1, n:sheetFn ? (st.n || 1) + (push ? 1 : 0) : 1, k, ...(sheetFn && st.c ? {c:1} : {})};
    const to = path || location.pathname + location.search;
    if (push) { keepView(); history.pushState(ns, "", to); } else history.replaceState(ns, "", to);
    if (push && sheetFn) PREV.set(k, VKEY);
    else if (!push && PREV.has(st.k)) PREV.set(k, PREV.get(st.k));
  }
  VKEY = history.state.k; DEPTH = history.state.n || 1;
  _open(fn, id);
  const p = $("pane"); p.setAttribute("aria-label", p.querySelector("h1,h2")?.textContent.trim() || "Fenster"); p.focus({preventScroll:true});
}
function _open(fn, id) { if (FLING) unfling(); TRON = null; clearTimeout(closeT); $("sheet").classList.remove("closing"); const full = fn == dChat, sh = $("sheet"); if (full != sh.classList.contains("full")) { sh.classList.toggle("full", full); $("pane").style.animation = "none"; $("pane").offsetHeight; $("pane").style.animation = ""; } sheetFn = fn; sheetId = id || null; shellSync();
  // Lag die vorige Ansicht beim Wischen schon darunter, wandert sie samt geladenen Bildern nach oben (sonst flackert es)
  if (UNDER?.k == VKEY && UNDER.k) { $("pane").replaceChildren(...UNDER.el.childNodes); paint($("pane"), fn()); } else $("pane").innerHTML = fn();
  unUnder();
  // Am PC verschwindet mit der Sperre die Scrollleiste. Der Rand gleicht das aus, damit die Seite dahinter nicht zur Seite springt.
  if (!sh.classList.contains("o")) { const w = innerWidth - document.documentElement.clientWidth; document.body.style.paddingRight = w > 0 ? w + "px" : ""; }
  sh.classList.add("o"); $("pane").scrollTop = 0; document.body.style.overflow = "hidden"; arrows($("pane")); }
let UNDER = null;   // vorige Ansicht unter dem Fenster, während man mit dem Finger zurückwischt
const unUnder = () => { UNDER?.el.remove(); UNDER = null; };
let closeT = null, FLING = null;
// Fenster wurde mit dem Finger aus dem Bild geschoben. Erst wenn es wirklich zu ist, geht die Fläche an ihren Platz zurück (sonst blitzt sie noch einmal auf).
const unfling = () => { clearTimeout(FLING); FLING = null; const p = $("pane"); p.style.transition = p.style.transform = ""; $("sheet").classList.remove("fling"); };
// Seite wurde direkt auf einem Titel geöffnet (/film/…): Bis das Fenster zu ist, lädt die Startseite dahinter ihr großes Titelbild nicht (es wäre verdeckt und bremst nur).
let COLD = /^\/(film|serie)\/\d+/.test(location.pathname);
// Schließen per Knopf/Escape/Wischen: über den Verlauf, damit „Zurück“ und Knopf dasselbe tun
function close() { stopTrailer(); if (sheetFn && history.state?.sheet) return history.back(); doClose(); if (!atPath()) history.replaceState(null, "", curPath()); }
// Kleines X, Klick neben das Fenster, nach unten wischen: alle Fenster auf einmal zu
function closeAll() {
  const st = history.state, by = sheetFn && st?.k ? (st.n || 1) - (st.c ? 1 : 0) : 0;
  if (by < 2 && !(by && st.c)) return close();
  stopTrailer(); ALLOFF = true; history.go(-by);
}
// Trailer sofort anhalten: Das geschlossene Fenster bleibt unsichtbar in der Seite stehen, der Ton liefe sonst weiter.
// An seiner Stelle bleibt für die kurze Schließ-Bewegung eine gleich große dunkle Fläche, damit nichts springt.
function stopTrailer() {
  TRON = null;
  for (const f of document.querySelectorAll("#pane iframe")) { const ph = document.createElement("div"); ph.style.cssText = "aspect-ratio:16/9;border-radius:12px;background:#000"; f.src = "about:blank"; f.replaceWith(ph); }
}
function doClose(quiet) {   // quiet: Der Aufrufer zeichnet gleich selbst
  stopTrailer(); clearInterval(pollT); const was = !!sheetFn, wid = sheetId; sheetFn = null; sheetId = null; VKEY = null; DEPTH = 1; unUnder(); document.body.style.overflow = document.body.style.paddingRight = "";
  if (synced && wid && /^[mt]\d+$/.test(wid) && !S.rv?.[wid]) soGone(wid);
  $("app").inert = false; document.querySelector("nav.tabs").inert = false;
  if (was && RET) setTimeout(() => { const e = document.querySelector(RET); RET = null; e?.focus({preventScroll:true}); }, 0);
  COLD = false;
  const sh = $("sheet"); if (!sh.classList.contains("o")) return quiet || render();
  clearTimeout(closeT);
  if (FLING) { sh.classList.remove("o", "full", "closing", "pg", "md"); unfling(); return quiet || render(); }   // schon aus dem Bild gewischt: keine zweite Bewegung
  sh.classList.add("closing");
  closeT = setTimeout(() => { sh.classList.remove("o", "full", "closing", "pg", "md"); }, 170);
  if (!quiet) render();
}
const keep = id => { const m = meta(id); if (m) remember(m); };
const upd = () => { save(); render(); refreshSheet(); };

// Tab wechseln (mit eigener Adresse)
function goTab(t, quiet) {
  if (!PAGES[t] || t == "all") t = "start";
  if (sheetFn && wide()) keepView();   // neben einem offenen Titel oder Chat gewechselt: „Zurück“ findet ihn wieder
  doClose(true); tab = t;
  if (!atPath()) history.pushState(null, "", curPath());
  if (t == "friends") loadSocial();
  if (t == "lists") loadShared();
  if (t == "vote") loadRooms();
  scrollTo(0, 0); render();
  if (t == "search" && !quiet) setTimeout(() => $("q")?.focus(), 30); else $("app").focus({preventScroll:true});
}
// Detail öffnen: eigene Adresse /film/123-titel bzw. /serie/…
let WHERE = null;
function showDetail(id, fromRoute) {
  TRON = null;
  const m = meta(id) || {id, k:kindOf(id), t:""};
  open(() => dFilm(id), id, fromRoute ? null : hrefOf(m), fromRoute, true);
  loadDetail(id);
}
// Vorige Ansicht wieder zeigen, so wie sie verlassen wurde
function showView(v) {
  PERSON = v.person; PROF = v.prof; TH = v.th;
  // Am PC kann man neben einem offenen Titel oder Chat den Reiter wechseln: „Zurück“ holt dann auch den Reiter von damals wieder
  if (wide() && v.tab && PAGES[v.tab] && (v.tab != tab || v.tab == "all" && v.lk != LISTK)) { tab = v.tab; LISTK = v.lk; render(); }
  const y = () => { $("pane").scrollTop = v.y; };
  if (v.chat) return openChat(v.chat, true);
  if (v.fn == dRoom) { openRoom(v.id, true); return y(); }
  stopTrailer(); open(v.fn, v.id, null, true); y();
  if (isTitle(v.id)) loadDetail(v.id);
}
// Adresse → Ansicht (beim Start, bei Zurück/Vor)
function route() {
  if (ALLOFF) { ALLOFF = false; if (history.state?.k) { doClose(); return atPath() ? history.replaceState(null, "") : history.replaceState(null, "", curPath()); } }
  const st = history.state, v = st?.k && VIEWS.get(st.k);
  if (sheetFn && st?.k) keepView();   // auch „Vor“ findet die Ansicht wieder
  if (v) return showView(v);
  const p = location.pathname.replace(/\/+$/, "") || "/";
  const dm = p.match(/^\/(film|serie)\/(\d+)/);
  if (dm) { if (!PAGES[tab]) tab = "start"; render(); return showDetail((dm[1] == "serie" ? "t" : "m") + dm[2], true); }
  const rm = p.match(/^\/abstimmen\/([a-f0-9]{16})$/);
  if (rm) { tab = "vote"; if (sheetFn) doClose(); else render(); return openRoom(rm[1], true); }
  const cm = p.match(/^\/abstimmen\/([a-z0-9]{6})$/i)?.[1].toUpperCase();
  if (cm) { tab = "vote"; history.replaceState(null, "", "/abstimmen"); if (sheetFn) doClose(); else render(); if (ACC) loadRooms(); return RCODE.test(cm) ? goRoom(cm) : toast("Dieser Einladungslink stimmt nicht."); }
  const lm = p.match(/^\/liste\/([a-z-]+)$/);
  if (lm && (LD[lm[1]] || MINE[lm[1]])) { tab = "all"; LISTK = lm[1]; }
  else tab = PATHTAB[p] || "start";
  if (tab == "search") readSearchUrl();
  if (tab == "vote") loadRooms();
  if (sheetFn) doClose(); else render();
  syncSearchUrl();
}
addEventListener("popstate", route);
// Wechselt die Breite über eine der Grenzen (Fenster ziehen, iPad drehen), wird alles für die neue Breite neu aufgebaut
for (const m of [MQT, MQW, MQX]) m.addEventListener("change", () => {
  if (sheetFn) { shellSync(); const p = $("pane"), y = p.scrollTop, t = $("cm")?.value; paint(p, sheetFn()); p.scrollTop = y; if (t && $("cm")) $("cm").value = t; }
  PAGEKEY = ""; renderPage();
});
document.addEventListener("click", e => {
  const b = e.target.closest("button,a[data-open],a[data-tab],a[data-all],a[data-genre],[data-close],[data-closeall]"); if (!b) return; const d = b.dataset;
  if (b.tagName == "A") { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return; e.preventDefault(); }
  if ("close" in d) return close();
  if ("closeall" in d) return closeAll();
  if ("themeNext" in d) { const n = {auto:"light", light:"dark", dark:"auto"}[theme()]; try { n == "auto" ? localStorage.removeItem("shemflix_theme") : localStorage.setItem("shemflix_theme", n); } catch (e) {} window.applyTheme?.(); toast("Darstellung: " + THN[n]); return render(); }
  if (d.tab) return goTab(d.tab);
  if (d.all) { doClose(true); tab = "all"; LISTK = d.all; MINEN = 60; if (d.all == "oscar-gewinner" || d.all == "fuer-dich") delete ALL[d.all]; history.pushState(null, "", curPath()); scrollTo(0, 0); render(); $("app").focus({preventScroll:true}); return; }
  if ("allmore" in d) return loadAll(LISTK, true);
  if ("minemore" in d) { MINEN += 60; return render(); }
  if ("mstar" in d) { MSTAR = MSTAR === d.mstar ? "" : d.mstar; MINEN = 60; return render(); }
  if (d.rowretry) { delete ROWS[d.rowretry]; return retryFailed(); }
  if ("sretry" in d) return searchAgain();
  if (d.scroll) { const r = b.parentNode.querySelector(".row"); r?.scrollBy({left:+d.scroll * (r.clientWidth - 14), behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"}); return; }
  if ("undo" in d) { const u = UNDO; UNDO = null; $("toast").classList.remove("o", "act"); u?.(); return; }
  if (d.genre) { F = {...F0, kind:"movie", genres:[genreIdx(d.genre)].filter(i => i > -1)}; q = ""; SR = null; srKey = ""; return goTab("search", true); }
  if ("fopen" in d) { FOPEN = !FOPEN; render(); if (FOPEN && !PROVS) loadProvs().then(() => { if (tab == "search" && FOPEN && !sheetFn) render(); }); return; }
  if (d.fq) {
    if (d.fq == "subs") { if (!S.subs?.length) { toast("Wähle zuerst deine Abos"); open(dSubs); return loadProvs(); } return setF({subs:!F.subs}); }
    if (d.fq == "u120") return setF({rt:F.rt == "u120" ? "" : "u120"});
    if (d.fq == "anime") return setF(animeToggle());
    if (d.fq == "season") return setF({season:!F.season, kind:!F.season && F.kind == "movie" ? "" : F.kind});
    if (d.fq == "crunchy") return setF({prov:F.prov == CRUNCHY ? 0 : CRUNCHY});
    return setF({kind:F.kind == d.fq ? "" : d.fq, season:d.fq == "movie" ? false : F.season});
  }
  if ("ffr" in d) return setF({fr:!F.fr});
  if ("freset" in d) { F = {...F0}; SR = null; srKey = ""; render(); syncSearchUrl(); return document.querySelector("[data-fopen]")?.focus({preventScroll:true}); }
  if ("fshare" in d) return shareSearch();
  if ("retry" in d) return retryFailed(true);
  if (d.open) { stOpen(b, d.open); if ("where" in d) WHERE = d.open; if (d.news) { S.nw = (S.nw || []).filter(x => x.id + "|" + x.k != d.news); save(); } return showDetail(d.open); }
  if (d.newsoff) { const old = S.nw || [], all = d.newsoff == "all"; S.nw = all ? [] : old.filter(x => x.id + "|" + x.k != d.newsoff); toast(all ? "Hinweise ausgeblendet" : "Hinweis ausgeblendet", () => { S.nw = old; upd(); }); upd(); return (document.querySelector("#app [data-newsoff]") || $("app")).focus({preventScroll:true}); }
  if (d.w) { const id = d.w; keep(id); if (S.w[id]) {
      // Nicht gesehen heißt auch: keine Sterne. So nimmt ein Tipp eine versehentlich vergebene Bewertung ganz zurück (Elias, 26.12.2026).
      // „Rückgängig“ holt die alte Bewertung nur zurück, wenn inzwischen keine neue vergeben wurde.
      const old = S.w[id], on = S.wn?.[id], r = S.r[id], rt = S.rt?.[id]; delete S.w[id]; if (S.wn) delete S.wn[id]; delete S.r[id]; if (S.rt) delete S.rt[id]; if (r != null) H.recsDirty = true;
      toast(r != null ? "Nicht mehr als gesehen markiert, Sterne entfernt" : "Nicht mehr als gesehen markiert", () => { S.w[id] = old; if (on) (S.wn = S.wn || {})[id] = on; if (r != null && S.r[id] == null) { S.r[id] = r; if (rt) (S.rt = S.rt || {})[id] = rt; H.recsDirty = true; } upd(); }); } else { const wl = S.wl[id]; S.w[id] = Date.now(); delete S.wl[id]; toast("Abgehakt. Wie fandest du ihn?", () => { delete S.w[id]; if (wl) S.wl[id] = wl; upd(); }); } return upd(); }
  if (d.fav) { const id = d.fav, tv = kindOf(id) == "tv"; keep(id); const l = favList(kindOf(id), true), i = l.items.indexOf(id); H.recsDirty = true;
    if (i > -1) { l.items.splice(i, 1); toast(tv ? "Keine Lieblingsserie mehr" : "Kein Lieblingsfilm mehr", () => { if (!l.items.includes(id)) l.items.splice(i, 0, id); H.recsDirty = true; upd(); }); } else { l.items.unshift(id); toast(tv ? "Zu deinen Lieblingsserien hinzugefügt" : "Zu deinen Lieblingsfilmen hinzugefügt"); }
    return upd(); }
  // „Für dich“ nur Filme oder nur Serien
  if ("reck" in d) { RECK = d.reck == "movie" || d.reck == "tv" ? d.reck : ""; try { RECK ? localStorage.setItem("shemflix_reck", RECK) : localStorage.removeItem("shemflix_reck"); } catch (e) {} delete ALL["fuer-dich"]; return render(); }
  if (d.again) { const id = d.again, ot = S.w[id], on = S.wn?.[id]; keep(id); (S.wn = S.wn || {})[id] = (on || 1) + 1; S.w[id] = Date.now(); toast("Erneut angesehen", () => { S.w[id] = ot; if (on) S.wn[id] = on; else delete S.wn[id]; upd(); }); return upd(); }
  if (d.rvok) { clearTimeout(rvT); save(); RVOK = d.rvok; b.classList.add("ok"); if (/^(rvx|rvl)$/.test(document.activeElement?.id || "")) document.activeElement.blur(); return toast("Rezension gespeichert"); }
  if (d.rvlong) { RVL = RVL == d.rvlong ? null : d.rvlong; refreshSheet(); if (RVL) $("rvl")?.focus(); return; }
  if (d.spoil) { SPO[d.spoil] = 1; return sheetFn ? refreshSheet() : render(); }   // Kritiken stehen auch auf der Startseite, dort gibt es kein Fenster zum Neuzeichnen
  if (d.wl) { const id = d.wl; keep(id); if (!S.wl[id]) stMark(id, stSrc(b)); if (S.wl[id]) { const old = S.wl[id]; delete S.wl[id]; toast("Von der Merkliste entfernt", () => { S.wl[id] = old; upd(); }); } else { S.wl[id] = Date.now(); toast("Auf deiner Merkliste", () => { delete S.wl[id]; upd(); }); } return upd(); }
  if (d.rate) { keep(d.rate); const n = +d.n, c = S.r[d.rate]; S.r[d.rate] = c == n ? n - .5 : n; (S.rt = S.rt || {})[d.rate] = Date.now(); if (!S.w[d.rate]) S.w[d.rate] = Date.now(); H.recsDirty = true; return upd(); }
  if (d.tl) { const f = d.f; keep(f); const l = S.lists.find(l => l.id == d.tl), i = l.items.indexOf(f); if (i > -1) { l.items.splice(i, 1); toast("Aus „" + l.n + "“ entfernt", () => { if (!l.items.includes(f)) l.items.splice(i, 0, f); upd(); }); } else { l.items.push(f); toast("Zu „" + l.n + "“ hinzugefügt"); } if (favKind(l)) H.recsDirty = true; return upd(); }
  if (d.share) { keep(d.share); const m = meta(d.share); srv("send", {id:d.c, film:m}).then(r => { CHAT = r.chat; toast("Gesendet"); openChat(d.c); loadSocial(); }).catch(e => toast(e.message)); return; }
  if (d.chat) return openChat(d.chat);
  if (d.vote) { const i = +d.vote, cur = CHAT.msgs[i].v?.[ACC.name], v = cur == +d.v ? 0 : +d.v; CHAT.msgs[i].v = {...CHAT.msgs[i].v, [ACC.name]:v}; if (!v) delete CHAT.msgs[i].v[ACC.name]; refreshSheet(); srv("vote", {id:CHAT.id, i, v}).then(r => chatSet(r.chat)).catch(e => toast(e.message)); return; }
  if (d.trailer) { TRON = d.trailer; return refreshSheet(); }
  if (d.ep) return stepEp(d.ep, d.d == "season" ? "season" : +d.d);
  // „Weiterschauen“ am PC: nächste Folge abhaken, ohne den Titel zu öffnen (die Staffeln werden dafür einmal geholt)
  if (d.epnext) { const id = d.epnext; b.disabled = true; Promise.resolve(DET[id] && !DET[id]._err ? 0 : loadDetail(id)).then(() => { const was = S.ep[id]?.n || 0; if (DET[id]?.seasons) stepEp(id, 1); const e = S.ep[id]; if (e && e.n > was) { if (!e.done) toast(`Staffel ${e.s}, Folge ${e.e} abgehakt`, () => stepEp(id, -1)); } else { toast(DET[id]?.seasons ? "Du bist auf dem neuesten Stand. Eine weitere Folge gibt es noch nicht." : "Das hat gerade nicht geklappt. Bitte versuch es noch einmal."); render(); } }); return; }
  if (d.sst) { const id = d.id; S.st = S.st || {}; if (S.st[id] == d.sst) delete S.st[id]; else S.st[id] = d.sst; return upd(); }
  if (d.sropen) { SROPEN = SROPEN == d.sropen ? null : d.sropen; return refreshSheet(); }
  if (d.srate) { const id = d.srate, n = +d.n; keep(id); S.sr = S.sr || {}; const o = S.sr[id] = S.sr[id] || {}, c = o[d.s] || 0, v = c == n ? n - .5 : c == n - .5 ? 0 : n; if (v) o[d.s] = v; else delete o[d.s]; if (!Object.keys(o).length) delete S.sr[id]; return upd(); }
  if ("gser" in d) { if (!CHAT) return; const gid = CHAT.id; GSER = {id:gid, busy:true}; refreshSheet(); srv("groupSeries", {id:gid}).then(r => { r.items.forEach(x => DETmeta(x.m)); GSER = {id:gid, items:r.items}; }).catch(e => { GSER = {id:gid, err:e.message}; }).finally(() => { if (CHAT?.id == gid) refreshSheet(); }); return; }
  if ("subs" in d) { open(dSubs); return loadProvs(); }
  if (d.sub) { const id = +d.sub, i = S.subs.indexOf(id); if (i > -1) S.subs.splice(i, 1); else S.subs.push(id); H.recsDirty = true; save(); return refreshSheet(); }
  if ("onlysubs" in d) { S.onlySubs = !S.onlySubs; H.recsDirty = true; save(); return refreshSheet(); }
  if ("tonight" in d) { TN.res = null; TN.pool = []; TN.note = ""; open(dTonight); return loadProvs(); }
  if (d.twho) { TN.who = +d.twho; return refreshSheet(); }
  if (d.tk) { TN.kinds = tog(TN.kinds, d.tk); return refreshSheet(); }
  if (d.tm) { TN.moods = tog(TN.moods, +d.tm); return refreshSheet(); }
  if (d.tg) { TN.genres = tog(TN.genres, +d.tg); return refreshSheet(); }
  if (d.tt) { TN.time = +d.tt; return refreshSheet(); }
  if (d.tnlike) { const m = TN.sugg?.find(x => x.id == d.tnlike); if (m && !TN.likes.some(l => l.id == m.id)) TN.likes.push({id:m.id, t:m.t, g:m.g}); TN.q = ""; TN.sugg = null; return refreshSheet(); }
  if (d.tnunlike) { TN.likes = TN.likes.filter(l => l.id != d.tnunlike); return refreshSheet(); }
  if ("roll" in d) return rollTonight();
  if (d.tnshare) { const id = d.tnshare, films = TN.res.slice(); (async () => { try { await srv("send", {id, x:"Was schauen wir heute? Stimmt ab!"}); for (const m of films) await srv("send", {id, film:m}); toast("An die Gruppe geschickt"); openChat(id); } catch (e) { toast(e.message); } })(); return; }
  if ("year" in d) { YEAR = 0; return open(dYear); }
  if (d.yyear) { YEAR = +d.yyear == new Date().getFullYear() ? 0 : +d.yyear; return refreshSheet(); }
  if (d.yshare) return shareYear(+d.yshare);
  if ("import" in d) return open(dImport);
  if ("home" in d) return open(dHome);
  if ("push" in d) { (PUSHON ? pushOff() : pushOn()).then(() => { toast(PUSHON ? "Mitteilungen sind an" : "Mitteilungen sind aus"); refreshSheet(); render(); }).catch(e => { toast(e.message); }); return; }
  if ("chemo" in d) return emoShow($("chemo").hidden);
  if (d.emotab) { EMOTAB = d.emotab == "gif" ? "gif" : "emo"; panelDraw(); if (EMOTAB == "gif" && finePointer()) $("gifq")?.focus(); return; }
  if (d.gif && CHAT) {
    const g = GIFS[+d.gif]; if (!g) return;
    emoShow(false); chatSend({f:ACC.name, gif:g, x:"GIF", t:Date.now()}, {gif:g});
    return;
  }
  if (d.gifplay) { GIFON.add(d.gifplay); return refreshSheet(); }
  if (d.emo) {
    const i = $("cm"); if (!i || i.value.length + d.emo.length > 1000) return;
    const st = i.selectionStart ?? i.value.length, en = i.selectionEnd ?? st; i.setRangeText(d.emo, st, en, "end");
    try { localStorage.setItem("shemflix_emo", JSON.stringify([d.emo, ...emoRecent().filter(e => e != d.emo)].slice(0, 14))); } catch (e) {}
    if (finePointer()) i.focus();   // am Handy bleibt die Tastatur zu, solange man Emojis auswählt
    return;
  }
  if ("chfind" in d) { const f = $("chfind"); f.hidden = !f.hidden; if (!f.hidden) { emoShow(false); $("chres").innerHTML = chResHtml(); $("chq").focus(); } else { $("chq").value = ""; CHF = []; } return; }
  if (d.chsend && CHAT) {
    const m = CHF.find(x => x.id == d.chsend) || meta(d.chsend); if (!m) return;
    keep(m.id); $("chfind").hidden = true; $("chq").value = ""; CHF = [];
    chatSend({f:ACC.name, film:m.id, m, v:{}, t:Date.now()}, {film:m});
    return;
  }
  if (d.accept) { srv("acceptFriend", {name:d.accept}).then(() => { toast("Ihr seid jetzt befreundet"); loadSocial(); }).catch(e => toast(e.message)); return; }
  if (d.decline) { srv("declineFriend", {name:d.decline}).then(loadSocial).catch(e => toast(e.message)); return; }
  if (d.cancelreq) { srv("cancelRequest", {name:d.cancelreq}).then(() => { toast("Anfrage zurückgezogen"); loadSocial(); }).catch(e => toast(e.message)); return; }
  if ("frqx" in d) { e.preventDefault(); FRQ = ""; render(); $("frq")?.focus(); return; }
  if ("frall" in d) { FRALL = !FRALL; return render(); }
  if ("grall" in d) { GRALL = !GRALL; return render(); }
  if ("toaddf" in d) {
    const go = () => { $("addf")?.scrollIntoView({block:"center", behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"}); $("afn")?.focus({preventScroll:true}); };
    if (sheetFn && sheetKind() == "md") { close(); setTimeout(go, 260); } else go();   // am PC liegt das Feld unter dem offenen Chat: erst den Chat schließen
    return;
  }
  if (d.pin) { const on = !pinT(d.pin); S.pin = {...(S.pin || {})}; if (on) S.pin[d.pin] = Date.now(); else delete S.pin[d.pin]; save(); render(); toast(on ? `${d.n} ist oben angepinnt` : `${d.n} ist nicht mehr angepinnt`); return; }
  if (d.dm) { srv("dm", {name:d.dm}).then(r => { if (!CHATL?.some(c => c.id == r.chat.id)) CHATL = [r.chat, ...(CHATL || [])]; openChat(r.chat.id); }).catch(e => toast(e.message)); return; }
  if ("avdel" in d) { srv("setAvatar", {img:""}).then(() => { AVV = String(Date.now()); try { localStorage.setItem("shemflix_avv", AVV); } catch (e) {} AVOFF.add(ACC.name); toast("Profilbild entfernt"); refreshSheet(); render(); }).catch(e => toast(e.message)); return; }
  if ("homeoff" in d) { try { localStorage.setItem("shemflix_home_off", "1"); } catch (e) {} toast("Findest du jederzeit in der Bibliothek"); return render(); }
  if ("install" in d && A2HS) { A2HS.prompt(); A2HS = null; return close(); }
  if (d.imptab) { IMP.tab = d.imptab; IMP.err = ""; return refreshSheet(); }
  if ("impinfo" in d) { IMP.info = !IMP.info; return refreshSheet(); }
  if ("readnotes" in d) return readNotes();
  if (d.impx) { const x = IMP.items[+d.impx]; x.on = !x.on; return refreshSheet(); }
  if ("impapply" in d) return applyImport();
  if ("impreset" in d) { IMP.items = null; IMP.err = ""; return refreshSheet(); }
  if ("impdup" in d) { const ds = IMP.items.filter(x => x.m && x.dup?.length), on = !ds.some(x => x.on); ds.forEach(x => x.on = on); return refreshSheet(); }
  if ("impundo" in d) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich rückgängig machen?"; return; } undoImport(); return refreshSheet(); }
  if ("imptpl" in d) return exportTemplate();
  if ("export" in d) return exportData();
  if (d.ai) return loadAI(d.ai == "fresh");
  if ("auth" in d) { authErr = ""; return open(dAuth); }
  if ("pwshow" in d) { const p = $("ap"), u = $("au"), v = p.value, uv = u.value, f = document.activeElement == p; PWSHOW = !PWSHOW; refreshSheet(); $("ap").value = v; $("au").value = uv; if (f) $("ap").focus(); return; }
  if ("authmode" in d) { authMode = authMode == "register" ? "login" : "register"; authErr = ""; return refreshSheet(); }
  if ("acc" in d) return open(dAccount);
  if ("delacc" in d) { DELERR = ""; DELBUSY = false; open(dDelete); return setTimeout(() => $("dp")?.focus(), 60); }
  if ("logout" in d) { const token = ACC?.token; (putT ? putNow() : Promise.resolve()).catch(() => {}).then(() => srv("logout", {}, {token})).catch(() => {}); setAcc(null); S = JSON.parse(JSON.stringify(EMPTY)); save(); close(); toast("Abgemeldet"); return; }
  if ("myprof" in d) { PROF = ownProfile(); return open(dProfile); }
  // Profil privat: gilt sofort, deshalb wird der Stand gleich gespeichert (nicht erst nach der üblichen kurzen Wartezeit). Klappt das nicht, bleibt die alte Einstellung.
  if ("priv" in d) {
    if (!ACC || PRIVBUSY) return;
    if (!synced) return toast("Einen Moment, dein Konto wird noch geladen.");
    const was = !!S.priv, set = v => { if (v) S.priv = 1; else delete S.priv; keepBase(); try { localStorage.setItem("kinoabend2", JSON.stringify(S)); } catch (e) {} PROF = ownProfile(); refreshSheet(); if (!sheetFn) render(); };
    PRIVBUSY = true; set(!was); clearTimeout(putT);
    putNow().then(() => toast(was ? "Freunde sehen dein Profil wieder" : "Dein Profil ist jetzt privat")).catch(() => { set(was); toast("Das hat nicht geklappt. Bitte prüfe deine Verbindung und versuch es noch einmal."); }).finally(() => { PRIVBUSY = false; });
    return;
  }
  if ("wlpub" in d) { S.wlPub = !S.wlPub; save(); PROF = ownProfile(); toast(S.wlPub ? "Freunde sehen jetzt deine Merkliste" : "Deine Merkliste ist wieder privat"); return refreshSheet(); }
  if (d.prof) { PROF = null; open(dProfile); srv("profile", {name:d.prof}).then(r => { PROF = r; (r.favs || []).forEach(DETmeta); (r.recent || []).forEach(DETmeta); (r.wl || []).forEach(DETmeta); (r.reviews || []).forEach(DETmeta); (r.top || []).forEach(DETmeta); (r.lists || []).forEach(l => { l.items.forEach(DETmeta); soPut(r.name, "L" + l.id, l); }); (r.reviews || []).forEach(m => soPut(r.name, m.id, m)); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.unfriend) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich entfernen?"; return; } srv("removeFriend", {name:d.unfriend}).then(() => { close(); loadSocial(); }).catch(e => toast(e.message)); return; }
  if ("newchat" in d) { if (!FRIENDS?.length) return toast("Füge zuerst Freunde hinzu"); NCIMG = ""; NCNAME = ""; NCPICK = []; open(dNewChat); return; }
  if (d.pick) { NCPICK = tog(NCPICK, d.pick); if ($("ncn")) NCNAME = $("ncn").value; if ($("egn")) NCNAME = $("egn").value; if ($("nl")) NLNAME = $("nl").value; return refreshSheet(); }
  if ("mkchat" in d) { if (!NCPICK.length) return toast("Wähle mindestens einen Freund aus"); const k = NCPICK.length; srv("newChat", {n:$("ncn").value, members:NCPICK, img:NCIMG}).then(r => { CHATL = [r.chat, ...(CHATL || [])]; NCIMG = ""; NCNAME = ""; NCPICK = []; openChat(r.chat.id); toast(k == 1 ? "Gruppe erstellt, Einladung ist verschickt" : "Gruppe erstellt, Einladungen sind verschickt"); }).catch(e => toast(e.message)); return; }
  if ("ginfo" in d || "editgrp" in d) { if (!CHAT || CHAT.dm) return;
    if ($("chside")) { if ("editgrp" in d && !GEDIT) { GEDIT = true; NCIMG = CHAT.img || ""; NCNAME = CHAT.n; refreshSheet(); } $("chside").scrollTop = 0; return; }   // am PC steht die Gruppen-Info schon neben dem Chat
    NCIMG = CHAT.img || ""; NCNAME = CHAT.n; NCPICK = []; GEDIT = false; clearInterval(pollT); open(dGroupInfo); const gid = CHAT.id; srv("chat", {id:gid}).then(r => { if (sheetFn == dGroupInfo && CHAT?.id == gid && JSON.stringify(r.chat) != JSON.stringify(CHAT)) { CHAT = r.chat; refreshSheet(); } }).catch(() => {}); return; }
  if ("backchat" in d) return openChat(CHAT.id);
  if ("gedit" in d) { GEDIT = !GEDIT; if (GEDIT) { NCIMG = CHAT.img || ""; NCNAME = CHAT.n; } return refreshSheet(); }
  if ("savegrp" in d) { srv("updateChat", {id:CHAT.id, n:$("egn").value, img:NCIMG}).then(r => { CHAT = r.chat; GEDIT = false; const l = S.lists.find(l => l.id == "grp_" + r.chat.id); if (l) { groupList(r.chat); save(); } toast("Gespeichert"); loadSocial(); }).catch(e => toast(e.message)); return; }
  if ("ginvite" in d) { if (!NCPICK.length) return; srv("inviteToChat", {id:CHAT.id, names:NCPICK}).then(r => { CHAT = r.chat; NCPICK = []; toast(r.invited.length == 1 ? "Einladung an " + r.invited[0] + " gesendet" : r.invited.length + " Einladungen gesendet"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.uninv) { srv("uninvite", {id:CHAT.id, name:d.uninv}).then(r => { CHAT = r.chat; toast("Einladung zurückgezogen"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.kick) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich entfernen?"; return; } const n = d.kick; srv("kick", {id:CHAT.id, name:n}).then(r => { CHAT = r.chat; toast(n + " ist nicht mehr in der Gruppe"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.ginv) { const yes = !!d.yes; b.disabled = true; srv("answerInvite", {id:d.ginv, yes}).then(r => { GINV = GINV.filter(g => g.id != d.ginv); if (yes && r.chat) { toast("Du bist jetzt in der Gruppe"); loadSocial(); openChat(r.chat.id); } else { toast("Einladung abgelehnt"); loadSocial(); } }).catch(e => { toast(e.message); loadSocial(); }); return; }
  if (d.addf) { b.disabled = true; srv("addFriend", {name:d.addf}).then(() => { toast("Anfrage an " + d.addf + " gesendet"); loadSocial(); }).catch(e => { b.disabled = false; toast(e.message); }); return; }
  if (d.grate) {
    const i = +d.grate, x = CHAT.msgs[i], n = +d.n, cur = x.gr?.[ACC.name], r = cur == n ? n - .5 : n, id = x.film, m = meta(id) || x.m;
    x.gr = {...(x.gr || {}), [ACC.name]:r}; refreshSheet();
    if (m) { remember({b:"", ...m}); S.r[id] = r; (S.rt = S.rt || {})[id] = Date.now(); if (!S.w[id]) S.w[id] = Date.now(); delete S.wl[id]; H.recsDirty = true; save(); }
    srv("rateInChat", {id:CHAT.id, i, r}).then(res => { chatSet(res.chat); loadSeen(); }).catch(e => toast(e.message));
    return;
  }
  if (d.leave) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich verlassen?"; return; } srv("leaveChat", {id:d.leave}).then(() => { close(); loadSocial(); }).catch(e => toast(e.message)); return; }
  // Gemeinsam abstimmen
  if (d.room) return openRoom(d.room);
  if ("rstopen" in d) { RSTOPEN = !RSTOPEN; return render(); }
  if (ROOM && ("rshare" in d || "rcopy" in d)) {
    const url = roomUrl(ROOM.code);
    if ("rcopy" in d) return copyTxt(ROOM.code, "Code kopiert");
    if (navigator.share) { navigator.share({title:"Shemflix", text:`Stimm mit ab: „${ROOM.n}“. Code für die App: ${codeTxt(ROOM.code)}`, url}).catch(() => {}); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast("Link kopiert. Schick ihn an die anderen.")).catch(() => { RLINK = true; refreshSheet(); });
    return;
  }
  if ("pcopy" in d) { const inv = pendRoomPeek(), c = RCODE.test(inv); return copyTxt(c ? inv : roomUrl(inv), c ? "Code kopiert. Öffne jetzt die App." : "Link kopiert. Öffne jetzt die App."); }
  if (d.rpm) return roomPref("moods", +d.rpm);
  if (d.rpt) return roomPref("time", +d.rpt);
  if (d.rpg) return roomPref("genres", +d.rpg);
  if (d.rkind) { RKIND = d.rkind == "tv" ? "tv" : "movie"; return refreshSheet(); }
  if ("rstart" in d) return roomStart(false);
  if ("rsurprise" in d) return roomStart(true);
  if ("rfinish" in d && ROOM && !RBUSY) {
    const id = ROOM.id; RBUSY = "finish"; refreshSheet();
    srv("roomFinish", {id}).then(x => { ROOM = x.room; loadRooms(); }).catch(e => toast(e.message)).finally(() => { RBUSY = ""; refreshSheet(); $("pane").scrollTop = 0; });
    return;
  }
  if (d.rv && ROOM) return roomVote(d.rv, +d.v);
  if (d.rinfo) { const id = d.rinfo; RINFO[id] = !RINFO[id]; refreshSheet(); if (RINFO[id] && (!DET[id] || DET[id]._err)) loadDetail(id).then(() => { if (sheetFn == dRoom) refreshSheet(); }); return; }
  if (d.rrate && ROOM) {
    const id = ROOM.id, n = +d.rrate, cur = ROOM.rate?.[ACC.name], v = cur == n ? n - .5 : n, w = ROOM.cands.find(m => m.id == ROOM.winner);
    ROOM.rate = {...(ROOM.rate || {}), [ACC.name]:v};
    // die Sterne zählen auch als eigene Bewertung (wie beim Bewerten im Gruppen-Chat)
    if (w) { remember({b:"", ...w}); S.r[w.id] = v; (S.rt = S.rt || {})[w.id] = Date.now(); if (!S.w[w.id]) S.w[w.id] = Date.now(); delete S.wl[w.id]; H.recsDirty = true; save(); }
    refreshSheet();
    srv("roomRate", {id, r:v}).then(x => { if (ROOM?.id == id) { ROOM = x.room; refreshSheet(); } }).catch(e => toast(e.message));
    return;
  }
  if ("ragain" in d && ROOM) { const id = ROOM.id; srv("roomAgain", {id}).then(x => { ROOM = x.room; refreshSheet(); $("pane").scrollTop = 0; loadRooms(); }).catch(e => toast(e.message)); return; }
  if ("rleave" in d && ROOM) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich verlassen?"; return; } const id = ROOM.id; srv("leaveRoom", {id}).then(() => { ROOM = null; ROOMS = (ROOMS || []).filter(r => r.id != id); close(); loadRooms(); }).catch(e => toast(e.message)); return; }
  if (d.fat) return setF({ats:tog(F.ats, d.fat)});
  if ("gan" in d) { q = ""; if ($("q")) $("q").value = ""; return setF({...animeToggle(), ats:d.gan ? [d.gan] : []}); }
  if (d.gf) { const i = genreIdx(d.gf), cq = "clearq" in d; if (i < 0) return; if (cq) { q = ""; if ($("q")) $("q").value = ""; } return setF({genres:cq ? [...new Set([...F.genres, i])] : tog(F.genres, i)}); }
  if (d.fg) return setF({genres:tog(F.genres, +d.fg)});
  if (d.fm) return setF({moods:tog(F.moods, +d.fm)});
  if (d.frt) return setF({rt:F.rt == d.frt ? "" : d.frt});
  // „Treffer zeigen“: Filter zuklappen, die Treffer stehen dann direkt unter der Knopfreihe
  if ("fdone" in d) { FOPEN = false; render(); scrollTo(0, 0); return document.querySelector("[data-fopen]")?.focus({preventScroll:true}); }
  if ("towhere" in d) { const w = $("where"); w?.scrollIntoView({block:"start", behavior:"smooth"}); w?.focus({preventScroll:true}); return; }
  if (d.detretry) { delete DET[d.detretry]; refreshSheet(); return loadDetail(d.detretry); }
  if (d.person) { PERSON = null; open(dPerson, null, null, false, true); const vk = VKEY; api("person/" + d.person, {append_to_response:"combined_credits"}).then(p => p, () => ({_err:true})).then(p => { if (VKEY == vk) { PERSON = p; refreshSheet(); } else if (VIEWS.has(vk)) VIEWS.get(vk).person = p; }); return; }
  if (d.ni) return notInterested(d.ni, d.tni != null ? +d.tni : null);
  if (d.tnseen) return tnSeen(+d.tnseen);
  if (d.recwhy) { RECOPEN = RECOPEN == d.recwhy ? null : d.recwhy; return refreshSheet(); }
  if (d.recfb) return recFb(d.recfb, d.id);
  if ("recprefs" in d) { open(dRecPrefs); return ensureMeta([...Object.keys(S.ni || {}).sort((a, b) => S.ni[b] - S.ni[a]).slice(0, 30), ...notNow().ids]).then(refreshSheet); }
  if (d.recun) return recUn(d.recun);
  if ("recreset" in d) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich alles zurücksetzen?"; return; } return recReset(); }
  if (d.follow) {
    const p = d.follow, P = PERSON && PERSON.id == p ? PERSON : d.n ? {name:d.n, profile_path:d.pp || "", known_for_department:d.dep || ""} : null, old = S.fp?.[p]; S.fp = S.fp || {};
    if (old) { delete S.fp[p]; toast("Du folgst " + old.n + " nicht mehr", () => { S.fp[p] = old; H.recsDirty = true; upd(); }); }
    else {
      if (!P) return;
      if (Object.keys(S.fp).length >= FPMAX) return toast("Mehr als " + FPMAX + " Personen kannst du nicht folgen");
      const hid = S.hp?.[p]; if (hid) delete S.hp[p];
      const x = S.fp[p] = {n:P.name, p:P.profile_path || "", d:P.known_for_department || "", t:Date.now()};
      toast("Du folgst jetzt " + P.name, () => { delete S.fp[p]; if (hid) S.hp[p] = hid; H.recsDirty = true; upd(); });
      // gleich nachsehen, ob schon ein neuer Film angekündigt ist
      fpNews(p, x).then(n => { if (S.fp?.[p] != x) return; const add = n.filter(a => !(S.nw || []).some(o => o.id == a.id && o.k == a.k && o.x == a.x)); if (add.length) S.nw = [...add, ...(S.nw || [])].slice(0, 20); save(); if (add.length && !sheetFn) render(); }).catch(() => {});
    }
    H.recsDirty = true; return upd();
  }
  if (d.hideperson) {
    const p = d.hideperson, n = PERSON?.name || ""; S.hp = S.hp || {};
    if (S.hp[p]) { delete S.hp[p]; toast(n + " wird wieder berücksichtigt"); }
    else { if (Object.keys(S.hp).length >= 30) return toast("Mehr als 30 Personen lassen sich nicht ausblenden"); S.hp[p] = n; if (PERSON?.combined_credits) hpSet(p, PERSON); toast("Titel mit " + n + " werden nicht mehr vorgeschlagen", () => { delete S.hp[p]; H.recsDirty = true; upd(); }); }
    H.recsDirty = true; return upd();
  }
  if (d.tnnext) return tnNext(+d.tnnext);
  // Likes und Kommentare
  if (d.solike) {
    const [n, tg] = d.solike.split("|"), st = SO[d.solike] = SO[d.solike] || {lk:0, me:0, nc:0}, on = !st.me, flip = v => { st.me = v ? 1 : 0; st.lk = Math.max(0, st.lk + (v ? 1 : -1)); if (TH?.data && soKey(TH.name, TH.tg) == d.solike) TH.data.likes = v ? [...TH.data.likes.filter(x => x != ACC.name), ACC.name].sort() : TH.data.likes.filter(x => x != ACC.name); render(); refreshSheet(); };
    flip(on); srv("soLike", {name:n, tg, on}).catch(e => { toast(e.message); flip(!on); });
    return;
  }
  if (d.sothread) return openThread(d.sothread);
  if (d.sodel && TH) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Löschen?"; return; } const t = TH; srv("soDelComment", {name:t.name, tg:t.tg, cid:d.sodel}).then(r => { if (TH == t) thSet(r); }).catch(e => toast(e.message)); return; }
  if ("sorep" in d && TH) { REP = {name:TH.name, tg:TH.tg, cid:d.sorep, who:d.who, block:false}; return open(dReport, null, location.pathname); }
  if ("repblock" in d && REP) { REP.block = !REP.block; return refreshSheet(); }
  if ("repcancel" in d) { REP = null; return TH ? open(dThread, null, location.pathname) : close(); }
  if (d.repwhy && REP) {
    const r = REP; b.disabled = true;
    srv("report", {name:r.name, tg:r.tg, cid:r.cid, why:d.repwhy}).then(async () => {
      (S.hid = S.hid || {})[r.name + " " + r.tg + (r.cid ? " " + r.cid : "")] = 1; save();
      if (r.block) { try { BLOCKS = (await srv("block", {name:r.who})).blocks; } catch (e) {} }
      REP = null; toast(r.block ? "Gemeldet und blockiert" : "Gemeldet. Der Beitrag ist für dich ausgeblendet.");
      // Kommentar gemeldet: zurück zu den Kommentaren. Kritik oder Liste gemeldet (oder die Person gleich blockiert): zurück zur Seite.
      if (r.cid && TH && !(r.block && r.who == r.name)) open(dThread, null, location.pathname); else close();
      if (r.block) loadSocial(); else render();
    }).catch(e => { b.disabled = false; toast(e.message); });
    return;
  }
  if ("rst" in d) { RST = null; if (sheetFn == dRst) refreshSheet(); else open(dRst); loadRst(); return; }
  if (d.rstn) { RSTN = +d.rstn || 30; return refreshSheet(); }
  if ("ki" in d) { KI = null; KIL = {}; if (sheetFn == dKi) refreshSheet(); else open(dKi); loadKi(); return; }
  if ("kisave" in d) {
    if (KIBUSY || !KI?.limits) return;
    const L = {}; for (const k of Object.keys(KI.limits)) L[k] = Number(String(KIL[k] ?? KI.limits[k]).trim() || NaN);
    if (Object.values(L).some(v => !Number.isInteger(v) || v < 0)) return toast("Bitte in jedes Feld eine ganze Zahl ab 0 eintragen.");
    KIBUSY = true; refreshSheet();
    srv("kiLimits", {limits:L}).then(r => { KI.limits = r.limits; KIL = {}; toast("Limits gespeichert"); }).catch(e => toast(e.message)).finally(() => { KIBUSY = false; if (sheetFn == dKi) refreshSheet(); });
    return;
  }
  if ("reports" in d) { REPL = null; open(dReports); srv("reports").then(r => { REPL = r.items; refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.repdone) { b.disabled = true; srv("reportDone", {id:d.repdone, remove:"rm" in d}).then(() => { REPL = (REPL || []).filter(r => r.id != d.repdone); refreshSheet(); toast("Erledigt"); }).catch(e => toast(e.message)); return; }
  if (d.block) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich blockieren?"; return; } const n = d.block; srv("block", {name:n}).then(r => { BLOCKS = r.blocks; close(); toast(n + " ist blockiert. Freigeben kannst du in deinem Konto."); loadSocial(); }).catch(e => toast(e.message)); return; }
  if ("blocks" in d) return open(dBlocks);
  if (d.unblock) { const n = d.unblock; srv("unblock", {name:n}).then(r => { BLOCKS = r.blocks; toast(n + " ist wieder freigegeben"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if ("rvall" in d) { RVALL = true; return render(); }
  // Gemeinsame Listen
  if (d.slist) { SLO = {id:d.slist, mem:false}; NCPICK = []; open(() => dShared(d.slist)); loadShared(); return; }
  if ("slmem" in d) { SLO.mem = !SLO.mem; return refreshSheet(); }
  if (d.slinv) { const yes = !!d.yes, id = d.slinv; b.disabled = true; srv("slAnswer", {id, yes}).then(r => { SLINV = SLINV.filter(g => g.id != id); if (yes && r.list) { slPut(r.list); SLO = {id, mem:false}; NCPICK = []; open(() => dShared(id)); toast("Du bist jetzt dabei"); } else toast("Einladung abgelehnt"); render(); }).catch(e => { toast(e.message); loadShared(); }); return; }
  if (d.sltl) {
    const l = SL?.find(l => l.id == d.sltl), f = d.f; if (!l) return;
    const has = l.items.some(x => x.m.id == f); keep(f); b.disabled = true;
    srv(has ? "slRemove" : "slAdd", {id:l.id, film:has ? f : meta(f)}).then(r => { slPut(r.list); toast((has ? "Aus „" : "Zu „") + l.n + (has ? "“ entfernt" : "“ hinzugefügt")); render(); refreshSheet(); }).catch(e => { toast(e.message); refreshSheet(); });
    return;
  }
  if (d.slrm) {
    const id = SLO.id, l = SL?.find(l => l.id == id), x = l?.items.find(x => x.m.id == d.slrm); if (!x) return;
    b.disabled = true;
    srv("slRemove", {id, film:x.m.id}).then(r => { slPut(r.list); render(); refreshSheet(); toast("Aus „" + l.n + "“ entfernt", () => srv("slAdd", {id, film:x.m}).then(r2 => { slPut(r2.list); render(); refreshSheet(); }).catch(e => toast(e.message))); }).catch(e => { toast(e.message); refreshSheet(); });
    return;
  }
  if ("slinvite" in d) { if (!NCPICK.length) return; srv("slInvite", {id:SLO.id, names:NCPICK}).then(r => { slPut(r.list); NCPICK = []; toast(r.invited.length == 1 ? "Einladung an " + r.invited[0] + " gesendet" : r.invited.length + " Einladungen gesendet"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.sluninv) { srv("slUninvite", {id:SLO.id, name:d.sluninv}).then(r => { slPut(r.list); toast("Einladung zurückgezogen"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if (d.slkick) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich entfernen?"; return; } const n = d.slkick; srv("slKick", {id:SLO.id, name:n}).then(r => { slPut(r.list); toast(n + " ist nicht mehr in der Liste"); refreshSheet(); }).catch(e => toast(e.message)); return; }
  if ("slleave" in d) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "Wirklich verlassen?"; return; } const id = SLO.id; srv("slLeave", {id}).then(() => { SL = (SL || []).filter(l => l.id != id); close(); render(); toast("Du hast die Liste verlassen"); }).catch(e => toast(e.message)); return; }
  if ("newlist" in d) { NCPICK = []; NLNAME = ""; open(dNewList); setTimeout(() => $("nl")?.focus(), 50); return; }
  if ("mklist" in d) { const n = $("nl").value.trim(); if (!n) return $("nl").focus();
    // Mit ausgewählten Freunden wird es eine gemeinsame Liste (liegt auf dem Server), sonst eine eigene.
    if (ACC && NCPICK.length) { const k = NCPICK.length; b.disabled = true; srv("slNew", {n, names:NCPICK}).then(r => { NCPICK = []; NLNAME = ""; slPut(r.list); SLO = {id:r.list.id, mem:false}; open(() => dShared(r.list.id)); render(); toast(k == 1 ? "Liste angelegt, Einladung ist verschickt" : "Liste angelegt, Einladungen sind verschickt"); }).catch(e => { b.disabled = false; toast(e.message); }); return; }
    const id = "l" + Date.now(); S.lists.push({id, n, pub:false, items:[]}); save(); open(() => dList(id)); return render(); }
  if (d.list) return open(() => dList(d.list));
  if (d.pub) { const l = S.lists.find(l => l.id == d.pub); l.pub = !l.pub; if (!l.pub) soGone("L" + l.id); toast(l.pub ? "Liste ist jetzt öffentlich" : "Liste ist jetzt privat"); return upd(); }
  if (d.lf) { const k = d.lf; if (k == "movie" || k == "tv") LF.kind = LF.kind == k ? "" : k; else LF[k] = !LF[k]; refreshSheet(); if ((k == "subs" || k == "short") && LF[k]) { const l = S.lists.find(l => l.id == LF.id); if (l) listInfo(l); } return; }
  if (d.lnum) { const l = S.lists.find(l => l.id == d.lnum); if (!l) return; l.num = !l.num; return upd(); }
  if ("lord" in d) { LORD = !LORD; return refreshSheet(); }
  if ("lfo" in d) { LF.fo = !LF.fo; if (LF.fo) LF.oo = false; return refreshSheet(); }
  if ("loo" in d) { LF.oo = !LF.oo; if (LF.oo) LF.fo = false; return refreshSheet(); }
  if ("lfx" in d) { Object.assign(LF, {kind:"", unseen:false, subs:false, short:false, genre:0}); refreshSheet(); return document.querySelector("[data-lfo]")?.focus({preventScroll:true}); }
  if (d.lmv) { const l = S.lists.find(l => l.id == LF.id), i = l ? l.items.indexOf(d.lmv) : -1, k = i + +d.dir; if (i < 0 || k < 0 || k >= l.items.length) return; [l.items[i], l.items[k]] = [l.items[k], l.items[i]]; upd(); const sel = `[data-lmv="${CSS.escape(d.lmv)}"]`; return (document.querySelector(`${sel}[data-dir="${d.dir}"]:not([disabled])`) || document.querySelector(`${sel}:not([disabled])`))?.focus({preventScroll:true}); }
  if (d.duplist) { const l = S.lists.find(l => l.id == d.duplist); if (!l) return; const id = "l" + Date.now(), c = {id, n:(l.n + " (Kopie)").slice(0, 80), pub:false, items:[...l.items]}; if (l.d) c.d = l.d; if (l.num) c.num = true; if (l.s) c.s = l.s; if (l.c) c.c = l.c; S.lists.push(c); save(); render(); open(() => dList(id)); return toast("Liste dupliziert. Die Kopie ist privat."); }
  if (d.dellist) { if (b.dataset.sure) { S.lists = S.lists.filter(l => l.id != d.dellist); soGone("L" + d.dellist); close(); upd(); } else { b.dataset.sure = 1; b.textContent = "Wirklich löschen?"; } }
});
// Am Handy: Tippt man ins Nachrichtenfeld, kommt die Tastatur; die Emoji-Auswahl macht dann Platz.
document.addEventListener("focusin", e => { if (e.target.id == "cm" && !finePointer() && $("chemo") && !$("chemo").hidden) emoShow(false); });
document.addEventListener("input", e => {
  if (e.target.id == "frq") { FRQ = e.target.value; const el = $("frbody"); if (el) paint(el, frBody()); if ($("frqx")) $("frqx").hidden = !FRQ; return; }
  if (e.target.dataset?.kil) { KIL[e.target.dataset.kil] = e.target.value; return; }   // Limits in der KI-Ansicht: Eingabe merken, falls neu gezeichnet wird
  if (e.target.id == "rvx" || e.target.id == "rvl") {
    const id = e.target.dataset.id; setRv(id, {[e.target.id == "rvx" ? "x" : "l"]:e.target.value.trim()});
    if ($("rvc") && e.target.id == "rvx") $("rvc").textContent = e.target.value.length + " / " + RVMAX;
    if ($("rvspl")) $("rvspl").hidden = !S.rv?.[id];   // Spoiler-Schalter erscheint, sobald Text da ist (ohne die Seite neu zu zeichnen)
    RVOK = null; if ($("rvok")) { $("rvok").hidden = !S.rv?.[id]; $("rvok").classList.remove("ok"); }
    return;
  }
  if (e.target.id == "chq") return chSearch();
  if (e.target.id == "gifq") { GIFQ = e.target.value.trim(); clearTimeout(gifT); if (GIFQ.length == 1) return; gifT = setTimeout(() => gifLoad(GIFQ), 450); return; }
  if (e.target.id == "tnq") return tnSearch(e.target.value);
  if (e.target.id == "impt") { IMP.text = e.target.value; return; }
  if (e.target.id == "q") { q = e.target.value; clearTimeout(srT); srT = setTimeout(() => { if ($("res")) { loadSearch(); renderSearch(); syncSearchUrl(); } }, 250); }
  if (e.target.id == "ln") { const l = S.lists.find(l => l.id == e.target.dataset.l); if (!l) return; l.n = e.target.value || "Ohne Namen"; save(); if (tab == "lists") render(); }
  if (e.target.id == "ld") { const l = S.lists.find(l => l.id == e.target.dataset.l); if (!l) return; const v = e.target.value.slice(0, 280); if (v.trim()) l.d = v; else delete l.d; clearTimeout(ldT); ldT = setTimeout(save, 600); return; }
});
document.addEventListener("change", async e => {
  if (e.target.id == "ls" || e.target.id == "lc") { const l = S.lists.find(l => l.id == e.target.dataset.l); if (!l) return; const k = e.target.id == "ls" ? "s" : "c"; if (e.target.value) l[k] = e.target.value; else delete l[k]; if (k == "s") LORD = false; return upd(); }
  if (e.target.id == "lg") { LF.genre = +e.target.value || 0; return refreshSheet(); }
  if (e.target.id == "sln" || e.target.id == "sld") { srv("slEdit", {id:e.target.dataset.l, [e.target.id == "sln" ? "n" : "d"]:e.target.value}).then(r => { slPut(r.list); render(); toast("Gespeichert"); }).catch(er => toast(er.message)); return; }
  if (FSEL[e.target.id]) { const [k, fn] = FSEL[e.target.id]; return setF({[k]:fn ? fn(e.target.value) : e.target.value}); }
  if (e.target.id == "avimg" && e.target.files[0]) {
    try { const file = e.target.files[0]; e.target.value = ""; const img = await cropImage(file); if (!img) return; await srv("setAvatar", {img}); AVV = String(Date.now()); try { localStorage.setItem("shemflix_avv", AVV); } catch (er) {} AVOFF.delete(ACC.name); toast("Profilbild gespeichert"); refreshSheet(); render(); } catch (err) { toast(err.message); }
    return;
  }
  if (e.target.id == "grpimg" && e.target.files[0]) {
    try { const file = e.target.files[0]; e.target.value = ""; const img = await cropImage(file); if (!img) return; NCIMG = img; if ($("ncn")) NCNAME = $("ncn").value; if ($("egn")) NCNAME = $("egn").value; refreshSheet(); } catch (err) { toast(err.message); }
  }
  if (e.target.id == "lbfile" && e.target.files.length) readFiles([...e.target.files]);
  if (e.target.id == "cc") { S.cc = e.target.value; save(); refreshSheet(); $("cc")?.focus(); }
  if (e.target.id == "wd") { const id = e.target.dataset.id, v = e.target.value; if (v && S.w[id] && v <= isoDay(Date.now())) { const [y, m, dd] = v.split("-").map(Number); S.w[id] = v == isoDay(Date.now()) ? Date.now() : new Date(y, m - 1, dd, 12).getTime(); save(); render(); toast("Datum gespeichert"); } else e.target.value = isoDay(S.w[id] || Date.now()); }
  if (e.target.id == "rvsp") { setRv(e.target.dataset.id, {sp:e.target.checked ? 1 : 0}); }
});
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id == "cf") {
    const v = $("cm").value.trim(); if (!v || !CHAT) return; $("cm").value = "";
    chatSend({f:ACC.name, x:v}, {x:v}, v);
  }
  if (e.target.id == "sof") {
    const v = $("sox").value.trim(), t = TH; if (!v || !t || t.busy) return;
    t.busy = true;
    srv("soComment", {name:t.name, tg:t.tg, x:v}).then(r => { if (TH != t) return; if ($("sox")) $("sox").value = ""; thSet(r); }).catch(er => toast(er.message)).finally(() => { t.busy = false; });
  }
  if (e.target.id == "nrf") {
    const b = e.target.querySelector("button"); if (b.disabled) return;
    b.disabled = true;
    srv("newRoom", {n:$("nrn").value.trim()}).then(x => { if ($("nrn")) $("nrn").value = ""; ROOM = x.room; RLINK = false; openRoom(x.room.id); }).catch(e => toast(e.message)).finally(() => { b.disabled = false; });
  }
  if (e.target.id == "rcf") {
    const b = e.target.querySelector("button"), v = $("rci").value.trim(), c = readCode(v); if (b.disabled) return;
    if (!v) return $("rci").focus();
    if (!c) return toast("Der Code hat 6 Zeichen, zum Beispiel K7M 4QP.");
    if (!RCODE.test(c)) { $("rci").value = ""; return openRoom(c); }
    b.disabled = true;
    joinCode(c).then(() => { if ($("rci")) $("rci").value = ""; }).catch(e => toast(e.message)).finally(() => { b.disabled = false; });
  }
  if (e.target.id == "af") {
    const n = $("afn").value.trim(), b = e.target.querySelector("button"); if (!n) return $("afn").focus();
    b.disabled = true;   // solange die Anfrage unterwegs ist
    srv("addFriend", {name:n}).then(r => { if ($("afn")) $("afn").value = ""; toast(r.status == "friends" ? "Ihr seid jetzt befreundet" : "Anfrage an " + r.name + " gesendet"); loadSocial(); }).catch(e => toast(e.message)).finally(() => { b.disabled = false; });
  }
  if (e.target.id == "delf") {
    if (DELBUSY) return;
    const pw = $("dp").value; DELBUSY = true; DELERR = ""; refreshSheet();
    srv("deleteAccount", {pw}).then(async () => {
      DELBUSY = false;
      try { const sub = await SWREG?.pushManager?.getSubscription(); await sub?.unsubscribe(); } catch (er) {}
      PUSHON = false;
      try { localStorage.removeItem("shemflix_avv"); } catch (er) {}
      setAcc(null); S = JSON.parse(JSON.stringify(EMPTY)); save(); close(); toast("Dein Konto wurde gelöscht");
    }).catch(err => { DELBUSY = false; DELERR = err.message; refreshSheet(); $("dp")?.focus(); });
  }
  if (e.target.id == "authf") {
    if (authBusy) return;
    const name = $("au").value.trim(), pw = $("ap").value; authBusy = true; authErr = ""; refreshSheet();
    srv(authMode, {name, pw}).then(r => { authBusy = false; setAcc({name:r.name, token:r.token}); close(); toast(authMode == "register" ? "Willkommen bei Shemflix, " + r.name + "!" : "Angemeldet"); syncDown().then(loadSocial); loadRooms(); const inv = pendRoom(); if (inv) setTimeout(() => goRoom(inv), 250); })
      .catch(e => { authBusy = false; authErr = e.message; refreshSheet(); if ($("au")) $("au").value = name; });
  }
});
document.addEventListener("keydown", e => {
  if (e.key == "Escape" && sheetFn) { e.preventDefault(); return close(); }
  // Fokus im Fenster halten (falls „inert“ nicht unterstützt wird)
  if (e.key == "Tab" && sheetFn) {
    const f = [...$("pane").querySelectorAll('a[href],button:not([disabled]),input,textarea,select,iframe,[tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent || x == document.activeElement);
    if (!f.length) return; const a = f[0], z = f[f.length - 1];
    if (!$("pane").contains(document.activeElement)) { e.preventDefault(); a.focus(); }
    else if (e.shiftKey && document.activeElement == a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement == z) { e.preventDefault(); a.focus(); }
  }
  // Leertaste auf Links mit Knopf-Rolle gibt es nicht; Enter auf Links funktioniert von selbst.
});
// Empfehlungen neu berechnen, wenn man nach dem Bewerten zur Startseite zurückkommt
let RECN = 0;   // nur das neueste Ergebnis zählt, auch wenn ein älteres später ankommt
const origRender = render;
render = function () { if (tab == "start" && H.recsDirty && !sheetFn) { H.recsDirty = false; const my = ++RECN; loadRecs().then(r => { if (my == RECN) { H.recs = r; renderSoon(); } }).catch(() => {}); } origRender(); };

if (/[?&](chat|tab)=/.test(location.search)) { const u = location.href; history.replaceState(null, "", location.pathname); setTimeout(() => openFromUrl(u), 300); }
route();
loadHome();
// Neuigkeiten erst prüfen, wenn die Seite steht und (mit Konto) der Stand vom Server da ist
const newsSoon = () => setTimeout(() => checkNews().catch(() => {}), 3500);
if (ACC) syncDown().then(newsSoon); else newsSoon();

/* ---------- Mitteilungen (Push) ---------- */
const PUSH_OK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let SWREG = null, PUSHON = false;
// Erst anmelden, wenn die Seite fertig geladen ist: Sonst lädt der Service Worker seine Dateien gleichzeitig mit dem ersten Seitenaufbau und bremst ihn.
const swStart = () => navigator.serviceWorker.register("/sw.js").then(r => { SWREG = r; return r.pushManager?.getSubscription(); }).then(sub => { PUSHON = !!sub && Notification.permission == "granted"; if (sub && ACC) srv("pushSub", {sub:sub.toJSON()}).catch(() => {}); }).catch(() => {});
if ("serviceWorker" in navigator) { if (document.readyState == "complete") swStart(); else addEventListener("load", swStart, {once:true}); }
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
  try { const U = new URL(u, location.origin), p = U.searchParams, rm = U.pathname.match(/^\/abstimmen\/([a-f0-9]{16})$/);
    if (rm && ACC) { doClose(true); tab = "vote"; history.replaceState(null, "", "/abstimmen"); render(); openRoom(rm[1]); }
    else if (p.get("chat") && ACC) { doClose(true); tab = "friends"; history.replaceState(null, "", "/freunde"); render(); openChat(p.get("chat")); } else if (p.get("tab")) goTab(p.get("tab")); } catch (e) {}
}
navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.open) openFromUrl(e.data.open); });

/* ---------- Wischen im Fenster ---------- */
// Nach rechts: ein Schritt zurück (Titel und Personen von überall, Chat vom linken Rand). Die vorige Ansicht liegt dabei schon darunter.
// Nach unten (ganz oben im Fenster): alles zu.
{
  const pane = $("pane"); let g = null;
  function under() {
    unUnder();
    const k = PREV.get(VKEY), v = VIEWS.get(k); if (!v || v.chat || v.fn == dRoom) return;
    const el = document.createElement("div"); el.className = "pa under"; el.inert = true; el.setAttribute("aria-hidden", "true");
    const was = [PERSON, PROF, TH, DEPTH, TRON]; [PERSON, PROF, TH, DEPTH, TRON] = [v.person, v.prof, v.th, v.n, null];
    try { el.innerHTML = v.fn(); } catch (e) { return; } finally { [PERSON, PROF, TH, DEPTH, TRON] = was; }
    pane.after(el); el.scrollTop = v.y; UNDER = {el, k};
  }
  pane.addEventListener("touchstart", e => {
    if (!sheetFn || FLING || e.touches.length != 1 || e.target.closest("input,textarea,select,iframe")) { g = null; return; }
    const t = e.touches[0], full = $("sheet").classList.contains("full"), row = e.target.closest(".row,.chips");
    if (full && row) { g = null; return; }
    g = {x:t.clientX, y:t.clientY, full, row, side:full ? t.clientX < 40 : isTitle(sheetId) || sheetFn == dPerson, top:!row && pane.scrollTop <= 0, dir:"", d:0, t:e.timeStamp};
  }, {passive:true});
  pane.addEventListener("touchmove", e => {
    if (!g) return;
    if (e.touches.length != 1) { if (g.dir) back(); g = null; return; }
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.dir) {
      if (!e.cancelable) { g = null; return; }   // der Browser scrollt schon selbst
      if (dx * dx + dy * dy < 64) return;
      if (g.side && dx > Math.abs(dy) * 1.2 && !(g.row?.scrollLeft > 2)) { g.dir = "x"; if (!g.full && DEPTH > 1) under(); }
      else if (!g.full && g.top && dy > Math.abs(dx) && !sheetKind()) g.dir = "y";   // nach unten wegziehen nur bei Fenstern, nicht bei ganzen Seiten
      else { g = null; return; }
      g.x = t.clientX; g.y = t.clientY; g.t = e.timeStamp; pane.style.transition = "none";
    }
    g.d = Math.max(0, g.dir == "x" ? t.clientX - g.x : t.clientY - g.y);
    pane.style.transform = g.dir == "x" ? `translateX(${g.d}px)` : `translateY(${g.d}px)`;
    e.preventDefault();
  }, {passive:false});
  pane.addEventListener("touchend", e => {
    if (!g?.dir) { g = null; return; }
    const x = g.dir == "x", fast = g.d > 24 && g.d / Math.max(1, e.timeStamp - g.t) > .6, far = g.d > (x ? innerWidth * .3 : 110);
    pane.style.transition = "transform .18s ease";
    if (far || fast) {
      pane.style.transform = x ? "translateX(100%)" : "translateY(100%)";
      if (!x || DEPTH < 2) $("sheet").classList.add("fling");   // Hintergrund nur aufhellen, wenn wirklich alles zugeht
      FLING = setTimeout(() => { unfling(); unUnder(); }, 1200); setTimeout(x ? close : closeAll, 170);
    }
    else back();
    g = null;
  });
  const back = () => { pane.style.transition = "transform .18s ease"; pane.style.transform = ""; setTimeout(() => { if (!FLING && !g?.dir) { pane.style.transition = ""; unUnder(); } }, 200); };
  // Anruf, Mitteilung oder Systemgeste unterbricht das Wischen: Fenster zurück an seinen Platz
  pane.addEventListener("touchcancel", () => { if (g?.dir) back(); g = null; });
}

/* ---------- Wischen zwischen den Reitern (Handy) ---------- */
// Nach links oder rechts wischen blättert zum nächsten Reiter. Die Nachbarseite liegt dabei schon daneben und folgt dem Finger;
// beim Loslassen gleitet sie ohne Unterbrechung an ihren Platz. Erst danach wird sie zur „echten“ Seite (ihre geladenen Bilder wandern mit).
// Film-Reihen und Chips scrollen weiter selbst zur Seite. Geblättert wird dort nur, wenn die Reihe in diese Richtung nicht weiter scrollen kann.
{
  const app = $("app"), order = TABS.map(t => t[0]), calm = matchMedia("(prefers-reduced-motion: reduce)");
  const EASE = "cubic-bezier(.22,.82,.24,1)";
  let s = null, peek = null, anim = null, frame = 0;
  const idx = () => order.indexOf(baseTab());
  const vw = () => document.documentElement.clientWidth;
  const htmlOf = t => { const was = tab; tab = t; try { return PAGES[t]() + foot(); } catch (e) { return ""; } finally { tab = was; } };
  const put = (el, x, ms) => { el.style.transition = ms ? `transform ${ms}ms ${EASE}` : "none"; el.style.transform = `translate3d(${Math.round(x * 10) / 10}px,0,0)`; };
  const unpeek = () => { if (peek) { peek.el.remove(); peek = null; } AFTER = null; };
  const reset = () => { app.style.transition = app.style.transform = ""; unpeek(); };
  // Nachbarseite neben die aktuelle legen (dir 1 = nächster Reiter rechts, -1 = vorheriger links)
  function mount(dir) {
    unpeek();
    const to = order[idx() + dir]; if (!to) return;
    const el = document.createElement("div"); el.className = "peek"; el.setAttribute("aria-hidden", "true"); el.inert = true;
    el.innerHTML = `<div class="peekin">${htmlOf(to)}</div>`;
    put(el, dir * vw(), 0); app.after(el);
    peek = {el, to, dir};
    AFTER = () => { if (peek) paint(peek.el.firstChild, htmlOf(peek.to)); };   // kommen Daten nach, zieht die Nachbarseite mit
  }
  const mark = t => document.querySelectorAll("#tabs a").forEach(a => { const on = a.dataset.tab == t; a.classList.toggle("a", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  // Bewegung abschließen: Nachbarseite wird zur Seite, oder alles zurück
  function settle(to) {
    clearTimeout(anim?.t); anim = null;
    if (to && peek) { DONOR = peek.el; try { goTab(to, true); } finally { DONOR = null; } }
    reset();
  }
  const draw = () => {
    frame = 0; if (!s?.on) return;
    const w = vw(), dir = s.dx < 0 ? 1 : -1, has = !!order[idx() + dir];
    if (has && peek?.dir != dir) mount(dir); else if (!has) unpeek();
    const x = has ? s.dx : Math.sign(s.dx) * Math.min(72, Math.abs(s.dx) * .22);   // am ersten und letzten Reiter nur leicht nachgeben
    put(app, x, 0); if (peek) put(peek.el, x + peek.dir * w, 0);
  };
  // Am Dokument lauschen, nicht an der Seite: Während eines Übergangs liegt die Seite verschoben, der Finger träfe sie sonst nicht.
  document.addEventListener("touchstart", e => {
    if (anim) settle(anim.to);   // läuft noch ein Übergang: sofort fertig machen, dann geht das nächste Wischen direkt los
    s = null;
    if (sheetFn || e.touches.length != 1 || wide()) return;
    const t = e.touches[0];
    if (t.clientX < 24 || t.clientX > innerWidth - 24 || e.target.closest?.("nav.tabs,.sheet,.toast,input,textarea,select")) return;
    const sc = e.target.closest?.(".row,.chips");
    s = {x:t.clientX, y:t.clientY, on:false, dx:0, v:0, lx:t.clientX, lt:e.timeStamp, sc, sl:sc ? sc.scrollLeft : 0};
  }, {passive:true});
  document.addEventListener("touchmove", e => {
    if (!s) return;
    if (e.touches.length != 1) { if (s.on) end(true); s = null; return; }
    const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (!s.on) {
      // Scrollt der Browser schon selbst (hoch/runter oder eine Reihe), mischen wir uns nicht ein, sonst ruckelt es.
      if (!e.cancelable) { s = null; return; }
      // Früh entscheiden (nach ca. 6 px), wohin die Bewegung geht, und sie dann sofort ganz übernehmen:
      // Wartet man länger, fängt das Handy selbst an zu scrollen und beides kommt sich in die Quere.
      if (dx * dx + dy * dy < 36) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.2) { s = null; return; }   // eher senkrecht: die Seite scrollt
      if (s.sc) { const el = s.sc, max = el.scrollWidth - el.clientWidth; if (Math.abs(el.scrollLeft - s.sl) > 1 || (dx < 0 ? el.scrollLeft < max - 2 : el.scrollLeft > 2)) { s = null; return; } }   // die Reihe kann in diese Richtung noch scrollen
      s.on = true; s.x = t.clientX - Math.sign(dx); s.lx = t.clientX; s.lt = e.timeStamp;   // ab hier zählen: so springt die Seite beim Start nicht (1 px Vorsprung zeigt die Richtung an)
    }
    if (e.cancelable) e.preventDefault();
    s.dx = t.clientX - s.x;
    const dt = e.timeStamp - s.lt;
    if (dt > 12) { s.v = .6 * ((t.clientX - s.lx) / dt) + .4 * s.v; s.lx = t.clientX; s.lt = e.timeStamp; }   // Tempo in px/ms, leicht geglättet
    if (!frame) frame = requestAnimationFrame(draw);
  }, {passive:false});
  function end(cancelled) {
    if (!s?.on) { s = null; return; }
    cancelAnimationFrame(frame); frame = 0; draw();
    const w = vw(), dx = s.dx, v = cancelled === true ? 0 : s.v, p = peek;
    s = null;
    const flick = Math.abs(v) > .32 && Math.sign(v) == Math.sign(dx), back = Math.abs(v) > .32 && Math.sign(v) != Math.sign(dx);
    const go = cancelled !== true && p && Math.abs(dx) > 12 && !back && (flick || Math.abs(dx) > w * .32);
    if (calm.matches) return settle(go ? p.to : null);
    const rest = go ? w - Math.abs(dx) : Math.abs(app.getBoundingClientRect().left);
    const ms = Math.round(Math.min(340, Math.max(170, rest / Math.max(Math.abs(v), .9) * 1.5)));
    put(app, go ? -p.dir * w : 0, ms); if (p) put(p.el, go ? 0 : p.dir * w, ms);
    if (go) mark(p.to);
    anim = {to:go ? p.to : null, t:setTimeout(() => settle(go ? p.to : null), ms + 40)};
  }
  document.addEventListener("touchend", end); document.addEventListener("touchcancel", () => end(true));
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
  for (const k in ROWS) if (ROWS[k].items) ROWS[k].old = true; else if (!ROWS[k].busy) delete ROWS[k];
  if (tab != "search") { SR = null; srKey = ""; }
  H.recsDirty = true;
  await loadHome();
}
document.addEventListener("visibilitychange", checkUpdate);
// App geht in den Hintergrund oder wird geschlossen: Offene Änderungen sofort hochladen. Kommt sie wieder nach vorn, Änderungen von anderen Geräten holen.
document.addEventListener("visibilitychange", () => { if (document.visibilityState == "hidden") { if (putT) putNow(true).catch(() => {}); } else if (ACC && (!synced || Date.now() - SYNCAT > 60000)) syncDown(); });
addEventListener("pagehide", () => { if (putT) putNow(true).catch(() => {}); });
// Wieder nach vorn: gespeicherte Tipps nachsehen (vielleicht auf einem anderen Gerät geholt), und ab einem neuen Tag steht oben ein anderer Titel
document.addEventListener("visibilitychange", () => { if (document.visibilityState != "visible") return; aiCheck(); if (HERO && HERO.d != isoDay(Date.now())) { H.recsDirty = true; renderSoon(); } });
// Die anonymen Zähler der Auswertung gehen mit, bevor die App in den Hintergrund rückt
document.addEventListener("visibilitychange", () => { if (document.visibilityState == "hidden") stSend(); });
addEventListener("pagehide", stSend);
setTimeout(stCheck, 4000);
addEventListener("online", () => { if (ACC && !synced) syncDown(); else if (putT) putSoon(); });
setInterval(checkUpdate, 10 * 60 * 1000);

/* ---------- Jahreszahlen korrigieren ---------- */
// Früher kamen bei manchen Filmen deutsche Kinostarts statt des Original-Erscheinungsjahrs an. Einmalig im Hintergrund nachziehen.
setTimeout(async () => {
  if (S.yfix >= 2) return;
  const ids = Object.keys(S.meta).filter(id => id[0] == "m");
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(id => api("movie/" + numOf(id)).then(d => { const m = S.meta[id]; if (m && d.release_date) { m.y = d.release_date.slice(0, 4); m.d = d.release_date; } }).catch(() => {})));
    if (document.visibilityState != "visible") await new Promise(ok => setTimeout(ok, 2000));
  }
  S.yfix = 2; save(); render();
}, 5000);

/* ---------- Fehler: kaputte Bilder und anonyme Fehlerberichte ---------- */
document.addEventListener("error", e => {
  const t = e.target; if (t?.tagName != "IMG") return;
  const p = t.closest(".poster"); if (p) p.classList.remove("img");
  t.remove();
}, true);
let ERRN = 0;
const logErr = (m, f, l) => { if (ERRN++ >= 5 || !m) return; try { navigator.sendBeacon?.("/api/log", new Blob([JSON.stringify({m:String(m), f:String(f || "").replace(location.origin, ""), l, p:location.pathname.replace(/^\/(film|serie)\/.*/, "/$1/…"), v:"3"})], {type:"application/json"})); } catch (er) {} };
addEventListener("error", e => logErr(e.message, e.filename, e.lineno));
addEventListener("unhandledrejection", e => { const r = e.reason; if (r?.name == "AbortError") return; logErr("Promise: " + (r?.message || r), r?.stack?.split("\n")[1]); });
}
