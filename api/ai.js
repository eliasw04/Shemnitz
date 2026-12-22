// Persönliche KI-Vorschläge mit Claude. Braucht ANTHROPIC_API_KEY in Vercel.
import Anthropic from "@anthropic-ai/sdk";
import { one, getJSON, redis, Fail, who, hasRedis, tmdb } from "./_lib.js";
import { MODELS, MAX_OUT, kiKey, kiAllow, kiLog } from "./_ki.js";

// Fertige Tipps bleiben sieben Tage gespeichert und sichtbar. Neue holt die App nur, wenn jemand „Neue Tipps“ antippt
// (oder beim ersten Mal). Das Tageslimit je Person steht in _ki.js und lässt sich in der Admin-Ansicht ändern.
const CACHE_D = 7;

const SCHEMA = {
  type: "object",
  properties: {
    intro: { type: "string" },
    picks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          original_title: { type: "string" },
          year: { type: "integer" },
          type: { type: "string", enum: ["movie", "tv"] },
          reason: { type: "string" },
        },
        required: ["title", "original_title", "year", "type", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["intro", "picks"],
  additionalProperties: false,
};

const SYSTEM = `Du bist der Filmexperte in der App Shemflix. Du empfiehlst einer Person Filme und Serien, die genau zu ihrem Geschmack passen.
Regeln:
- Empfiehl 10 Titel, gemischt aus Filmen und Serien, wenn der Geschmack das hergibt. Nichts, was die Person schon gesehen hat oder auf ihrer Merkliste steht.
- Mische bekannte Treffer mit 3 bis 4 Geheimtipps, die man nicht ohnehin überall sieht.
- Nutze die Bewertungen der Person: hoch bewertete Titel zeigen, was sie liebt, niedrig bewertete, was sie meiden sollte. Beachte Kritikermeinungen, die du kennst (IMDb, Rotten Tomatoes, Metacritic), und was Freunde mögen.
- "reason": ein bis zwei kurze, lockere Sätze auf Deutsch, die sich direkt an die Person richten (du) und konkret auf ihre Lieblingstitel Bezug nehmen. Keine Spoiler.
- "title": deutscher Titel, falls es einen gibt, sonst Originaltitel. "original_title": Originaltitel. "year": Erscheinungsjahr (bei Serien das Startjahr).
- "intro": ein Satz auf Deutsch, der den Geschmack der Person treffend zusammenfasst.`;

function profile(s, feed) {
  const t = id => { const m = s.meta?.[id]; return m ? `${m.t}${m.y ? " (" + m.y + ")" : ""}${m.k == "tv" ? " [Serie]" : ""}` : null; };
  const rated = Object.entries(s.r || {}).filter(e => s.meta?.[e[0]]).sort((a, b) => b[1] - a[1]);
  const lines = [];
  // Mit Herz markierte Lieblingsfilme und Lieblingsserien wiegen am stärksten
  const favs = [...new Set((s.lists || []).filter(l => /liebling|favorit/i.test(l.n || "")).flatMap(l => l.items || []))].map(t).filter(Boolean).slice(0, 30);
  if (favs.length) lines.push("Erklärte Lieblinge (mit Herz markiert, das wiegt am stärksten):\n" + favs.map(x => "- " + x).join("\n"));
  const love = rated.filter(e => e[1] >= 4).slice(0, 40), meh = rated.filter(e => e[1] <= 2.5).slice(-20);
  if (love.length) lines.push("Liebt (Bewertung von 5):\n" + love.map(e => `- ${t(e[0])}: ${e[1]}`).join("\n"));
  const mid = rated.filter(e => e[1] > 2.5 && e[1] < 4).slice(0, 20);
  if (mid.length) lines.push("Ganz okay:\n" + mid.map(e => `- ${t(e[0])}: ${e[1]}`).join("\n"));
  if (meh.length) lines.push("Mochte nicht:\n" + meh.map(e => `- ${t(e[0])}: ${e[1]}`).join("\n"));
  const seen = Object.keys(s.w || {}).filter(id => !s.r?.[id]).map(t).filter(Boolean).slice(0, 80);
  if (seen.length) lines.push("Schon gesehen (ohne Bewertung):\n" + seen.map(x => "- " + x).join("\n"));
  const wl = Object.keys(s.wl || {}).map(t).filter(Boolean).slice(0, 40);
  if (wl.length) lines.push("Steht schon auf der Merkliste (nicht nochmal empfehlen, zeigt aber Interessen):\n" + wl.map(x => "- " + x).join("\n"));
  if (feed.length) lines.push("Was Freunde zuletzt geliebt haben:\n" + feed.map(x => `- ${x}`).join("\n"));
  return lines.join("\n\n") || "Die Person hat noch nichts bewertet. Empfiehl breit beliebte, sehr gut bewertete Titel aus verschiedenen Genres.";
}

async function resolve(p) {
  // Titel bei TMDB suchen, damit Plakat, ID und Anbieter stimmen
  const kind = p.type == "tv" ? "tv" : "movie";
  for (const query of [p.original_title, p.title]) {
    if (!query) continue;
    const yearKey = kind == "tv" ? "first_air_date_year" : "year";
    for (const extra of [{ [yearKey]: p.year }, {}]) {
      const r = await tmdb(`search/${kind}`, { query, ...extra });
      if (!r.ok) continue;
      const hit = (await r.json()).results?.[0];
      if (hit) return {
        id: (kind == "tv" ? "t" : "m") + hit.id, k: kind, t: hit.title || hit.name || p.title,
        y: (hit.release_date || hit.first_air_date || "").slice(0, 4), g: hit.genre_ids || [],
        p: hit.poster_path || "", b: hit.backdrop_path || "", v: Math.round((hit.vote_average || 0) * 10) / 10, s: hit.overview || "",
      };
    }
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method != "POST") throw new Fail("Nur POST", 405);
    if (!hasRedis()) throw new Fail("Konten sind noch nicht eingerichtet.", 503);
    // Schlüssel finden, auch wenn Name und Wert bei Vercel vertauscht eingetragen wurden
    const apiKey = kiKey();
    if (!apiKey) throw new Fail("KI ist noch nicht eingerichtet (Schlüssel fehlt).", 503);
    const u = await who(req);
    const b = typeof req.body == "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const s = (await getJSON("state:" + u)) || {};

    // Freunde-Favoriten als Zusatzinfo
    const fr = (await one("SMEMBERS", "friends:" + u)) || [];
    const feed = [];
    if (fr.length) {
      const states = await redis(...fr.slice(0, 20).map(f => ["GET", "state:" + f]));
      states.forEach((raw, i) => { if (!raw) return; const fs = JSON.parse(raw); if (fs.priv) return;   // private Profile fließen nicht in die Tipps anderer ein
        for (const [id, r] of Object.entries(fs.r || {})) if (r >= 4.5 && fs.meta?.[id]) feed.push(`${fs.meta[id].t} (${fr[i]}: ${r})`); });
    }

    const prompt = profile(s, feed.slice(0, 30));
    const sig = String(prompt.length) + ":" + Object.keys(s.r || {}).length + ":" + Object.keys(s.w || {}).length;
    const cached = await getJSON("ai:" + u);
    if (b.cachedOnly) return res.status(200).json(cached?.out || { items: null });
    if (cached && cached.sig == sig && !b.fresh) return res.status(200).json(cached.out);

    await kiAllow("tips", u, "Für heute sind genug KI-Vorschläge geholt. Morgen gibt's neue!");

    const client = new Anthropic({ apiKey });
    const msg = await client.beta.messages.create({
      model: MODELS.tips,
      max_tokens: MAX_OUT.tips,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      // Die feste Anweisung steht vorn und ist als wiederverwendbar markiert (Prompt Caching), das wechselnde Profil folgt danach.
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `Das ist mein Film- und Seriengeschmack:\n\n${prompt}\n\nWas soll ich als Nächstes schauen?` }],
    });
    await kiLog("tips", msg);
    if (msg.stop_reason == "refusal") throw new Fail("Die KI konnte gerade keine Vorschläge machen. Bitte später nochmal.", 502);
    if (msg.stop_reason == "max_tokens") { console.warn("tips: Antwort an der Obergrenze abgeschnitten", msg.usage?.output_tokens); throw new Fail("Die KI ist diesmal nicht fertig geworden. Bitte nochmal versuchen.", 502); }
    const text = msg.content.filter(c => c.type == "text").map(c => c.text).join("");
    const data = JSON.parse(text);

    const known = new Set([...Object.keys(s.w || {}), ...Object.keys(s.wl || {})]);
    const items = (await Promise.all(data.picks.slice(0, 12).map(async p => {
      const m = await resolve(p).catch(() => null);
      return m && !known.has(m.id) ? { m, why: String(p.reason).slice(0, 400) } : null;
    }))).filter(Boolean);
    const seen = new Set(), uniq = items.filter(x => !seen.has(x.m.id) && seen.add(x.m.id));

    const out = { intro: String(data.intro || "").slice(0, 300), items: uniq, t: Date.now() };
    await one("SET", "ai:" + u, JSON.stringify({ sig, out }), "EX", CACHE_D * 86400);
    res.status(200).json(out);
  } catch (e) {
    const known = e instanceof Fail;
    if (!known) console.error(e);
    res.status(known ? e.code : 500).json({ error: known ? e.message : "Die KI ist gerade nicht erreichbar. Bitte später nochmal." });
  }
}
