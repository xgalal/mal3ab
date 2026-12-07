/* ملعب المحترف — Service Worker: يشغّل الصفحة الرئيسية حتى لو النت ضعيف */
var CACHE = 'mal3ab-v34';
var FILES = ['./', './index.html', './manifest.json', './logo.png', './icon-192.png', './icon-512.png', './firebase-config.js', './firebase-adapter.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
  self.clients.claim();
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // ملفات خارجية (زي Firebase) مش بتتخزن هنا
  var isPage = e.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/mal3ab') || url.pathname.endsWith('/mal3ab/');
  if (isPage) {
    // الصفحة نفسها: الشبكة أولاً عشان التحديثات توصل للزائرين الراجعين من غير انتظار نسخة جديدة من الـ Service Worker
    e.respondWith(
      fetch(e.request).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
        return res;
      }).catch(function () { return caches.match(e.request).then(function (hit) { return hit || caches.match('./index.html'); }); })
    );
    return;
  }
  // باقي الملفات: الكاش أولاً
  e.respondWith(
    caches.match(e.request).then(function (hit) {
      return hit || fetch(e.request).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
        return res;
      });
    }).catch(function () { return caches.match('./index.html'); })
  );
});
