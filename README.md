# Shemflix

Film- und Serien-App: bewerten, abhaken, Listen, Empfehlungen nach Geschmack, Angesagt, Streaming-Anbieter und Chats mit Freunden.

## Aufbau
- `shell.html`, `style.css`, `app.js` – die App (`shell.html` ist das Grundgerüst; `api/page.js` liefert es für jede Adresse aus, die Startseite gleich mit den ersten Daten) (läuft im Browser, auch als „Zum Home-Bildschirm“-App auf dem iPhone)
- `api/tmdb.js` – holt Filmdaten von TMDB, der Schlüssel bleibt auf dem Server
- `api/ratings.js` – optional: Kritiken von IMDb, Rotten Tomatoes und Metacritic über OMDb
- `api/page.js` – liefert Unterseiten (`/film/278-die-verurteilten`, `/serie/…`, `/filme`, `/liste/…`) mit eigenem Titel, Beschreibung, Canonical und strukturierten Daten; unbekannte Titel geben echtes 404
- `api/sitemap.js` – `/sitemap.xml`; `robots.txt`, `404.html`, `offline.html`, `datenschutz.html` liegen als Dateien vor
- `sw.js` – Service Worker: Seiten und Filmdaten zuerst aus dem Netz, offline aus dem Zwischenspeicher; Konto/Chat/KI werden nie zwischengespeichert
- `api/log.js` – nimmt anonyme Fehlerberichte entgegen (Vercel-Logs, Stichwort `[app-fehler]`)

## Regeln
- Jahresangaben: immer das ursprüngliche Erscheinungsdatum laut TMDB (TMDB wird ohne `region` abgefragt, sonst kommen deutsche Starttermine).
- „Angesagt“ und andere Listen verfügbarer Titel zeigen nur Titel mit Datum ≤ heute; kommende Titel stehen unter „Demnächst“.
- „Für dich“ erst ab 5 eigenen Bewertungen, vorher „Beliebte Empfehlungen“.

## Testen
- Direktlink: https://shemflix.vercel.app/film/278-die-verurteilten (Zurück-Taste schließt die Detailansicht)
- 404: https://shemflix.vercel.app/gibt-es-nicht
- https://shemflix.vercel.app/sitemap.xml, /robots.txt, /manifest.webmanifest
- Tastatur: Tab, Enter öffnet, Escape schließt und springt zurück zur Karte

## Einrichten auf Vercel
1. Bei vercel.com mit GitHub anmelden, „Add New… → Project“, dieses Repository importieren.
2. Unter „Environment Variables“ eintragen:
   - `TMDB_TOKEN` = API-Schlüssel (kurz, 32 Zeichen) oder API-Lesezugriffstoken von themoviedb.org (Einstellungen → API)
   - optional `OMDB_KEY` = Schlüssel von omdbapi.com
3. „Deploy“ klicken.

- `api/app.js` – Konten, Freunde, Chats (Speicher: Upstash Redis, in Vercel unter „Storage“ verbunden; nutzt `KV_REST_API_URL`/`KV_REST_API_TOKEN` oder `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`)

## Stand
- Ohne Konto: Bewertungen und Listen bleiben im Browser.
- Mit Konto: alles auf dem Server, Freunde per Benutzername, Gruppenchats mit Abstimmung, Freunde-Favoriten.

Diese App nutzt die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert. Streaming-Angebote von JustWatch.
