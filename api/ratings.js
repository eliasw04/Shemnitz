// Kritiken von IMDb, Rotten Tomatoes und Metacritic über OMDb (optional, Umgebungsvariable OMDB_KEY).
export default async function handler(req, res) {
  const id = String(req.query.imdb || "");
  if (!/^tt\d+$/.test(id)) return res.status(400).json({ error: "IMDb-ID fehlt" });
  if (!process.env.OMDB_KEY) return res.status(200).json({ ratings: [] });
  try {
    const r = await fetch(`https://www.omdbapi.com/?i=${id}&apikey=${process.env.OMDB_KEY}`);
    const d = await r.json();
    res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
    res.status(200).json({ ratings: d.Ratings || [] });
  } catch (e) {
    res.status(200).json({ ratings: [] });
  }
}
