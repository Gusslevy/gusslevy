/* Gus Fitness — Service Worker (Network-first for app code to guarantee instant updates, cache fallback for offline) */
const CACHE_NAME = "gus-fitness-v19";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/app.js",
  "/styles.css",
  "/dieta.json",
  "/alimentos.json",
  "/routines.json",
  "/manifest.json",
  "/gusfitness-192.png",
  "/gusfitness-512.png",
];

/* Install: pre-cache all static assets and take control immediately */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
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

/* Fetch: Network-first for HTML, JS, CSS and JSON so changes reflect immediately; Cache-first for icons */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Only handle same-origin GET requests
  if (event.request.method !== "GET" || url.origin !== location.origin) return;

  const isCode =
    url.pathname === "/" ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".json");

  if (isCode) {
    // Network first for code
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() =>
          caches.match(event.request).then((cached) => {
            if (cached) return cached;
            const cleanUrl = url.origin + url.pathname;
            return caches.match(cleanUrl);
          })
        )
    );
    return;
  }

  // Cache-first for images and icons
  const cleanUrl = url.origin + url.pathname;
  event.respondWith(
    caches.match(cleanUrl).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(cleanUrl, clone));
        }
        return response;
      });
    })
  );
});
