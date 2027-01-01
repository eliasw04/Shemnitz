// Konten, Freunde und Chats. Speicher: Upstash Redis (über Vercel verbunden).
import crypto from "node:crypto";
import { redis, one, getJSON, Fail, who, hasRedis, storageNames } from "./_lib.js";
import { kiStats, cleanLimits } from "./_ki.js";
import { statAdd, statGet } from "./_stat.js";
import { vapid, notify } from "./_push.js";

const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString("hex");
const NAME = /^[a-z0-9_.]{3,20}$/;
const DAY = 86400;

async function newSession(u) {
  const t = crypto.randomBytes(24).toString("hex");
  await one("SET", "session:" + t, u, "EX", 180 * DAY);
  return t;
}
async function limit(req, what, max) {
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0] || "?";
  const [n] = await redis(["INCR", `rl:${what}:${ip}`], ["EXPIRE", `rl:${what}:${ip}`, 900, "NX"]);
  if (n > max) throw new Fail("Zu viele Versuche. Bitte in 15 Minuten nochmal.", 429);
}
const befriend = (a, b) => redis(["SADD", "friends:" + a, b], ["SADD", "friends:" + b, a], ["SREM", "req:" + a, b], ["SREM", "req:" + b, a], ["SREM", "sent:" + a, b], ["SREM", "sent:" + b, a]);
const isFriend = async (a, b) => (await one("SISMEMBER", "friends:" + a, b)) == 1;
const chatOf = async (id, u) => {
  const c = await getJSON("chat:" + id);
  if (!c || !c.members.includes(u)) throw new Fail("Chat nicht gefunden", 404);
  return c;
};
// Gruppen: Wer eingeladen ist, steht in c.inv (Name → wer eingeladen hat) und wird erst mit der Zusage Mitglied.
const GROUP_MAX = 30;
const invOf = c => (c.inv && typeof c.inv == "object" ? c.inv : {});
const sysMsg = (c, f, sys, x) => { c.msgs.push({ f, sys, x, t: Date.now() }); if (c.msgs.length > 500) c.msgs = c.msgs.slice(-500); c.t = Date.now(); };
// Freunde von u einladen; liefert die Namen, die wirklich neu eingeladen wurden.
async function inviteInto(c, u, names, max = GROUP_MAX) {
  const fr = new Set((await one("SMEMBERS", "friends:" + u)) || []), inv = { ...invOf(c) }, add = [];
  for (const x of [...new Set((Array.isArray(names) ? names : []).map(x => String(x).toLowerCase()))]) {
    if (!fr.has(x) || c.members.includes(x) || inv[x] || c.members.length + Object.keys(inv).length >= max) continue;
    inv[x] = u; add.push(x);
  }
  c.inv = inv;
  return add;
}
// GIF aus dem Chat: nur Adressen vom GIF-Dienst (GIPHY), nichts Eigenes
const GIFURL = /^https:\/\/(?:media\d?|i)\.giphy\.com\/[A-Za-z0-9_\-\/.]{5,240}\.(?:webp|gif)(?:\?[A-Za-z0-9_\-=&.%]{0,300})?$/;
const cleanGif = g => {
  if (!g || typeof g != "object" || !/^[A-Za-z0-9]{5,40}$/.test(String(g.id || "")) || !GIFURL.test(String(g.u || ""))) return null;
  const w = Math.round(+g.w), h = Math.round(+g.h);
  if (!(w >= 20 && w <= 1000 && h >= 20 && h <= 2000)) return null;
  return { id: String(g.id), u: String(g.u), w, h, t: cleanText(g.t, 120), ...(GIFURL.test(String(g.s || "")) ? { s: String(g.s) } : {}) };
};
const cleanImg = v => typeof v == "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 90000 ? v : "";
// Kürzen, ohne ein Emoji in der Mitte zu zerschneiden (ein halbes Zeichenpaar wäre kein gültiger Text mehr)
const cut = (s, n) => { s = s.slice(0, n); return /[\ud800-\udbff]$/.test(s) ? s.slice(0, -1) : s; };
const cleanText = (s, n) => cut(String(s || "").replace(/[\u0000-\u001f]/g, " ").trim(), n);
const ID = /^[mt]\d{1,9}$/;
const cleanMeta = m => m && ID.test(m.id) ? { id: m.id, k: m.k == "tv" ? "tv" : "movie", t: cleanText(m.t, 200), y: cleanText(m.y, 4), g: (m.g || []).slice(0, 8).map(Number).filter(Number.isFinite), p: /^\/[\w.-]{1,80}$/.test(m.p || "") ? m.p : "", v: +m.v || 0 } : null;

/* ---------- Gemeinsam entscheiden: Runden für den Filmabend ---------- */
// Jede Runde liegt in fünf Schlüsseln, damit gleichzeitige Stimmen sich nicht gegenseitig überschreiben:
// room:<id> (Kern, schreibt nur wer die Runde leitet), :m (Mitglieder), :p (Wünsche je Person), :v (Stimmen „name film“ → 0/1/2), :r (Bewertung des Gewinners).
const ROOM_TTL = 45 * DAY, ROOM_MAX = 12, ROOM_ID = /^[a-f0-9]{16}$/;
const RK = id => ["room:" + id, "room:" + id + ":m", "room:" + id + ":p", "room:" + id + ":v", "room:" + id + ":r"];
const pairs = a => { const o = {}; for (let i = 0; i < (a || []).length; i += 2) o[a[i]] = a[i + 1]; return o; };
// Einladungscode: 6 Zeichen ohne verwechselbare (0/O, 1/I/L, 2/Z, 5/S, 8/B), fest aus der Kennung der Runde berechnet. roomcode:<Code> → Kennung.
const CODE_ABC = "ACDEFGHJKMNPQRTUVWXY34679", CODE_RE = new RegExp(`^[${CODE_ABC}]{6}$`);
const codeOf = id => [...crypto.createHash("sha256").update("runde:" + id).digest().subarray(0, 6)].map(x => CODE_ABC[x % CODE_ABC.length]).join("");
const codeKey = id => "roomcode:" + codeOf(id);
const touch = id => [...RK(id).map(k => ["EXPIRE", k, ROOM_TTL]), ["SET", codeKey(id), id, "EX", ROOM_TTL]];
async function roomLoad(id) {
  if (!ROOM_ID.test(String(id))) return null;
  const [k, km, kp, kv, kr] = RK(id);
  const [core, mem, p, v, rt] = await redis(["GET", k], ["SMEMBERS", km], ["HGETALL", kp], ["HGETALL", kv], ["HGETALL", kr]);
  if (!core) return null;
  const r = JSON.parse(core);
  r.members = [...(mem || [])].sort((a, b) => (b == r.owner) - (a == r.owner) || a.localeCompare(b));
  r.prefs = {}; for (const [u, x] of Object.entries(pairs(p))) { try { r.prefs[u] = JSON.parse(x); } catch (e) {} }
  r.votes = {}; for (const [f, x] of Object.entries(pairs(v))) { const [u, film] = f.split(" "); (r.votes[u] = r.votes[u] || {})[film] = +x; }
  r.rate = {}; for (const [u, x] of Object.entries(pairs(rt))) r.rate[u] = +x;
  return r;
}
const roomOf = async (id, u) => { const r = await roomLoad(id); if (!r || !r.members.includes(u)) throw new Fail("Diese Runde gibt es nicht (mehr).", 404); return r; };
const roomCore = r => JSON.stringify({ id: r.id, n: r.n, owner: r.owner, phase: r.phase, kind: r.kind, cands: r.cands, winner: r.winner, how: r.how, tied: r.tied || 0, t: r.t });
const cleanIdx = (a, max) => [...new Set((Array.isArray(a) ? a : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < max))];
// Auswertung: Ja zählt 2, Vielleicht 1. Ein Nein ist ein Veto, der Titel fällt aus den Treffern.
const tally = r => r.cands.map(m => {
  let yes = 0, maybe = 0, no = 0;
  for (const u of r.members) { const v = r.votes[u]?.[m.id]; if (v === 2) yes++; else if (v === 1) maybe++; else if (v === 0) no++; }
  return { id: m.id, yes, maybe, no, score: yes * 2 + maybe };
});
const ranked = t => [...t].sort((a, b) => (a.no ? 1 : 0) - (b.no ? 1 : 0) || a.no - b.no || b.score - a.score || b.yes - a.yes);
function decide(r) {
  const t = ranked(tally(r)), free = t.filter(x => !x.no), base = free.length ? free : t;   // haben alle Titel ein Veto, gewinnt der beste Kompromiss
  const top = base.filter(x => x.score == base[0].score && x.yes == base[0].yes && x.no == base[0].no);
  return { winner: top[crypto.randomInt(top.length)].id, how: !free.length ? "kompromiss" : top.length > 1 ? "los" : "klar", tied: top.length };
}
// Was ein Mitglied sehen darf: fremde Stimmen erst, wenn man selbst alles bewertet hat oder die Runde entschieden ist. Auch dann nur Summen, keine Namen.
function roomView(r, u) {
  const mine = r.votes[u] || {}, done = r.phase == "done", complete = r.cands.length > 0 && r.cands.every(m => mine[m.id] != null);
  return { id: r.id, code: codeOf(r.id), n: r.n, owner: r.owner, members: r.members, phase: r.phase, kind: r.kind, cands: r.cands, prefs: r.prefs,
    votes: mine, voted: Object.fromEntries(r.members.map(m => [m, r.cands.filter(c => r.votes[m]?.[c.id] != null).length])),
    tally: done || (r.phase == "vote" && complete) ? ranked(tally(r)) : null,
    winner: r.winner || null, how: r.how || "", tied: r.tied || 0, rate: done ? r.rate : {}, t: r.t };
}
// Jemand verlässt die Runde (oder löscht sein Konto): seine Wünsche, Stimmen und Bewertung verschwinden. Geht die Leitung, übernimmt der nächste; ist niemand mehr da, wird die Runde gelöscht.
async function roomDrop(r, u) {
  const [k, km, kp, kv, kr] = RK(r.id), rest = r.members.filter(m => m != u);
  if (!rest.length) return redis(["DEL", k, km, kp, kv, kr, codeKey(r.id)], ["SREM", "rooms:" + u, r.id]);
  const cmds = [["SREM", km, u], ["HDEL", kp, u], ["HDEL", kr, u], ["SREM", "rooms:" + u, r.id]];
  if (r.cands.length) cmds.push(["HDEL", kv, ...r.cands.map(m => u + " " + m.id)]);
  if (r.owner == u) { r.owner = rest[0]; cmds.push(["SET", k, roomCore(r), "EX", ROOM_TTL]); }
  return redis(...cmds);
}
// Entscheidungsstatistik: Zu jeder entschiedenen Runde bekommt jedes Mitglied eine kurze Zeile im eigenen Hash rstat:<name>.
// Feld „d <runde> <zeit>“: Gewinner, wie entschieden wurde, wie viele dabei waren, die eigene Stimme für den Gewinner und die eigenen Summen [Ja, Vielleicht, Nein].
// Feld „r <runde> <zeit>“: eigene Bewertung des Gewinners. Fremde Stimmen oder Namen stehen dort nie. So bleibt die Zahl auch, wenn die Runde neu gestartet wird oder abläuft.
const STAT_MAX = 150;
const statKey = r => r.id + " " + r.t;
function statCmds(r) {
  const w = r.cands.find(m => m.id == r.winner);
  if (!w) return [];
  return r.members.map(u => {
    const v = r.votes[u] || {}, a = [0, 0, 0];
    for (const m of r.cands) if (v[m.id] != null) a[2 - v[m.id]]++;
    return ["HSET", "rstat:" + u, "d " + statKey(r), JSON.stringify({ m: { id: w.id, k: w.k, t: w.t, y: w.y, g: w.g, p: w.p }, h: r.how, n: r.members.length, c: r.cands.length, v: v[w.id] ?? null, a })];
  });
}
// Aus den Zeilen die Zahlen für den Reiter „Abstimmen“. old = Felder, die über die Höchstzahl hinausgehen und gelöscht werden können.
function roomStats(raw) {
  const o = pairs(raw), rows = [];
  for (const [f, x] of Object.entries(o)) {
    if (!f.startsWith("d ")) continue;
    try { const d = JSON.parse(x), key = f.slice(2); if (d?.m?.id) rows.push({ ...d, key, t: +key.split(" ")[1] || 0, r: +o["r " + key] || 0 }); } catch (e) {}
  }
  rows.sort((a, b) => b.t - a.t);
  const old = rows.splice(STAT_MAX).flatMap(d => ["d " + d.key, "r " + d.key]);
  for (const f of Object.keys(o)) if (f.startsWith("r ") && !("d " + f.slice(2) in o)) old.push(f);   // Bewertung ohne Zeile (Runde aus der Zeit vor der Statistik)
  if (!rows.length) return { stats: null, old };
  const how = { klar: 0, los: 0, kompromiss: 0, zufall: 0 }, won = [0, 0, 0], a = [0, 0, 0], kinds = [0, 0], gc = {};
  let rated = 0, sum = 0;
  for (const d of rows) {
    if (d.h in how) how[d.h]++;
    // „Dein Ja hat gewonnen“ zählt nur echte Abstimmungen mit anderen, bei denen man für den Gewinner gestimmt hat
    if (d.h != "zufall" && d.n > 1 && [0, 1, 2].includes(d.v)) won[2 - d.v]++;
    (d.a || []).slice(0, 3).forEach((x, i) => a[i] += +x || 0);
    kinds[d.m.k == "tv" ? 1 : 0]++;
    for (const g of d.m.g || []) gc[g] = (gc[g] || 0) + 1;
    if (d.r) { rated++; sum += d.r; }
  }
  return { old, stats: { n: rows.length, since: rows[rows.length - 1].t, how, won, a, kinds, rated, avg: rated ? Math.round(sum / rated * 10) / 10 : 0,
    genres: Object.entries(gc).sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 5).map(e => [+e[0], e[1]]),
    last: rows.slice(0, 10).map(d => ({ ...d.m, d: d.t, h: d.h, r: d.r })) } };
}
// Was Freunde von einer Kritik sehen: Kurzreaktion, lange Rezension, Spoiler-Hinweis, „bearbeitet“
const rvPub = v => ({ x: String(v?.x || "").slice(0, 600), l: String(v?.l || "").slice(0, 4000), sp: v?.sp ? 1 : 0, e: +v?.e || 0 });
const cleanCand = m => { const c = cleanMeta(m); if (!c || !c.t) return null; c.fit = Math.max(0, Math.min(ROOM_MAX, Math.round(+m.fit || 0))); return c; };


