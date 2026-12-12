// Service Worker لتطبيق الموبايل: يفتح الواجهة بسرعة وبدون إنترنت.
// قاعدة صارمة: بيانات الـ API لا تُخزَّن أبدًا — الأرقام دائمًا من الخادم أو رسالة «غير متصل».
const VERSION = 'nizem-shell-v1';
const SHELL = ['/m', '/manifest.webmanifest', '/logo.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // لا تخزين لأي بيانات

  // صفحات التطبيق: من الشبكة أولًا (لتصل التحديثات فورًا)، ومن النسخة المحفوظة عند انقطاع الإنترنت
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('/m', copy));
          return res;
        })
        .catch(() => caches.match('/m')),
    );
    return;
  }

  // ملفات البناء (أسماؤها تتغير مع كل إصدار) والخطوط والأيقونات: من المحفوظ أولًا
  if (url.pathname.startsWith('/assets/') || /\.(png|svg|woff2?|webmanifest)$/.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
