# Shemflix

Film- und Serien-App: bewerten, abhaken, Listen, Empfehlungen nach Geschmack, Angesagt, Streaming-Anbieter und Chats mit Freunden.

## Aufbau
- `index.html`, `style.css`, `app.js` – die App (läuft im Browser, auch als „Zum Home-Bildschirm“-App auf dem iPhone)
- `api/tmdb.js` – holt Filmdaten von TMDB, der Schlüssel bleibt auf dem Server
- `api/ratings.js` – optional: Kritiken von IMDb, Rotten Tomatoes und Metacritic über OMDb

## Einrichten auf Vercel
1. Bei vercel.com mit GitHub anmelden, „Add New… → Project“, dieses Repository importieren.
2. Unter „Environment Variables“ eintragen:
   - `TMDB_TOKEN` = API-Schlüssel (kurz, 32 Zeichen) oder API-Lesezugriffstoken von themoviedb.org (Einstellungen → API)
   - optional `OMDB_KEY` = Schlüssel von omdbapi.com
3. „Deploy“ klicken.

## Stand
- Eigene Bewertungen, Listen und Merkliste werden im Browser gespeichert (noch kein Konto).
- Freunde und Chats sind Beispiele, bis es Konten gibt.

Diese App nutzt die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert. Streaming-Angebote von JustWatch.
