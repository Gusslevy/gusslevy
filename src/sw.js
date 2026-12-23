/* Gus Fitness — Service Worker
   Network-first con timeout para código y datos: actualización inmediata
   si hay red, copia en caché si la red tarda, falla o devuelve error.
   Iconos e imágenes: cache-first y sin precargar (se guardan al pedirlos). */
const CACHE_NAME = "gus-fitness-v28";
const NETWORK_TIMEOUT_MS = 2000;
// Solo lo imprescindible para arrancar sin conexión. alimentos.json no se
// precarga: la app lo pide en segundo plano y queda en caché al llegar.
// Los iconos tampoco: los pide el sistema/manifest cuando los necesita.
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/app.js",
  "/styles.css",
  "/dieta.json",
  "/routines.json",
  "/manifest.json",
];

/* Install: precache core assets (one failure does not sink the rest) */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        STATIC_ASSETS.map((asset) => cache.add(asset).catch(() => {}))
      )
    )
  );
  self.skipWaiting();
});

/* Activate: clean old caches and claim clients */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

function cleanUrl(url) {
  return url.origin + url.pathname;
}

function matchCache(request, url) {
  // ignoreSearch: copias viejas con ?v=... cuentan como la misma URL
  return caches
    .match(request, { ignoreSearch: true })
    .then((cached) => cached || caches.match(cleanUrl(url)));
}

/* Fetch: network-first con timeout para HTML/JS/CSS/JSON; cache-first resto */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Only handle same-origin GET requests
  if (event.request.method !== "GET" || url.origin !== location.origin) return;

  // La sincronización nunca se cachea: siempre red, respuesta fresca.
  if (url.pathname.startsWith("/api/")) return;

  const isCode =
    url.pathname === "/" ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".json");

  if (!isCode) {
    // Cache-first for images and icons
    event.respondWith(
      matchCache(event.request, url).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(cleanUrl(url), clone));
          }
          return response;
        });
      })
    );
    return;
  }

  const network = fetch(event.request);
  // Actualizar la caché (sin query: una sola copia por archivo) aunque
  // respondamos antes desde la copia por timeout.
  event.waitUntil(
    network
      .then((response) => {
        if (response && response.ok) {
          const clone = response.clone();
          return caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(cleanUrl(url), clone));
        }
      })
      .catch(() => {})
  );

  event.respondWith(
    Promise.race([
      network.catch(() => null),
      new Promise((resolve) =>
        setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS)
      ),
    ]).then((response) => {
      if (response && response.ok) return response;
      // Red lenta, caída o error HTTP: copia en caché si la hay
      return matchCache(event.request, url).then((cached) => {
        if (cached) return cached; // la red actualiza la caché detrás
        if (response) return response; // error HTTP sin copia: que lo vea la app
        // Sin copia y la red aún no respondió: esperar a la red
        return network.then((res) => {
          if (res) return res;
          throw new Error("Sin red ni caché para " + url.pathname);
        });
      });
    })
  );
});
