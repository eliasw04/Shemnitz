// Gemeinsame Helfer für Seiten-Adressen (Slugs) und Metadaten.
export const ORIGIN = "https://shemflix.vercel.app";
export const slug = t => (String(t || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "")) || "titel";
export const pathOf = (kind, id, title) => `/${kind == "tv" ? "serie" : "film"}/${id}-${slug(title)}`;
export const escH = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Seiten, die es als Liste gibt („Alle anzeigen“)
// Persönliche Listen (nicht für Suchmaschinen)
export const PRIVATE = new Set(["fuer-dich", "gesehen", "merkliste"]);
export const LISTS = {
  "angesagt": ["Angesagt", "Filme und Serien, die gerade viele schauen. Nur bereits erschienene Titel."],
  "demnaechst": ["Demnächst", "Beliebte kommende Filme, auf die sich viele freuen."],
  "top-filme": ["Top bewertete Filme", "Die am besten bewerteten Filme laut TMDB-Community."],
  "top-serien": ["Top bewertete Serien", "Die am besten bewerteten Serien laut TMDB-Community."],
  "serien-trend": ["Serien im Trend", "Serien, über die gerade alle reden."],
  "beliebte-filme": ["Beliebte Filme", "Filme, die gerade besonders beliebt sind."],
  "beliebte-serien": ["Beliebte Serien", "Serien, die gerade besonders beliebt sind."],
  "laeuft-gerade": ["Serien, die gerade laufen", "Serien mit neuen Folgen in den nächsten Tagen."],
  "oscar-gewinner": ["Oscar-Gewinner", "Filme, die mindestens einen Oscar gewonnen haben, sortiert nach deinem Geschmack."],
  "fuer-dich": ["Für dich", "Persönliche Empfehlungen aus deinen Bewertungen."],
  "gesehen": ["Gesehen", "Alle Titel, die du als gesehen markiert hast."],
  "merkliste": ["Merkliste", "Alles, was du noch schauen willst."],
};
