/* JPCam · service worker: todo queda guardado para funcionar sin conexión */
const VERSION = 'jpcam-v2';
const CORE = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/dict.js', 'js/imgproc.js', 'js/ocr.js',
  'data/frases.js', 'data/dic.bin', 'data/kanji.bin', 'data/stations.bin',
  'vendor/ort/ort.wasm.min.js', 'vendor/ort/ort-wasm-simd-threaded.mjs', 'vendor/ort/ort-wasm-simd-threaded.wasm',
  'vendor/ppocr/det.ort', 'vendor/ppocr/rec.onnx', 'vendor/ppocr/dict.bin',
  'icons/icon-192.png', 'icons/icon-512.png'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) {
    // firma del pie: se guarda si se puede, no es imprescindible
    if (url.hostname === 'jeanphillippe.com') {
      e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => { const cp = res.clone(); caches.open(VERSION).then(c => c.put(req, cp)); return res; }).catch(() => new Response('', { status: 404 }))));
    }
    return;
  }
  const big = /\/(vendor|data|icons)\//.test(url.pathname) && !url.pathname.endsWith('frases.js');
  if (big) {
    // archivos pesados que no cambian: primero el caché
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(VERSION).then(c => c.put(req, cp)); }
      return res;
    })));
    return;
  }
  // interfaz: responde con lo guardado al instante y se actualiza por detrás
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    return res || (req.mode === 'navigate' ? c.match('index.html') : Response.error());
  }));
});
