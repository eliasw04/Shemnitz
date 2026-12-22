// Tippfehler in der Suche: Claude schlägt die gemeinten Film-/Serientitel vor.
// Wird nur aufgerufen, wenn die normale Suche nichts Passendes findet. Ergebnisse werden 30 Tage gespeichert.
import Anthropic from "@anthropic-ai/sdk";
import { one, Fail, hasRedis } from "./_lib.js";
import { MODELS, MAX_OUT, kiKey, kiAllow, kiLog } from "./_ki.js";

const SCHEMA = {
  type: "object",
  properties: {
    picks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          original_title: { type: "string" },
          year: { anyOf: [{ type: "integer" }, { type: "null" }] },
          type: { type: "string", enum: ["movie", "tv"] },
        },
        required: ["title", "original_title", "year", "type"],
        additionalProperties: false,
      },
    },
  },
  required: ["picks"],
  additionalProperties: false,
};
const SYSTEM = `Jemand sucht in einer deutschen Film- und Serien-App und hat sich vermutlich vertippt oder den Titel nur ungefähr im Kopf (z. B. falsche Buchstaben, Lautschrift, deutscher statt Originaltitel, fehlende Wörter).
Nenne die 1 bis 3 bekannten Filme oder Serien, die am wahrscheinlichsten gemeint sind, den wahrscheinlichsten zuerst. "title" ist der deutsche Titel (falls es einen gibt, sonst der Originaltitel), "original_title" der Originaltitel. Ist nichts Sinnvolles erkennbar, gib eine leere Liste zurück.`;

const norm = s => String(s || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);

export default async function handler(req, res) {
  try {
    const q = norm(req.query.q);
    if (q.length < 3) return res.status(200).json({ picks: [] });
    if (!hasRedis()) throw new Fail("Nicht eingerichtet", 503);
    const hit = await one("GET", "fix:" + q);
    if (hit) { res.setHeader("Cache-Control", "public, max-age=86400"); return res.status(200).json(JSON.parse(hit)); }

    const apiKey = kiKey();
    if (!apiKey) throw new Fail("KI ist nicht eingerichtet", 503);
    // Limits je Gerät und für alle zusammen stehen in _ki.js (in der Admin-Ansicht änderbar)
    await kiAllow("fix", String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "?", "Limit erreicht");

    const client = new Anthropic({ apiKey });
    // Das kleine Modell (Claude Haiku 5.5) reicht für diese Aufgabe und kostet einen Bruchteil (Elias' Entscheidung vom 21.12.2026).
    // Nimmt es eine Anfrage nicht an (Antwort 400 oder 404) oder lehnt es sie ab, übernimmt für diese eine Anfrage das bisherige große Modell.
    // Die Anweisung ist mit rund 200 Tokens zu kurz für Prompt Caching (Mindestlänge 512 Tokens), deshalb hier ohne Markierung.
    const base = { max_tokens: MAX_OUT.fix, system: SYSTEM, messages: [{ role: "user", content: `Suchtext: "${q}"` }] }, format = { type: "json_schema", schema: SCHEMA };
    let msg = null;
    try { msg = await client.beta.messages.create({ ...base, model: MODELS.fix, output_config: { effort: "low", format } }); await kiLog("fix", msg); }
    catch (e) { if (![400, 404].includes(e?.status)) throw e; console.warn("fix: kleines Modell nimmt die Anfrage nicht an, das große übernimmt:", e.status, e.message); }
    if (!msg || msg.stop_reason == "refusal") { msg = await client.beta.messages.create({ ...base, model: MODELS.backup, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "low", format } }); await kiLog("fix", msg); }
    if (msg.stop_reason == "refusal") return res.status(200).json({ picks: [] });
    const data = JSON.parse(msg.content.filter(c => c.type == "text").map(c => c.text).join(""));
    const out = { picks: (data.picks || []).slice(0, 3).map(p => ({ title: String(p.title).slice(0, 120), original_title: String(p.original_title).slice(0, 120), year: Number.isInteger(p.year) ? p.year : null, type: p.type == "tv" ? "tv" : "movie" })) };
    await one("SET", "fix:" + q, JSON.stringify(out), "EX", 30 * 86400);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.status(200).json(out);
  } catch (e) {
    const known = e instanceof Fail;
    if (!known) console.error(e);
    res.status(known ? e.code : 500).json({ picks: [], error: known ? e.message : "Fehler" });
  }
}
