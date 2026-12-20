// Holt Daten von TMDB. Der Schlüssel liegt nur auf dem Server (Umgebungsvariable TMDB_TOKEN).
const OK = /^(trending\/(all|movie|tv)\/(day|week)|search\/multi|discover\/(movie|tv)|(movie|tv)\/\d+(\/(recommendations|similar|watch\/providers|external_ids))?|genre\/(movie|tv)\/list|(movie|tv)\/(popular|top_rated|now_playing|on_the_air|upcoming))$/;

export default async function handler(req, res) {
  const { path = "", ...query } = req.query;
  if (!OK.test(path)) return res.status(400).json({ error: "Pfad nicht erlaubt" });
  if (!process.env.TMDB_TOKEN) return res.status(500).json({ error: "TMDB_TOKEN fehlt" });
  const key = process.env.TMDB_TOKEN.trim();
  // Kurzer API-Schlüssel (32 Zeichen) oder langer Lesezugriffs-Token – beides geht.
  const short = /^[0-9a-f]{32}$/i.test(key);
  const qs = new URLSearchParams({ language: "de-DE", region: "DE", ...query, ...(short ? { api_key: key } : {}) });
  try {
    const r = await fetch(`https://api.themoviedb.org/3/${path}?${qs}`, {
      headers: short ? { Accept: "application/json" } : { Authorization: `Bearer ${key}`, Accept: "application/json" },
    });
    const body = await r.text();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (r.ok) res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    res.status(r.status).send(body);
  } catch (e) {
    res.status(502).json({ error: "TMDB nicht erreichbar" });
  }
}
