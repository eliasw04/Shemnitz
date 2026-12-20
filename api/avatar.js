// Liefert das Profilbild eines Nutzers als Bild (für <img src="/api/avatar?u=name">).
import { one, hasRedis } from "./_lib.js";

export default async function handler(req, res) {
  const u = String(req.query.u || "").toLowerCase();
  if (!/^[a-z0-9_.]{3,20}$/.test(u) || !hasRedis()) return res.status(404).end();
  const v = await one("GET", "avatar:" + u).catch(() => null);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(v || "");
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=300, stale-while-revalidate=3600");
  if (!m) return res.status(404).end();
  res.setHeader("Content-Type", m[1]);
  res.status(200).send(Buffer.from(m[2], "base64"));
}
