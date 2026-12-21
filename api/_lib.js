// Gemeinsame Helfer (Dateien mit _ sind bei Vercel keine eigenen Endpunkte).
// Vercel/Upstash vergeben die Namen teils mit eigenem Präfix (z. B. STORAGE_KV_REST_API_URL), daher flexibel suchen.
const envBy = re => Object.keys(process.env).filter(n => re.test(n) && !/READ_ONLY/.test(n)).map(n => process.env[n]).find(Boolean);
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || envBy(/(KV_REST_API|REDIS_REST)_URL$/);
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || envBy(/(KV_REST_API|REDIS_REST)_TOKEN$/);
export const storageNames = () => Object.keys(process.env).filter(n => /KV|REDIS|UPSTASH/.test(n));
export const hasRedis = () => !!(URL_ && TOKEN);

export async function redis(...cmds) {
  const r = await fetch(URL_ + "/pipeline", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error("Speicher nicht erreichbar");
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
export const one = async (...c) => (await redis(c))[0];
export const getJSON = async k => { const v = await one("GET", k); return v ? JSON.parse(v) : null; };

export class Fail extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
export async function who(req) {
  const t = String(req.headers.authorization || "").replace(/^Bearer /, "");
  if (!/^[a-f0-9]{48}$/.test(t)) throw new Fail("Bitte anmelden", 401);
  const u = await one("GET", "session:" + t);
  if (!u) throw new Fail("Bitte neu anmelden", 401);
  return u;
}

// TMDB-Schlüssel unter jedem Namen finden, der mit TMDB anfängt; Notlösung für vertauschten Namen/Wert.
export function tmdbKey() {
  const names = Object.keys(process.env).filter(n => /^tmdb/i.test(n.trim()));
  return (process.env.TMDB_TOKEN || names.map(n => process.env[n]).find(v => v && v.trim())
    || Object.entries(process.env).flatMap(([n, v]) => [n, v]).find(x => /^[0-9a-f]{32}$/i.test(String(x).trim())) || "").trim();
}
export async function tmdb(path, query = {}) {
  const key = tmdbKey(), short = /^[0-9a-f]{32}$/i.test(key);
  const qs = new URLSearchParams({ language: "de-DE", ...query, ...(short ? { api_key: key } : {}) });
  return fetch(`https://api.themoviedb.org/3/${path}?${qs}`, {
    headers: short ? { Accept: "application/json" } : { Authorization: `Bearer ${key}`, Accept: "application/json" },
  });
}

// OMDb-Schlüssel finden, auch wenn Name und Wert bei Vercel vertauscht eingetragen wurden
export function omdbKey() {
  const env = Object.entries(process.env);
  return (process.env.OMDB_KEY || env.find(([n]) => /omdb/i.test(n))?.[1] || env.find(([n, v]) => /^[a-f0-9]{8}$/i.test(n) && /omdb/i.test(v))?.[0] || "").trim();
}
// Auszeichnungen: OMDb liefert einen Satz wie „Won 7 Oscars. 44 wins & 148 nominations total“.
export const oscarsOf = awards => { const aw = String(awards || ""); return { won: +(aw.match(/Won (\d+) Oscars?/i)?.[1] || 0), nom: +(aw.match(/Nominated for (\d+) Oscars?/i)?.[1] || 0) }; };
