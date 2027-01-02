/* 손가락으로 다루는 화면: 모서리 맞추기, 결과(가리기·형광펜·글자·지우개·확대·회전), 각도 눈금 */
'use strict';

const C = { accent: '#2FA3A0', char: '#353C43', sub: '#6B7178', label: '#545A61', line: '#D9DCE0' };
const lim = (v, a, b) => Math.min(b, Math.max(a, v));
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)');
const FONT = '-apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

class Board {
  constructor() { this.el = h('canvas', { class: 'board' }); this.g = this.el.getContext('2d'); this.W = 1; this.H = 1; this.ro = new ResizeObserver(() => this.fitSize()); this.ro.observe(this.el); }
  fitSize() { const r = this.el.getBoundingClientRect(); if (!r.width || !r.height) return; const d = Math.min(3, devicePixelRatio || 1); this.W = r.width; this.H = r.height; this.el.width = Math.round(r.width * d); this.el.height = Math.round(r.height * d); this.g.setTransform(d, 0, 0, d, 0, 0); this.draw(); }
  redraw() { if (!this.q) this.q = requestAnimationFrame(() => { this.q = 0; this.draw(); }); }
  xy(e) { const r = this.el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  destroy() { this.ro.disconnect(); cancelAnimationFrame(this.q); }
}

/** 화면 맨 가장자리에서 시작한 손가락은 폰의 뒤로 가기 동작에 맡긴다 */
const fromEdge = (e) => e.pointerType === 'touch' && (e.clientX < 24 || e.clientX > innerWidth - 24);
/** 옆으로 밀어서 장 넘기기: 손가락 하나의 움직임을 재서 cb(dx, 'move' | 'end' | 'cancel', 속도) 로 알린다 */
class Swipe {
  constructor(cb) { this.cb = cb; this.id = null; this.on = false; }
  down(e) { this.id = e.pointerId; this.x = e.clientX; this.y = e.clientY; this.on = false; this.log = [[e.timeStamp, e.clientX]]; }
  /** 옆으로 미는 중이면 true */
  move(e) {
    if (e.pointerId !== this.id) return false; const dx = e.clientX - this.x, dy = e.clientY - this.y;
    if (!this.on) { if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return false; if (Math.abs(dx) < Math.abs(dy) * 1.2) { this.id = null; return false; } this.on = true; this.x = e.clientX; this.cb(0, 'move'); return true; }
    this.log.push([e.timeStamp, e.clientX]); while (this.log.length > 2 && e.timeStamp - this.log[0][0] > 90) this.log.shift(); this.cb(dx, 'move'); return true;
  }
  up(e, cancelled) { if (e.pointerId !== this.id) return false; const was = this.on, [t, x] = this.log[0]; this.id = null; this.on = false; if (was) this.cb(e.clientX - this.x, cancelled ? 'cancel' : 'end', (e.clientX - x) / Math.max(1, e.timeStamp - t)); return was; }
  stop() { const was = this.on; this.id = null; this.on = false; if (was) this.cb(0, 'cancel'); }
}

/** 네 모서리를 끌어서 맞추는 화면 (+확대경) */
class CornerView extends Board {
  constructor(onChange, onSwipe) {
    super(); this.img = null; this.q4 = null; this.drag = -1; this.onChange = onChange; this.sw = new Swipe(onSwipe); this.n = 0;
    const el = this.el; el.setAttribute('role', 'img'); el.setAttribute('aria-label', '종이 모서리 맞추기');
    el.addEventListener('pointerdown', (e) => {
      this.n++; if (this.n > 1) { this.sw.stop(); return; } if (!this.img || this.drag >= 0) return; const [x, y] = this.xy(e), v = this.pts(); let b = 0; v.forEach((p, i) => { if (Math.hypot(p[0] - x, p[1] - y) < Math.hypot(v[b][0] - x, v[b][1] - y)) b = i; });
      if (Math.hypot(v[b][0] - x, v[b][1] - y) > 48) { if (!fromEdge(e)) { this.sw.down(e); el.setPointerCapture(e.pointerId); } return; } this.drag = b; this.pid = e.pointerId; this.off = [x - v[b][0], y - v[b][1]]; el.setPointerCapture(e.pointerId); this.redraw();
    });
    el.addEventListener('pointermove', (e) => { if (this.sw.move(e)) return; if (this.drag < 0 || e.pointerId !== this.pid) return; const [x, y] = this.xy(e), d = this.dst; this.q4[this.drag * 2] = lim((x - this.off[0] - d.x) / d.w, 0, 1); this.q4[this.drag * 2 + 1] = lim((y - this.off[1] - d.y) / d.h, 0, 1); this.redraw(); });
    const up = (e) => { this.n = Math.max(0, this.n - 1); if (this.sw.up(e, e.type === 'pointercancel')) return; if (this.drag < 0 || e.pointerId !== this.pid) return; this.drag = -1; this.redraw(); this.onChange(this.q4.slice()); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  set(img, q) { this.img = img; this.q4 = q ? q.slice() : null; this.redraw(); }
  pts() { const d = this.dst; return [0, 1, 2, 3].map((i) => [d.x + this.q4[i * 2] * d.w, d.y + this.q4[i * 2 + 1] * d.h]); }
  draw() {
    const g = this.g; g.clearRect(0, 0, this.W, this.H); if (!this.img || !this.q4) return;
    const pad = 22, s = Math.min((this.W - 2 * pad) / this.img.width, (this.H - 2 * pad) / this.img.height), w = this.img.width * s, ht = this.img.height * s;
    this.dst = { x: (this.W - w) / 2, y: (this.H - ht) / 2, w, h: ht }; const d = this.dst; g.drawImage(this.img, d.x, d.y, w, ht);
    const v = this.pts(), path = () => { g.moveTo(...v[0]); for (let i = 1; i < 4; i++) g.lineTo(...v[i]); g.closePath(); };
    g.fillStyle = 'rgba(0,0,0,.53)'; g.beginPath(); g.rect(d.x, d.y, w, ht); path(); g.fill('evenodd');
    g.strokeStyle = C.accent; g.lineWidth = 2.5; g.beginPath(); path(); g.stroke();
    v.forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 11, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3; g.stroke(); });
    if (this.drag >= 0) {
      const [ax, ay] = v[this.drag], R = 56, cx = ax < this.W / 2 ? this.W - R - 16 : R + 16, cy = R + 16, z = 2.5;
      g.save(); g.beginPath(); g.arc(cx, cy, R, 0, 7); g.clip(); g.fillStyle = '#000'; g.fillRect(cx - R, cy - R, 2 * R, 2 * R);
      g.drawImage(this.img, cx + (d.x - ax) * z, cy + (d.y - ay) * z, w * z, ht * z);
      g.strokeStyle = C.accent; g.lineWidth = 1.5; g.beginPath(); g.moveTo(cx - 14, cy); g.lineTo(cx + 14, cy); g.moveTo(cx, cy - 14); g.lineTo(cx, cy + 14); g.stroke(); g.restore();
      g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
    }
  }
}

/** 결과 위에 얹는 것(형광펜·글자·가리기)을 화면과 저장 그림에 똑같이 그리기 */
const Marks = {
  line(g, st, r) {
    const p = st.p; g.strokeStyle = st.c; g.lineWidth = st.w * r.w; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(r.x + p[0] * r.w, r.y + p[1] * r.h);
    if (p.length === 2) g.lineTo(r.x + p[0] * r.w + 0.5, r.y + p[1] * r.h); for (let i = 2; i + 1 < p.length; i += 2) g.lineTo(r.x + p[i] * r.w, r.y + p[i + 1] * r.h); g.stroke();
  },
  box(g, n, r) { const px = n.s * r.w, ls = n.t.split('\n'); g.font = `700 ${px}px ${FONT}`; const w = Math.max(...ls.map((l) => g.measureText(l).width), 1); return { x: r.x + n.x * r.w, y: r.y + n.y * r.h, w: w + 2, h: ls.length * px * 1.2, px, ls }; },
  mask: (m, r) => ({ x: r.x + m.l * r.w, y: r.y + m.t * r.h, w: (m.r - m.l) * r.w, h: (m.b - m.t) * r.h }),
  draw(g, r, ep) {
    ep.strokes.forEach((s) => this.line(g, s, r));
    ep.notes.forEach((n) => { const b = this.box(g, n, r); g.fillStyle = n.c; g.textBaseline = 'middle'; b.ls.forEach((l, i) => g.fillText(l, b.x, b.y + b.px * (0.62 + i * 1.2))); });
    g.fillStyle = '#000'; ep.masks.forEach((m) => { const b = this.mask(m, r); g.fillRect(b.x, b.y, b.w, b.h); });
  },
};
const inBox = (b, x, y, pad) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;

/** 보정 결과. tool: none | mask | mosaic | pen | text | clean */
class ResultView extends Board {
  constructor(cb) {
    super(); this.cb = cb; this.img = null; this.before = null; this.p = 1; this.loop = false; this.ep = null; this.tool = 'none'; this.zoom = 1; this.px = 0; this.py = 0; this.prev = 0; this.ptr = new Map(); this.penC = 'rgba(255,214,0,.4)'; this.mosW = 0.05; this.erW = 0.06; this.twist = false; this.wait = []; this.sw = new Swipe((dx, how, v) => cb.swipe(dx, how, v));
    const el = this.el; el.setAttribute('role', 'img'); el.setAttribute('aria-label', '보정 결과');
    el.addEventListener('pointerdown', (e) => this.down(e)); el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e, false)); el.addEventListener('pointercancel', (e) => this.up(e, true));
    el.addEventListener('wheel', (e) => { if (!this.img) return; e.preventDefault(); const [x, y] = this.xy(e); this.zoomAt(Math.exp(-e.deltaY / 300), x, y); }, { passive: false });
  }
  setTool(t) { this.tool = t; this.sel = null; this.cur = null; this.redraw(); }
  /** 띠 효과 없이 바로 보여 준다 (펜으로 그린 뒤, 이미 본 장) */
  showNow(c) { this.stop(); this.img = c; this.before = null; this.p = 1; this.loop = false; this.prev = 0; this.wait = []; this.redraw(); }
  clear() { this.stop(); this.wait = []; this.img = this.before = null; this.p = 1; this.loop = false; this.resetZoom(); }
  resetZoom() { this.zoom = 1; this.px = this.py = 0; this.sel = null; this.redraw(); }
  stop() { cancelAnimationFrame(this.af); this.af = 0; }
  /** 보정하는 동안: 펴기만 한 그림 위로 띠가 계속 훑는다 */
  scanning(c) { this.stop(); this.before = c; this.img = null; this.loop = true; this.p = 0; if (REDUCE.matches) { this.redraw(); return; } const t0 = performance.now(), f = (t) => { this.p = ((t - t0) / 1100) % 1; this.draw(); this.af = requestAnimationFrame(f); }; this.af = requestAnimationFrame(f); }
  /** 결과 도착: 띠가 한 번 내려가며 새 결과를 드러낸다 */
  reveal(c) {
    this.stop(); this.wait = []; if (!this.loop && this.img) this.before = this.img; this.loop = false; this.img = c; this.prev = 0;
    if (!this.before || REDUCE.matches) { this.before = null; this.p = 1; this.redraw(); return; }
    const t0 = performance.now(), f = (t) => { const k = Math.min(1, (t - t0) / 850); this.p = 1 - (1 - k) ** 2.6; if (k >= 1) { this.p = 1; this.before = null; this.af = 0; } else this.af = requestAnimationFrame(f); this.draw(); }; this.p = 0; this.af = requestAnimationFrame(f);
  }
  fit(b) {
    const pad = 16, s = Math.min((this.W - 2 * pad) / b.width, (this.H - 2 * pad) / b.height) * this.zoom, w = b.width * s, ht = b.height * s, mx = Math.max(0, (w - this.W) / 2 + pad), my = Math.max(0, (ht - this.H) / 2 + pad);
    this.px = lim(this.px, -mx, mx); this.py = lim(this.py, -my, my); return { x: this.W / 2 + this.px - w / 2, y: this.H / 2 + this.py - ht / 2, w, h: ht };
  }
  draw() {
    const g = this.g, a = this.img, b = this.before; g.clearRect(0, 0, this.W, this.H); if (!a && !b) return; g.imageSmoothingQuality = 'high';
    if (a) this.dst = this.fit(a); const d = a ? this.dst : this.fit(b);
    if (this.prev && a) { g.save(); g.beginPath(); g.rect(d.x, d.y, d.w, d.h); g.clip(); g.fillStyle = '#fff'; g.fill(); g.translate(d.x + d.w / 2, d.y + d.h / 2); g.rotate(this.prev * Math.PI / 180); g.drawImage(a, -d.w / 2, -d.h / 2, d.w, d.h); g.restore(); return; }
    const anim = b && (this.loop || this.p < 1), ly = d.y + this.p * d.h;
    if (anim) { const e = this.fit(b); g.save(); if (!this.loop) { g.beginPath(); g.rect(0, ly, this.W, this.H); g.clip(); } g.drawImage(b, e.x, e.y, e.w, e.h); if (this.loop) { g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(e.x, e.y, e.w, e.h); } g.restore(); }
    if (a) {
      g.save(); if (anim) { g.beginPath(); g.rect(0, 0, this.W, ly); g.clip(); } g.drawImage(a, d.x, d.y, d.w, d.h); g.strokeStyle = 'rgba(0,0,0,.1)'; g.lineWidth = 1; g.strokeRect(d.x, d.y, d.w, d.h);
      if (!anim && this.ep) {
        g.beginPath(); g.rect(d.x, d.y, d.w, d.h); g.clip(); Marks.draw(g, d, this.ep); g.restore(); g.save();
        if (this.tool === 'text') this.ep.notes.forEach((n) => { const k = Marks.box(g, n, d); this.frame(k, 6, n !== this.sel); if (n === this.sel) this.handle(k.x + k.w + 6, k.y + k.h + 6); });
        if (this.tool === 'mask' && this.sel) { const k = Marks.mask(this.sel, d); this.frame(k, 0, false); this.handle(k.x + k.w, k.y + k.h); }
        this.wait.forEach((s) => Marks.line(g, s, d)); if (this.cur && this.cur.mos) Marks.line(g, this.cur.mos, d);
        if (this.cur && this.cur.at) { g.strokeStyle = C.accent; g.lineWidth = 2; g.beginPath(); g.arc(...this.cur.at, this.erR(), 0, 7); g.stroke(); }
        if (this.cur && this.cur.box) { const [x0, y0, x1, y1] = this.cur.box; g.fillStyle = 'rgba(229,57,53,.6)'; g.fillRect(x0, y0, x1 - x0, y1 - y0); }
      }
      g.restore();
    }
    if (anim) {
      const top = Math.max(d.y, ly - 56); g.save(); g.beginPath(); g.rect(d.x, top, d.w, Math.max(0, ly - top)); g.clip(); const gr = g.createLinearGradient(0, ly - 56, 0, ly); gr.addColorStop(0, 'rgba(47,163,160,0)'); gr.addColorStop(1, 'rgba(47,163,160,.24)'); g.fillStyle = gr; g.fillRect(d.x, top, d.w, 56);
      g.strokeStyle = 'rgba(47,163,160,.33)'; g.lineWidth = 1; g.beginPath(); for (let x = d.x + 16; x < d.x + d.w; x += 16) { g.moveTo(x, top); g.lineTo(x, ly); } for (let y = ly - 16; y > top; y -= 16) { g.moveTo(d.x, y); g.lineTo(d.x + d.w, y); } g.stroke(); g.restore();
      g.strokeStyle = C.accent; g.lineWidth = 2.5; g.beginPath(); g.moveTo(d.x, ly); g.lineTo(d.x + d.w, ly); g.stroke();
    }
  }
  frame(k, p, dash) { const g = this.g; g.strokeStyle = C.accent; g.lineWidth = dash ? 1.5 : 2; g.setLineDash(dash ? [5, 4] : []); g.strokeRect(k.x - p, k.y - p, k.w + 2 * p, k.h + 2 * p); g.setLineDash([]); }
  handle(x, y) { const g = this.g; g.beginPath(); g.arc(x, y, 11, 0, 7); g.fillStyle = C.accent; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
  erR() { return Math.max(14, this.erW * this.dst.w / 2); }
  zoomAt(f, x, y) { const z = lim(this.zoom * f, 1, 6), fx = x - this.W / 2, fy = y - this.H / 2; this.px = (this.px - fx) * (z / this.zoom) + fx; this.py = (this.py - fy) * (z / this.zoom) + fy; this.zoom = z; this.redraw(); }
  two() { const [a, b] = [...this.ptr.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, a: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI }; }
  norm(x, y) { const d = this.dst; return [lim((x - d.x) / d.w, 0, 1), lim((y - d.y) / d.h, 0, 1)]; }
  /** 확대했거나, 도구를 쓰거나, 회전 줄을 열어 둔 동안에는 밀어도 안 넘어간다 */
  canSwipe(e) { return this.tool === 'none' && this.zoom <= 1.01 && !this.twist && !this.prev && !fromEdge(e); }
  cancel() { const c = this.cur; if (c && c.pen) this.ep.strokes.splice(this.ep.strokes.indexOf(c.pen), 1); this.cur = null; }
  down(e) {
    if (this.ptr.size && this.cur && this.cur.only) { this.sw.stop(); return; }
    if (!this.img || this.p < 1) { if (!this.ptr.size && this.canSwipe(e)) { this.el.setPointerCapture(e.pointerId); this.ptr.set(e.pointerId, this.xy(e)); this.cur = { only: true }; this.sw.down(e); } return; }
    if (this.ptr.size >= 2) return; const [x, y] = this.xy(e); this.el.setPointerCapture(e.pointerId); this.ptr.set(e.pointerId, [x, y]);
    if (this.ptr.size === 2) { this.sw.stop(); this.cancel(); const t = this.two(); this.pinch = { ...t, a0: t.a, tw: 0, on: false }; this.redraw(); return; }
    if (this.pinch) return; const ep = this.ep, d = this.dst, [nx, ny] = this.norm(x, y), g = this.g; this.start = [x, y, e.timeStamp]; this.moved = false;
    if (this.tool === 'pen') { const s = { c: this.penC, w: 0.028, p: [nx, ny] }; ep.strokes.push(s); this.cur = { pen: s }; }
    else if (this.tool === 'mosaic') this.cur = { mos: { c: 'rgba(112,119,128,.53)', w: this.mosW, p: [nx, ny] } };
    else if (this.tool === 'clean') { this.cur = { at: [x, y], gone: [], baked: false }; this.erase(x, y); }
    else if (this.tool === 'mask') {
      const s = this.sel && Marks.mask(this.sel, d);
      if (s && Math.hypot(x - s.x - s.w, y - s.y - s.h) < 26) this.cur = { size: this.sel };
      else { const hit = [...ep.masks].reverse().find((m) => inBox(Marks.mask(m, d), x, y, 0)); this.sel = hit || null; this.cur = hit ? { mv: hit, from: [nx, ny] } : { box: [lim(x, d.x, d.x + d.w), lim(y, d.y, d.y + d.h), x, y] }; }
    } else if (this.tool === 'text') {
      const s = this.sel && Marks.box(g, this.sel, d);
      if (s && Math.hypot(x - s.x - s.w - 6, y - s.y - s.h - 6) < 26) this.cur = { nsize: this.sel, base: this.sel.s, dist: Math.max(10, Math.hypot(x - s.x, y - s.y)) };
      else { const hit = [...ep.notes].reverse().find((n) => inBox(Marks.box(g, n, d), x, y, 16)); this.cur = { note: hit || null, was: hit && hit === this.sel, off: hit ? [hit.x - nx, hit.y - ny] : null, hadSel: !!this.sel }; if (hit) this.sel = hit; }
    } else { this.cur = { pan: [x, y] }; if (this.canSwipe(e)) this.sw.down(e); }
    this.redraw();
  }
  move(e) {
    if (!this.ptr.has(e.pointerId)) return; const [x, y] = this.xy(e); this.ptr.set(e.pointerId, [x, y]); if (this.sw.move(e)) { this.moved = true; return; }
    if (this.pinch) {
      if (this.ptr.size < 2) return; const t = this.two(), p = this.pinch, f = t.d / p.d;
      if (this.tool === 'text' && this.sel) this.sel.s = lim(this.sel.s * f, 0.012, 0.25);
      else if (this.tool === 'mask' && this.sel) { const m = this.sel, cx = (m.l + m.r) / 2, cy = (m.t + m.b) / 2, hw = lim((m.r - m.l) / 2 * f, 0.01, 0.5), hh = lim((m.b - m.t) / 2 * f, 0.005, 0.5); m.l = Math.max(0, cx - hw); m.r = Math.min(1, cx + hw); m.t = Math.max(0, cy - hh); m.b = Math.min(1, cy + hh); }
      else { this.px += t.x - p.x; this.py += t.y - p.y; this.zoomAt(f, t.x, t.y); if (this.twist) { let a = t.a - p.a0; while (a > 180) a -= 360; while (a < -180) a += 360; if (Math.abs(a) > 3) p.on = true; if (p.on) { p.tw = a; this.cb.twist(a, false); } } }
      Object.assign(p, { x: t.x, y: t.y, d: t.d }); this.redraw(); return;
    }
    const c = this.cur; if (!c || c.only) return; const d = this.dst, [nx, ny] = this.norm(x, y); if (Math.hypot(x - this.start[0], y - this.start[1]) > 6) this.moved = true;
    if (c.pen) c.pen.p.push(nx, ny); else if (c.mos) c.mos.p.push(nx, ny); else if (c.at) { c.at = [x, y]; this.erase(x, y); }
    else if (c.box) { c.box[2] = lim(x, d.x, d.x + d.w); c.box[3] = lim(y, d.y, d.y + d.h); }
    else if (c.mv) { const m = c.mv, dx = lim(nx - c.from[0], -m.l, 1 - m.r), dy = lim(ny - c.from[1], -m.t, 1 - m.b); m.l += dx; m.r += dx; m.t += dy; m.b += dy; c.from = [nx, ny]; }
    else if (c.size) { c.size.r = Math.max(c.size.l + 0.01, nx); c.size.b = Math.max(c.size.t + 0.005, ny); }
    else if (c.nsize) { const k = Marks.box(this.g, c.nsize, d); c.nsize.s = lim(c.base * Math.hypot(x - k.x, y - k.y) / c.dist, 0.012, 0.25); }
    else if (c.note && this.moved) { c.note.x = lim(nx + c.off[0], 0, 0.98); c.note.y = lim(ny + c.off[1], 0, 0.98); }
    else if (c.pan && this.zoom > 1) { this.px += x - c.pan[0]; this.py += y - c.pan[1]; c.pan = [x, y]; }
    this.redraw();
  }
  up(e, cancelled) {
    if (!this.ptr.delete(e.pointerId)) return; if (this.sw.up(e, cancelled) || (this.cur && this.cur.only)) { this.cur = null; return; }
    if (this.pinch) { if (this.pinch.on) { this.cb.twist(this.pinch.tw, true); this.pinch.on = false; } if (!this.ptr.size) this.pinch = null; this.redraw(); return; }
    const c = this.cur, ep = this.ep; this.cur = null; if (!c) return; if (cancelled) { this.cur = c; this.cancel(); this.redraw(); return; }
    const d = this.dst;
    if (c.pen) this.cb.added('strokes', c.pen);
    else if (c.mos) { ep.mosaics.push(c.mos); this.wait.push(c.mos); this.cb.added('mosaics', c.mos); this.cb.baked(); }
    else if (c.at) { if (c.gone.length) { this.cb.erased(c.gone); if (c.baked) this.cb.baked(); } }
    else if (c.box) { const [a, b, x, y] = c.box, m = { l: (Math.min(a, x) - d.x) / d.w, t: (Math.min(b, y) - d.y) / d.h, r: (Math.max(a, x) - d.x) / d.w, b: (Math.max(b, y) - d.y) / d.h }; if (m.r - m.l > 0.01 && m.b - m.t > 0.005) { ep.masks.push(m); this.sel = m; this.cb.added('masks', m); } }
    else if ('note' in c && !this.moved) { if (c.note) { if (c.was) this.cb.noteTap(c.note); } else if (c.hadSel) this.sel = null; else this.cb.textAt(...this.norm(...this.start)); }
    else if (c.pan && !this.moved) { if (this.tap && e.timeStamp - this.tap < 320) { this.tap = 0; if (this.zoom > 1) this.resetZoom(); else this.zoomAt(2.5, ...this.start); } else this.tap = e.timeStamp; }
    this.redraw();
  }
  /** 지우개: 손가락에 닿은, 내가 넣은 표시만 지운다 */
  erase(x, y) {
    const d = this.dst, r = this.erR(), ep = this.ep, c = this.cur, hits = (s) => { const pad = r + s.w * d.w / 2, at = (i) => [d.x + s.p[i] * d.w, d.y + s.p[i + 1] * d.h]; let a = at(0); if (Math.hypot(a[0] - x, a[1] - y) < pad) return true; for (let i = 2; i + 1 < s.p.length; i += 2) { const b = at(i), dx = b[0] - a[0], dy = b[1] - a[1], t = lim(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1); if (Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) < pad) return true; a = b; } return false; };
    const rm = (key, test) => { ep[key] = ep[key].filter((o) => { if (!test(o)) return true; c.gone.push([key, o]); if (key === 'mosaics') c.baked = true; return false; }); };
    rm('strokes', hits); rm('mosaics', hits); rm('masks', (m) => inBox(Marks.mask(m, d), x, y, r)); rm('notes', (n) => inBox(Marks.box(this.g, n, d), x, y, r));
  }
}

