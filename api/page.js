// Liefert die App-Seite für Unterseiten mit passenden Titeln, Beschreibungen und strukturierten Daten.
// Unbekannte Titel bekommen eine echte 404-Antwort.
import fs from "fs";
import path from "path";
import { tmdb, tmdbKey } from "./_lib.js";
import { ORIGIN, slug, pathOf, escH, LISTS, PRIVATE } from "./_seo.js";

const read = f => { try { return fs.readFileSync(path.join(process.cwd(), f), "utf8"); } catch (e) { return null; } };
let BASE = null, NF = null;
const DESC = "Finde passende Filme und Serien nach Stimmung, verfügbarer Zeit und persönlichem Geschmack.";
const ROUTES = {
  suche: ["Suche - Shemflix", "Suche nach Filmen, Serien, Personen und Genres. Mit Streaming-Anbietern und Bewertungen.", true],
  filme: ["Filme entdecken - Shemflix", "Beliebte, top bewertete und kommende Filme mit Inhaltsangabe, Bewertungen und Streaming-Anbietern.", true],
  serien: ["Serien entdecken - Shemflix", "Beliebte, top bewertete und laufende Serien mit Staffeln, Bewertungen und Streaming-Anbietern.", true],
  meine: ["Bibliothek - Shemflix", "Deine Merkliste, gesehene Titel und eigenen Listen.", false],
  freunde: ["Freunde - Shemflix", "Mit Freunden Filme vorschlagen, abstimmen und gemeinsam schauen.", false],
  abstimmen: ["Gemeinsam abstimmen - Shemflix", "Runde erstellen, Link teilen, verdeckt abstimmen: So findet ihr ohne Diskussion den Film für heute Abend.", true],
};

function notFound(res) {
  NF = NF || read("404.html") || "<h1>Seite nicht gefunden</h1>";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=600");
  return res.status(404).send(NF);
}
// Werte, die in einen Ersetzungstext kommen: „$“ darf dort nichts auslösen (z. B. im Titel „$1,000 a Touchdown“).
const safe = v => String(v).replace(/\$/g, "$$$$");
const esc$ = v => safe(escH(v));
async function page(res, { title, desc, url, index = true, img, type = "website", ld, body, pre = "", boot = "", cache = "public, s-maxage=86400, stale-while-revalidate=604800" }) {
  BASE = BASE || read("shell.html") || await fetch(ORIGIN + "/shell").then(r => r.ok ? r.text() : null).catch(() => null);
  if (!BASE) { res.setHeader("Location", "/shell"); return res.status(302).end(); }
  let h = BASE;
  const set = (re, v) => { h = h.replace(re, v); };
  if (title) {
    set(/<title>[^<]*<\/title>/, `<title>${esc$(title)}</title>`);
    set(/(<meta name="description" content=")[^"]*/, `$1${esc$(desc)}`);
    set(/(<link rel="canonical" href=")[^"]*/, `$1${ORIGIN}${safe(url)}`);
    set(/(<meta property="og:type" content=")[^"]*/, `$1${type}`);
    set(/(<meta property="og:title" content=")[^"]*/, `$1${esc$(title)}`);
    set(/(<meta property="og:description" content=")[^"]*/, `$1${esc$(desc)}`);
    set(/(<meta property="og:url" content=")[^"]*/, `$1${ORIGIN}${safe(url)}`);
    set(/(<meta name="twitter:title" content=")[^"]*/, `$1${esc$(title)}`);
    set(/(<meta name="twitter:description" content=")[^"]*/, `$1${esc$(desc)}`);
  }
  if (img) {
    set(/(<meta property="og:image" content=")[^"]*/, `$1${safe(img)}`);
    set(/(<meta name="twitter:image" content=")[^"]*/, `$1${safe(img)}`);
    set(/<meta property="og:image:width"[^>]*>\n<meta property="og:image:height"[^>]*>\n/, "");
    set(/(<meta property="og:image:alt" content=")[^"]*/, `$1${esc$(title)}`);
  }
  set("<!--SEO-->", () => (index ? "" : `<meta name="robots" content="noindex,follow">\n`) + (ld ? `<script type="application/ld+json">${inJSON(ld)}</script>` : ""));
  if (body) set(/<!--APP-->[\s\S]*<!--\/APP-->/, () => `<!--APP--><header class="top"><a class="logo" href="/">shemflix<i></i></a></header>${body}<p class="empty" role="status">Lädt …</p><!--/APP-->`);
  set("<!--PRE-->\n", () => pre ? pre + "\n" : "");
  set("<!--BOOT-->", () => boot);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  return res.status(200).send(h);
}

