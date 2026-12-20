// Holt Daten von TMDB. Der Schlüssel liegt nur auf dem Server (Umgebungsvariable TMDB_TOKEN).
const OK = /^(trending\/(all|movie|tv)\/(day|week)|search\/multi|discover\/(movie|tv)|(movie|tv)\/\d+(\/(recommendations|similar|watch\/providers|external_ids))?|genre\/(movie|tv)\/list|(movie|tv)\/(popular|top_rated|now_playing|on_the_air|upcoming))$/;

export default async function handler(req, res) {
  const { path = "", ...query } = req.query;
  if (!OK.test(path)) return res.status(400).json({ error: "Pfad nicht erlaubt" });
  // Den Schlüssel unter jedem Namen finden, der mit TMDB anfängt (TMDB_TOKEN, TMDB_KEY, …).
  const names = Object.keys(process.env).filter(n => /^tmdb/i.test(n.trim()));
  const key = (process.env.TMDB_TOKEN || names.map(n => process.env[n]).find(v => v && v.trim())
    // Notlösung: falls Name und Wert vertauscht wurden, einen 32-stelligen Schlüssel suchen
    || Object.entries(process.env).flatMap(([n, v]) => [n, v]).find(x => /^[0-9a-f]{32}$/i.test(String(x).trim())) || "").trim();
  if (!key) return res.status(500).json({ error: "TMDB-Schlüssel fehlt", gefundeneNamen: names, umgebung: process.env.VERCEL_ENV || null });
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
