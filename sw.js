// Offline shell for Selah. Bump VERSION when files change.
const VERSION = 'selah-v11';
const SHELL = ['./', 'index.html', 'css/app.css?v=11', 'js/app.js?v=11', 'js/audio-shared.js', 'js/recorder.js', 'js/player.js', 'js/songs.js', 'js/syllables.js', 'js/offline-worker.js', 'js/analysis.js', 'js/listener.js', 'js/capture-worklet.js',
  'js/words.js', 'js/wav.js', 'js/db.js', 'js/sync.js', 'js/config.js', 'js/codec.js', 'js/mp3-worker.js', 'vendor/lame.min.js', 'js/share.js', 'js/awake.js', 'media/awake.mp4', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (url.hostname.endsWith('supabase.co')) return; // sync always goes to the network
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin === location.origin || isFont) {
    // network first for the page itself so updates arrive; cache first for everything else
    if (req.mode === 'navigate') {
      e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put('index.html', c)); return r; }).catch(() => caches.match('index.html')));
      return;
    }
    // Safari asks for video in byte ranges and won't play a full 200 answer, so cut the cached file to the range asked for.
    if (url.pathname.endsWith('.mp4')) { e.respondWith(rangeFromCache(req)); return; }
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; })));
  }
});

async function rangeFromCache(req){
  const cache = await caches.open(VERSION);
  let full = await cache.match(req.url);
  if (!full) { try { full = await fetch(req.url); if (full.ok) cache.put(req.url, full.clone()); } catch { return fetch(req); } }
  const range = req.headers.get('range');
  if (!range) return full;
  const buf = await full.arrayBuffer(), m = /bytes=(\d*)-(\d*)/.exec(range) || [];
  const start = m[1] ? +m[1] : 0, end = m[2] ? Math.min(+m[2], buf.byteLength - 1) : buf.byteLength - 1;
  return new Response(buf.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end}/${buf.byteLength}`, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' } });
}