/* ---------- Schneller Start ----------
   Die App braucht als Erstes die Liste „Angesagt“ (Startseite) bzw. die Daten des geöffneten Titels.
   Beides legen wir gleich in die Seite und lassen das große Titelbild sofort laden, statt erst nach dem App-Code. */
const IMG = "https://image.tmdb.org/t/p/";
const inJSON = o => JSON.stringify(o).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const bootKey = (path, q = {}) => new URLSearchParams({ path, ...q }).toString();   // genau wie api() in app.js
const bootTag = o => Object.keys(o).length ? `<script>window.__BOOT=${inJSON(o)};window.__BOOT_T=${Date.now()}</script>` : "";
const timed = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("zu langsam")), ms))]);
const grab = (path, q) => timed(tmdb(path, q).then(r => r.ok ? r.json() : null), 2500).catch(() => null);
const okPath = p => typeof p == "string" && /^\/[\w.-]+$/.test(p);
// Muss zum Titelbild in app.js (pStart) passen, sonst lädt der Browser zwei Bilder.
const HERO_SIZES = "(min-width:1100px) 1068px, 100vw";
const BOOT_CC = ["DE", "AT", "CH", "NL", "FR", "IT", "ES", "GB", "US"];   // wie CCS in app.js
const heroSet = b => `${IMG}w780${b} 780w, ${IMG}w1280${b} 1280w`;

async function start(res) {
  let pre = "", boot = "";
  try {
    if (tmdbKey()) {
      const want = [["trending/all/week", { page: "1" }], ["genre/movie/list", {}], ["genre/tv/list", {}]];
      const got = await Promise.all(want.map(([p, q]) => grab(p, q)));
      const B = {}; want.forEach(([p, q], i) => { if (got[i]) B[bootKey(p, q)] = got[i]; });
      boot = bootTag(B);
      // Dasselbe Titelbild wie die App wählen: erster erschienener Titel mit Plakat und Hintergrundbild.
      const today = new Date().toISOString().slice(0, 10);
      const hero = (got[0]?.results || []).find(r => (r.media_type == "movie" || r.media_type == "tv") && r.poster_path && okPath(r.backdrop_path) && (r.release_date || r.first_air_date) && (r.release_date || r.first_air_date) <= today);
      // Wer schon persönliche Empfehlungen hat, bekommt ein anderes Titelbild: dann nichts vorladen.
      if (hero) pre = `<script>try{if(!localStorage.getItem("shemflix_pers")){var l=document.createElement("link");l.rel="preload";l.as="image";l.fetchPriority="high";l.imageSizes=${JSON.stringify(HERO_SIZES)};l.imageSrcset=${JSON.stringify(heroSet(hero.backdrop_path))};document.head.appendChild(l)}}catch(e){}</script>`;
    }
  } catch (e) { pre = ""; boot = ""; }
  // Ohne Startdaten (TMDB gerade nicht erreichbar) nur kurz zwischenspeichern, damit die schnelle Fassung bald wieder da ist.
  return page(res, { pre, boot, cache: boot ? "public, s-maxage=1800, stale-while-revalidate=604800" : "public, s-maxage=60" });
}
const iso = min => min ? `PT${Math.floor(min / 60)}H${min % 60}M` : undefined;

