// Alles zur KI an einer Stelle: welches Modell welche Aufgabe übernimmt, was es kostet, die Tageslimits und die Zähler
// für die Kostenübersicht im Konto des Admins. (Dateien mit _ sind bei Vercel keine eigenen Endpunkte.)
import { redis, Fail } from "./_lib.js";

export const MODELS = {
  tips: "claude-opus-5-5",     // „Tipps für dich“: so genau wie möglich (Elias' Entscheidung vom 21.12.2026)
  fix: "claude-haiku-5-5",     // Tippfehler-Suche: kurze, einfache Aufgabe
  imp: "claude-haiku-5-5",     // Notizen-Import: lesen und ordnen
  backup: "claude-opus-5-5",   // übernimmt eine einzelne Anfrage, wenn das kleine Modell sie nicht annimmt oder ablehnt
};
// Obergrenze für die Länge einer Antwort in Tokens. Bezahlt wird nur, was die KI wirklich schreibt; die Grenze fängt Ausreißer ab.
// Der Import braucht je erkanntem Titel rund 40 Tokens, deshalb wächst seine Grenze mit der Länge der Notizen.
export const MAX_OUT = { tips: 8000, fix: 2000, imp: chars => Math.min(64000, 12000 + 2 * chars) };

// Listenpreise in US-Dollar je Million Tokens: Eingabe, Ausgabe, Cache lesen, Cache schreiben (5 Minuten).
// Stand 22.12.2026, https://platform.claude.com/docs/en/about-claude/pricing. Ändert Anthropic die Preise, hier nachtragen.
export const PRICES = {
  "claude-opus-5-5": { in: 4, out: 20, cr: 0.2, cw: 5 },
  "claude-opus-5": { in: 5, out: 25, cr: 0.5, cw: 6.25 },
  "claude-opus-4-8": { in: 5, out: 25, cr: 0.5, cw: 6.25 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cr: 0.01, cw: 0.125 },
};
const UNKNOWN = { in: 5, out: 25, cr: 0.5, cw: 6.25 };   // Modell nicht in der Liste: vorsichtshalber der teuerste Preis
export const priceOf = model => {
  const m = String(model || ""), k = Object.keys(PRICES).sort((a, b) => b.length - a.length).find(k => m == k || m.startsWith(k + "-"));
  return k ? PRICES[k] : null;
};
export const costOf = (model, t) => { const p = priceOf(model) || UNKNOWN; return ((t.in || 0) * p.in + (t.out || 0) * p.out + (t.cr || 0) * p.cr + (t.cw || 0) * p.cw) / 1e6; };

// Schlüssel finden, auch wenn Name und Wert bei Vercel vertauscht eingetragen wurden
export const kiKey = () => (process.env.ANTHROPIC_API_KEY || Object.entries(process.env).flatMap(([n, v]) => [n, v]).find(x => /^sk-ant-api/.test(String(x).trim())) || "").trim();

// Tageslimits: je Person (bei der Suche je Gerät) und für alle zusammen. Die Obergrenze für alle schützt, falls jemand massenhaft
// Konten anlegt. Der Admin kann die Werte in der App ändern (Redis-Schlüssel kicfg); 0 schaltet eine Funktion für den Tag ab.
export const LIMITS = { tips: 5, tipsAll: 150, imp: 6, impAll: 300, fix: 40, fixAll: 400 };
const LIMIT_TOP = { tips: 50, tipsAll: 5000, imp: 50, impAll: 5000, fix: 500, fixAll: 20000 };
export const limitsFrom = raw => {
  let c = {}; try { c = (typeof raw == "string" ? JSON.parse(raw) : raw) || {}; } catch (e) {}
  const L = { ...LIMITS };
  for (const k of Object.keys(L)) if (Number.isInteger(c[k]) && c[k] >= 0 && c[k] <= LIMIT_TOP[k]) L[k] = c[k];
  return L;
};
// Eingabe aus der Admin-Ansicht prüfen
export const cleanLimits = c => {
  const L = {};
  for (const k of Object.keys(LIMITS)) {
    const v = Number(c?.[k]);
    if (!Number.isInteger(v) || v < 0 || v > LIMIT_TOP[k]) throw new Fail(`Bitte eine ganze Zahl von 0 bis ${LIMIT_TOP[k]} eintragen.`);
    L[k] = v;
  }
  return L;
};
const today = () => new Date().toISOString().slice(0, 10);

