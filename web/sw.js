// Service worker: la web funciona sin conexión y se actualiza sola cuando hay red (en PRE, siempre la última versión).
const CACHE_APP = "uat-safoteca-app-v160";
const CACHE_IMG = "uat-safoteca-img-v2";   // subir al cambiar pósters que ya existían (se guardan sin caducar)
const ACTUALES = [CACHE_APP, CACHE_IMG];
const PRECARGA = [
  "./", "./index.html", "./css/estilos.css", "./css/temas.css", "./js/app.js", "./js/temas.js", "./config.js",
  "./manifest.webmanifest", "./marca/buholira.svg", "./icons/favicon.svg", "./marca/logo-horizontal.svg", "./marca/logo-horizontal-oscuro.svg", "./marca/logo-vertical.svg", "./marca/logo-vertical-oscuro.svg", "./icons/icon-192.png", "./icons/icon-512.png",
  "./data/obras.json", "./data/catalogos.json"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE_APP).then((c) => c.addAll(PRECARGA)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k.startsWith("uat-safoteca-") && !ACTUALES.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Copia guardada al instante y actualización por detrás: la web abre rápido aunque la red sea lenta.
// Lo nuevo se ve en la visita siguiente (o al recargar). Si no hay copia, se espera a la red.
async function copiaYActualiza(req, cacheName) {
  const cache = await caches.open(cacheName);
  const guardada = await cache.match(req, { ignoreSearch: true });
  const red = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
  if (guardada) { red.catch(() => {}); return guardada; }
  try { return await red; }
  catch (err) {
    if (req.mode === "navigate") { const inicio = await cache.match("./index.html"); if (inicio) return inicio; }
    throw err;
  }
}

async function primeroCache(req) {
  const cache = await caches.open(CACHE_IMG);
  const guardada = await cache.match(req);
  if (guardada) return guardada;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

// PRE (/uat/) va SIEMPRE a la red y sin la caché del navegador: así se ve cada despliegue al momento.
// La copia guardada solo se usa si no hay conexión. PRO (sin /uat/) sigue como siempre: rápido y sin conexión.
const ES_PRE = self.location.pathname.includes("/uat/");
async function siempreRed(req) {
  const cache = await caches.open(CACHE_APP);
  try {
    // Una navegación (abrir la página) no admite opciones: se pide por su dirección. Si se le pasaran, el navegador
    // da error y se serviría la copia guardada (vieja).
    const res = req.mode === "navigate"
      ? await fetch(req.url, { cache: "no-store", credentials: "same-origin" })
      : await fetch(req, { cache: req.url.includes("/img/") ? "default" : "no-store" });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const guardada = await cache.match(req, { ignoreSearch: true }) || (req.mode === "navigate" && await cache.match("./index.html"));
    if (guardada) return guardada;
    throw err;
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (ES_PRE && !url.pathname.includes("/equipo/") && !url.pathname.includes("/obra/")) { e.respondWith(siempreRed(req)); return; }
  if (url.pathname.includes("/equipo/")) return;   // el tablero del equipo va siempre a la red
  if (url.pathname.includes("/obra/")) return;     // páginas por obra (para buscadores): siempre de la red
  if (url.pathname.includes("/img/")) e.respondWith(primeroCache(req));
  else e.respondWith(copiaYActualiza(req, CACHE_APP));
});
