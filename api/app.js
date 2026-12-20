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
const cleanImg = v => typeof v == "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 90000 ? v : "";
const cleanText = (s, n) => String(s || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const ID = /^[mt]\d{1,9}$/;
const cleanMeta = m => m && ID.test(m.id) ? { id: m.id, k: m.k == "tv" ? "tv" : "movie", t: cleanText(m.t, 200), y: cleanText(m.y, 4), g: (m.g || []).slice(0, 8).map(Number).filter(Number.isFinite), p: /^\/[\w.-]{1,80}$/.test(m.p || "") ? m.p : "", v: +m.v || 0 } : null;

const A = {
  async register(req, b) {
    await limit(req, "reg", 10);
    const name = String(b.name || "").trim().toLowerCase(), pw = String(b.pw || "");
    if (!NAME.test(name)) throw new Fail("Benutzername: 3 bis 20 Zeichen, nur Buchstaben, Zahlen, _ und Punkt.");
    if (pw.length < 8) throw new Fail("Das Passwort braucht mindestens 8 Zeichen.");
    if (await one("EXISTS", "gone:" + name)) throw new Fail("Diesen Benutzernamen gibt es schon.");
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
      for (const [id, r] of Object.entries(s.r || {})) if ((r >= 4 || s.rv?.[id]?.x) && s.meta?.[id]) items.push({ f, id, r, x: s.rv?.[id]?.x || "", t: s.rv?.[id]?.t || s.rt?.[id] || s.w?.[id] || 0, m: s.meta[id] });
    });
    items.sort((a, b) => b.t - a.t);
    return { items: items.slice(0, 60) };
  },
  async profile(req, b) {
    const u = await who(req), f = String(b.name || "").toLowerCase();
    if (f != u && !(await isFriend(u, f))) throw new Fail("Nur für Freunde sichtbar", 403);
    const s = (await getJSON("state:" + f)) || {};
    const lists = (s.lists || []).filter(l => l.pub).map(l => ({ n: l.n, items: l.items.map(id => s.meta?.[id]).filter(Boolean) }));
    const top = Object.entries(s.r || {}).filter(e => s.meta?.[e[0]]).sort((a, b) => b[1] - a[1] || (s.rt?.[b[0]] || 0) - (s.rt?.[a[0]] || 0)).slice(0, 20).map(([id, r]) => ({ ...s.meta[id], r }));
    // Geschmacks-Match: gemeinsame Bewertungen vergleichen, sonst Genres
    let match = null, common = 0, forMe = [], both = [];
    if (f != u) {
      const me = (await getJSON("state:" + u)) || {};
      const shared = Object.keys(s.r || {}).filter(id => me.r?.[id]);
      common = shared.length;
      if (common >= 3) match = Math.round(100 - shared.reduce((a, id) => a + Math.abs(s.r[id] - me.r[id]), 0) / common * 25);
      else {
        const g = st => { const o = {}; for (const [id, r] of Object.entries(st.r || {})) for (const x of st.meta?.[id]?.g || []) o[x] = (o[x] || 0) + r - 2.5; return o; };
        const a = g(s), b2 = g(me), keys = [...new Set([...Object.keys(a), ...Object.keys(b2)])];
        const dot = keys.reduce((t, k) => t + (a[k] || 0) * (b2[k] || 0), 0), na = Math.hypot(...keys.map(k => a[k] || 0)), nb = Math.hypot(...keys.map(k => b2[k] || 0));
        if (na && nb) match = Math.max(0, Math.round(50 + 50 * dot / (na * nb)));
      }
      forMe = Object.entries(s.r || {}).filter(([id, r]) => r >= 4 && !me.w?.[id] && s.meta?.[id]).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([id, r]) => ({ ...s.meta[id], r }));
      both = Object.keys(s.wl || {}).filter(id => me.wl?.[id] && s.meta?.[id]).slice(0, 15).map(id => s.meta[id]);
    }
    const reviews = Object.entries(s.rv || {}).filter(([id, v]) => v?.x && s.meta?.[id]).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 15).map(([id, v]) => ({ ...s.meta[id], r: s.r?.[id] || 0, x: String(v.x).slice(0, 600), ts: v.t || 0 }));
    return { name: f, seen: Object.keys(s.w || {}).length, lists, top, match, common, forMe, both, reviews };
  },
  async chats(req) {
    const u = await who(req), ids = (await one("SMEMBERS", "chats:" + u)) || [];
    if (!ids.length) return { chats: [] };
    const raw = await redis(...ids.map(id => ["GET", "chat:" + id]));
    const chats = raw.filter(Boolean).map(JSON.parse).filter(c => c.members.includes(u)).map(c => ({ id: c.id, n: c.n, dm: !!c.dm, img: c.img || "", owner: c.owner, members: c.members, last: c.msgs[c.msgs.length - 1] || null, t: c.t }));
    chats.sort((a, b) => (b.t || 0) - (a.t || 0));
    return { chats };
  },
  async chat(req, b) { const u = await who(req); return { chat: await chatOf(String(b.id), u) }; },
  async newChat(req, b) {
    const u = await who(req), n = cleanText(b.n, 60) || "Filmabend";
    const fr = new Set((await one("SMEMBERS", "friends:" + u)) || []);
    const members = [u, ...new Set((b.members || []).map(x => String(x).toLowerCase()).filter(x => fr.has(x)))].slice(0, 30);
    if (members.length < 2) throw new Fail("Wähle mindestens einen Freund aus.");
    const img = cleanImg(b.img);
    const id = crypto.randomBytes(8).toString("hex"), c = { id, n, members, owner: u, img, msgs: [], t: Date.now() };
    await redis(["SET", "chat:" + id, JSON.stringify(c)], ...members.map(m => ["SADD", "chats:" + m, id]));
    return { chat: c };
  },
  async send(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    const meta = cleanMeta(b.film), x = cleanText(b.x, 1000);
    if (!meta && !x) throw new Fail("Leere Nachricht");
    c.msgs.push(meta ? { f: u, film: meta.id, m: meta, v: {}, t: Date.now() } : { f: u, x, t: Date.now() });
    if (c.msgs.length > 500) c.msgs = c.msgs.slice(-500);
    c.t = Date.now();
    await one("SET", "chat:" + c.id, JSON.stringify(c));
    await notify(c.members.filter(m => m != u), { title: c.dm ? u : `${u} in „${c.n}“`, body: meta ? `schlägt „${meta.t}“ vor` : x.slice(0, 140), url: "/?chat=" + c.id, tag: "chat-" + c.id });
    return { chat: c };
  },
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
  // Ersteller ändert Name, Bild oder lädt Freunde dazu ein
  async updateChat(req, b) {
    const u = await who(req), c = await chatOf(String(b.id), u);
    if (c.dm) throw new Fail("Einzelchats kann man nicht bearbeiten.", 403);
    if (c.owner && c.owner != u) throw new Fail("Nur wer die Gruppe erstellt hat, kann sie bearbeiten.", 403);
    if (b.n != null) c.n = cleanText(b.n, 60) || c.n;
    if (b.img !== undefined) c.img = cleanImg(b.img);
    const add = [];
    if (Array.isArray(b.add)) {
      const fr = new Set((await one("SMEMBERS", "friends:" + u)) || []);
      for (const x of b.add.map(x => String(x).toLowerCase())) if (fr.has(x) && !c.members.includes(x) && c.members.length < 30) { c.members.push(x); add.push(x); }
    }
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ...add.map(m => ["SADD", "chats:" + m, c.id]));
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
    await redis(["SET", "chat:" + c.id, JSON.stringify(c)], ["SREM", "chats:" + u, c.id]);
    return {};
  },
  // Konto endgültig löschen: braucht das Passwort. Entfernt alles, was zu diesem Konto gespeichert ist.
  async deleteAccount(req, b) {
    const u = await who(req);
    await limit(req, "del", 10);
    const rec = await getJSON("user:" + u);
    const ok = rec && crypto.timingSafeEqual(Buffer.from(hash(String(b.pw || ""), rec.salt), "hex"), Buffer.from(rec.hash, "hex"));
    if (!ok) throw new Fail("Das Passwort stimmt nicht.", 403);
    const [friends, inc, sent, chatIds] = await redis(["SMEMBERS", "friends:" + u], ["SMEMBERS", "req:" + u], ["SMEMBERS", "sent:" + u], ["SMEMBERS", "chats:" + u]);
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
        cmds.push(["DEL", "chat:" + id], ...rest.map(m => ["SREM", "chats:" + m, id]));
        if (c.dm) for (const m of rest) cmds.push(["DEL", "dm:" + [u, m].sort().join(":")]);
        return;
      }
      c.members = rest;
      if (c.owner == u) c.owner = rest[0];
      c.msgs = c.msgs.filter(m => m.f != u);
      for (const m of c.msgs) { if (m.v) delete m.v[u]; if (m.gr) delete m.gr[u]; }
      cmds.push(["SET", "chat:" + id, JSON.stringify(c)]);
    });
    const day = new Date().toISOString().slice(0, 10);
    cmds.push(["DEL", "friends:" + u, "req:" + u, "sent:" + u, "chats:" + u, "state:" + u, "push:" + u, "avatar:" + u, "ai:" + u, `ailimit:${u}:${day}`, `implimit:${u}:${day}`],
      ["SREM", "users", u], ["DEL", "user:" + u],
      // Der Name bleibt ein halbes Jahr gesperrt, damit sich niemand als das gelöschte Konto ausgeben kann.
      ["SET", "gone:" + u, "1", "EX", 180 * DAY]);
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
