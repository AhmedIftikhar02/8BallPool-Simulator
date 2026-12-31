/*
 * Offline support for the installed web app (GitHub Pages build only; the
 * Android app loads this same site, so it uses it too).
 *
 * The game's own files are network-first: when online, every launch gets the
 * version just deployed (bypassing the browser's HTTP cache), so a deploy is
 * never shown one launch late. The cache is only the offline fallback, or used
 * when the network is too slow to answer within NETWORK_TIMEOUT_MS.
 * CDN files (version-pinned URLs) and fonts never change, so they are served
 * from the cache first and refreshed in the background.
 */
const CACHE = 'pool-sim-__BUILD__';
const CORE = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
const STATIC_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      // cache: 'reload' so a fresh deploy is not filled from a stale HTTP cache
      .then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pool-sim-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.host === self.location.host) e.respondWith(networkFirst(e, req));
  else if (STATIC_HOSTS.includes(url.host)) e.respondWith(cacheFirst(e, req));
});

async function networkFirst(e, req) {
  const cache = await caches.open(CACHE);
  const network = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res && res.ok) e.waitUntil(cache.put(req, res.clone()));
    return res;
  });
  network.catch(() => {}); // a late failure after the timeout is not an error
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(resolve, NETWORK_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([network, slow]);
    if (res) return res;
    // network too slow: use the offline copy if there is one, else keep waiting
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || (await network);
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function cacheFirst(e, req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => {
      // opaque = cross-origin without CORS (font CSS); keep only real successes otherwise
      if (res && (res.ok || (res.type === 'opaque' && !hit))) e.waitUntil(cache.put(req, res.clone()));
      return res;
    })
    .catch(() => hit);
  if (hit) {
    e.waitUntil(fresh.catch(() => {}));
    return hit;
  }
  return fresh;
}
