// Kritiken von IMDb, Rotten Tomatoes und Metacritic sowie gewonnene Oscars über OMDb (optional, Umgebungsvariable OMDB_KEY).
import { omdbKey, oscarsOf } from "./_lib.js";

export default async function handler(req, res) {
  const id = String(req.query.imdb || "");
  if (!/^tt\d+$/.test(id)) return res.status(400).json({ error: "IMDb-ID fehlt" });
  const key = omdbKey();
  if (!key) return res.status(200).json({ ratings: [] });
  try {
    const r = await fetch(`https://www.omdbapi.com/?i=${id}&apikey=${encodeURIComponent(key)}`);
    const d = await r.json();
    res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
    const aw = String(d.Awards || ""), { won, nom } = oscarsOf(aw);
    res.status(200).json({ ratings: d.Ratings || [], oscars: won, oscarNoms: nom, awards: aw && aw != "N/A" ? aw : "" });
  } catch (e) {
    res.status(200).json({ ratings: [] });
  }
}
