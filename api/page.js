// Liefert die App-Seite für Unterseiten mit passenden Titeln, Beschreibungen und strukturierten Daten.
// Unbekannte Titel bekommen eine echte 404-Antwort.
import fs from "fs";
import path from "path";
import { tmdb, tmdbKey } from "./_lib.js";
import { ORIGIN, slug, pathOf, escH, LISTS } from "./_seo.js";

const read = f => { try { return fs.readFileSync(path.join(process.cwd(), f), "utf8"); } catch (e) { return null; } };
let BASE = null, NF = null;
const DESC = "Finde passende Filme und Serien nach Stimmung, verfügbarer Zeit und persönlichem Geschmack.";
const ROUTES = {
  suche: ["Suche - Shemflix", "Suche nach Filmen, Serien, Personen und Genres. Mit Streaming-Anbietern und Bewertungen.", true],
  filme: ["Filme entdecken - Shemflix", "Beliebte, top bewertete und kommende Filme mit Inhaltsangabe, Bewertungen und Streaming-Anbietern.", true],
  serien: ["Serien entdecken - Shemflix", "Beliebte, top bewertete und laufende Serien mit Staffeln, Bewertungen und Streaming-Anbietern.", true],
  meine: ["Meine Filme und Serien - Shemflix", "Deine Merkliste, gesehene Titel und eigenen Listen.", false],
  freunde: ["Freunde - Shemflix", "Mit Freunden Filme vorschlagen, abstimmen und gemeinsam schauen.", false],
};

