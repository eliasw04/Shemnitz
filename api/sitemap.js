// XML-Sitemap: feste Seiten plus beliebte und top bewertete Filme und Serien.
import { tmdb, tmdbKey } from "./_lib.js";
import { ORIGIN, pathOf, escH, LISTS, PRIVATE } from "./_seo.js";

export default async function handler(req, res) {
  const urls = ["/", "/filme", "/serien", "/suche", "/abstimmen", "/datenschutz", ...Object.keys(LISTS).filter(k => !PRIVATE.has(k)).map(k => "/liste/" + k)].map(u => ({ u }));
  if (tmdbKey()) {
    const jobs = [];
    for (const [p, kind, pages] of [["movie/popular", "movie", 5], ["movie/top_rated", "movie", 5], ["tv/popular", "tv", 3], ["tv/top_rated", "tv", 3]])
      for (let page = 1; page <= pages; page++) jobs.push(tmdb(p, { page }).then(r => r.ok ? r.json() : { results: [] }).then(d => (d.results || []).map(x => ({ kind, x }))).catch(() => []));
    const seen = new Set();
    for (const { kind, x } of (await Promise.all(jobs)).flat()) {
      const u = pathOf(kind, x.id, x.title || x.name);
      if (seen.has(kind + x.id)) continue; seen.add(kind + x.id); urls.push({ u });
    }
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(({ u }) => `<url><loc>${escH(ORIGIN + u)}</loc></url>`).join("\n")}\n</urlset>\n`;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
  res.status(200).send(xml);
}
