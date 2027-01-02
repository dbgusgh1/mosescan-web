/* 인터넷 없이도 열리게: 앱 파일을 이 폰에 담아 둔다. 사진이나 문서는 여기 담지 않는다. */
'use strict';
importScripts('version.js');
const APP = 'mosescan-app-' + self.APP_VERSION;
/* 큰 라이브러리는 앱을 고쳐도 다시 받지 않게 따로 담는다. 라이브러리를 바꾸면 이름을 올린다. */
const LIB = 'mosescan-lib-opencv4.12-tesseract7';
const APP_FILES = ['./', 'index.html', 'app.css', 'version.js', 'icons.js', 'core.js', 'views.js', 'app.js', 'engine.js', 'worker.js', 'heif.js', 'manifest.webmanifest', 'icons/baby-180.png', 'icons/baby-192.png', 'icons/baby-512.png', 'icons/baby-maskable-512.png', 'licenses/README.md'];
const MUST = ['vendor/opencv/opencv.js'];
const OCR = ['vendor/heif/libheif-bundle.js', 'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js', 'vendor/tesseract/lang/kor.traineddata.gz', 'vendor/tesseract/lang/eng.traineddata.gz'];
/* 글자 읽기 엔진은 폰 성능에 맞는 것 하나만 담는다 (worker.min.js 가 고르는 순서와 같게) */
const ok = (b) => WebAssembly.validate(new Uint8Array(b));
const SIMD = ok([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
const RELAXED = ok([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);
OCR.push(`vendor/tesseract/tesseract-core-${RELAXED ? 'relaxedsimd-' : SIMD ? 'simd-' : ''}lstm.wasm.js`);

async function fill(name, files, reload) {
  const c = await caches.open(name);
  for (const f of files) {
    if (!reload && await c.match(f)) continue;
    const r = await fetch(f, { cache: reload ? 'reload' : 'default' }); if (!r.ok) throw new Error(f + ' ' + r.status); await c.put(f, r);
  }
}
self.addEventListener('install', (e) => e.waitUntil((async () => { await fill(APP, APP_FILES, true); await fill(LIB, MUST); await self.skipWaiting(); })()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('mosescan-') && k !== APP && k !== LIB) await caches.delete(k);
  await self.clients.claim();
  await fill(LIB, OCR).catch(() => { /* 글자 읽기 파일은 처음 쓸 때 다시 받는다 */ });
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const hit = await caches.match(e.request, { ignoreSearch: true }); if (hit) return hit;
    try { const r = await fetch(e.request); if (r.ok && u.pathname.includes('/vendor/')) { const copy = r.clone(); e.waitUntil(caches.open(LIB).then((c) => c.put(e.request, copy))); } return r; } catch (err) { if (e.request.mode === 'navigate') { const h = await caches.match('index.html'); if (h) return h; } throw err; }
  })());
});