/* ---------- Likes und Kommentare, Melden, Blockieren ---------- */
// Alles zu den Kritiken und öffentlichen Listen einer Person liegt in einem Hash so:<name>:
// „l <ziel> <wer>“ → Zeit (Like), „c <ziel> <id>“ → Kommentar {f, x, t}. Jeder Like und jeder Kommentar ist ein eigenes Feld, damit sich gleichzeitige Einträge nicht überschreiben.
// Ziel = Titel (m123, t45) für die Kritik dazu oder „L<Listen-ID>“ für eine öffentliche Liste.
const TG = /^(?:[mt]\d{1,9}|L\w{1,40})$/, CID = /^[a-f0-9]{12}$/, CMAX = 100, CLEN = 300;
const tgUrl = tg => (tg[0] == "m" ? "/film/" + tg.slice(1) : tg[0] == "t" ? "/serie/" + tg.slice(1) : "/?tab=lists");
function soParse(raw, hide) {
  const o = {};
  for (const [k, v] of Object.entries(pairs(raw))) {
    const [kind, tg, x] = k.split(" "), e = (o[tg] = o[tg] || { likes: [], comments: [] });
    if (kind == "l") { if (!hide?.has(x)) e.likes.push(x); }
    else { try { const c = JSON.parse(v); if (!hide?.has(c.f)) e.comments.push({ id: x, f: c.f, x: c.x, t: c.t }); } catch (err) {} }
  }
  for (const e of Object.values(o)) { e.likes.sort(); e.comments.sort((a, b) => a.t - b.t); }
  return o;
}
const soStat = (so, tg, u) => ({ lk: so[tg]?.likes.length || 0, me: so[tg]?.likes.includes(u) ? 1 : 0, nc: so[tg]?.comments.length || 0 });
// Gibt es das Ziel noch, und wie heißt es? Kritik: Text vorhanden. Liste: öffentlich (die eigene auch privat).
function soTarget(s, tg, own) {
  if (tg[0] == "L") { const l = (s.lists || []).find(l => "L" + l.id == tg); return l && (l.pub || own) ? { t: cleanText(l.n, 80), list: true, text: cleanText(l.d, 280) } : null; }
  const v = s.rv?.[tg];
  return (v?.x || v?.l) && s.meta?.[tg] ? { t: cleanText(s.meta[tg].t, 200), text: cleanText([v.x, v.l].filter(Boolean).join(" / "), 600) } : null;
}
const soGone = tg => new Fail(tg[0] == "L" ? "Diese Liste gibt es nicht mehr." : "Diese Kritik gibt es nicht mehr.", 404);
// Kritiken und Listen sehen nur Freunde (und man selbst)
async function soAccess(u, b) {
  const name = String(b.name || "").toLowerCase(), tg = String(b.tg || "");
  if (!NAME.test(name) || !TG.test(tg)) throw new Fail("Nicht gefunden", 404);
  if (name != u) {
    const [fr, st] = await redis(["SISMEMBER", "friends:" + u, name], ["GET", "state:" + name]);
    if (fr != 1) throw new Fail("Nur für Freunde sichtbar", 403);
    // Privates Profil: Kritiken und Listen sind für Freunde nicht da, also auch nicht ihre Likes und Kommentare
    let priv = false; try { priv = !!JSON.parse(st || "{}")?.priv; } catch (e) {}
    if (priv) throw new Fail("Dieses Profil ist privat.", 403);
  }
  return [name, tg];
}
// Wen u nicht sehen soll: wen u blockiert hat und wer u blockiert hat
const hidden = async u => { const [a, b] = await redis(["SMEMBERS", "block:" + u], ["SMEMBERS", "blockedby:" + u]); return new Set([...(a || []), ...(b || [])]); };
async function soThread(u, name, tg) {
  const [raw, hide] = await Promise.all([one("HGETALL", "so:" + name), hidden(u)]);
  const e = soParse(raw, hide)[tg] || { likes: [], comments: [] };
  return { name, tg, likes: e.likes, comments: e.comments };
}
// Freundschaft endet (entfernt oder blockiert): Likes und Kommentare der beiden beieinander verschwinden
async function soUnlink(a, b) {
  const [ra, rb] = await redis(["HGETALL", "so:" + a], ["HGETALL", "so:" + b]);
  const of = (raw, who) => Object.entries(pairs(raw)).filter(([k, v]) => { const p = k.split(" "); if (p[0] == "l") return p[2] == who; try { return JSON.parse(v).f == who; } catch (e) { return false; } }).map(e => e[0]);
  const da = of(ra, b), db = of(rb, a);
  if (da.length || db.length) await redis(...(da.length ? [["HDEL", "so:" + a, ...da]] : []), ...(db.length ? [["HDEL", "so:" + b, ...db]] : []));
}
// Meldungen liest nur das Konto, das bei Vercel als ADMIN_USER eingetragen ist
const isAdmin = u => !!u && u === String(process.env.ADMIN_USER || "").trim().toLowerCase();
const WHY = ["spoiler", "beleidigung", "spam", "sonstiges"];

/* ---------- Gemeinsame Listen ---------- */
// Eine Liste, die mehrere Freunde zusammen füllen: slist:<id> {id, n, d, owner, members, inv, items:[{m, by, t}], t}.
// Wie bei Gruppen: Freunde werden eingeladen und sind erst mit ihrer Zusage dabei (slists:<name> Mitglied, linv:<name> eingeladen).
const SL_MAX = 12, SL_ITEMS = 300, SL_ID = /^[a-f0-9]{16}$/;
const slOf = async (id, u) => { const l = SL_ID.test(String(id)) ? await getJSON("slist:" + id) : null; if (!l || !l.members.includes(u)) throw new Fail("Diese Liste gibt es nicht (mehr).", 404); return l; };
const slSave = l => ["SET", "slist:" + l.id, JSON.stringify(l)];
// Jemand verlässt die Liste (oder löscht sein Konto). Geht die Erstellerin, übernimmt das älteste Mitglied; ist niemand mehr da, wird die Liste gelöscht.
function slDrop(l, u) {
  const rest = l.members.filter(m => m != u);
  if (!rest.length) return [["DEL", "slist:" + l.id], ["SREM", "slists:" + u, l.id], ...Object.keys(invOf(l)).map(m => ["SREM", "linv:" + m, l.id])];
  l.members = rest; if (l.owner == u) l.owner = rest[0];
  for (const k of Object.keys(invOf(l))) if (l.inv[k] == u) l.inv[k] = l.owner;
  return [slSave(l), ["SREM", "slists:" + u, l.id]];
}

