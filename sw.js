// Offline shell for Selah. Bump VERSION when files change.
const VERSION = 'selah-v10';
const SHELL = ['./', 'index.html', 'css/app.css?v=10', 'js/app.js?v=10', 'js/audio-shared.js', 'js/recorder.js', 'js/player.js', 'js/songs.js', 'js/syllables.js', 'js/offline-worker.js', 'js/analysis.js', 'js/listener.js', 'js/capture-worklet.js',
  'js/words.js', 'js/wav.js', 'js/db.js', 'js/sync.js', 'js/config.js', 'js/codec.js', 'js/mp3-worker.js', 'vendor/lame.min.js', 'js/share.js', 'manifest.webmanifest',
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
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; })));
  }
});
