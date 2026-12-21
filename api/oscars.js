// Oscar-Gewinner als fertige Liste für die Reihe „Oscar-Gewinner“.
// Welche Filme wie viele Oscars gewonnen haben, steht geprüft in _oscars.js (Quelle: OMDb). Titel, Plakat, Genres und
// Bewertung kommen von TMDB, damit sie zur übrigen App passen. Die fertige Liste liegt eine Woche im Speicher (Redis).
//
// Neue Preisträger findet der Server selbst (scan): Einmal pro Woche holt er von TMDB die Filme der letzten Jahre
// (mindestens 200 Stimmen, mit Plakat) und fragt bei OMDb nach, ob dort gewonnene Oscars stehen. Was er findet, kommt zur
// geprüften Liste dazu. So erscheinen die Gewinner einer neuen Verleihung von selbst, sobald OMDb sie eingetragen hat.
// Den Anstoß gibt die App im Hintergrund (POST /api/oscars?scan=1). Wie oft wirklich gesucht wird, regelt allein der Server.
import crypto from "crypto";
import { tmdb, tmdbKey, hasRedis, redis, one, getJSON, omdbKey, oscarsOf } from "./_lib.js";
import { WON, STAND } from "./_oscars.js";

const WEEK = 7 * 864e5, AUTO = "oscars:auto", LOCK = "oscars:lock", LAST = "oscars:list:latest";   // LAST: Schlüssel der zuletzt fertig gebauten Liste
const PER_RUN = 150, PER_DAY = 400, PAGES = 60;   // Abfragen je Lauf und je Tag (OMDb erlaubt 1000 am Tag, die App braucht sie auch für Kritiken)
const wait = ms => new Promise(r => setTimeout(r, ms));
class Stop extends Error {}

async function film(id, n) {
  let r = await tmdb("movie/" + id);
  if (r.status == 429) { await wait(Math.min(2000, (+r.headers.get("retry-after") || 1) * 1000)); r = await tmdb("movie/" + id); }
  if (r.status == 404) return null;
  if (!r.ok) throw new Error("TMDB " + r.status);
  const d = await r.json();
  if (!d.title || !d.poster_path) return null;
  // gleiche Form wie die Kacheln der App (norm in app.js)
  return { id: "m" + d.id, k: "movie", t: d.title, y: (d.release_date || "").slice(0, 4), d: d.release_date || "", g: (d.genres || []).map(g => g.id),
    p: d.poster_path, b: d.backdrop_path || "", v: Math.round((d.vote_average || 0) * 10) / 10, vc: d.vote_count || 0, n };
}
async function build(won) {
  const ids = Object.keys(won), films = [], end = Date.now() + 20000; let i = 0, fail = 0;
  const worker = async () => { while (i < ids.length && Date.now() < end) { const id = ids[i++]; try { const m = await film(id, won[id]); if (m) films.push(m); } catch (e) { fail++; } } };
  await Promise.all(Array.from({ length: 8 }, worker));
  // Unvollständige Ergebnisse (TMDB gestört) nicht als fertige Liste ausgeben
  if (i < ids.length || fail > ids.length * .1) throw new Error("unvollständig");
  return films.sort((a, b) => b.vc - a.vc);
}

