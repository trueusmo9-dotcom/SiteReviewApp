/*
 * Service worker: makes the app open offline on site, and picks up new
 * versions automatically.
 *
 * Strategy: "network first, cache fallback" for the app's own files.
 * When the phone has signal, it always gets the latest code you pushed;
 * when it doesn't (basements, mechanical rooms), it uses the cached copy.
 * Photos and notes live in IndexedDB, not here, so they are never touched.
 *
 * Bump CACHE only if you change this file's logic.
 */
const CACHE = 'site-review-v7';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/db.js',
  'js/zip.js',
  'js/export.js',
  'js/pdfviewer.js',
  'js/app.js',
  'js/astcpdf.js',
  'js/astc.js',
  'vendor/pdfjs/pdf.min.mjs',
  'vendor/pdfjs/pdf.worker.min.mjs',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  const key = req.mode === 'navigate' ? 'index.html' : req;
  try {
    const res = await Promise.race([
      fetch(req, { cache: 'no-cache' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT_MS)),
    ]);
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    throw new Error('Offline and not cached: ' + req.url);
  }
}