async function detail(req, res, kind, raw) {
  const m = /^(\d{1,9})(?:-([a-z0-9-]*))?$/.exec(raw || "");
  if (!m || !tmdbKey()) return notFound(res);
  const tv = kind == "serie", id = m[1];
  // Dieselbe Abfrage wie loadDetail() in app.js, damit die Antwort gleich mitgeliefert werden kann.
  const bootPath = (tv ? "tv/" : "movie/") + id, bootQ = { append_to_response: "watch/providers,external_ids,videos,credits,recommendations," + (tv ? "content_ratings" : "release_dates"), include_video_language: "de,en" };
  let d;
  try {
    const r = await tmdb(bootPath, bootQ);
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
  const nS = tv && d.number_of_seasons || 0, nE = tv && d.number_of_episodes || 0;
  const sea = nS ? `${nS} ${nS == 1 ? "Staffel" : "Staffeln"}${nE ? ` · ${nE} ${nE == 1 ? "Folge" : "Folgen"}` : ""}` : "";
  const body = `<article class="ssr"><h1>${escH(title)}${year ? ` (${year})` : ""}</h1><p>${escH([label, sea, genres.join(", "), fsk ? "FSK " + fsk : ""].filter(Boolean).join(" · "))}</p>${ov ? `<p>${escH(ov)}</p>` : ""}${dirs.length ? `<p>${tv ? "Idee" : "Regie"}: ${escH(dirs.join(", "))}</p>` : ""}${cast.length ? `<p>Mit ${escH(cast.join(", "))}</p>` : ""}</article>`;
  // Mitgeliefert wird eine schlanke Fassung: Die App liest aus der Besetzung nur Regie und die ersten zehn Darsteller (dFilm in app.js)
  // und zeigt Anbieter nur für die wählbaren Länder (CCS in app.js). Bei großen Filmen spart das mehrere hundert Kilobyte.
  const lean = { ...d,
    ...(d.credits ? { credits: { cast: (d.credits.cast || []).slice(0, 10), crew: (d.credits.crew || []).filter(c => c.job == "Director") } } : {}),
    ...(d["watch/providers"]?.results ? { "watch/providers": { results: Object.fromEntries(BOOT_CC.map(c => [c, d["watch/providers"].results[c]]).filter(x => x[1])) } } : {}) };
  const boot = JSON.stringify(lean).length < 200000 ? bootTag({ [bootKey(bootPath, bootQ)]: lean }) : "";   // sehr große Antworten lädt die App lieber selbst
  const pre = okPath(d.backdrop_path) ? `<link rel="preload" as="image" href="${IMG}w780${d.backdrop_path}" fetchpriority="high">` : "";
  return page(res, { title: `${title}${year ? ` (${year})` : ""} - ${label} - Shemflix`, desc, url: want, img, type: tv ? "video.tv_show" : "video.movie", ld, body, pre, boot, cache: "public, s-maxage=3600, stale-while-revalidate=604800" });
}

export default async function handler(req, res) {
  const { kind, slug: raw, r, k } = req.query;
  if (r == "start") return start(res);
  if (kind == "film" || kind == "serie") return detail(req, res, kind, String(raw || ""));
  if (r == "liste") {
    const L = LISTS[String(k || "")];
    if (!L) return notFound(res);
    return page(res, { title: `${L[0]} - Shemflix`, desc: L[1], url: "/liste/" + k, index: !PRIVATE.has(k), body: `<h1>${escH(L[0])}</h1><p>${escH(L[1])}</p>` });
  }
  // Einladungslink zu einer Abstimmungsrunde: Die Seite selbst verrät nichts über die Runde (die Daten lädt die App erst nach der Anmeldung) und bleibt aus Suchmaschinen heraus.
  if (r == "runde") {
    if (!/^([a-f0-9]{16}|[a-z0-9]{6})$/i.test(String(req.query.id || ""))) return notFound(res);
    const t = "Du bist eingeladen: Gemeinsam abstimmen", d = "Stimm mit ab, welchen Film ihr heute schaut. Verdeckt mit Ja, Vielleicht oder Nein.";
    return page(res, { title: t + " - Shemflix", desc: d, url: "/abstimmen", index: false, body: `<h1>${escH(t)}</h1><p>${escH(d)}</p>` });
  }
  const R = ROUTES[String(r || "")];
  if (!R) return notFound(res);
  return page(res, { title: R[0], desc: R[1], url: "/" + r, index: R[2], body: `<h1>${escH(R[0].replace(" - Shemflix", ""))}</h1><p>${escH(R[1])}</p>` });
}
