// 電波がなくても画面を開けるように、画面の部品をiPadに入れておく
const CACHE = 'lpg-pwa-v2';
const FILES = ['./', 'index.html', 'bridge.js', 'config.js', 'manifest.json', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', function(e) { e.waitUntil(caches.open(CACHE).then(function(c) { return c.addAll(FILES); }).then(function() { return self.skipWaiting(); })); });
self.addEventListener('activate', function(e) {
  e.waitUntil(caches.keys().then(function(ks) { return Promise.all(ks.filter(function(k) { return k !== CACHE; }).map(function(k) { return caches.delete(k); })); }).then(function() { return self.clients.claim(); }));
});
// 画面の部品: つながっていれば新しいものを取り、だめならiPadに入れたものを使う。Google への送信はさわらない
self.addEventListener('fetch', function(e) {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(function(r) {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(function(c) { c.put(e.request, copy); }); }
    return r;
  }).catch(function() { return caches.match(e.request, { ignoreSearch: true }).then(function(r) { return r || caches.match('index.html'); }); }));
});
