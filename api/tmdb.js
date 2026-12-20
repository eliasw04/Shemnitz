// Holt Daten von TMDB. Der Schlüssel liegt nur auf dem Server.
import { tmdbKey, tmdb } from "./_lib.js";
const OK = /^(trending\/(all|movie|tv)\/(day|week)|search\/(multi|movie|tv)|find\/tt\d+|discover\/(movie|tv)|(movie|tv)\/\d+(\/(recommendations|similar|watch\/providers|external_ids))?|genre\/(movie|tv)\/list|person\/\d+|watch\/providers\/(movie|tv)|(movie|tv)\/(popular|top_rated|now_playing|on_the_air|upcoming))$/;

export default async function handler(req, res) {
  const { path = "", ...query } = req.query;
  if (!OK.test(path)) return res.status(400).json({ error: "Pfad nicht erlaubt" });
  if (!tmdbKey()) return res.status(500).json({ error: "TMDB-Schlüssel fehlt" });
  try {
    const r = await tmdb(path, query);
    const body = await r.text();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (r.ok) res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    res.status(r.status).send(body);
  } catch (e) {
    res.status(502).json({ error: "TMDB nicht erreichbar" });
  }
}