/* ---------- Neue Preisträger suchen ---------- */
// Kandidaten: Filme ab dem vorletzten Jahr mit mindestens 200 Stimmen und Plakat, die noch nicht in der geprüften Liste stehen.
// (Eine Verleihung zeichnet Filme des Vorjahres aus; das Jahr davor ist dabei, weil Filme bei TMDB teils mit ihrem Festivaljahr stehen.)
async function candidates() {
  const from = (new Date().getUTCFullYear() - 2) + "-01-01", ids = [];
  const page = async p => {
    const r = await tmdb("discover/movie", { "primary_release_date.gte": from, "vote_count.gte": "200", sort_by: "vote_count.desc", include_adult: "false", page: String(p) });
    if (!r.ok) throw new Error("TMDB " + r.status);
    const d = await r.json();
    for (const m of d.results || []) if (m.id && m.poster_path && !WON[m.id]) ids.push(m.id);
    return Math.min(+d.total_pages || 1, PAGES);
  };
  const n = await page(1);
  for (let p = 2; p <= n; p += 6) await Promise.all(Array.from({ length: Math.min(6, n - p + 1) }, (_, k) => page(p + k)));
  return [...new Set(ids)];
}
// Ein Film: IMDb-Nummer von TMDB holen, dann bei OMDb die gewonnenen Oscars lesen. 0 = keine (oder OMDb kennt den Film nicht).
async function wins(id, key) {
  const r = await tmdb("movie/" + id);
  if (r.status == 404) return 0;
  if (!r.ok) throw new Error("TMDB " + r.status);
  const imdb = String((await r.json()).imdb_id || "");
  if (!/^tt\d+$/.test(imdb)) return 0;
  const o = await fetch(`https://www.omdbapi.com/?i=${imdb}&apikey=${encodeURIComponent(key)}`);
  const d = await o.json().catch(() => null);
  if (!d) throw new Error("OMDb " + o.status);
  if (d.Response == "False") {
    // Tagesgrenze erreicht oder Schlüssel abgelehnt: für heute aufhören. Unbekannter Film: weiter.
    if (o.status == 401 || /limit|api key/i.test(String(d.Error || ""))) throw new Stop();
    if (/not found|incorrect imdb/i.test(String(d.Error || ""))) return 0;
    throw new Error("OMDb: " + d.Error);
  }
  return oscarsOf(d.Awards).won;
}
// Ein Lauf der Suche. Antwort: more = es gibt heute noch etwas zu tun (die App darf gleich noch einmal anstoßen).
async function scan() {
  const key = omdbKey();
  if (!key || !tmdbKey() || !hasRedis()) return { ok: false };
  const a = (await getJSON(AUTO)) || {}, now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
  a.won = a.won || {};
  if (a.day != day) { a.day = day; a.used = 0; }
  // Eine Runde, die nach einer Woche noch offene Filme hat (dauerhafte Fehler), wird verworfen und neu begonnen.
  if (a.q?.length && now - (a.t || 0) > WEEK) a.q = [];
  const due = a.q?.length > 0 || now - (a.t || 0) > WEEK;
  if (!due || a.used >= PER_DAY) return { ok: true, more: false };
  if ((await one("SET", LOCK, "1", "NX", "EX", 120)) !== "OK") return { ok: true, more: false, busy: true };
  let found = 0, checked = 0;
  try {
    if (!a.q?.length) { a.q = await candidates(); a.t = now; }
    const todo = a.q.splice(0, Math.max(0, Math.min(PER_RUN, PER_DAY - a.used))), back = [], end = Date.now() + 20000;
    let i = 0, fail = 0, stop = false;
    const worker = async () => {
      while (i < todo.length && !stop && Date.now() < end) {
        const id = todo[i++];
        try { a.used++; checked++; const n = await wins(id, key); if (n > 0 && a.won[id] != n) { a.won[id] = n; found++; } }
        catch (e) { back.push(id); if (e instanceof Stop) { stop = true; a.used = PER_DAY; } else if (++fail > 15) stop = true; }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    a.q = [...todo.slice(i), ...a.q, ...back];   // nicht Geschafftes zuerst, Fehlgeschlagenes ans Ende
    if (!a.q.length) a.done = Date.now();
    await one("SET", AUTO, JSON.stringify(a));
  } finally { try { await one("DEL", LOCK); } catch (e) {} }
  return { ok: true, checked, found, left: a.q.length, more: a.q.length > 0 && a.used < PER_DAY };
}

export default async function handler(req, res) {
  if (req.query?.scan) {
    res.setHeader("Cache-Control", "no-store");
    try { return res.status(200).json(await scan()); } catch (e) { return res.status(200).json({ ok: false }); }
  }
  if (!tmdbKey()) return res.status(500).json({ error: "TMDB-Schlüssel fehlt" });
  // Geprüfte Liste plus selbst gefundene Preisträger (die geprüfte Angabe gilt, wenn ein Film in beiden steht)
  let auto = null;
  if (hasRedis()) { try { auto = await getJSON(AUTO); } catch (e) {} }
  const extra = Object.fromEntries(Object.entries(auto?.won || {}).filter(([id, n]) => /^\d+$/.test(id) && n > 0 && !WON[id])), won = { ...extra, ...WON }, nx = Object.keys(extra).length;
  // Der Schlüssel ändert sich, sobald ein Preisträger dazukommt: Dann wird die Liste neu gebaut.
  const KEY = "oscars:list:" + STAND + ":" + Object.keys(WON).length + (nx ? ":" + crypto.createHash("sha1").update(JSON.stringify(Object.entries(extra).sort((a, b) => a[0] - b[0]))).digest("hex").slice(0, 12) : "");
  let old = null, last = null;
  if (hasRedis()) { try { const [v, l] = await redis(["GET", KEY], ["GET", LAST]); old = v ? JSON.parse(v) : null; last = l; } catch (e) {} }
  const send = (films, cache) => { res.setHeader("Cache-Control", cache); res.status(200).json({ stand: STAND, neu: nx, gesucht: auto?.done || 0, films }); };
  if (old?.films?.length && Date.now() - old.t < WEEK) {
    if (last != KEY && hasRedis()) { try { await one("SET", LAST, KEY, "EX", 60 * 86400); } catch (e) {} }
    return send(old.films, "public, s-maxage=86400, stale-while-revalidate=604800");
  }
  try {
    const films = await build(won);
    if (hasRedis()) { try { await redis(["SET", KEY, JSON.stringify({ t: Date.now(), films }), "EX", 60 * 86400], ["SET", LAST, KEY, "EX", 60 * 86400]); } catch (e) {} }
    send(films, "public, s-maxage=86400, stale-while-revalidate=604800");
  } catch (e) {
    // Lieber die ältere Liste als keine. Ist gerade ein Preisträger dazugekommen, gibt es unter dem neuen Schlüssel noch keine: dann die zuletzt gebaute.
    if (!old?.films?.length && hasRedis() && last && last != KEY) { try { old = await getJSON(last); } catch (e2) {} }
    if (old?.films?.length) return send(old.films, "public, s-maxage=3600");
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "Liste gerade nicht verfügbar" });
  }
}
