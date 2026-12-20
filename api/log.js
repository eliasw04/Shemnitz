// Nimmt kurze, anonyme Fehlerberichte der App entgegen (ohne Namen, ohne IP-Speicherung).
export default async function handler(req, res) {
  if (req.method != "POST") return res.status(405).end();
  try {
    const b = typeof req.body == "string" ? JSON.parse(req.body) : req.body || {};
    const clip = (s, n) => String(s || "").replace(/[\r\n]+/g, " ").slice(0, n);
    console.error("[app-fehler]", JSON.stringify({ m: clip(b.m, 300), f: clip(b.f, 120).replace(/\?.*$/, ""), l: +b.l || 0, p: clip(b.p, 60).replace(/\?.*$/, ""), v: clip(b.v, 40) }));
  } catch (e) {}
  res.status(204).end();
}
