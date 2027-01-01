/* 화면 도구·저장소·엔진 연결·PDF·공유 */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'html') e.innerHTML = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v); else e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat(9).forEach((c) => { if (c !== null && c !== undefined && c !== false) e.append(c); });
  return e;
}
const icon = (n, size) => h('span', { class: 'ic', style: size ? { width: size + 'px', height: size + 'px' } : null, html: `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>` });
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
const two = (n) => String(n).padStart(2, '0');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function defaultName(d = new Date()) { return `스캔 ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`; }
function when(t) { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${two(d.getHours())}:${two(d.getMinutes())}`; }
const safeName = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || '스캔';

const ENV = (() => {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  return { ios, installed, inApp: /KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(ua) };
})();

// ---------- 알림·창 ----------
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), Math.max(2200, msg.length * 75));
}
/** 아래에서 올라오는 창. build(close) 가 내용을 만든다. 닫히면 결과를 돌려줌 */
function sheet(title, build, { dismiss = true } = {}) {
  return new Promise((done) => {
    const last = document.activeElement;
    const close = (v) => { bg.classList.remove('on'); setTimeout(() => bg.remove(), 200); document.removeEventListener('keydown', key); if (last && last.focus) last.focus({ preventScroll: true }); done(v); };
    const key = (e) => { if (e.key === 'Escape' && dismiss) close(null); };
    const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', {}, title), build(close));
    const bg = h('div', { class: 'sheetbg', onclick: (e) => { if (e.target === bg && dismiss) close(null); } }, box);
    document.body.append(bg); document.addEventListener('keydown', key); box.tabIndex = -1; box.focus({ preventScroll: true });
    requestAnimationFrame(() => bg.classList.add('on'));
  });
}
const choose = (title, items, note) => sheet(title, (close) => [note && h('p', { class: 'note' }, note), h('div', { class: 'list' }, items.map((t, i) => h('button', { class: 'row', onclick: () => close(i) }, t))), h('button', { class: 'btn wide', onclick: () => close(null) }, '취소')]);
const confirmSheet = (title, msg, ok, danger, no = '취소') => sheet(title, (close) => [h('p', { class: 'note' }, msg), h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => close(false) }, no), h('button', { class: 'btn ' + (danger ? 'danger' : 'main'), onclick: () => close(true) }, ok))]);
const askText = (title, init) => sheet(title, (close) => {
  const i = h('input', { type: 'text', value: init, 'aria-label': title, maxlength: 80, enterkeyhint: 'done' });
  const ok = () => { const v = i.value.trim(); if (v) close(v); };
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) ok(); });
  setTimeout(() => { i.focus(); i.select(); }, 60);
  return [i, h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => close(null) }, '취소'), h('button', { class: 'btn main', onclick: ok }, '확인'))];
});
async function busy(msg, work) {
  const t = h('span', {}, msg), bg = h('div', { class: 'busy', role: 'status' }, h('div', {}, h('i', { class: 'spin' }), t));
  document.body.append(bg);
  try { return await work((s) => { t.textContent = s; }); } finally { bg.remove(); }
}

// ---------- 저장소: 이 브라우저(폰) 안의 IndexedDB ----------
const Store = {
  db: null, folders: [], docs: [],
  async open() {
    this.db = await new Promise((ok, no) => {
      const r = indexedDB.open('mosescan', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('meta'); d.createObjectStore('docs', { keyPath: 'id' }); d.createObjectStore('files'); d.createObjectStore('draft', { autoIncrement: true }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('다른 창에서 모세스캔이 열려 있어요'));
    });
    this.db.onversionchange = () => this.db.close();
    this.docs = await this.req('docs', 'readonly', (s) => s.getAll());
    this.folders = (await this.req('meta', 'readonly', (s) => s.get('folders'))) || [];
    if (!this.folders.length) { this.folders = ['학교', '보험', '기타'].map((name) => ({ id: newId(), name })); await this.saveFolders(); }
  },
  /** 저장이 정말 끝난 뒤(트랜잭션 완료)에 돌아온다 */
  tx(stores, mode, fn) {
    return new Promise((ok, no) => { const t = this.db.transaction(stores, mode); const r = fn(t); t.oncomplete = () => ok(r && 'result' in r ? r.result : undefined); t.onerror = t.onabort = () => no(t.error || new Error('저장하지 못했어요')); });
  },
  req(store, mode, fn) { return this.tx([store], mode, (t) => fn(t.objectStore(store))); },
  saveFolders() { return this.req('meta', 'readwrite', (s) => s.put(this.folders, 'folders')); },
  folder(id) { return this.folders.find((f) => f.id === id); },
  doc(id) { return this.docs.find((d) => d.id === id); },
  docsIn(fid) { return this.docs.filter((d) => !fid || d.folderId === fid).sort((a, b) => b.updated - a.updated); },
  fallback() { return this.folders.find((f) => f.name === '기타') || this.folders[0]; },
  async touch(d, upd = true) { if (upd) d.updated = Date.now(); await this.req('docs', 'readwrite', (s) => s.put(d)); },
  async file(key) { const f = await this.req('files', 'readonly', (s) => s.get(key)); return f ? new Blob([f.buf], { type: f.type }) : null; },
  /** 문서와 그림 파일들을 한 번에(모두 되거나 모두 안 되게) 저장 */
  async commit(doc, files, remove) {
    const ready = []; for (const [k, b] of files) ready.push([k, { type: b.type || 'image/jpeg', buf: await b.arrayBuffer() }]);
    await this.tx(['docs', 'files'], 'readwrite', (t) => { const f = t.objectStore('files'); ready.forEach(([k, v]) => f.put(v, k)); remove.forEach((k) => f.delete(k)); t.objectStore('docs').put(doc); });
    const i = this.docs.findIndex((d) => d.id === doc.id); if (i < 0) this.docs.push(doc); else this.docs[i] = doc;
  },
  keys: (d) => d.pages.flatMap((p) => [p.src, p.out, p.thumb]),
  async removeDoc(d) {
    await this.tx(['docs', 'files'], 'readwrite', (t) => { const f = t.objectStore('files'); this.keys(d).forEach((k) => f.delete(k)); t.objectStore('docs').delete(d.id); });
    this.docs = this.docs.filter((x) => x !== d);
  },
  async removeFolder(f) {
    this.folders = this.folders.filter((x) => x !== f); const to = this.fallback();
    for (const d of this.docs) if (d.folderId === f.id) { d.folderId = to.id; await this.touch(d, false); }
    await this.saveFolders();
  },
  // 아직 저장하지 않은 사진 (화면이 갑자기 새로 열려도 잃지 않게)
  async addDraft(blobs) { const a = []; for (const b of blobs) a.push({ type: b.type, buf: await b.arrayBuffer() }); await this.req('draft', 'readwrite', (s) => { a.forEach((v) => s.add(v)); }); },
  async drafts() { return (await this.req('draft', 'readonly', (s) => s.getAll())).map((d) => new Blob([d.buf], { type: d.type })); },
  clearDraft() { return this.req('draft', 'readwrite', (s) => s.clear()); },
};

// ---------- 보정 작업자 연결 (한 번에 하나씩, 필요 없어진 일은 건너뜀) ----------
const Engine = {
  w: null, n: 0, wait: new Map(), chain: Promise.resolve(),
  start() {
    if (this.w) return;
    this.w = new Worker('worker.js');
    this.w.onmessage = (e) => { const p = this.wait.get(e.data.id); if (!p) return; this.wait.delete(e.data.id); if (e.data.err) p.no(new Error(e.data.err)); else p.ok(e.data.res); };
    this.w.onerror = (e) => { const err = new Error('보정 기능이 멈췄어요. 앱을 닫았다가 다시 열어 주세요' + (e.message ? ` (${e.message})` : '')); this.wait.forEach((p) => p.no(err)); this.wait.clear(); this.w.terminate(); this.w = null; };
  },
  call(cmd, args, tr = [], stale) {
    const run = () => { if (stale && stale()) return null; this.start(); return new Promise((ok, no) => { const id = ++this.n; this.wait.set(id, { ok, no }); this.w.postMessage({ id, cmd, args }, tr); }); };
    const r = this.chain.then(run, run); this.chain = r.catch(() => {}); return r;
  },
};

// ---------- 그림 ----------
function newCanvas(w, ht) { const c = document.createElement('canvas'); c.width = w; c.height = ht; return c; }
/** 아이폰은 캔버스 메모리가 작아서 다 쓴 것은 바로 비운다 */
function dropCanvas(c) { if (c) { c.width = 0; c.height = 0; } }
/** 사진 파일 → 바로 선 캔버스 (긴 변 maxSide 이하). 방향 정보는 브라우저가 알아서 적용 */
async function decode(blob, maxSide) {
  const url = URL.createObjectURL(blob), im = new Image();
  try {
    await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('이 사진을 열지 못했어요')); im.src = url; });
    if (im.decode) await im.decode().catch(() => {});
    const k = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight)), c = newCanvas(Math.max(1, Math.trunc(im.naturalWidth * k)), Math.max(1, Math.trunc(im.naturalHeight * k))), g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); return c;
  } finally { URL.revokeObjectURL(url); im.src = ''; }
}
function pixels(c) { const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, data: d.data.buffer }; }
function toCanvas(r) { const c = newCanvas(r.w, r.h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0); return c; }
const toJpeg = (c, q) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('그림을 만들지 못했어요'))), 'image/jpeg', q));
async function shrink(c, maxSide, q) { const k = Math.min(1, maxSide / Math.max(c.width, c.height)), t = newCanvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k))), g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, t.width, t.height); const b = await toJpeg(t, q); dropCanvas(t); return b; }

// ---------- PDF (PdfWriter.kt 와 같은 방식: JPEG 를 그대로 담음) ----------
const Pdf = {
  A4: [595.28, 841.89],
  pageSize(w, ht) {
    const ratio = ht / w, up = ratio >= 1, a = this.A4[1] / this.A4[0], r = up ? ratio : 1 / ratio;
    if (Math.abs(r - a) / a < 0.15) return up ? this.A4 : [this.A4[1], this.A4[0]];
    return up ? [this.A4[0], this.A4[0] * ratio] : [this.A4[1], this.A4[1] * ratio];
  },
  /** pages: [{ jpeg: Uint8Array, w, h }] → Blob */
  make(pages, title) {
    const enc = new TextEncoder(), parts = [], off = []; let len = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (body) => { off.push(len); put(`${off.length} 0 obj\n${body}\nendobj\n`); };
    const f = (n) => n.toFixed(2), hex = '<FEFF' + Array.from({ length: title.length }, (_, i) => title.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('') + '>';
    put('%PDF-1.4\n'); put(Uint8Array.of(37, 226, 227, 207, 211, 10));
    obj('<< /Type /Catalog /Pages 2 0 R >>');
    obj(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    obj(`<< /Title ${hex} /Producer (MoseScan) >>`);
    pages.forEach((p, i) => {
      const [pw, ph] = this.pageSize(p.w, p.h), id = 4 + i * 3, s = Math.min(pw / p.w, ph / p.h), dw = p.w * s, dh = p.h * s;
      obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] /Resources << /XObject << /Im${i} ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
      const c = `q ${f(dw)} 0 0 ${f(dh)} ${f((pw - dw) / 2)} ${f((ph - dh) / 2)} cm /Im${i} Do Q`; obj(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
      off.push(len); put(`${id + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      put(p.jpeg); put('\nendstream\nendobj\n');
    });
    const x = len; put(`xref\n0 ${off.length + 1}\n0000000000 65535 f \n` + off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${off.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${x}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  },
};
const PDF_SIZES = [{ label: '보통 (또렷하게)', side: 2400, q: 0.85 }, { label: '작게 (용량 줄이기)', side: 1600, q: 0.65 }];
async function buildPdf(doc, size, tell) {
  const pages = [];
  for (const [i, p] of doc.pages.entries()) {
    tell(`PDF 만드는 중… (${i + 1}/${doc.pages.length})`);
    const b = await Store.file(p.out); if (!b) throw new Error(`${i + 1}번째 장의 그림이 없어요`);
    const c = await decode(b, size.side), j = await toJpeg(c, size.q); pages.push({ jpeg: new Uint8Array(await j.arrayBuffer()), w: c.width, h: c.height }); dropCanvas(c);
  }
  return new File([Pdf.make(pages, doc.name)], safeName(doc.name) + '.pdf', { type: 'application/pdf' });
}
async function docJpgs(doc) {
  const r = []; for (const [i, p] of doc.pages.entries()) { const b = await Store.file(p.out); if (b) r.push(new File([b], `${safeName(doc.name)}_${i + 1}.jpg`, { type: 'image/jpeg' })); } return r;
}
const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB');
const canShare = (files) => { try { return !!(navigator.canShare && navigator.canShare({ files })); } catch (_) { return false; } };
/** 다 만든 파일을 누르는 순간 공유 창으로 (공유 창은 손으로 누른 직후에만 열 수 있다). 보냈으면 true */
async function handOver(title, files, tips) {
  const total = files.reduce((a, f) => a + f.size, 0);
  const r = await sheet(title, (close) => [
    h('p', { class: 'note' }, `${files.length > 1 ? `사진 ${files.length}장` : files[0].name} · ${kb(total)}`),
    h('ul', { class: 'tips' }, tips.map((t) => h('li', {}, t))),
    canShare(files)
      ? h('button', { class: 'btn main wide', id: 'share-now', onclick: async () => { try { await navigator.share({ files }); close(true); } catch (e) { if (e.name !== 'AbortError') toast('공유 창을 열지 못했어요: ' + e.message); } } }, '공유·저장 창 열기')
      : h('button', { class: 'btn main wide', id: 'download-now', onclick: () => { files.forEach((f, i) => setTimeout(() => { const u = URL.createObjectURL(f), a = h('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }, i * 400)); close(true); } }, '파일로 내려받기'),
    h('button', { class: 'btn wide', onclick: () => close(false) }, '닫기'),
  ]);
  return !!r;
}
