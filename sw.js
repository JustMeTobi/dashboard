/* Keeps a copy of the page so it opens without a connection. Network first, so updates show at once.
   This web address is shared with other apps: only ever touch caches that start with "dash-". */
const CACHE = 'dash-v3';
const FILES = ['./', './index.html', './questfit-worker.js', './manifest.json', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('dash-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;   // the database is never cached
  e.respondWith(caches.open(CACHE).then(cache => fetch(e.request, { cache: 'no-cache' })
    .then(res => { if (res.ok && !url.search) cache.put(e.request, res.clone()); return res; })   // no copies of addresses with a login code in them
    .catch(() => cache.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? cache.match('./index.html') : Response.error())))));
});
