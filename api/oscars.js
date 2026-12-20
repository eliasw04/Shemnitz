// Oscar-Gewinner als fertige Liste für die Reihe „Oscar-Gewinner“.
// Welche Filme wie viele Oscars gewonnen haben, steht geprüft in _oscars.js (Quelle: OMDb). Titel, Plakat, Genres und
// Bewertung kommen von TMDB, damit sie zur übrigen App passen. Die fertige Liste liegt eine Woche im Speicher (Redis).
import { tmdb, tmdbKey, hasRedis, one } from "./_lib.js";
import { WON, STAND } from "./_oscars.js";

const KEY = "oscars:list:" + STAND + ":" + Object.keys(WON).length, WEEK = 7 * 864e5;
const wait = ms => new Promise(r => setTimeout(r, ms));

async function film(id) {
  let r = await tmdb("movie/" + id);
  if (r.status == 429) { await wait(Math.min(2000, (+r.headers.get("retry-after") || 1) * 1000)); r = await tmdb("movie/" + id); }
  if (r.status == 404) return null;
  if (!r.ok) throw new Error("TMDB " + r.status);
  const d = await r.json();
  if (!d.title || !d.poster_path) return null;
  // gleiche Form wie die Kacheln der App (norm in app.js)
  return { id: "m" + d.id, k: "movie", t: d.title, y: (d.release_date || "").slice(0, 4), d: d.release_date || "", g: (d.genres || []).map(g => g.id),
    p: d.poster_path, b: d.backdrop_path || "", v: Math.round((d.vote_average || 0) * 10) / 10, vc: d.vote_count || 0, n: WON[id] };
}
async function build() {
  const ids = Object.keys(WON), films = [], end = Date.now() + 20000; let i = 0, fail = 0;
  const worker = async () => { while (i < ids.length && Date.now() < end) { const id = ids[i++]; try { const m = await film(id); if (m) films.push(m); } catch (e) { fail++; } } };
  await Promise.all(Array.from({ length: 8 }, worker));
  // Unvollständige Ergebnisse (TMDB gestört) nicht als fertige Liste ausgeben
  if (i < ids.length || fail > ids.length * .1) throw new Error("unvollständig");
  return films.sort((a, b) => b.vc - a.vc);
}

export default async function handler(req, res) {
  if (!tmdbKey()) return res.status(500).json({ error: "TMDB-Schlüssel fehlt" });
  let old = null;
  if (hasRedis()) { try { const v = await one("GET", KEY); old = v ? JSON.parse(v) : null; } catch (e) {} }
  const send = (films, cache) => { res.setHeader("Cache-Control", cache); res.status(200).json({ stand: STAND, films }); };
  if (old?.films?.length && Date.now() - old.t < WEEK) return send(old.films, "public, s-maxage=86400, stale-while-revalidate=604800");
  try {
    const films = await build();
    if (hasRedis()) { try { await one("SET", KEY, JSON.stringify({ t: Date.now(), films }), "EX", 60 * 86400); } catch (e) {} }
    send(films, "public, s-maxage=86400, stale-while-revalidate=604800");
  } catch (e) {
    if (old?.films?.length) return send(old.films, "public, s-maxage=3600");   // lieber die ältere Liste als keine
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "Liste gerade nicht verfügbar" });
  }
}
