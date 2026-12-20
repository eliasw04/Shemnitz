// Mitteilungen aufs Handy (Web Push). Die VAPID-Schlüssel erzeugt der Server beim ersten Mal selbst und legt sie in Redis ab.
import webpush from "web-push";
import { one, redis } from "./_lib.js";

let ready = null;
export async function vapid() {
  if (ready) return ready;
  let k = await one("GET", "vapid");
  if (!k) {
    const g = webpush.generateVAPIDKeys();
    await one("SET", "vapid", JSON.stringify(g), "NX");
    k = await one("GET", "vapid");
  }
  const keys = JSON.parse(k);
  webpush.setVapidDetails("https://shemflix.vercel.app", keys.publicKey, keys.privateKey);
  return (ready = keys);
}

// payload: {title, body, url, tag}
export async function notify(users, payload) {
  users = [...new Set(users)].filter(Boolean);
  if (!users.length) return;
  try {
    await vapid();
    const all = await redis(...users.map(u => ["GET", "push:" + u]));
    await Promise.race([
      Promise.allSettled(users.map(async (u, i) => {
        const subs = all[i] ? JSON.parse(all[i]) : [];
        if (!subs.length) return;
        const keep = [];
        await Promise.allSettled(subs.map(s => webpush.sendNotification(s, JSON.stringify(payload), { TTL: 86400 })
          .then(() => keep.push(s), e => { if (e.statusCode != 404 && e.statusCode != 410) keep.push(s); })));
        if (keep.length != subs.length) await one("SET", "push:" + u, JSON.stringify(keep));
      })),
      new Promise(r => setTimeout(r, 4000)),
    ]);
  } catch (e) { console.error("push", e); }
}
