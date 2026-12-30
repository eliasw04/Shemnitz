// Anonyme Auswertung der Empfehlungen: nur Summen je Tag, ohne Namen, ohne Gerätekennung, ohne die Titel selbst.
// Redis-Hash recuse:<Tag>, Felder „<Quelle>|<Ereignis>“, 90 Tage haltbar (wie die KI-Zähler in _ki.js).
import { redis } from "./_lib.js";

// Quellen: Arten von Empfehlungen. „allgemein“ (Angesagt, Demnächst …) läuft nur zum Vergleich mit.
export const ST_SRC = ["fuerdich", "beliebt", "tipps", "finder", "oscar", "genre", "regie", "besetzung", "jahrzehnt", "kurz", "abo", "freunde", "allgemein"];
export const ST_EV = ["z", "o", "m", "g"];   // gezeigt, geöffnet, gemerkt, gesehen
const DAYS = 90, MAXN = 50;
const today = () => new Date().toISOString().slice(0, 10);

// Zähler aus der App übernehmen. Es zählen nur bekannte Felder, je Feld höchstens 50 auf einmal:
// Die Adresse braucht bewusst keine Anmeldung, deshalb darf ein einzelner Aufruf die Zahlen nicht stark verschieben können.
export async function statAdd(ev) {
  if (!ev || typeof ev != "object" || Array.isArray(ev)) return 0;
  const k = "recuse:" + today(), cmds = [];
  for (const s of ST_SRC) for (const e of ST_EV) {
    const n = Math.min(MAXN, Math.max(0, Math.round(+ev[s + "|" + e] || 0)));
    if (n) cmds.push(["HINCRBY", k, s + "|" + e, n]);
  }
  if (!cmds.length) return 0;
  await redis(...cmds, ["EXPIRE", k, DAYS * 86400]);
  return cmds.length;
}

// Übersicht für den Admin: je Tag die Summen je Quelle und Ereignis (Tage ohne Zahlen fehlen)
export async function statGet() {
  const ds = Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
  const hs = await redis(...ds.map(d => ["HGETALL", "recuse:" + d]));
  const days = [];
  ds.forEach((d, i) => {
    const h = hs[i] || [], n = {};
    for (let j = 0; j + 1 < h.length; j += 2) { const [s, e] = String(h[j]).split("|"); if (ST_SRC.includes(s) && ST_EV.includes(e)) n[s + "|" + e] = +h[j + 1] || 0; }
    if (Object.keys(n).length) days.push({ d, n });
  });
  return { days, tage: DAYS };
}
