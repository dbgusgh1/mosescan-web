/* 보정 작업자: 무거운 사진 계산을 화면과 따로 돌린다. 모든 계산은 이 폰 안에서만 한다. */
'use strict';
importScripts('vendor/opencv/opencv.js', 'engine.js');

const PREVIEW = 1400, FULL = 3200;
let cv = null, E = null;
const cur = { full: null, small: null, edges: null };
const ready = new Promise((ok, no) => {
  const m = self.cv;
  const done = (x) => { cv = x; try { delete cv.then; } catch (_) { /* 괜찮음 */ } E = self.createEngine(cv); ok(); };
  if (m && typeof m.then === 'function') m.then(done); else if (m && m.Mat) done(m); else if (m) m.onRuntimeInitialized = () => done(m); else no(new Error('OpenCV 를 불러오지 못했어요'));
});

function closeCur() { if (cur.full) cur.full.delete(); if (cur.small && cur.small !== cur.full) cur.small.delete(); cur.full = cur.small = cur.edges = null; }
const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.002);
const scaleE = (e, k) => e && { top: E.scaleQ(e.top, k), right: E.scaleQ(e.right, k), bottom: E.scaleQ(e.bottom, k), left: E.scaleQ(e.left, k) };
function out(m) { const r = E.toRgba(m); m.delete(); return r; }
const img = (r) => [r, [r.data]];

let video = null, live = { prev: null, shot: null, page: null };
const freePage = (o) => { if (o && o.page) { o.page.delete(); o.page = null; } };
const pageFrom = (a) => { const b = E.fromRgba(new Uint8Array(a.data), a.w, a.h, 1e9), p = E.pageOf(b); b.delete(); return p; };

const H = {
  hello() { return [{ ok: true }, []]; },
  /** 사진 한 장 열기 (+처음이면 종이 찾기) */
  open(a) {
    closeCur();
    cur.full = E.fromRgba(new Uint8Array(a.data), a.w, a.h, FULL);
    const big = Math.max(cur.full.cols, cur.full.rows) > PREVIEW;
    cur.small = big ? E.limit(cur.full, PREVIEW) : cur.full;
    let quadN = a.quadN, curved = a.curved, auto = null, found = true;
    if (!quadN || curved) {
      const d = E.detect(cur.full); found = d.found; auto = E.normQ(d.quad, cur.full.cols, cur.full.rows);
      if (!quadN) { quadN = auto; curved = !!d.edges; }
      cur.edges = curved && d.edges && same(quadN, auto) ? d.edges : null; curved = !!cur.edges;
    }
    return [{ quadN, curved, found, w: cur.full.cols, h: cur.full.rows }, []];
  },
  detect() {
    const d = E.detect(cur.full); cur.edges = d.edges;
    return [{ quadN: E.normQ(d.quad, cur.full.cols, cur.full.rows), curved: !!d.edges, found: d.found }, []];
  },
  /** which: small(미리보기) | full(저장) | flat(펴기만 한 그림) */
  render(a) {
    const src = a.which === 'full' ? cur.full : cur.small, q = E.fromNormQ(a.quadN, src.cols, src.rows);
    const ed = a.curved && cur.edges ? scaleE(cur.edges, src.cols / cur.full.cols) : null;
    const o = a.which === 'flat' ? { ...a.o, filter: 'ORIGINAL', straighten: false, bold: false, clean: false } : a.o;
    const m = E.process(src, q, ed, o);
    if (a.mosaics && a.mosaics.length && a.which !== 'flat') E.mosaic(m, a.mosaics);
    return img(out(m));
  },
  thumbs(a) {
    const s = cur.small, t = E.limit(s, 360), q = E.fromNormQ(a.quadN, t.cols, t.rows), r = {}, tr = [];
    for (const f of a.filters) { const x = out(E.process(t, q, null, { ...a.o, filter: f })); r[f] = x; tr.push(x.data); }
    if (t !== s) t.delete();
    return [r, tr];
  },
  close() { closeCur(); return [{}, []]; },
  // ---- 동영상 ----
  videoStart() { if (video) freePage(video.last); video = new E.VideoPages(); return [{}, []]; },
  videoAdd(a) { const m = new cv.Mat(a.h, a.w, cv.CV_8UC4); m.data.set(new Uint8Array(a.data)); video.add(a.t, m); m.delete(); return [{}, []]; },
  /** 멈춘 곳들의 시각. 이 순서대로 큰 장면을 videoPage 에 넣는다 */
  videoEnd() { video.runs = video.finish(); video.last = null; return [video.runs.map((p) => p.t), []]; },
  /** 멈춘 곳의 큰 장면을 앞 장과 글자까지 견준다: new | better | same */
  videoPage(a) {
    const p = video.runs.shift(); p.page = pageFrom(a); const r = E.VideoPages.judge(video.last, p);
    if (r === 'same') freePage(p); else { freePage(video.last); video.last = p; }
    return [r, []];
  },
  videoDone() { if (video) freePage(video.last); video = null; return [{}, []]; },
  // ---- 여러 장 촬영 화면 ----
  liveStart() { freePage(live); live = { prev: null, shot: null, page: null }; return [{}, []]; },
  live(a) {
    const b = E.fromRgba(new Uint8Array(a.data), a.w, a.h, 1e9), d = E.detect(b), w = b.cols, h = b.rows; b.delete();
    const v = new E.VideoPages(), m = new cv.Mat(a.h, a.w, cv.CV_8UC4); m.data.set(new Uint8Array(a.data)); v.add(0, m); m.delete();
    const tiny = v.s[0].tiny, motion = live.prev ? E.VideoPages.diff(live.prev, tiny) : 99, again = live.shot ? E.VideoPages.same(live.shot, tiny) : false;
    live.prev = tiny;
    return [{ quadN: E.normQ(d.quad, w, h), found: d.found && d.score >= 0.12, motion, again }, []];
  },
  /** 방금 찍은 장면을 기억한다 */
  liveShot(a) { live.shot = live.prev; freePage(live); if (a.data) live.page = pageFrom(a); return [{}, []]; },
  /** 지금 보이는 종이가 방금 찍은 종이와 다른지 */
  liveOther(a) {
    const p = pageFrom(a), r = live.page && p ? E.pageDiffers(live.page, p) : null; if (p) p.delete();
    return [r === null ? !(live.shot && live.prev && E.VideoPages.same(live.shot, live.prev)) : r, []];
  },
};

self.onmessage = async (ev) => {
  const { id, cmd, args } = ev.data;
  try {
    await ready;
    const [res, tr] = H[cmd](args || {});
    self.postMessage({ id, res }, tr);
  } catch (e) {
    let msg = e && e.message ? e.message : String(e);
    if (typeof e === 'number' && cv && cv.exceptionFromPtr) { try { msg = cv.exceptionFromPtr(e).msg; } catch (_) { /* 그대로 */ } }
    self.postMessage({ id, err: msg });
  }
};
