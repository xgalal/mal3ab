/* ملعب المحترف — Service Worker: يشغّل الصفحة الرئيسية حتى لو النت ضعيف */
var CACHE = 'mal3ab-v92';
var FILES = ['./', './index.html', './manifest.json', './logo.png', './icon-192.png', './icon-512.png', './firebase-config.js', './firebase-adapter.js'];
/* مهلة انتظار الشبكة قبل الرجوع للكاش (v90): على نت ضعيف، جلب الصفحة
   من الشبكة أولًا من غير مهلة كان بيعلّق شاشة الفتح لحد ما الشبكة ترد
   أو تفشل. دلوقتي لو الشبكة ما ردتش في المهلة دي بنخدم نسخة الكاش على
   طول، وطلب الشبكة بيكمّل في الخلفية ويحدّث الكاش لما يوصل. */
var NETWORK_TIMEOUT_MS = 2500;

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

/* الشبكة أولًا بمهلة زمنية (v90):
   - الشبكة ردت في المهلة: بنخدم ردها الطازة ونحدّث الكاش (سلوك v66 زي ما هو —
     التحديثات بتوصل مع تحديث الصفحة على نت طبيعي).
   - المهلة خلصت والشبكة لسه ما ردتش: بنخدم نسخة الكاش فورًا عشان شاشة
     الفتح ما تعلّقش، وطلب الشبكة بيكمّل في الخلفية (waitUntil) ويحدّث
     الكاش لما يوصل، فالفتحة اللي بعدها تبقى طازة.
   - مفيش نسخة كاش أصلًا (أول زيارة): بنستنى الشبكة عادي، ما بنرجعش رد فاضي.
   - الشبكة فشلت: بنرجع للكاش زي قبل كده. */
function networkFirstWithTimeout(e) {
  var network = fetch(e.request).then(function (res) {
    var copy = res.clone();
    return caches.open(CACHE).then(function (c) { return c.put(e.request, copy); }).then(function () { return res; });
  });
  e.waitUntil(network.catch(function () {}));
  function fromCache() {
    return caches.match(e.request).then(function (hit) {
      return hit || caches.match('./index.html');
    });
  }
  return Promise.race([
    network,
    new Promise(function (resolve) { setTimeout(resolve, NETWORK_TIMEOUT_MS); })
  ]).then(function (res) {
    if (res) return res;
    return fromCache().then(function (cached) { return cached || network; });
  }).catch(function () {
    return fromCache();
  });
}

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // ملفات خارجية (زي Firebase) مش بتتخزن هنا
  var isPage = e.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/mal3ab') || url.pathname.endsWith('/mal3ab/');
  /* كود التطبيق الحي (المحول والإعدادات) لازم يتجاب من الشبكة أولاً زي
     الصفحة — عشان أي تحديث يوصل للمستخدم بمجرد ما يحدّث الصفحة،
     من غير ما يضطر يقفل التطبيق خالص. الكاش أولاً كان بيخلّي النسخة
     القديمة تفضل شغالة حتى بعد التحديث، فالمستخدم كان بيفتكر إن
     الإصلاح ما وصلش وهو لسه على القديم. (التطبيق أصلًا بيحتاج نت
     عشان Firebase، فمفيش خسارة أوفلاين هنا.) */
  var isLiveCode = url.pathname.endsWith('/firebase-adapter.js') || url.pathname.endsWith('/firebase-config.js');
  if (isPage || isLiveCode) {
    // الصفحة وكود التطبيق الحي: الشبكة أولاً بمهلة زمنية (v90) عشان التحديثات توصل بتحديث صفحة، وشاشة الفتح ما تعلّقش على نت ضعيف
    e.respondWith(networkFirstWithTimeout(e));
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
