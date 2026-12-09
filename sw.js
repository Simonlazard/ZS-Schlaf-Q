// Offline-Speicher: Die App funktioniert nach dem ersten Öffnen auch ohne Internet.
// Bei jeder Änderung VERSION erhöhen (gleich wie APP_VERSION in js/app.js).
const VERSION = '0.1.0';
const CACHE = 'zsq-' + VERSION;

const CORE = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js', 'js/baby.js', 'js/parent.js', 'js/detector.js', 'js/classifier.js',
  'js/sounds.js', 'js/rtc.js', 'js/qr.js', 'js/ui.js', 'js/storage.js', 'js/log.js',
  'vendor/qrcode.js', 'vendor/jsQR.js', 'vendor/tf.min.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('zsq-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Erst Netz (immer aktuell), bei fehlendem Netz aus dem Speicher.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});
