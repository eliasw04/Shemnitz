// Konten, Freunde und Chats. Speicher: Upstash Redis (über Vercel verbunden).
import crypto from "node:crypto";
import { redis, one, getJSON, Fail, who, hasRedis, storageNames } from "./_lib.js";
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
async function inviteInto(c, u, names) {
  const fr = new Set((await one("SMEMBERS", "friends:" + u)) || []), inv = { ...invOf(c) }, add = [];
  for (const x of [...new Set((Array.isArray(names) ? names : []).map(x => String(x).toLowerCase()))]) {
    if (!fr.has(x) || c.members.includes(x) || inv[x] || c.members.length + Object.keys(inv).length >= GROUP_MAX) continue;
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
const touch = id => RK(id).map(k => ["EXPIRE", k, ROOM_TTL]);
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
  return { id: r.id, n: r.n, owner: r.owner, members: r.members, phase: r.phase, kind: r.kind, cands: r.cands, prefs: r.prefs,
    votes: mine, voted: Object.fromEntries(r.members.map(m => [m, r.cands.filter(c => r.votes[m]?.[c.id] != null).length])),
    tally: done || (r.phase == "vote" && complete) ? ranked(tally(r)) : null,
    winner: r.winner || null, how: r.how || "", tied: r.tied || 0, rate: done ? r.rate : {}, t: r.t };
}
// Jemand verlässt die Runde (oder löscht sein Konto): seine Wünsche, Stimmen und Bewertung verschwinden. Geht die Leitung, übernimmt der nächste; ist niemand mehr da, wird die Runde gelöscht.
async function roomDrop(r, u) {
  const [k, km, kp, kv, kr] = RK(r.id), rest = r.members.filter(m => m != u);
  if (!rest.length) return redis(["DEL", k, km, kp, kv, kr], ["SREM", "rooms:" + u, r.id]);
  const cmds = [["SREM", km, u], ["HDEL", kp, u], ["HDEL", kr, u], ["SREM", "rooms:" + u, r.id]];
  if (r.cands.length) cmds.push(["HDEL", kv, ...r.cands.map(m => u + " " + m.id)]);
  if (r.owner == u) { r.owner = rest[0]; cmds.push(["SET", k, roomCore(r), "EX", ROOM_TTL]); }
  return redis(...cmds);
}
// Was Freunde von einer Kritik sehen: Kurzreaktion, lange Rezension, Spoiler-Hinweis, „bearbeitet“
const rvPub = v => ({ x: String(v?.x || "").slice(0, 600), l: String(v?.l || "").slice(0, 4000), sp: v?.sp ? 1 : 0, e: +v?.e || 0 });
const cleanCand = m => { const c = cleanMeta(m); if (!c || !c.t) return null; c.fit = Math.max(0, Math.min(ROOM_MAX, Math.round(+m.fit || 0))); return c; };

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
  async getState(req) { const u = await who(req); return { state: await getJSON("state:" + u) }; },
  async putState(req, b) {
    const u = await who(req), s = JSON.stringify(b.state || {});
    if (s.length > 900000) throw new Fail("Zu viele Daten");
    await one("SET", "state:" + u, s);
    return {};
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
    const u = await who(req);
    return { friends: ((await one("SMEMBERS", "friends:" + u)) || []).sort() };
  },
  // Freundschaftsanfrage schicken. Hat der andere mich schon angefragt, seid ihr sofort befreundet.
  async addFriend(req, b) {
    const u = await who(req), f = String(b.name || "").trim().toLowerCase();
    if (f == u) throw new Fail("Das bist du selbst 🙂");
    if (!NAME.test(f) || !(await one("EXISTS", "user:" + f))) throw new Fail("Diesen Benutzer gibt es nicht.");
    if (await isFriend(u, f)) return { name: f, status: "friends" };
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
    return {};
  },
  // Einzelchat mit einem Freund öffnen (wird beim ersten Mal angelegt)
  async dm(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if (!(await isFriend(u, f))) throw new Fail("Nur mit Freunden möglich", 403);
    const key = "dm:" + [u, f].sort().join(":"), id = await one("GET", key);
    if (id) { const c = await getJSON("chat:" + id); if (c && c.members.includes(u)) { if (!c.members.includes(f)) c.members.push(f); await redis(["SADD", "chats:" + u, id], ["SADD", "chats:" + f, id]); return { chat: c }; } }
    const nid = crypto.randomBytes(8).toString("hex"), c = { id: nid, n: "", dm: true, members: [u, f], owner: null, img: "", msgs: [], t: Date.now() };
    await redis(["SET", "chat:" + nid, JSON.stringify(c)], ["SET", key, nid], ["SADD", "chats:" + u, nid], ["SADD", "chats:" + f, nid]);
    return { chat: c };
  },
  // Was Freunde zuletzt gut bewertet haben
  async feed(req) {
    const u = await who(req), fr = (await one("SMEMBERS", "friends:" + u)) || [];
    if (!fr.length) return { items: [] };
    const states = await redis(...fr.map(f => ["GET", "state:" + f]));
    const items = [];
    fr.forEach((f, i) => {
      const s = states[i] ? JSON.parse(states[i]) : null; if (!s) return;
      for (const [id, r] of Object.entries(s.r || {})) if ((r >= 4 || s.rv?.[id]?.x || s.rv?.[id]?.l) && s.meta?.[id]) items.push({ f, id, r, ...rvPub(s.rv?.[id]), t: s.rv?.[id]?.t || s.rt?.[id] || s.w?.[id] || 0, m: s.meta[id] });
    });
    items.sort((a, b) => b.t - a.t);
    return { items: items.slice(0, 60) };
  },
  // Für den Suchfilter „Von Freunden“: Titel, die Freunde bewertet oder in einer öffentlichen Liste haben (ohne Merkliste, ohne private Listen)
  async friendTitles(req) {
    const u = await who(req), fr = (await one("SMEMBERS", "friends:" + u)) || [];
    if (!fr.length) return { items: [] };
    const states = await redis(...fr.map(f => ["GET", "state:" + f]));
    const by = new Map();
    const add = (id, f, s, t) => { const m = s.meta?.[id]; if (!m || !/^[mt]\d+$/.test(id)) return; const o = by.get(id) || { m: { id, k: m.k, t: m.t, y: m.y, d: m.d || "", g: m.g || [], p: m.p || "", b: "", v: m.v || 0 }, by: [], t: 0 }; if (!o.by.includes(f)) o.by.push(f); o.t = Math.max(o.t, t || 0); by.set(id, o); };
    fr.forEach((f, i) => {
      const s = states[i] ? JSON.parse(states[i]) : null; if (!s) return;
      for (const id of Object.keys(s.r || {})) add(id, f, s, s.rt?.[id] || s.w?.[id] || 0);
      for (const l of s.lists || []) if (l.pub) for (const id of l.items || []) add(id, f, s, 0);
    });
    return { items: [...by.values()].sort((a, b) => b.by.length - a.by.length || b.t - a.t).slice(0, 300) };
  },
  async profile(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if (f != u && !(await isFriend(u, f))) throw new Fail("Nur für Freunde sichtbar", 403);
    const s = (await getJSON("state:" + f)) || {};
    // Öffentliche Listen in der gewählten Sortierung, mit Beschreibung und Kennzeichen „nummeriert“
    const sortL = (l, ms) => (l.s == "t" ? [...ms].sort((a, b) => String(a.t).localeCompare(String(b.t), "de")) : l.s == "r" ? [...ms].sort((a, b) => (s.r?.[b.id] || 0) - (s.r?.[a.id] || 0)) : l.s == "y" ? [...ms].sort((a, b) => (+b.y || 0) - (+a.y || 0)) : ms);
    const lists = (s.lists || []).filter(l => l.pub).map(l => ({ n: l.n, d: cleanText(l.d, 280), num: !!l.num, items: sortL(l, (l.items || []).map(id => s.meta?.[id]).filter(Boolean)) }));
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
    const reviews = Object.entries(s.rv || {}).filter(([id, v]) => (v?.x || v?.l) && s.meta?.[id]).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 15).map(([id, v]) => ({ ...s.meta[id], r: s.r?.[id] || 0, ...rvPub(v), ts: v.t || 0 }));
    // Profil: bis zu vier Lieblinge (aus der Lieblingsliste, nur wenn sie öffentlich ist), zuletzt gesehen, Verteilung der Bewertungen, häufigste Genres
    const rated = Object.entries(s.r || {}).filter(e => s.meta?.[e[0]] && e[1] > 0);
    const dist = Array(10).fill(0); for (const [, r] of rated) { const i = Math.round(r * 2) - 1; if (i >= 0 && i < 10) dist[i]++; }
    const gc = {}; for (const id of new Set([...Object.keys(s.w || {}), ...Object.keys(s.r || {})])) for (const g of s.meta?.[id]?.g || []) gc[g] = (gc[g] || 0) + 1;
    const favL = (s.lists || []).find(l => /liebling|favorit/i.test(l.n || "") && (l.pub || f == u));
    const wl = s.wlPub || f == u ? Object.keys(s.wl || {}).filter(id => s.meta?.[id]).sort((a, b) => s.wl[b] - s.wl[a]).slice(0, 30).map(id => s.meta[id]) : null;
    return { name: f, seen: Object.keys(s.w || {}).length, lists, top, match, common, dev, forMe, both, reviews,
      rated: rated.length, avg: rated.length ? rated.reduce((a, e) => a + e[1], 0) / rated.length : 0, dist,
      genres: Object.entries(gc).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([g, n]) => [+g, n]),
      favs: (favL?.items || []).map(id => s.meta?.[id]).filter(Boolean).slice(0, 4),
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
    const meta = cleanMeta(b.film), gif = meta ? null : cleanGif(b.gif), x = gif ? "GIF" : cleanText(b.x, 1000);
    if (b.gif && !gif && !meta) throw new Fail("Dieses GIF kann nicht geschickt werden.");
    if (!meta && !x) throw new Fail("Leere Nachricht");
    c.msgs.push(meta ? { f: u, film: meta.id, m: meta, v: {}, t: Date.now() } : gif ? { f: u, gif, x, t: Date.now() } : { f: u, x, t: Date.now() });
    if (c.msgs.length > 500) c.msgs = c.msgs.slice(-500);
    c.t = Date.now();
    await one("SET", "chat:" + c.id, JSON.stringify(c));
    await notify(c.members.filter(m => m != u), { title: c.dm ? u : `${u} in „${c.n}“`, body: meta ? `schlägt „${meta.t}“ vor` : cut(x, 140), url: "/?chat=" + c.id, tag: "chat-" + c.id });
    return { chat: c };
  },
  // Schlüssel für die GIF-Suche. Der GIF-Dienst verlangt, dass die App direkt bei ihm sucht (nicht über unseren Server); nur Angemeldete bekommen ihn.
  async gifKey(req) { await who(req); return { key: /^[A-Za-z0-9]{16,64}$/.test(process.env.GIPHY_KEY || "") ? process.env.GIPHY_KEY : "" }; },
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
  // Film in der Gruppe bewerten („als Gruppe geschaut“)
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
  async leaveChat(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    c.members = c.members.filter(m => m != u);
    // Letzte Person geht: Gruppe samt offenen Einladungen löschen. Sonst rückt das älteste Mitglied nach, wenn die Erstellerin geht.
    if (!c.dm && !c.members.length) { await redis(["DEL", "chat:" + c.id], ["SREM", "chats:" + u, c.id], ...Object.keys(invOf(c)).map(m => ["SREM", "ginv:" + m, c.id])); return {}; }
    if (!c.dm) { if (c.owner == u) c.owner = c.members[0]; sysMsg(c, u, "leave", "hat die Gruppe verlassen"); }
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ["SREM", "chats:" + u, c.id]);
    return {};
  },
  /* ---------- Gemeinsam entscheiden ---------- */
  async rooms(req) {
    const u = await who(req), ids = ((await one("SMEMBERS", "rooms:" + u)) || []).filter(id => ROOM_ID.test(id));
    if (!ids.length) return { rooms: [] };
    const all = await Promise.all(ids.map(roomLoad));
    const gone = ids.filter((id, i) => !all[i] || !all[i].members.includes(u));
    if (gone.length) await one("SREM", "rooms:" + u, ...gone);
    const rooms = all.filter(r => r && r.members.includes(u)).map(r => ({ id: r.id, n: r.n, owner: r.owner, members: r.members, phase: r.phase, t: r.t,
      todo: r.phase == "prefs" ? !r.prefs[u] : r.phase == "vote" ? !r.cands.every(m => r.votes[u]?.[m.id] != null) : false,
      winner: r.winner ? r.cands.find(m => m.id == r.winner) || null : null }));
    rooms.sort((a, b) => (b.t || 0) - (a.t || 0));
    return { rooms };
  },
  async newRoom(req, b) {
    const u = await who(req);
    await limit(req, "room", 30);
    const id = crypto.randomBytes(8).toString("hex");
    const r = { id, n: cleanText(b.n, 40) || "Filmabend", owner: u, phase: "prefs", kind: "movie", cands: [], winner: null, how: "", tied: 0, t: Date.now(), members: [u], prefs: {}, votes: {}, rate: {} };
    const [k, km] = RK(id);
    await redis(["SET", k, roomCore(r), "EX", ROOM_TTL], ["SADD", km, u], ["EXPIRE", km, ROOM_TTL], ["SADD", "rooms:" + u, id]);
    return { room: roomView(r, u) };
  },
  // Runde öffnen. Wer den Link hat und angemeldet ist, kommt mit join dazu.
  async room(req, b) {
    const u = await who(req), r = await roomLoad(b.id);
    if (!r) throw new Fail("Diese Runde gibt es nicht (mehr).", 404);
    if (!r.members.includes(u)) {
      if (!b.join) throw new Fail("Du bist nicht in dieser Runde.", 403);
      if (r.members.length >= ROOM_MAX) throw new Fail("Diese Runde ist schon voll.", 403);
      await redis(["SADD", RK(r.id)[1], u], ["SADD", "rooms:" + u, r.id], ...touch(r.id));
      r.members.push(u);
      await notify([r.owner], { title: r.n, body: `${u} ist jetzt dabei`, url: "/abstimmen/" + r.id, tag: "room-" + r.id });
    }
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
    await redis(["SET", k, roomCore(r), "EX", ROOM_TTL], ["DEL", kv, kr], ...touch(r.id));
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
    await redis(["SET", RK(r.id)[0], roomCore(r), "EX", ROOM_TTL], ...touch(r.id));
    const w = r.cands.find(m => m.id == r.winner);
    await notify(r.members.filter(m => m != u), { title: r.n, body: `Entschieden: Ihr schaut „${w?.t || ""}“`, url: "/abstimmen/" + r.id, tag: "room-" + r.id });
    return { room: roomView(r, u) };
  },
  // Nach dem Schauen: jeder bewertet den Gewinner (0,5 bis 5 Sterne)
  async roomRate(req, b) {
    const u = await who(req), r = await roomOf(b.id, u), x = +b.r;
    if (r.phase != "done") throw new Fail("Erst wenn der Gewinner feststeht.");
    const ok = x >= 0.5 && x <= 5;
    await redis(ok ? ["HSET", RK(r.id)[4], u, String(Math.round(x * 2) / 2)] : ["HDEL", RK(r.id)[4], u], ...touch(r.id));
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
    const [friends, inc, sent, chatIds, ginv] = await redis(["SMEMBERS", "friends:" + u], ["SMEMBERS", "req:" + u], ["SMEMBERS", "sent:" + u], ["SMEMBERS", "chats:" + u], ["SMEMBERS", "ginv:" + u]);
    const cmds = [
      ...(friends || []).map(f => ["SREM", "friends:" + f, u]),
      ...(inc || []).map(f => ["SREM", "sent:" + f, u]),
      ...(sent || []).map(f => ["SREM", "req:" + f, u]),
    ];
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
    cmds.push(["DEL", "friends:" + u, "req:" + u, "sent:" + u, "chats:" + u, "ginv:" + u, "state:" + u, "push:" + u, "avatar:" + u, "ai:" + u, `ailimit:${u}:${day}`, `implimit:${u}:${day}`],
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

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method != "POST") return res.status(405).json({ error: "Nur POST" });
  if (!hasRedis()) return res.status(503).json({ error: "Konten sind noch nicht eingerichtet (Speicher fehlt).", setup: true, gefunden: storageNames() });
  const b = typeof req.body == "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const fn = A[b.action];
  if (!fn) return res.status(400).json({ error: "Unbekannte Aktion" });
  try { res.status(200).json(await fn(req, b)); }
  catch (e) { res.status(e.code || 500).json({ error: e instanceof Fail ? e.message : "Da ging etwas schief. Bitte nochmal versuchen." }); }
}