function notFound(res) {
  NF = NF || read("404.html") || "<h1>Seite nicht gefunden</h1>";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=600");
  return res.status(404).send(NF);
}
async function page(res, { title, desc, url, index = true, img, type = "website", ld, body }) {
  BASE = BASE || read("index.html") || await fetch(ORIGIN + "/").then(r => r.ok ? r.text() : null).catch(() => null);
  if (!BASE) { res.setHeader("Location", "/"); return res.status(302).end(); }
  let h = BASE;
  const set = (re, v) => { h = h.replace(re, v); };
  set(/<title>[^<]*<\/title>/, `<title>${escH(title)}</title>`);
  set(/(<meta name="description" content=")[^"]*/, `$1${escH(desc)}`);
  set(/(<link rel="canonical" href=")[^"]*/, `$1${ORIGIN}${url}`);
  set(/(<meta property="og:type" content=")[^"]*/, `$1${type}`);
  set(/(<meta property="og:title" content=")[^"]*/, `$1${escH(title)}`);
  set(/(<meta property="og:description" content=")[^"]*/, `$1${escH(desc)}`);
  set(/(<meta property="og:url" content=")[^"]*/, `$1${ORIGIN}${url}`);
  set(/(<meta name="twitter:title" content=")[^"]*/, `$1${escH(title)}`);
  set(/(<meta name="twitter:description" content=")[^"]*/, `$1${escH(desc)}`);
  if (img) {
    set(/(<meta property="og:image" content=")[^"]*/, `$1${img}`);
    set(/(<meta name="twitter:image" content=")[^"]*/, `$1${img}`);
    set(/<meta property="og:image:width"[^>]*>\n<meta property="og:image:height"[^>]*>\n/, "");
    set(/(<meta property="og:image:alt" content=")[^"]*/, `$1${escH(title)}`);
  }
  set("<!--SEO-->", (index ? "" : `<meta name="robots" content="noindex,follow">\n`) + (ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` : ""));
  if (body) set(/<!--APP-->[\s\S]*<!--\/APP-->/, `<!--APP--><header class="top"><a class="logo" href="/">shemflix<i></i></a></header>${body}<p class="empty" role="status">Lädt …</p><!--/APP-->`);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
  return res.status(200).send(h);
}
const iso = min => min ? `PT${Math.floor(min / 60)}H${min % 60}M` : undefined;

async function detail(req, res, kind, raw) {
  const m = /^(\d{1,9})(?:-([a-z0-9-]*))?$/.exec(raw || "");
  if (!m || !tmdbKey()) return notFound(res);
  const tv = kind == "serie", id = m[1];
  let d;
  try {
    const r = await tmdb((tv ? "tv/" : "movie/") + id, { append_to_response: tv ? "credits,content_ratings" : "credits,release_dates" });
    if (r.status == 404) return notFound(res);
    if (!r.ok) throw new Error(r.status);
    d = await r.json();
  } catch (e) {
    // TMDB gerade nicht erreichbar: App trotzdem ausliefern, sie lädt die Daten selbst.
    return page(res, { title: "Shemflix", desc: DESC, url: `/${kind}/${raw}`, index: false });
  }
  const title = d.title || d.name || "", want = pathOf(tv ? "tv" : "movie", id, title);
  if (`/${kind}/${raw}` != want) { res.setHeader("Location", want); res.setHeader("Cache-Control", "public, s-maxage=86400"); return res.status(301).end(); }
  const date = tv ? d.first_air_date : d.release_date, year = (date || "").slice(0, 4);
  const crew = d.credits?.crew || [], cast = (d.credits?.cast || []).slice(0, 6).map(c => c.name);
  const dirs = tv ? (d.created_by || []).map(c => c.name) : crew.filter(c => c.job == "Director").map(c => c.name);
  const genres = (d.genres || []).map(g => g.name);
  const fsk = tv ? d.content_ratings?.results?.find(x => x.iso_3166_1 == "DE")?.rating
    : d.release_dates?.results?.find(x => x.iso_3166_1 == "DE")?.release_dates?.map(x => x.certification).find(Boolean);
  const label = tv ? "Serie" : "Film";
  const ov = (d.overview || "").trim();
  const desc = (ov ? ov.slice(0, 150).replace(/\s\S*$/, "") + (ov.length > 150 ? " …" : "") : `${label}${year ? " aus " + year : ""}.`) + " Bewertungen, Trailer und wo du ihn schauen kannst.";
  const img = d.poster_path ? "https://image.tmdb.org/t/p/w500" + d.poster_path : undefined;
  const ld = {
    "@context": "https://schema.org", "@type": tv ? "TVSeries" : "Movie", name: title, url: ORIGIN + want,
    ...((d.original_title || d.original_name) && (d.original_title || d.original_name) != title ? { alternateName: d.original_title || d.original_name } : {}),
    ...(date ? { [tv ? "startDate" : "datePublished"]: date } : {}),
    ...(ov ? { description: ov } : {}), ...(img ? { image: img } : {}),
    ...(genres.length ? { genre: genres } : {}),
    ...(dirs.length ? { [tv ? "creator" : "director"]: dirs.map(name => ({ "@type": "Person", name })) } : {}),
    ...(cast.length ? { actor: cast.map(name => ({ "@type": "Person", name })) } : {}),
    ...(!tv && d.runtime ? { duration: iso(d.runtime) } : {}),
    ...(tv && d.number_of_seasons ? { numberOfSeasons: d.number_of_seasons, numberOfEpisodes: d.number_of_episodes } : {}),
    ...(fsk ? { contentRating: "FSK " + fsk } : {}),
    ...(d.vote_count >= 5 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: Math.round(d.vote_average * 10) / 10, bestRating: 10, worstRating: 0, ratingCount: d.vote_count } } : {}),
  };
  const body = `<article class="ssr"><h1>${escH(title)}${year ? ` (${year})` : ""}</h1><p>${escH([label, genres.join(", "), fsk ? "FSK " + fsk : ""].filter(Boolean).join(" · "))}</p>${ov ? `<p>${escH(ov)}</p>` : ""}${dirs.length ? `<p>${tv ? "Idee" : "Regie"}: ${escH(dirs.join(", "))}</p>` : ""}${cast.length ? `<p>Mit ${escH(cast.join(", "))}</p>` : ""}</article>`;
  return page(res, { title: `${title}${year ? ` (${year})` : ""} - ${label} - Shemflix`, desc, url: want, img, type: tv ? "video.tv_show" : "video.movie", ld, body });
}

export default async function handler(req, res) {
  const { kind, slug: raw, r, k } = req.query;
  if (kind == "film" || kind == "serie") return detail(req, res, kind, String(raw || ""));
  if (r == "liste") {
    const L = LISTS[String(k || "")];
    if (!L) return notFound(res);
    return page(res, { title: `${L[0]} - Shemflix`, desc: L[1], url: "/liste/" + k, index: k != "fuer-dich", body: `<h1>${escH(L[0])}</h1><p>${escH(L[1])}</p>` });
  }
  const R = ROUTES[String(r || "")];
  if (!R) return notFound(res);
  return page(res, { title: R[0], desc: R[1], url: "/" + r, index: R[2], body: `<h1>${escH(R[0].replace(" - Shemflix", ""))}</h1><p>${escH(R[1])}</p>` });
}
