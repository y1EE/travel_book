// 離線用：有網路時拿最新版，沒網路時用上次存的
const C = 'travel-book-1', FILES = ['./', 'config.js', 'cloud.js', 'pdf.min.js', 'pdf.worker.min.js', 'cmaps.json', 'icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('travel-book-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), font = /^fonts\.(googleapis|gstatic)\.com$/.test(u.host);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !font)) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith((async () => {
    const c = await caches.open(C), old = await c.match(key), big = font || /\.(json|png)$|pdf\./.test(u.pathname);
    if (old && big) return old;
    try {
      const r = await Promise.race([fetch(e.request), new Promise((_, n) => old && setTimeout(n, 4000))]);
      if (r.ok || r.type === 'opaque') c.put(key, r.clone());
      return r;
    } catch (x) { if (old) return old; throw x; }
  })());
});