const A = {
  async register(req, b) {
    await limit(req, "reg", 10);
    const name = String(b.name || "").trim().toLowerCase(), pw = String(b.pw || "");
    if (!NAME.test(name)) throw new Fail("Benutzername: 3 bis 20 Zeichen, nur Buchstaben, Zahlen, _ und Punkt.");
    if (pw.length < 8) throw new Fail("Das Passwort braucht mindestens 8 Zeichen.");
    const salt = crypto.randomBytes(16).toString("hex");
    const ok = await one("SET", "user:" + name, JSON.stringify({ name, salt, hash: hash(pw, salt), created: Date.now() }), "NX");
    if (!ok) throw new Fail("Diesen Benutzernamen gibt es schon.");
    await one("SADD", "users", name);
    return { name, token: await newSession(name) };
  },
  async login(req, b) {
    await limit(req, "login", 20);
    const name = String(b.name || "").trim().toLowerCase(), u = NAME.test(name) && await getJSON("user:" + name);
    const ok = u && crypto.timingSafeEqual(Buffer.from(hash(String(b.pw || ""), u.salt), "hex"), Buffer.from(u.hash, "hex"));
    if (!ok) throw new Fail("Benutzername oder Passwort stimmt nicht.");
    return { name, token: await newSession(name) };
  },
  async logout(req) {
    const t = String(req.headers.authorization || "").replace(/^Bearer /, "");
    if (/^[a-f0-9]{48}$/.test(t)) await one("DEL", "session:" + t);
    return {};
  },
  async me(req) { return { name: await who(req) }; },
  // „rev“ ist der Fingerabdruck des gespeicherten Stands: Daran erkennt putState, ob inzwischen ein anderes Gerät gespeichert hat.
  async getState(req) { const u = await who(req), raw = await one("GET", "state:" + u); return { state: raw ? JSON.parse(raw) : null, rev: revOf(raw) }; },
  async putState(req, b) {
    const u = await who(req), s = JSON.stringify(b.state || {});
    if (s.length > 900000) throw new Fail("Zu viele Daten");
    const unlock = await lock("state:" + u);
    try {
      if (typeof b.rev == "string") {
        const raw = await one("GET", "state:" + u);
        if (raw && revOf(raw) != b.rev) return { conflict: true, state: JSON.parse(raw), rev: revOf(raw) };   // das Gerät führt beide Stände zusammen und schickt sie noch einmal
      }
      await one("SET", "state:" + u, s);
    } finally { await unlock(); }
    return { rev: revOf(s) };
  },
  // Mitteilungen
  async pushKey(req) { await who(req); return { key: (await vapid()).publicKey }; },
  async pushSub(req, b) {
    const u = await who(req), sub = b.sub;
    if (!sub || typeof sub.endpoint != "string" || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new Fail("Ungültig");
    const clean = { endpoint: sub.endpoint.slice(0, 1000), keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 100) } };
    const list = ((await getJSON("push:" + u)) || []).filter(s => s.endpoint != clean.endpoint);
    list.push(clean);
    await one("SET", "push:" + u, JSON.stringify(list.slice(-5)));
    return { ok: true };
  },
  async pushUnsub(req, b) {
    const u = await who(req), ep = String(b.endpoint || "");
    const list = ((await getJSON("push:" + u)) || []).filter(s => s.endpoint != ep);
    await one("SET", "push:" + u, JSON.stringify(list));
    return { ok: true };
  },
  async friends(req) {
    const u = await who(req), [fr, bl] = await redis(["SMEMBERS", "friends:" + u], ["SMEMBERS", "block:" + u]);
    return { friends: (fr || []).sort(), blocks: (bl || []).sort(), admin: isAdmin(u) };
  },
  // Freundschaftsanfrage schicken. Hat der andere mich schon angefragt, seid ihr sofort befreundet.
  async addFriend(req, b) {
    const u = await who(req), f = String(b.name || "").trim().toLowerCase();
    if (f == u) throw new Fail("Das bist du selbst 🙂");
    if (!NAME.test(f) || !(await one("EXISTS", "user:" + f))) throw new Fail("Diesen Benutzer gibt es nicht.");
    if (await isFriend(u, f)) return { name: f, status: "friends" };
    const [iBlock, blocksMe] = await redis(["SISMEMBER", "block:" + u, f], ["SISMEMBER", "block:" + f, u]);
    if (iBlock == 1) throw new Fail(`Du hast ${f} blockiert. Gib die Person zuerst in deinem Konto wieder frei.`);
    // Wer blockiert wurde, erfährt das nicht: Die Anfrage sieht verschickt aus, kommt aber nicht an.
    if (blocksMe == 1) { await one("SADD", "sent:" + u, f); return { name: f, status: "sent" }; }
    if ((await one("SISMEMBER", "req:" + u, f)) == 1) { await befriend(u, f); await notify([f], { title: "Neue Freundschaft", body: `${u} hat deine Anfrage angenommen`, url: "/?tab=friends", tag: "friend-" + u }); return { name: f, status: "friends" }; }
    const [added] = await redis(["SADD", "req:" + f, u], ["SADD", "sent:" + u, f]);
    if (added) await notify([f], { title: "Freundschaftsanfrage", body: `${u} möchte mit dir befreundet sein`, url: "/?tab=friends", tag: "req-" + u });
    return { name: f, status: "sent" };
  },
  async requests(req) {
    const u = await who(req);
    const [inc, sent] = await redis(["SMEMBERS", "req:" + u], ["SMEMBERS", "sent:" + u]);
    return { incoming: (inc || []).sort(), sent: (sent || []).sort() };
  },
  async acceptFriend(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if ((await one("SISMEMBER", "req:" + u, f)) != 1) throw new Fail("Diese Anfrage gibt es nicht mehr.");
    await befriend(u, f);
    await notify([f], { title: "Neue Freundschaft", body: `${u} hat deine Anfrage angenommen`, url: "/?tab=friends", tag: "friend-" + u });
    return { name: f };
  },
  async declineFriend(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    await redis(["SREM", "req:" + u, f], ["SREM", "sent:" + f, u]);
    return {};
  },
  async cancelRequest(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    await redis(["SREM", "sent:" + u, f], ["SREM", "req:" + f, u]);
    return {};
  },
  async removeFriend(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    await redis(["SREM", "friends:" + u, f], ["SREM", "friends:" + f, u]);
    if (NAME.test(f)) await soUnlink(u, f);
    return {};
  },
  // Blockieren: Freundschaft und Anfragen enden, die Person kann keine Anfrage mehr schicken, nicht mehr schreiben und sieht nichts mehr von mir.
  async block(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if (!NAME.test(f) || f == u) throw new Fail("Diese Person gibt es nicht.");
    const [, , , , , , , , dmId] = await redis(["SADD", "block:" + u, f], ["SADD", "blockedby:" + f, u], ["SREM", "friends:" + u, f], ["SREM", "friends:" + f, u],
      ["SREM", "req:" + u, f], ["SREM", "sent:" + f, u], ["SREM", "sent:" + u, f], ["SREM", "req:" + f, u], ["GET", "dm:" + [u, f].sort().join(":")]);
    if (dmId) await one("SREM", "chats:" + u, dmId);   // der Einzelchat verschwindet aus meiner Liste
    await soUnlink(u, f);
    return { blocks: ((await one("SMEMBERS", "block:" + u)) || []).sort() };
  },
  async unblock(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    await redis(["SREM", "block:" + u, f], ["SREM", "blockedby:" + f, u]);
    return { blocks: ((await one("SMEMBERS", "block:" + u)) || []).sort() };
  },
  // Einzelchat mit einem Freund öffnen (wird beim ersten Mal angelegt)
  async dm(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if (!(await isFriend(u, f))) throw new Fail("Nur mit Freunden möglich", 403);
    const key = "dm:" + [u, f].sort().join(":"), id = await one("GET", key);
    if (id) { const c = await getJSON("chat:" + id); if (c && c.members.includes(u)) { if (!c.members.includes(f)) { c.members.push(f); await one("SET", "chat:" + id, JSON.stringify(c)); } await redis(["SADD", "chats:" + u, id], ["SADD", "chats:" + f, id]); return { chat: c }; } }
    const nid = crypto.randomBytes(8).toString("hex"), c = { id: nid, n: "", dm: true, members: [u, f], owner: null, img: "", msgs: [], t: Date.now() };
    await redis(["SET", "chat:" + nid, JSON.stringify(c)], ["SET", key, nid], ["SADD", "chats:" + u, nid], ["SADD", "chats:" + f, nid]);
    return { chat: c };
  },
  // Was Freunde zuletzt gut bewertet haben
  async feed(req) {
    const u = await who(req), fr = (await one("SMEMBERS", "friends:" + u)) || [];
    if (!fr.length) return { items: [], mine: {} };
    const n = fr.length, all = await redis(...fr.map(f => ["GET", "state:" + f]), ...fr.map(f => ["HGETALL", "so:" + f]), ["HGETALL", "so:" + u], ["SMEMBERS", "modhide"]);
    const off = new Set(all[2 * n + 1] || []);
    const items = [];
    fr.forEach((f, i) => {
      const s = all[i] ? JSON.parse(all[i]) : null; if (!s || s.priv) return;   // privates Profil: nichts davon bei Freunden
      const so = soParse(all[n + i]);
      // bewertete Titel und Kritiken (eine Kritik geht auch ohne Sterne)
      for (const id of new Set([...Object.keys(s.r || {}), ...Object.keys(s.rv || {})])) {
        const r = +s.r?.[id] || 0, txt = (s.rv?.[id]?.x || s.rv?.[id]?.l) && !off.has(f + " " + id);
        if ((r >= 4 || txt) && s.meta?.[id]) items.push({ f, id, r, ...rvPub(txt ? s.rv[id] : null), ...(txt ? soStat(so, id, u) : {}), t: s.rv?.[id]?.t || s.rt?.[id] || s.w?.[id] || 0, m: s.meta[id] });
      }
    });
    items.sort((a, b) => b.t - a.t);
    // mine: Likes und Kommentare zu den eigenen Kritiken und Listen (für die Anzeige bei sich selbst)
    const my = soParse(all[2 * n]), mine = {};
    for (const tg of Object.keys(my)) { const st = soStat(my, tg, u); if (st.lk || st.nc) mine[tg] = st; }
    return { items: items.slice(0, 60), mine };
  },
  // Serien-Fortschritt in einer Gruppe: Serien, bei denen mindestens zwei aus der Runde Folgen abgehakt haben, und wie weit jede Person ist.
  // Gezeigt werden nur man selbst und die eigenen Freunde in der Gruppe (ohne Blockierte).
  async groupSeries(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    const [fr, off] = await Promise.all([one("SMEMBERS", "friends:" + u), hidden(u)]);
    const frs = new Set(fr || []), mem = c.members.filter(m => m == u || (frs.has(m) && !off.has(m))).slice(0, GROUP_MAX);
    const states = await redis(...mem.map(m => ["GET", "state:" + m]));
    const by = new Map();
    mem.forEach((f, i) => {
      let s = null; try { s = states[i] ? JSON.parse(states[i]) : null; } catch (e) {}
      if (s?.priv && f != u) return;   // privates Profil: Den eigenen Fortschritt sieht nur man selbst
      for (const [id, e] of Object.entries(s?.ep || {})) {
        const m = s.meta?.[id]; if (!m || !/^t\d{1,9}$/.test(id) || !(e?.n > 0)) continue;
        const o = by.get(id) || { m: { id, k: "tv", t: String(m.t || "").slice(0, 200), y: m.y || "", d: m.d || "", g: m.g || [], p: m.p || "", b: "", v: m.v || 0 }, who: [] };
        const st = s.st?.[id];
        o.who.push({ f, s: +e.s || 1, e: +e.e || 0, n: +e.n || 0, done: !!e.done, st: st == "p" || st == "a" ? st : "" });
        by.set(id, o);
      }
    });
    const items = [...by.values()].filter(o => o.who.length >= 2).sort((a, b) => b.who.length - a.who.length || a.m.t.localeCompare(b.m.t)).slice(0, 12);
    for (const o of items) o.who.sort((a, b) => b.n - a.n);
    return { items };
  },
  // Für den Suchfilter „Von Freunden“: Titel, die Freunde bewertet oder in einer öffentlichen Liste haben (ohne Merkliste, ohne private Listen)
  async friendTitles(req) {
    const u = await who(req), fr = (await one("SMEMBERS", "friends:" + u)) || [];
    if (!fr.length) return { items: [] };
    const states = await redis(...fr.map(f => ["GET", "state:" + f]));
    const by = new Map();
    const add = (id, f, s, t) => { const m = s.meta?.[id]; if (!m || !/^[mt]\d+$/.test(id)) return; const o = by.get(id) || { m: { id, k: m.k, t: m.t, y: m.y, d: m.d || "", g: m.g || [], p: m.p || "", b: "", v: m.v || 0 }, by: [], t: 0 }; if (!o.by.includes(f)) o.by.push(f); o.t = Math.max(o.t, t || 0); by.set(id, o); };
    fr.forEach((f, i) => {
      const s = states[i] ? JSON.parse(states[i]) : null; if (!s || s.priv) return;
      for (const id of Object.keys(s.r || {})) add(id, f, s, s.rt?.[id] || s.w?.[id] || 0);
      for (const l of s.lists || []) if (l.pub) for (const id of l.items || []) add(id, f, s, 0);
    });
    return { items: [...by.values()].sort((a, b) => b.by.length - a.by.length || b.t - a.t).slice(0, 300) };
  },
  async profile(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if (f != u && !(await isFriend(u, f))) throw new Fail("Nur für Freunde sichtbar", 403);
    const [st, soRaw, offRaw] = await redis(["GET", "state:" + f], ["HGETALL", "so:" + f], ["SMEMBERS", "modhide"]);
    const s = (st ? JSON.parse(st) : null) || {};
    // Privates Profil: Freunde bekommen nur den Namen. Das gilt auch für die eigene Ansicht „So sehen Freunde dein Profil“ (das eigene Profil baut die App aus dem eigenen Stand).
    if (s.priv) return { name: f, priv: true };
    const so = soParse(soRaw, f == u ? null : await hidden(u)), off = new Set(f == u ? [] : offRaw || []);
    // Öffentliche Listen in der gewählten Sortierung, mit Beschreibung und Kennzeichen „nummeriert“
    const sortL = (l, ms) => (l.s == "t" ? [...ms].sort((a, b) => String(a.t).localeCompare(String(b.t), "de")) : l.s == "r" ? [...ms].sort((a, b) => (s.r?.[b.id] || 0) - (s.r?.[a.id] || 0)) : l.s == "y" ? [...ms].sort((a, b) => (+b.y || 0) - (+a.y || 0)) : ms);
    const lists = (s.lists || []).filter(l => l.pub && !off.has(f + " L" + l.id)).map(l => ({ id: String(l.id), n: l.n, d: cleanText(l.d, 280), num: !!l.num, items: sortL(l, (l.items || []).map(id => s.meta?.[id]).filter(Boolean)), ...soStat(so, "L" + l.id, u) }));
    const top = Object.entries(s.r || {}).filter(e => s.meta?.[e[0]]).sort((a, b) => b[1] - a[1] || (s.rt?.[b[0]] || 0) - (s.rt?.[a[0]] || 0)).slice(0, 20).map(([id, r]) => ({ ...s.meta[id], r }));
    // Geschmacks-Match: gemeinsame Bewertungen vergleichen, sonst Genres
    let match = null, common = 0, dev = null, forMe = [], both = [];
    if (f != u) {
      const me = (await getJSON("state:" + u)) || {};
      const shared = Object.keys(s.r || {}).filter(id => me.r?.[id]);
      common = shared.length;
      if (common >= 3) { dev = shared.reduce((a, id) => a + Math.abs(s.r[id] - me.r[id]), 0) / common; match = Math.round(100 - dev * 25); }
      else {
        const g = st => { const o = {}; for (const [id, r] of Object.entries(st.r || {})) for (const x of st.meta?.[id]?.g || []) o[x] = (o[x] || 0) + r - 2.5; return o; };
        const a = g(s), b2 = g(me), keys = [...new Set([...Object.keys(a), ...Object.keys(b2)])];
        const dot = keys.reduce((t, k) => t + (a[k] || 0) * (b2[k] || 0), 0), na = Math.hypot(...keys.map(k => a[k] || 0)), nb = Math.hypot(...keys.map(k => b2[k] || 0));
        if (na && nb) match = Math.max(0, Math.round(50 + 50 * dot / (na * nb)));
      }
      forMe = Object.entries(s.r || {}).filter(([id, r]) => r >= 4 && !me.w?.[id] && s.meta?.[id]).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([id, r]) => ({ ...s.meta[id], r }));
      both = Object.keys(s.wl || {}).filter(id => me.wl?.[id] && s.meta?.[id]).slice(0, 15).map(id => s.meta[id]);
    }
    const reviews = Object.entries(s.rv || {}).filter(([id, v]) => (v?.x || v?.l) && s.meta?.[id] && !off.has(f + " " + id)).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 15).map(([id, v]) => ({ ...s.meta[id], r: s.r?.[id] || 0, ...rvPub(v), ts: v.t || 0, ...soStat(so, id, u) }));
    // Profil: bis zu vier Lieblingsfilme und vier Lieblingsserien (aus den Lieblingslisten, nur wenn sie öffentlich sind), zuletzt gesehen, Verteilung der Bewertungen, häufigste Genres
    const rated = Object.entries(s.r || {}).filter(e => s.meta?.[e[0]] && e[1] > 0);
    const dist = Array(10).fill(0); for (const [, r] of rated) { const i = Math.round(r * 2) - 1; if (i >= 0 && i < 10) dist[i]++; }
    const gc = {}; for (const id of new Set([...Object.keys(s.w || {}), ...Object.keys(s.r || {})])) for (const g of s.meta?.[id]?.g || []) gc[g] = (gc[g] || 0) + 1;
    // Nach der Art des Titels getrennt, nicht nach der Liste: So stimmt es auch bei Konten, deren Serien noch in der Lieblingsfilm-Liste liegen.
    const favLs = (s.lists || []).filter(l => /liebling|favorit/i.test(l.n || "") && (l.pub || f == u));
    const favM = [...new Set([favLs.find(l => !/serie/i.test(l.n)), favLs.find(l => /serie/i.test(l.n))].flatMap(l => l?.items || []))].map(id => s.meta?.[id]).filter(Boolean);
    const wl = s.wlPub || f == u ? Object.keys(s.wl || {}).filter(id => s.meta?.[id]).sort((a, b) => s.wl[b] - s.wl[a]).slice(0, 30).map(id => s.meta[id]) : null;
    return { name: f, seen: Object.keys(s.w || {}).length, lists, top, match, common, dev, forMe, both, reviews,
      rated: rated.length, avg: rated.length ? rated.reduce((a, e) => a + e[1], 0) / rated.length : 0, dist,
      genres: Object.entries(gc).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([g, n]) => [+g, n]),
      favs: favM.filter(m => m.k != "tv").slice(0, 4), favTv: favM.filter(m => m.k == "tv").slice(0, 4),
      recent: Object.keys(s.w || {}).filter(id => s.meta?.[id]).sort((a, b) => s.w[b] - s.w[a]).slice(0, 12).map(id => ({ ...s.meta[id], r: s.r?.[id] || 0 })), wl };
  },
  async chats(req) {
    const u = await who(req), [ids, gi] = await redis(["SMEMBERS", "chats:" + u], ["SMEMBERS", "ginv:" + u]);
    const all = [...(ids || []), ...(gi || [])];
    if (!all.length) return { chats: [], invites: [] };
    const raw = (await redis(...all.map(id => ["GET", "chat:" + id]))).map(v => (v ? JSON.parse(v) : null));
    const chats = raw.slice(0, (ids || []).length).filter(c => c && c.members.includes(u)).map(c => ({ id: c.id, n: c.n, dm: !!c.dm, img: c.img || "", owner: c.owner, members: c.members, last: c.msgs[c.msgs.length - 1] || null, t: c.t }));
    chats.sort((a, b) => (b.t || 0) - (a.t || 0));
    // offene Gruppeneinladungen; verwaiste Einträge (Gruppe gelöscht, Einladung zurückgezogen) räumen sich dabei auf
    const invites = [], stale = [];
    raw.slice((ids || []).length).forEach((c, i) => { if (c && invOf(c)[u] && !c.members.includes(u)) invites.push({ id: c.id, n: c.n, img: c.img || "", by: invOf(c)[u], members: c.members }); else stale.push(gi[i]); });
    if (stale.length) await one("SREM", "ginv:" + u, ...stale);
    return { chats, invites };
  },
  async chat(req, b) { const u = await who(req); return { chat: await chatOf(String(b.id), u) }; },
  async newChat(req, b) {
    const u = await who(req), n = cleanText(b.n, 60) || "Filmabend";
    const img = cleanImg(b.img);
    const id = crypto.randomBytes(8).toString("hex"), c = { id, n, members: [u], owner: u, img, inv: {}, msgs: [], t: Date.now() };
    // Niemand wird einfach hinzugefügt: Freunde bekommen eine Einladung und treten erst mit ihrer Zusage bei.
    const add = await inviteInto(c, u, b.members);
    if (!add.length) throw new Fail("Wähle mindestens einen Freund aus.");
    await redis(["SET", "chat:" + id, JSON.stringify(c)], ["SADD", "chats:" + u, id], ...add.map(m => ["SADD", "ginv:" + m, id]));
    await notify(add, { title: "Einladung in eine Gruppe", body: `${u} lädt dich in „${n}“ ein`, url: "/?tab=friends", tag: "ginv-" + id });
    return { chat: c };
  },
  async send(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    if (c.dm) { const o = c.members.find(m => m != u); if (o) { const [x1, x2] = await redis(["SISMEMBER", "block:" + u, o], ["SISMEMBER", "block:" + o, u]); if (x1 == 1 || x2 == 1) throw new Fail("Du kannst dieser Person nicht schreiben.", 403); } }
    const meta = cleanMeta(b.film), gif = meta ? null : cleanGif(b.gif), x = gif ? "GIF" : cleanText(b.x, 1000);
    if (b.gif && !gif && !meta) throw new Fail("Dieses GIF kann nicht geschickt werden.");
    if (!meta && !x) throw new Fail("Leere Nachricht");
    c.msgs.push(meta ? { f: u, film: meta.id, m: meta, v: {}, t: Date.now() } : gif ? { f: u, gif, x, t: Date.now() } : { f: u, x, t: Date.now() });
    if (c.msgs.length > 500) c.msgs = c.msgs.slice(-500);
    c.t = Date.now();
    await one("SET", "chat:" + c.id, JSON.stringify(c));
    await req.unlock?.();   // gespeichert: Das Verschicken der Mitteilungen soll niemanden aufhalten
    await notify(c.members.filter(m => m != u), { title: c.dm ? u : `${u} in „${c.n}“`, body: meta ? `schlägt „${meta.t}“ vor` : cut(x, 140), url: "/?chat=" + c.id, tag: "chat-" + c.id });
    return { chat: c };
  },
  // Schlüssel für die GIF-Suche. Der GIF-Dienst verlangt, dass die App direkt bei ihm sucht (nicht über unseren Server); nur Angemeldete bekommen ihn.
  // Leerzeichen, Zeilenumbruch oder Anführungszeichen um den eingetragenen Schlüssel (passiert beim Einfügen leicht) stören nicht.
  async gifKey(req) { await who(req); const k = String(process.env.GIPHY_KEY || "").trim().replace(/^["']+|["']+$/g, "").trim(); return { key: /^[A-Za-z0-9]{16,64}$/.test(k) ? k : "" }; },
  async vote(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u), m = c.msgs[+b.i];
    if (!m || !m.film) throw new Fail("Vorschlag nicht gefunden");
    m.v = m.v || {};
    if (+b.v === 1 || +b.v === -1) m.v[u] = +b.v; else delete m.v[u];
    await one("SET", "chat:" + c.id, JSON.stringify(c));
    return { chat: c };
  },
  // Eigenes Profilbild setzen oder entfernen
  async setAvatar(req, b) {
    const u = await who(req), img = cleanImg(b.img);
    if (b.img && !img) throw new Fail("Das Bild ist zu groß oder hat ein falsches Format.");
    await (img ? one("SET", "avatar:" + u, img) : one("DEL", "avatar:" + u));
    return { ok: true };
  },
  // Ersteller ändert Name oder Bild
  async updateChat(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    if (c.dm) throw new Fail("Einzelchats kann man nicht bearbeiten.", 403);
    if (c.owner && c.owner != u) throw new Fail("Nur wer die Gruppe erstellt hat, kann sie bearbeiten.", 403);
    if (b.n != null) c.n = cleanText(b.n, 60) || c.n;
    if (b.img !== undefined) c.img = cleanImg(b.img);
    const add = Array.isArray(b.add) ? await inviteInto(c, u, b.add) : [];   // ältere App-Version: „dazuholen“ wird zur Einladung
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ...add.map(m => ["SADD", "ginv:" + m, c.id]));
    if (add.length) await notify(add, { title: "Einladung in eine Gruppe", body: `${u} lädt dich in „${c.n}“ ein`, url: "/?tab=friends", tag: "ginv-" + c.id });
    return { chat: c };
  },
  // Jedes Mitglied kann eigene Freunde einladen. Mitglied wird man erst mit der Zusage.
  async inviteToChat(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    if (c.dm) throw new Fail("In Einzelchats kann man niemanden einladen.", 403);
    const add = await inviteInto(c, u, b.names);
    if (!add.length) throw new Fail(c.members.length + Object.keys(invOf(c)).length >= GROUP_MAX ? "Die Gruppe ist voll (höchstens 30 Personen)." : "Wähle mindestens einen Freund aus, der noch nicht dabei ist.");
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ...add.map(m => ["SADD", "ginv:" + m, c.id]));
    await notify(add, { title: "Einladung in eine Gruppe", body: `${u} lädt dich in „${c.n}“ ein`, url: "/?tab=friends", tag: "ginv-" + c.id });
    return { chat: c, invited: add };
  },
  // Einladung annehmen oder ablehnen
  async answerInvite(req, b) {
    const u = await who(req), id = String(b.id), c = /^[a-f0-9]{16}$/.test(id) ? await getJSON("chat:" + id) : null;
    if (!c || !invOf(c)[u]) { if (/^[a-f0-9]{16}$/.test(id)) await one("SREM", "ginv:" + u, id); throw new Fail("Diese Einladung gibt es nicht mehr.", 404); }
    delete c.inv[u];
    if (!b.yes) { await redis(["SET", "chat:" + id, JSON.stringify(c)], ["SREM", "ginv:" + u, id]); return {}; }
    if (c.members.length >= GROUP_MAX) throw new Fail("Die Gruppe ist voll (höchstens 30 Personen).");
    if (!c.members.includes(u)) c.members.push(u);
    sysMsg(c, u, "join", "ist der Gruppe beigetreten");
    await redis(["SET", "chat:" + id, JSON.stringify(c)], ["SADD", "chats:" + u, id], ["SREM", "ginv:" + u, id]);
    return { chat: c };
  },
  // Einladung zurückziehen: wer eingeladen hat oder wer die Gruppe erstellt hat
  async uninvite(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u), f = String(b.name || "").toLowerCase();
    if (!invOf(c)[f]) throw new Fail("Diese Einladung gibt es nicht mehr.", 404);
    if (c.owner != u && c.inv[f] != u) throw new Fail("Das kann nur, wer eingeladen oder die Gruppe erstellt hat.", 403);
    delete c.inv[f];
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ["SREM", "ginv:" + f, c.id]);
    return { chat: c };
  },
  // Mitglied entfernen: nur wer die Gruppe erstellt hat
  async kick(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u), f = String(b.name || "").toLowerCase();
    if (c.dm || c.owner != u) throw new Fail("Nur wer die Gruppe erstellt hat, kann Mitglieder entfernen.", 403);
    if (f == u || !c.members.includes(f)) throw new Fail("Dieses Mitglied gibt es nicht.", 404);
    c.members = c.members.filter(m => m != f);
    sysMsg(c, f, "kick", "wurde aus der Gruppe entfernt");
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ["SREM", "chats:" + f, c.id]);
    return { chat: c };
  },
  // Film im Chat bewerten. Wer bewertet, hat ihn gesehen; „Zusammen geschaut“ entscheidet chatSeen.
  async rateInChat(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u), m = c.msgs[+b.i];
    if (!m || !m.film) throw new Fail("Vorschlag nicht gefunden");
    const r = +b.r;
    m.gr = m.gr || {};
    if (r >= 0.5 && r <= 5) m.gr[u] = Math.round(r * 2) / 2; else delete m.gr[u];
    c.t = Date.now();
    await one("SET", "chat:" + c.id, JSON.stringify(c));
    return { chat: c };
  },
  // „Zusammen geschaut“: Ein im Chat vorgeschlagener Titel zählt erst, wenn alle Mitglieder ihn gesehen haben (mindestens zwei Personen).
  // Als gesehen zählt, wer ihn im eigenen Konto als gesehen abgehakt oder hier im Chat bewertet hat. Bei privatem Profil zählt nur die Bewertung im Chat,
  // denn was jemand dort gesehen hat, bleibt für andere unsichtbar. Ist es einmal so weit, bleibt der Titel eingetragen (tg = seit wann), auch wenn später jemand dazukommt.
  async chatSeen(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    const films = [...new Set(c.msgs.filter(m => m.film).map(m => m.film))], mem = c.members.slice(0, GROUP_MAX);
    if (!films.length) return { chat: c, seen: {} };
    const raw = await redis(...mem.map(m => ["GET", "state:" + m]));
    // mine: was die App gerade als gesehen kennt (ihr Stand wird erst kurz danach hochgeladen)
    const mine = new Set(Array.isArray(b.mine) ? b.mine.slice(0, 600).map(String) : []);
    const seen = new Map(films.map(f => [f, new Set()]));
    mem.forEach((m, i) => {
      let s = null; try { s = raw[i] ? JSON.parse(raw[i]) : null; } catch (e) {}
      if (s?.priv) return;
      for (const f of films) if (s?.w?.[f] || (m == u && mine.has(f))) seen.get(f).add(m);
    });
    for (const m of c.msgs) if (m.film) for (const n of Object.keys(m.gr || {})) if (mem.includes(n)) seen.get(m.film).add(n);
    const hit = mem.length >= 2 ? films.filter(f => mem.every(m => seen.get(f).has(m))) : [];
    let chat = c;
    if (hit.some(f => c.msgs.some(m => m.film == f && !m.tg))) {
      chat = await chatOf(c.id, u);   // frisch lesen, damit eine gerade eingetroffene Nachricht nicht verloren geht
      const now = Date.now();
      for (const m of chat.msgs) if (m.film && hit.includes(m.film) && !m.tg) m.tg = now;
      await one("SET", "chat:" + chat.id, JSON.stringify(chat));
    }
    return { chat, seen: Object.fromEntries(films.map(f => [f, mem.filter(m => seen.get(f).has(m))])) };
  },
  async leaveChat(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    c.members = c.members.filter(m => m != u);
    // Letzte Person geht: Gruppe samt offenen Einladungen löschen. Sonst rückt das älteste Mitglied nach, wenn die Erstellerin geht.
    if (!c.dm && !c.members.length) { await redis(["DEL", "chat:" + c.id], ["SREM", "chats:" + u, c.id], ...Object.keys(invOf(c)).map(m => ["SREM", "ginv:" + m, c.id])); return {}; }
    if (!c.dm) { if (c.owner == u) c.owner = c.members[0]; sysMsg(c, u, "leave", "hat die Gruppe verlassen"); }
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ["SREM", "chats:" + u, c.id]);
    return {};
  },
  /* ---------- Likes und Kommentare ---------- */
  async soThread(req, b) { const u = await who(req), [name, tg] = await soAccess(u, b); return soThread(u, name, tg); },
  async soLike(req, b) {
    const u = await who(req), [name, tg] = await soAccess(u, b), key = `l ${tg} ${u}`;
    if (!b.on) { await one("HDEL", "so:" + name, key); return { ok: true }; }
    const t = soTarget((await getJSON("state:" + name)) || {}, tg, name == u);
    if (!t) throw soGone(tg);
    const fresh = await one("HSETNX", "so:" + name, key, String(Date.now()));
    if (fresh == 1 && name != u) await notify([name], { title: "Gefällt " + u, body: t.list ? `${u} gefällt deine Liste „${t.t}“` : `${u} gefällt deine Kritik zu „${t.t}“`, url: tgUrl(tg), tag: `like-${tg}-${u}` });
    return { ok: true };
  },
  async soComment(req, b) {
    const u = await who(req), [name, tg] = await soAccess(u, b), x = cleanText(b.x, CLEN);
    if (!x) throw new Fail("Leerer Kommentar");
    await limit(req, "soc", 60);
    const [st, raw] = await redis(["GET", "state:" + name], ["HGETALL", "so:" + name]);
    const t = soTarget(st ? JSON.parse(st) : {}, tg, name == u), old = soParse(raw)[tg]?.comments || [];
    if (!t) throw soGone(tg);
    if (old.length >= CMAX) throw new Fail("Hier stehen schon sehr viele Kommentare. Mehr gehen nicht.");
    await one("HSET", "so:" + name, `c ${tg} ${crypto.randomBytes(6).toString("hex")}`, JSON.stringify({ f: u, x, t: Date.now() }));
    // Mitteilung an die Person, der die Kritik oder Liste gehört. Antwortet sie selbst, erfahren es alle, die dort schon geschrieben haben.
    const hide = await hidden(u), to = (name != u ? [name] : [...new Set(old.map(c => c.f))].slice(0, 20)).filter(f => f != u && !hide.has(f));
    await notify(to, { title: t.list ? `Kommentar zur Liste „${t.t}“` : `Kommentar zur Kritik von „${t.t}“`, body: `${u}: ${cut(x, 120)}`, url: tgUrl(tg), tag: `soc-${name}-${tg}` });
    return soThread(u, name, tg);
  },
  // Kommentar löschen: wer ihn geschrieben hat oder wem die Kritik bzw. Liste gehört
  async soDelComment(req, b) {
    const u = await who(req), [name, tg] = await soAccess(u, b), cid = String(b.cid || "");
    let c = null; try { c = CID.test(cid) ? JSON.parse(await one("HGET", "so:" + name, `c ${tg} ${cid}`)) : null; } catch (e) {}
    if (!c) throw new Fail("Diesen Kommentar gibt es nicht mehr.", 404);
    if (c.f != u && name != u) throw new Fail("Das kann nur, wer den Kommentar geschrieben hat oder wem der Beitrag gehört.", 403);
    await one("HDEL", "so:" + name, `c ${tg} ${cid}`);
    return soThread(u, name, tg);
  },
  // Eigene Kritik gelöscht oder Liste gelöscht bzw. nicht mehr öffentlich: Likes und Kommentare dazu entfernen
  async soClear(req, b) {
    const u = await who(req), tg = String(b.tg || "");
    if (!TG.test(tg)) return {};
    const keys = Object.keys(pairs(await one("HGETALL", "so:" + u))).filter(k => k.split(" ")[1] == tg);
    if (keys.length) await one("HDEL", "so:" + u, ...keys);
    return {};
  },
  // Melden: Die Meldung wird mit dem gemeldeten Text gespeichert (höchstens 500). Ausblenden für die meldende Person macht die App.
  async report(req, b) {
    const u = await who(req), [name, tg] = await soAccess(u, b), cid = String(b.cid || "");
    await limit(req, "report", 20);
    const [st, craw] = await redis(["GET", "state:" + name], ["HGET", "so:" + name, `c ${tg} ${CID.test(cid) ? cid : "-"}`]);
    let about = name, text = "", kind = tg[0] == "L" ? "liste" : "kritik";
    if (cid) { let c = null; try { c = JSON.parse(craw); } catch (e) {} if (!c) throw new Fail("Diesen Kommentar gibt es nicht mehr.", 404); about = c.f; text = c.x; kind = "kommentar"; }
    else { const t = soTarget(st ? JSON.parse(st) : {}, tg, false); if (!t) throw soGone(tg); text = (t.list ? t.t + (t.text ? ": " + t.text : "") : t.text); }
    if (about == u) throw new Fail("Eigene Beiträge kannst du einfach löschen.");
    const rep = { id: crypto.randomBytes(6).toString("hex"), by: u, about, owner: name, tg, cid: cid || "", kind, why: WHY.includes(b.why) ? b.why : "sonstiges", text: cut(String(text || ""), 600), t: Date.now() };
    await redis(["LPUSH", "reports", JSON.stringify(rep)], ["LTRIM", "reports", 0, 499]);
    return { ok: true };
  },
  async reports(req) {
    const u = await who(req);
    if (!isAdmin(u)) throw new Fail("Nicht erlaubt", 403);
    return { items: ((await one("LRANGE", "reports", 0, 99)) || []).map(x => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) };
  },
  // Meldung abschließen. remove: den gemeldeten Kommentar löschen bzw. die Kritik oder Liste für alle außer der Verfasserin ausblenden.
  async reportDone(req, b) {
    const u = await who(req);
    if (!isAdmin(u)) throw new Fail("Nicht erlaubt", 403);
    const all = (await one("LRANGE", "reports", 0, 499)) || [], raw = all.find(x => { try { return JSON.parse(x).id === String(b.id); } catch (e) { return false; } });
    if (!raw) return { ok: true };
    const r = JSON.parse(raw), cmds = [["LREM", "reports", 0, raw]];
    if (b.remove && NAME.test(r.owner) && TG.test(r.tg)) cmds.push(r.cid ? ["HDEL", "so:" + r.owner, `c ${r.tg} ${r.cid}`] : ["SADD", "modhide", r.owner + " " + r.tg]);
    await redis(...cmds);
    return { ok: true };
  },
  /* ---------- Anonyme Auswertung der Empfehlungen ---------- */
  // Nimmt Zähler aus der App entgegen. Bewusst ohne Anmeldung und ohne who(): Der Server soll nicht wissen, von wem die Zahlen kommen.
  async stat(req, b) {
    await limit(req, "stat", 240);   // Schutz vor Unsinn: Wer die Adresse mit Meldungen flutet, wird eine Viertelstunde nicht mehr gezählt
    await statAdd(b.ev);
    return { ok: true };
  },
  // Summen der letzten 90 Tage (nur Admin)
  async recStats(req) {
    const u = await who(req);
    if (!isAdmin(u)) throw new Fail("Nicht erlaubt", 403);
    return statGet();
  },
  /* ---------- KI-Kosten (nur Admin) ---------- */
  // Tokens und geschätzte Kosten der letzten 30 Tage, dazu die Tageslimits
  async kiStats(req) {
    const u = await who(req);
    if (!isAdmin(u)) throw new Fail("Nicht erlaubt", 403);
    return kiStats(30);
  },
  // Tageslimits ändern (je Person und für alle zusammen)
  async kiLimits(req, b) {
    const u = await who(req);
    if (!isAdmin(u)) throw new Fail("Nicht erlaubt", 403);
    const L = cleanLimits(b.limits);
    await one("SET", "kicfg", JSON.stringify(L));
    return { limits: L };
  },
  /* ---------- Gemeinsame Listen ---------- */
  async slists(req) {
    const u = await who(req), [ids, inv] = await redis(["SMEMBERS", "slists:" + u], ["SMEMBERS", "linv:" + u]);
    const a = ids || [], i2 = inv || [];
    if (!a.length && !i2.length) return { lists: [], invites: [] };
    const raw = (await redis(...[...a, ...i2].map(id => ["GET", "slist:" + id]))).map(v => (v ? JSON.parse(v) : null));
    const lists = raw.slice(0, a.length).filter(l => l && l.members.includes(u)).sort((x, y) => (y.t || 0) - (x.t || 0));
    const invites = [], stale = [];
    raw.slice(a.length).forEach((l, i) => { if (l && invOf(l)[u] && !l.members.includes(u)) invites.push({ id: l.id, n: l.n, by: invOf(l)[u], members: l.members, count: l.items.length }); else stale.push(i2[i]); });
    if (stale.length) await one("SREM", "linv:" + u, ...stale);
    return { lists, invites };
  },
  async slNew(req, b) {
    const u = await who(req), n = cleanText(b.n, 80);
    if (!n) throw new Fail("Gib der Liste einen Namen.");
    await limit(req, "sl", 30);
    const id = crypto.randomBytes(8).toString("hex"), l = { id, n, d: "", owner: u, members: [u], inv: {}, items: [], t: Date.now() };
    const add = await inviteInto(l, u, b.names, SL_MAX);
    if (!add.length) throw new Fail("Wähle mindestens einen Freund aus.");
    await redis(slSave(l), ["SADD", "slists:" + u, id], ...add.map(m => ["SADD", "linv:" + m, id]));
    await notify(add, { title: "Einladung zu einer Liste", body: `${u} lädt dich zur gemeinsamen Liste „${n}“ ein`, url: "/?tab=lists", tag: "linv-" + id });
    return { list: l };
  },
  // Name und Beschreibung ändert, wer die Liste erstellt hat
  async slEdit(req, b) {
    const u = await who(req), l = await slOf(b.id, u);
    if (l.owner != u) throw new Fail("Nur wer die Liste erstellt hat, kann Name und Beschreibung ändern.", 403);
    if (b.n != null) l.n = cleanText(b.n, 80) || l.n;
    if (b.d != null) l.d = cleanText(b.d, 280);
    await redis(slSave(l));
    return { list: l };
  },
  // Titel hinzufügen oder entfernen darf jedes Mitglied
  async slAdd(req, b) {
    const u = await who(req), l = await slOf(b.id, u), m = cleanMeta(b.film);
    if (!m || !m.t) throw new Fail("Dieser Titel kann nicht hinzugefügt werden.");
    if (l.items.some(x => x.m.id == m.id)) return { list: l };
    if (l.items.length >= SL_ITEMS) throw new Fail("Die Liste ist voll (höchstens 300 Titel).");
    l.items.push({ m, by: u, t: Date.now() }); l.t = Date.now();
    await redis(slSave(l));
    await req.unlock?.();
    await notify(l.members.filter(x => x != u), { title: l.n, body: `${u} hat „${m.t}“ hinzugefügt`, url: "/?tab=lists", tag: "sl-" + l.id });
    return { list: l };
  },
  async slRemove(req, b) {
    const u = await who(req), l = await slOf(b.id, u), n = l.items.length;
    l.items = l.items.filter(x => x.m.id != String(b.film));
    if (l.items.length != n) { l.t = Date.now(); await redis(slSave(l)); }
    return { list: l };
  },
  async slInvite(req, b) {
    const u = await who(req), l = await slOf(b.id, u), add = await inviteInto(l, u, b.names, SL_MAX);
    if (!add.length) throw new Fail(l.members.length + Object.keys(invOf(l)).length >= SL_MAX ? "Die Liste ist voll (höchstens 12 Personen)." : "Wähle mindestens einen Freund aus, der noch nicht dabei ist.");
    await redis(slSave(l), ...add.map(m => ["SADD", "linv:" + m, l.id]));
    await notify(add, { title: "Einladung zu einer Liste", body: `${u} lädt dich zur gemeinsamen Liste „${l.n}“ ein`, url: "/?tab=lists", tag: "linv-" + l.id });
    return { list: l, invited: add };
  },
  async slAnswer(req, b) {
    const u = await who(req), id = String(b.id), l = SL_ID.test(id) ? await getJSON("slist:" + id) : null;
    if (!l || !invOf(l)[u]) { if (SL_ID.test(id)) await one("SREM", "linv:" + u, id); throw new Fail("Diese Einladung gibt es nicht mehr.", 404); }
    delete l.inv[u];
    if (!b.yes) { await redis(slSave(l), ["SREM", "linv:" + u, id]); return {}; }
    if (l.members.length >= SL_MAX) throw new Fail("Die Liste ist voll (höchstens 12 Personen).");
    if (!l.members.includes(u)) l.members.push(u);
    await redis(slSave(l), ["SADD", "slists:" + u, id], ["SREM", "linv:" + u, id]);
    return { list: l };
  },
  async slUninvite(req, b) {
    const u = await who(req), l = await slOf(b.id, u), f = String(b.name || "").toLowerCase();
    if (!invOf(l)[f]) throw new Fail("Diese Einladung gibt es nicht mehr.", 404);
    if (l.owner != u && l.inv[f] != u) throw new Fail("Das kann nur, wer eingeladen oder die Liste erstellt hat.", 403);
    delete l.inv[f];
    await redis(slSave(l), ["SREM", "linv:" + f, l.id]);
    return { list: l };
  },
  async slKick(req, b) {
    const u = await who(req), l = await slOf(b.id, u), f = String(b.name || "").toLowerCase();
    if (l.owner != u) throw new Fail("Nur wer die Liste erstellt hat, kann Mitglieder entfernen.", 403);
    if (f == u || !l.members.includes(f)) throw new Fail("Dieses Mitglied gibt es nicht.", 404);
    l.members = l.members.filter(m => m != f);
    await redis(slSave(l), ["SREM", "slists:" + f, l.id]);
    return { list: l };
  },
  async slLeave(req, b) {
    const u = await who(req), l = await slOf(b.id, u);
    await redis(...slDrop(l, u));
    return {};
  },
  /* ---------- Gemeinsam entscheiden ---------- */
  async rooms(req) {
    const u = await who(req), [mem, raw] = await redis(["SMEMBERS", "rooms:" + u], ["HGETALL", "rstat:" + u]);
    const ids = (mem || []).filter(id => ROOM_ID.test(id)), { stats, old } = roomStats(raw);
    if (old.length) await one("HDEL", "rstat:" + u, ...old);
    if (!ids.length) return { rooms: [], stats };
    const all = await Promise.all(ids.map(roomLoad));
    const gone = ids.filter((id, i) => !all[i] || !all[i].members.includes(u));
    if (gone.length) await one("SREM", "rooms:" + u, ...gone);
    const rooms = all.filter(r => r && r.members.includes(u)).map(r => ({ id: r.id, n: r.n, owner: r.owner, members: r.members, phase: r.phase, t: r.t,
      todo: r.phase == "prefs" ? !r.prefs[u] : r.phase == "vote" ? !r.cands.every(m => r.votes[u]?.[m.id] != null) : false,
      winner: r.winner ? r.cands.find(m => m.id == r.winner) || null : null }));
    rooms.sort((a, b) => (b.t || 0) - (a.t || 0));
    return { rooms, stats };
  },
  async newRoom(req, b) {
    const u = await who(req);
    await limit(req, "room", 30);
    // Ist der Code zufällig schon vergeben, eine neue Kennung ziehen
    let id; do id = crypto.randomBytes(8).toString("hex"); while ((await one("SET", codeKey(id), id, "EX", ROOM_TTL, "NX")) !== "OK");
    const r = { id, n: cleanText(b.n, 40) || "Filmabend", owner: u, phase: "prefs", kind: "movie", cands: [], winner: null, how: "", tied: 0, t: Date.now(), members: [u], prefs: {}, votes: {}, rate: {} };
    const [k, km] = RK(id);
    await redis(["SET", k, roomCore(r), "EX", ROOM_TTL], ["SADD", km, u], ["EXPIRE", km, ROOM_TTL], ["SADD", "rooms:" + u, id]);
    return { room: roomView(r, u) };
  },
  // Runde öffnen, über die Kennung oder den Einladungscode. Wer Link oder Code hat und angemeldet ist, kommt mit join dazu.
  async room(req, b) {
    const u = await who(req);
    let id = b.id;
    if (b.code != null) {
      await limit(req, "rcode", 60);   // Codes durchprobieren lohnt sich nicht
      const c = String(b.code).toUpperCase();
      id = CODE_RE.test(c) ? await one("GET", "roomcode:" + c) : null;
      if (!id) throw new Fail("Zu diesem Code gibt es keine Runde. Stimmen alle Zeichen?", 404);
    }
    const r = await roomLoad(id);
    if (!r) throw new Fail("Diese Runde gibt es nicht (mehr).", 404);
    if (!r.members.includes(u)) {
      if (!b.join) throw new Fail("Du bist nicht in dieser Runde.", 403);
      if (r.members.length >= ROOM_MAX) throw new Fail("Diese Runde ist schon voll.", 403);
      if ((await one("SISMEMBER", "block:" + r.owner, u)) == 1) throw new Fail("Diese Runde gibt es nicht (mehr).", 404);
      await redis(["SADD", RK(r.id)[1], u], ["SADD", "rooms:" + u, r.id], ...touch(r.id));
      r.members.push(u);
      await notify([r.owner], { title: r.n, body: `${u} ist jetzt dabei`, url: "/abstimmen/" + r.id, tag: "room-" + r.id });
    } else if (b.join && b.code == null) await redis(...touch(r.id));   // Runden von früher bekommen so ihren Code
    return { room: roomView(r, u) };
  },
  // Eigene Wünsche: Stimmung, Zeit, Genres (Positionen in den Listen der App)
  async roomPrefs(req, b) {
    const u = await who(req), r = await roomOf(b.id, u);
    if (r.phase != "prefs") throw new Fail("Die Abstimmung läuft schon.");
    const p = { moods: cleanIdx(b.prefs?.moods, 12), genres: cleanIdx(b.prefs?.genres, 30), time: cleanIdx([b.prefs?.time], 4)[0] ?? 2 };
    await redis(["HSET", RK(r.id)[2], u, JSON.stringify(p)], ...touch(r.id));
    r.prefs[u] = p;
    return { room: roomView(r, u) };
  },
  // Wer die Runde erstellt hat, startet die Abstimmung mit den Vorschlägen, die die App aus allen Wünschen gebildet hat.
  // surprise: ohne Abstimmung sofort einen der Vorschläge auslosen.
  async roomStart(req, b) {
    const u = await who(req), r = await roomOf(b.id, u);
    if (r.owner != u) throw new Fail("Nur wer die Runde erstellt hat, kann starten.", 403);
    if (r.phase != "prefs") throw new Fail("Die Abstimmung läuft schon.");
    const seen = new Set(), cands = (Array.isArray(b.cands) ? b.cands : []).map(cleanCand).filter(m => m && !seen.has(m.id) && seen.add(m.id)).slice(0, 12);
    if (cands.length < 2) throw new Fail("Es wurden zu wenige passende Titel gefunden. Lockert eure Wünsche etwas.");
    const [k, , , kv, kr] = RK(r.id);
    Object.assign(r, { cands, kind: b.kind == "tv" ? "tv" : "movie", votes: {}, rate: {}, t: Date.now() });
    if (b.surprise) Object.assign(r, { phase: "done", winner: cands[crypto.randomInt(cands.length)].id, how: "zufall", tied: 0 });
    else Object.assign(r, { phase: "vote", winner: null, how: "", tied: 0 });
    await redis(["SET", k, roomCore(r), "EX", ROOM_TTL], ["DEL", kv, kr], ...touch(r.id), ...(r.phase == "done" ? statCmds(r) : []));
    const w = r.winner && cands.find(m => m.id == r.winner);
    await notify(r.members.filter(m => m != u), { title: r.n, body: w ? `Überraschung: Ihr schaut „${w.t}“` : "Die Abstimmung läuft. Stimm jetzt ab!", url: "/abstimmen/" + r.id, tag: "room-" + r.id });
    return { room: roomView(r, u) };
  },
  async roomVote(req, b) {
    const u = await who(req), r = await roomOf(b.id, u), film = String(b.film || "");
    if (r.phase != "vote") throw new Fail("Gerade wird nicht abgestimmt.");
    if (!r.cands.some(m => m.id == film)) throw new Fail("Diesen Vorschlag gibt es nicht.");
    const v = b.v === null || b.v === undefined || b.v === "" ? null : +b.v;
    if (v !== null && ![0, 1, 2].includes(v)) throw new Fail("Ungültige Stimme");
    await redis(v === null ? ["HDEL", RK(r.id)[3], u + " " + film] : ["HSET", RK(r.id)[3], u + " " + film, String(v)], ...touch(r.id));
    r.votes[u] = r.votes[u] || {}; if (v === null) delete r.votes[u][film]; else r.votes[u][film] = v;
    return { room: roomView(r, u) };
  },
  // Gewinner festlegen: beste Treffer ohne Veto; bei Gleichstand entscheidet das Los.
  async roomFinish(req, b) {
    const u = await who(req), r = await roomOf(b.id, u);
    if (r.owner != u) throw new Fail("Nur wer die Runde erstellt hat, kann den Gewinner festlegen.", 403);
    if (r.phase != "vote") throw new Fail("Gerade wird nicht abgestimmt.");
    Object.assign(r, b.surprise ? (() => { const t = tally(r), free = t.filter(x => !x.no), pool = free.length ? free : t; return { winner: pool[crypto.randomInt(pool.length)].id, how: "zufall", tied: 0 }; })() : decide(r), { phase: "done", t: Date.now() });
    await redis(["SET", RK(r.id)[0], roomCore(r), "EX", ROOM_TTL], ...touch(r.id), ...statCmds(r));
    const w = r.cands.find(m => m.id == r.winner);
    await notify(r.members.filter(m => m != u), { title: r.n, body: `Entschieden: Ihr schaut „${w?.t || ""}“`, url: "/abstimmen/" + r.id, tag: "room-" + r.id });
    return { room: roomView(r, u) };
  },
  // Nach dem Schauen: jeder bewertet den Gewinner (0,5 bis 5 Sterne)
  async roomRate(req, b) {
    const u = await who(req), r = await roomOf(b.id, u), x = +b.r;
    if (r.phase != "done") throw new Fail("Erst wenn der Gewinner feststeht.");
    const ok = x >= 0.5 && x <= 5;
    await redis(ok ? ["HSET", RK(r.id)[4], u, String(Math.round(x * 2) / 2)] : ["HDEL", RK(r.id)[4], u], ...touch(r.id),
      ok ? ["HSET", "rstat:" + u, "r " + statKey(r), String(Math.round(x * 2) / 2)] : ["HDEL", "rstat:" + u, "r " + statKey(r)]);
    if (ok) r.rate[u] = Math.round(x * 2) / 2; else delete r.rate[u];
    return { room: roomView(r, u) };
  },
  // Neue Runde mit denselben Leuten: Wünsche bleiben, Vorschläge und Stimmen werden geleert
  async roomAgain(req, b) {
    const u = await who(req), r = await roomOf(b.id, u);
    if (r.owner != u) throw new Fail("Nur wer die Runde erstellt hat, kann neu starten.", 403);
    const [k, , , kv, kr] = RK(r.id);
    Object.assign(r, { phase: "prefs", cands: [], winner: null, how: "", tied: 0, votes: {}, rate: {}, t: Date.now() });
    await redis(["SET", k, roomCore(r), "EX", ROOM_TTL], ["DEL", kv, kr], ...touch(r.id));
    return { room: roomView(r, u) };
  },
  async leaveRoom(req, b) {
    const u = await who(req), r = await roomOf(b.id, u);
    await roomDrop(r, u);
    return {};
  },
  // Konto endgültig löschen: braucht das Passwort. Entfernt alles, was zu diesem Konto gespeichert ist.
  async deleteAccount(req, b) {
    const u = await who(req);
    await limit(req, "del", 10);
    const rec = await getJSON("user:" + u);
    const ok = rec && crypto.timingSafeEqual(Buffer.from(hash(String(b.pw || ""), rec.salt), "hex"), Buffer.from(rec.hash, "hex"));
    if (!ok) throw new Fail("Das Passwort stimmt nicht.", 403);
    const [friends, inc, sent, chatIds, ginv, blk, blkBy, slIds, slInv] = await redis(["SMEMBERS", "friends:" + u], ["SMEMBERS", "req:" + u], ["SMEMBERS", "sent:" + u], ["SMEMBERS", "chats:" + u], ["SMEMBERS", "ginv:" + u],
      ["SMEMBERS", "block:" + u], ["SMEMBERS", "blockedby:" + u], ["SMEMBERS", "slists:" + u], ["SMEMBERS", "linv:" + u]);
    const cmds = [
      ...(friends || []).map(f => ["SREM", "friends:" + f, u]),
      ...(inc || []).map(f => ["SREM", "sent:" + f, u]),
      ...(sent || []).map(f => ["SREM", "req:" + f, u]),
      ...(blk || []).map(f => ["SREM", "blockedby:" + f, u]),
      ...(blkBy || []).map(f => ["SREM", "block:" + f, u]),
    ];
    // Likes und Kommentare dieses Kontos bei Freunden entfernen (bei allen anderen sind sie schon mit dem Ende der Freundschaft verschwunden)
    const fl = (friends || []).filter(f => NAME.test(f)), soAll = fl.length ? await redis(...fl.map(f => ["HGETALL", "so:" + f])) : [];
    soAll.forEach((raw, i) => {
      const mine = Object.entries(pairs(raw)).filter(([k, v]) => { const p = k.split(" "); if (p[0] == "l") return p[2] == u; try { return JSON.parse(v).f == u; } catch (e) { return false; } }).map(e => e[0]);
      if (mine.length) cmds.push(["HDEL", "so:" + fl[i], ...mine]);
    });
    // Gemeinsame Listen: austreten; hinzugefügte Titel bleiben, aber ohne den Namen. Offene Einladungen an dieses Konto streichen.
    const sl = [...(slIds || []), ...(slInv || [])].filter(id => SL_ID.test(id)), slRaw = sl.length ? await redis(...sl.map(id => ["GET", "slist:" + id])) : [];
    slRaw.forEach(v => {
      const l = v ? JSON.parse(v) : null; if (!l) return;
      for (const x of l.items || []) if (x.by == u) x.by = "";
      if (l.members.includes(u)) return cmds.push(...slDrop(l, u));
      if (invOf(l)[u]) { delete l.inv[u]; cmds.push(slSave(l)); }
    });
    // Chats: Einzelchats ganz löschen; in Gruppen austreten und eigene Nachrichten, Stimmen und Bewertungen entfernen.
    const raw = (chatIds || []).length ? await redis(...chatIds.map(id => ["GET", "chat:" + id])) : [];
    raw.forEach((v, i) => {
      const id = chatIds[i], c = v ? JSON.parse(v) : null;
      if (!c) return;
      const rest = c.members.filter(m => m != u);
      if (c.dm || !rest.length) {
        cmds.push(["DEL", "chat:" + id], ...rest.map(m => ["SREM", "chats:" + m, id]), ...Object.keys(invOf(c)).map(m => ["SREM", "ginv:" + m, id]));
        if (c.dm) for (const m of rest) cmds.push(["DEL", "dm:" + [u, m].sort().join(":")]);
        return;
      }
      c.members = rest;
      if (c.owner == u) c.owner = rest[0];
      for (const k of Object.keys(invOf(c))) if (c.inv[k] == u) c.inv[k] = c.owner;   // Einladungen des gelöschten Kontos bleiben gültig
      c.msgs = c.msgs.filter(m => m.f != u);
      for (const m of c.msgs) { if (m.v) delete m.v[u]; if (m.gr) delete m.gr[u]; }
      cmds.push(["SET", "chat:" + id, JSON.stringify(c)]);
    });
    // offene Gruppeneinladungen an dieses Konto streichen
    const gi = (ginv || []).filter(id => /^[a-f0-9]{16}$/.test(id) && !(chatIds || []).includes(id));
    const graw = gi.length ? await redis(...gi.map(id => ["GET", "chat:" + id])) : [];
    graw.forEach((v, i) => { const c = v ? JSON.parse(v) : null; if (c && invOf(c)[u]) { delete c.inv[u]; cmds.push(["SET", "chat:" + gi[i], JSON.stringify(c)]); } });
    // Runden: austreten wie oben beschrieben
    const roomIds = ((await one("SMEMBERS", "rooms:" + u)) || []).filter(id => ROOM_ID.test(id));
    for (const r of await Promise.all(roomIds.map(roomLoad))) if (r && r.members.includes(u)) await roomDrop(r, u);
    cmds.push(["DEL", "rooms:" + u]);
    const day = new Date().toISOString().slice(0, 10);
    cmds.push(["DEL", "friends:" + u, "req:" + u, "sent:" + u, "chats:" + u, "ginv:" + u, "so:" + u, "rstat:" + u, "block:" + u, "blockedby:" + u, "slists:" + u, "linv:" + u, "state:" + u, "push:" + u, "avatar:" + u, "ai:" + u, "aih:" + u, `ailimit:${u}:${day}`, `implimit:${u}:${day}`],
      // Der Name wird sofort wieder frei (Elias' Wunsch). Eine frühere Sperre ("gone:") wird mit aufgeräumt.
      ["SREM", "users", u], ["DEL", "user:" + u, "gone:" + u]);
    await redis(...cmds);
    // Alle Anmeldungen dieses Kontos beenden (auch auf anderen Geräten)
    let cur = "0";
    do {
      const [next, keys] = await one("SCAN", cur, "MATCH", "session:*", "COUNT", 500);
      cur = String(next);
      if (keys.length) {
        const vals = await redis(...keys.map(k => ["GET", k]));
        const mine = keys.filter((k, i) => vals[i] == u);
        if (mine.length) await one("DEL", ...mine);
      }
    } while (cur != "0");
    return { ok: true };
  },
};