/** 미세 회전 눈금 (±45°, 0.1° 단위, 0° 근처에서 딱 붙음) */
class AngleRuler extends Board {
  constructor(onChange) {
    super(); this.angle = 0; this.onChange = onChange; const el = this.el, K = 9; this.K = K; el.className = 'ruler'; el.tabIndex = 0; el.setAttribute('role', 'slider'); el.setAttribute('aria-label', '미세 회전 각도'); el.setAttribute('aria-valuemin', -45); el.setAttribute('aria-valuemax', 45);
    el.addEventListener('pointerdown', (e) => { this.x = e.clientX; this.raw = this.angle; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', (e) => { if (this.x === undefined) return; this.raw = lim(this.raw - (e.clientX - this.x) / K, -45, 45); this.x = e.clientX; let a = Math.round(this.raw * 10) / 10; if (Math.abs(a) < 0.4) a = 0; if (a !== this.angle) { this.set(a); onChange(a, false); } });
    const up = () => { if (this.x === undefined) return; this.x = undefined; onChange(this.angle, true); }; el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', (e) => { const s = { ArrowLeft: -0.5, ArrowRight: 0.5 }[e.key]; if (!s) return; e.preventDefault(); this.set(lim(Math.round((this.angle + s) * 10) / 10, -45, 45)); onChange(this.angle, true); });
  }
  set(a) { this.angle = a; this.el.setAttribute('aria-valuenow', a); this.el.setAttribute('aria-valuetext', a.toFixed(1) + '도'); this.redraw(); }
  draw() {
    const g = this.g, W = this.W, H = this.H, cx = W / 2, mid = H * 0.42; g.clearRect(0, 0, W, H); g.textAlign = 'center'; g.font = `10px ${FONT}`; g.lineCap = 'round';
    for (let d = Math.max(-45, Math.floor(this.angle - cx / this.K)); d <= Math.min(45, Math.ceil(this.angle + cx / this.K)); d++) { const x = cx + (d - this.angle) * this.K, big = d % 5 === 0, l = H * (big ? 0.34 : 0.18); g.strokeStyle = big ? C.label : C.line; g.lineWidth = big ? 1.6 : 1.2; g.beginPath(); g.moveTo(x, mid - l / 2); g.lineTo(x, mid + l / 2); g.stroke(); if (d % 15 === 0) { g.fillStyle = C.sub; g.fillText(d + '°', x, H - 4); } }
    g.strokeStyle = C.accent; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, mid - H * 0.26); g.lineTo(cx, mid + H * 0.26); g.stroke();
  }
}
