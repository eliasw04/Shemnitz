// Kritiken von IMDb, Rotten Tomatoes und Metacritic sowie gewonnene Oscars über OMDb (optional, Umgebungsvariable OMDB_KEY).
export default async function handler(req, res) {
  const id = String(req.query.imdb || "");
  if (!/^tt\d+$/.test(id)) return res.status(400).json({ error: "IMDb-ID fehlt" });
  // Schlüssel finden, auch wenn Name und Wert bei Vercel vertauscht eingetragen wurden
  const env = Object.entries(process.env);
  const key = (process.env.OMDB_KEY || env.find(([n]) => /omdb/i.test(n))?.[1] || env.find(([n, v]) => /^[a-f0-9]{8}$/i.test(n) && /omdb/i.test(v))?.[0] || "").trim();
  if (!key) return res.status(200).json({ ratings: [] });
  try {
    const r = await fetch(`https://www.omdbapi.com/?i=${id}&apikey=${encodeURIComponent(key)}`);
    const d = await r.json();
    res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
    // Auszeichnungen: OMDb liefert einen Satz wie „Won 7 Oscars. 44 wins & 148 nominations total“.
    const aw = String(d.Awards || ""), won = +(aw.match(/Won (\d+) Oscars?/i)?.[1] || 0), nom = +(aw.match(/Nominated for (\d+) Oscars?/i)?.[1] || 0);
    res.status(200).json({ ratings: d.Ratings || [], oscars: won, oscarNoms: nom, awards: aw && aw != "N/A" ? aw : "" });
  } catch (e) {
    res.status(200).json({ ratings: [] });
  }
}
