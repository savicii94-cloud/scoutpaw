/* ScoutPaw service worker -- caches the app shell so the UI (search bar,
   buttons, sheets) still loads with no signal. Map tiles, Supabase data,
   and search still need a live connection -- only the shell is offline-safe.
   Bump CACHE_NAME when shell assets change meaningfully so old caches are dropped. */
var CACHE_NAME = 'scoutpaw-shell-v1';
var SHELL_URLS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap'
];

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(SHELL_URLS.map(function (url) {
        return cache.add(new Request(url, { mode: 'cors' })).catch(function () { /* CDN hiccup -- skip, not fatal */ });
      }));
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.filter(function (n) { return n !== CACHE_NAME; }).map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  // Never intercept live data or search -- these must always hit the network.
  if (url.hostname.indexOf('supabase.co') !== -1 ||
      url.hostname.indexOf('nominatim.openstreetmap.org') !== -1 ||
      url.hostname.indexOf('tile.openstreetmap.org') !== -1) {
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(function () { return caches.match('./index.html'); })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (cached) {
      var networked = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      return cached || networked;
    })
  );
});