// Chats und gemeinsame Listen liegen je in einem Stück im Speicher: lesen, ändern, zurückschreiben. Tun das zwei Personen im selben Augenblick
// (zum Beispiel abstimmen am Filmabend), überschriebe die eine die Änderung der anderen. Deshalb ist jeweils nur eine Änderung zur Zeit dran.
const LOCKED = new Set(["send", "vote", "updateChat", "inviteToChat", "answerInvite", "uninvite", "kick", "rateInChat", "chatSeen", "leaveChat",
  "slEdit", "slAdd", "slRemove", "slInvite", "slAnswer", "slUninvite", "slKick", "slLeave"]);
const revOf = raw => raw ? crypto.createHash("sha1").update(raw).digest("hex").slice(0, 16) : "";
// Nur die eigene Sperre lösen, in einem Schritt: Ist sie schon abgelaufen und neu vergeben, gehört sie jemand anderem
const UNLOCK = 'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end return 0';
async function lock(id) {
  const k = "lock:" + id, v = crypto.randomBytes(8).toString("hex"), end = Date.now() + 4000;
  while ((await one("SET", k, v, "NX", "PX", 6000)) !== "OK") {
    if (Date.now() > end) throw new Fail("Gerade ist viel los. Bitte nochmal versuchen.", 503);
    await new Promise(r => setTimeout(r, 40 + Math.random() * 60));
  }
  let open = true;
  return async () => { if (!open) return; open = false; try { await one("EVAL", UNLOCK, 1, k, v); } catch (e) {} };   // sonst läuft die Sperre von selbst ab
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method != "POST") return res.status(405).json({ error: "Nur POST" });
  if (!hasRedis()) return res.status(503).json({ error: "Konten sind noch nicht eingerichtet (Speicher fehlt).", setup: true, gefunden: storageNames() });
  const b = typeof req.body == "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const fn = A[b.action];
  if (!fn) return res.status(400).json({ error: "Unbekannte Aktion" });
  try {
    if (LOCKED.has(b.action) && /^[a-f0-9]{16}$/.test(String(b.id))) { await who(req); req.unlock = await lock(b.id); }
    const out = await fn(req, b);
    await req.unlock?.();
    res.status(200).json(out);
  }
  catch (e) { res.status(e.code || 500).json({ error: e instanceof Fail ? e.message : "Da ging etwas schief. Bitte nochmal versuchen." }); }
  finally { await req.unlock?.(); }
}