// Zählt einen Abruf und prüft die Limits. Erst das eigene: Wer sein Limit überschritten hat, zählt nicht mehr in die gemeinsame
// Obergrenze, sonst könnte eine einzelne Person sie für alle aufbrauchen.
export async function kiAllow(kind, id, msgOwn) {
  const day = today(), own = `kilim:${kind}:${id}:${day}`, all = `kilim:${kind}:all:${day}`;
  const [cfg, a] = await redis(["GET", "kicfg"], ["INCR", own], ["EXPIRE", own, 90000, "NX"]);
  const L = limitsFrom(cfg);
  if (a > L[kind]) throw new Fail(msgOwn, 429);
  const [b] = await redis(["INCR", all], ["EXPIRE", all, 90000, "NX"]);
  if (b > L[kind + "All"]) throw new Fail("Heute sind schon sehr viele KI-Anfragen gelaufen. Morgen geht es weiter.", 429);
}

// Zählt die Tokens einer Antwort in den Tageszähler: Redis-Hash kiuse:<Tag>, Felder „<Funktion>|<Modell>|<Art>“, 90 Tage haltbar.
// Arten: n = Abrufe, in = Eingabe, out = Ausgabe, cr = aus dem Cache gelesen, cw = in den Cache geschrieben.
// Vercel hebt Protokolle im kostenlosen Tarif nur eine Stunde auf, deshalb liegen die Zahlen zusätzlich hier.
const FIELDS = ["n", "in", "out", "cr", "cw"];
export async function kiLog(kind, msg) {
  try {
    const u = msg?.usage; if (!u) return;
    const model = String(msg.model || "unbekannt").replace(/[|\s]/g, ""), k = "kiuse:" + today(), n = v => Math.max(0, Math.round(+v || 0));
    const t = { n: 1, in: n(u.input_tokens), out: n(u.output_tokens), cr: n(u.cache_read_input_tokens), cw: n(u.cache_creation_input_tokens) };
    console.log(`KI ${kind} ${model}: Eingabe ${t.in}, Ausgabe ${t.out}, Cache gelesen ${t.cr}, Cache geschrieben ${t.cw}, rund ${(costOf(model, t) * 100).toFixed(3)} US-Cent`);
    await redis(...FIELDS.filter(f => t[f]).map(f => ["HINCRBY", k, `${kind}|${model}|${f}`, t[f]]), ["EXPIRE", k, 90 * 86400]);
  } catch (e) { console.warn("KI-Zähler:", e.message); }
}

// Übersicht für den Admin: je Tag und je Funktion/Modell die Tokens und die daraus geschätzten Kosten.
export async function kiStats(days = 30) {
  const ds = Array.from({ length: days }, (_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
  const kinds = ["tips", "imp", "fix"];
  const [cfg, ...rest] = await redis(["GET", "kicfg"], ...kinds.map(k => ["GET", `kilim:${k}:all:${ds[0]}`]), ...ds.map(d => ["HGETALL", "kiuse:" + d]));
  const used = Object.fromEntries(kinds.map((k, i) => [k, +rest[i] || 0])), hs = rest.slice(kinds.length);
  const out = ds.map((d, i) => {
    const h = hs[i] || [], rows = {};
    for (let j = 0; j + 1 < h.length; j += 2) {
      const [kind, model, f] = String(h[j]).split("|"); if (!FIELDS.includes(f)) continue;
      const r = rows[kind + "|" + model] || (rows[kind + "|" + model] = { kind, model, n: 0, in: 0, out: 0, cr: 0, cw: 0 });
      r[f] = +h[j + 1] || 0;
    }
    return { d, rows: Object.values(rows).map(r => ({ ...r, usd: costOf(r.model, r), known: !!priceOf(r.model) })) };
  }).filter(x => x.rows.length);
  return { days: out, limits: limitsFrom(cfg), defaults: LIMITS, used, stand: "22.12.2026" };
}
