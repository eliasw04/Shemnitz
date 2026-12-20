// Liest frei geschriebene Film-Notizen (z. B. aus der Notizen-App) mit Claude aus.
import Anthropic from "@anthropic-ai/sdk";
import { redis, Fail, who, hasRedis } from "./_lib.js";

const PER_DAY = 6;
const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          year: { anyOf: [{ type: "integer" }, { type: "null" }] },
          type: { type: "string", enum: ["movie", "tv", "unknown"] },
          rating: { anyOf: [{ type: "number" }, { type: "null" }] },
          list: { anyOf: [{ type: "string" }, { type: "null" }] },
          status: { type: "string", enum: ["watched", "watchlist"] },
        },
        required: ["title", "year", "type", "rating", "list", "status"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const SYSTEM = `Du liest Notizen, in denen jemand Filme und Serien festgehalten hat, und machst daraus eine saubere Liste.
- Jeder genannte Film oder jede Serie wird ein Eintrag. Erkenne Tippfehler und Abkürzungen und schreibe den richtigen, bekannten Titel (deutsch oder Original, so wie er am bekanntesten ist).
- "year": Erscheinungsjahr, wenn genannt oder eindeutig bekannt, sonst null. "type": movie, tv oder unknown.
- "rating": rechne jede Bewertung auf eine Skala von 0,5 bis 5 in halben Schritten um (z. B. 8/10 = 4, 7,5/10 = 4 gerundet auf 0,5-Schritte = 4, ★★★½ = 3.5, "sehr gut" = 4.5, "mega" = 5, "ok" = 3, "schlecht" = 1.5). Keine Bewertung erkennbar: null.
- "list": steht der Titel unter einer Überschrift oder in einer benannten Liste (z. B. "Lieblingsfilme", "Horror-Abend"), deren Name; sonst null. Überschriften wie "Gesehen" oder "Will ich sehen" sind keine Listen, sondern bestimmen den Status.
- "status": watchlist, wenn der Titel offensichtlich noch geschaut werden soll (z. B. unter "Will ich sehen", "noch schauen", "Watchlist"), sonst watched.
- Erfinde nichts dazu, was nicht in den Notizen steht.`;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method != "POST") throw new Fail("Nur POST", 405);
    if (!hasRedis()) throw new Fail("Konten sind noch nicht eingerichtet.", 503);
    const apiKey = (process.env.ANTHROPIC_API_KEY || Object.entries(process.env).flatMap(([n, v]) => [n, v]).find(x => /^sk-ant-api/.test(String(x).trim())) || "").trim();
    if (!apiKey) throw new Fail("KI ist noch nicht eingerichtet.", 503);
    const u = await who(req);
    const b = typeof req.body == "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const text = String(b.text || "").trim();
    if (text.length < 3) throw new Fail("Bitte füge zuerst deine Notizen ein.");
    if (text.length > 30000) throw new Fail("Das ist sehr viel Text. Bitte in Teilen einfügen (bis etwa 30.000 Zeichen).");

    const day = new Date().toISOString().slice(0, 10);
    const [n] = await redis(["INCR", `implimit:${u}:${day}`], ["EXPIRE", `implimit:${u}:${day}`, 90000, "NX"]);
    if (n > PER_DAY) throw new Fail("Für heute sind genug Importe gemacht. Morgen geht's weiter!", 429);

    const client = new Anthropic({ apiKey });
    const stream = client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: "user", content: `Hier sind meine Notizen:\n\n<notizen>\n${text}\n</notizen>` }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason == "refusal") throw new Fail("Die Notizen konnten gerade nicht gelesen werden.", 502);
    if (msg.stop_reason == "max_tokens") throw new Fail("Das war zu viel auf einmal. Bitte in kleineren Teilen einfügen.");
    const data = JSON.parse(msg.content.filter(c => c.type == "text").map(c => c.text).join(""));
    const items = (data.items || []).slice(0, 1500).map(x => ({
      title: String(x.title || "").slice(0, 200), year: Number.isInteger(x.year) ? x.year : null,
      type: ["movie", "tv"].includes(x.type) ? x.type : null,
      rating: typeof x.rating == "number" ? Math.min(5, Math.max(0.5, Math.round(x.rating * 2) / 2)) : null,
      list: x.list ? String(x.list).slice(0, 60) : null, status: x.status == "watchlist" ? "watchlist" : "watched",
    })).filter(x => x.title);
    res.status(200).json({ items });
  } catch (e) {
    const known = e instanceof Fail;
    if (!known) console.error(e);
    res.status(known ? e.code : 500).json({ error: known ? e.message : "Das Einlesen hat gerade nicht geklappt. Bitte nochmal versuchen." });
  }
}
