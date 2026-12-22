/* ScoutPaw service worker -- keeps the app shell available offline.
   Map tiles, Supabase data, search and weather always go to the network.
   - Our own files: network first, cache as fallback, so a new deploy shows
     up on the next load instead of one load later.
   - Pinned CDN files (Leaflet, fonts): cache first, they never change.
   - Everything else (tiles etc.): not touched, so the cache can't grow
     without bound. */
var CACHE_NAME = 'scoutpaw-shell-v2';
var SHELL_URLS = [
  './', './index.html', './style.css', './app.js', './manifest.json',
  './logo.webp', './favicon.png', './icon-192.png', './icon-512.png'
];
var CDN_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then(function (cache) {
    return Promise.all(SHELL_URLS.map(function (url) {
      return cache.add(url).catch(function () { /* not fatal */ });
    }));
  }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.filter(function (n) { return n !== CACHE_NAME; }).map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function putInCache(req, res) {
  if (res && (res.ok || res.type === 'opaque')) {
    var copy = res.clone();
    caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
  }
  return res;
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then(function (res) { return putInCache(req, res); }).catch(function () {
        return caches.match(req, { ignoreSearch: true }).then(function (hit) {
          return hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined);
        });
      })
    );
    return;
  }

  if (CDN_HOSTS.indexOf(url.hostname) !== -1) {
    event.respondWith(caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) { return putInCache(req, res); });
    }));
  }
});
