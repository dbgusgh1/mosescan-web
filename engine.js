/*
 * 모세스캔 보정 엔진 (웹)
 * 안드로이드 앱 모세스캔의 core/*.kt (보정은 build-16, 동영상 장 고르기는 build-21) 를 그대로 옮긴 것. 숫자(기준값)를 바꿀 때는 두 쪽을 함께 바꾼다.
 * 화면과 상관없이 OpenCV(cv)만 있으면 돌아간다: 브라우저 작업자(worker.js)와 PC 시험(node) 둘 다.
 */
(function (root) {
  'use strict';

  function createEngine(cv) {
    const { min, max, abs, hypot, round, trunc, floor, PI, atan2, tan, cos, sin, acos } = Math;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const RAD = PI / 180;

    // ---------- 메모리 정리: scope 안에서 만든 영상은 돌려주는 것만 빼고 모두 지운다 ----------
    let arena = null;
    const reg = (m) => { if (arena) arena.push(m); return m; };
    const isMat = (m) => m && typeof m === 'object' && typeof m.delete === 'function' && typeof m.isDeleted === 'function';
    function collect(r, out) {
      if (isMat(r)) out.add(r);
      else if (Array.isArray(r)) { if (r.length < 50) r.forEach((x) => collect(x, out)); }
      else if (r && typeof r === 'object' && !ArrayBuffer.isView(r)) for (const k in r) collect(r[k], out);
      return out;
    }
    function scope(fn) {
      const prev = arena, mine = []; arena = mine; let r;
      try { r = fn(); } finally {
        arena = prev;
        const keep = collect(r, new Set());
        for (const m of mine) {
          if (m.isDeleted()) continue;
          if (keep.has(m)) { if (prev) prev.push(m); } else m.delete();
        }
      }
      return r;
    }
    const free = (...ms) => ms.forEach((m) => { if (m && !m.isDeleted()) m.delete(); });
    const M = (r, c, t, s) => reg(r === undefined ? new cv.Mat() : s === undefined ? new cv.Mat(r, c, t) : new cv.Mat(r, c, t, s));
    const S = (...v) => { const a = [0, 0, 0, 0]; v.forEach((x, i) => { a[i] = x; }); return a; };
    const Z = (w, h) => new cv.Size(trunc(w), trunc(h));
    const kern = (w, h, shape = cv.MORPH_RECT) => reg(cv.getStructuringElement(shape, Z(w, h)));
    // cv.Mat.clone() 은 이 OpenCV.js 에서 속이 이어진 얕은 복사라서 쓰지 않는다
    const clone = (m) => { const o = M(); m.copyTo(o); return o; };
    /** 값이 잘리고(0~255) 반올림되는 창 */
    const u8c = (m) => { const d = m.data; return new Uint8ClampedArray(d.buffer, d.byteOffset, d.length); };
    function resize(m, w, h, inter) { const o = M(); cv.resize(m, o, new cv.Size(trunc(w), trunc(h)), 0, 0, inter); return o; }
    function gray(bgr) { const g = M(); cv.cvtColor(bgr, g, cv.COLOR_BGR2GRAY); return g; }
    function morph(src, dst, op, k) { cv.morphologyEx(src, dst, op, k); return dst; }
    function u8Mat(arr, h, w) { const m = M(h, w, cv.CV_8U); m.data.set(arr); return m; }
    function ptsF(pts) { const m = M(pts.length, 1, cv.CV_32FC2); const d = m.data32F; pts.forEach((p, i) => { d[i * 2] = p.x; d[i * 2 + 1] = p.y; }); return m; }
    function ptsI(pts) { const m = M(pts.length, 1, cv.CV_32SC2); const d = m.data32S; pts.forEach((p, i) => { d[i * 2] = trunc(p.x); d[i * 2 + 1] = trunc(p.y); }); return m; }
    function fillPoly(mask, pts, v) { const p = ptsI(pts); const mv = new cv.MatVector(); mv.push_back(p); cv.fillPoly(mask, mv, S(v)); mv.delete(); }
    function hough(src, rho, theta, thr, minLen, gap) {
      const l = M(); cv.HoughLinesP(src, l, rho, theta, trunc(thr), minLen, gap);
      const d = l.rows ? l.data32S : [], out = [];
      for (let i = 0; i < l.rows; i++) out.push([d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]]);
      return out;
    }
    /** 이어진 덩어리: lbl(칸마다 번호), x·y·w·h·area */
    function components(bin) {
      return scope(() => {
        const L = M(), St = M(), C = M();
        const n = cv.connectedComponentsWithStats(bin, L, St, C, 8, cv.CV_32S);
        const lbl = L.data32S.slice(), s = St.data32S;
        const x = new Int32Array(n), y = new Int32Array(n), w = new Int32Array(n), h = new Int32Array(n), area = new Int32Array(n);
        for (let i = 0; i < n; i++) { x[i] = s[i * 5]; y[i] = s[i * 5 + 1]; w[i] = s[i * 5 + 2]; h[i] = s[i * 5 + 3]; area[i] = s[i * 5 + 4]; }
        return { n, lbl, x, y, w, h, area };
      });
    }
    function histPct(hist, total, p) {
      if (total <= 0) return 255;
      let acc = 0;
      for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= total * p) return i; }
      return 255;
    }
    function percentile(m8, p, mask) {
      const d = m8.data, h = new Int32Array(256); let n = 0;
      if (mask) { for (let i = 0; i < d.length; i++) if (mask[i]) { h[d[i]]++; n++; } } else { for (let i = 0; i < d.length; i++) h[d[i]]++; n = d.length; }
      return histPct(h, n, p);
    }

    // ---------- 도형 ----------
    const P = (x, y) => ({ x, y });
    const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
    const fullQuad = (w, h) => [P(0, 0), P(w - 1, 0), P(w - 1, h - 1), P(0, h - 1)];
    const scaleQ = (q, s) => q.map((p) => P(p.x * s, p.y * s));
    const normQ = (q, w, h) => q.flatMap((p) => [p.x / w, p.y / h]);
    const fromNormQ = (v, w, h) => [0, 1, 2, 3].map((i) => P(v[i * 2] * w, v[i * 2 + 1] * h));
    function orderQ(pts) {
      const cx = pts.reduce((a, p) => a + p.x, 0) / 4, cy = pts.reduce((a, p) => a + p.y, 0) / 4;
      const s = pts.slice().sort((a, b) => atan2(a.y - cy, a.x - cx) - atan2(b.y - cy, b.x - cx));
      let st = 0; for (let i = 1; i < 4; i++) if (s[i].x + s[i].y < s[st].x + s[st].y) st = i;
      return [0, 1, 2, 3].map((i) => s[(st + i) % 4]);
    }
    function polyArea(p) { let s = 0; for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; s += p[i].x * p[j].y - p[j].x * p[i].y; } return abs(s) / 2; }
    /** 네 점 → 네 점 원근 변환 (3×3, 줄 순서) */
    function persp(s, d) {
      const A = [];
      for (let i = 0; i < 4; i++) {
        A.push([s[i].x, s[i].y, 1, 0, 0, 0, -s[i].x * d[i].x, -s[i].y * d[i].x, d[i].x]);
        A.push([0, 0, 0, s[i].x, s[i].y, 1, -s[i].x * d[i].y, -s[i].y * d[i].y, d[i].y]);
      }
      const r = solve(A); return r ? [...r, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    }
    function solve(A) {
      const n = A.length;
      for (let c = 0; c < n; c++) {
        let p = c; for (let r = c + 1; r < n; r++) if (abs(A[r][c]) > abs(A[p][c])) p = r;
        if (abs(A[p][c]) < 1e-12) return null;
        [A[c], A[p]] = [A[p], A[c]];
        for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; if (f) for (let q = c; q <= n; q++) A[r][q] -= f * A[c][q]; }
      }
      return A.map((row, i) => row[n] / row[i]);
    }
    const hmap = (H, p) => { const w = H[6] * p.x + H[7] * p.y + H[8]; return P((H[0] * p.x + H[1] * p.y + H[2]) / w, (H[3] * p.x + H[4] * p.y + H[5]) / w); };
    const mul3 = (a, b) => { const o = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return o; };
    function m64(r, c, a) { const m = M(r, c, cv.CV_64F); m.data64F.set(a); return m; }
    class Seg {
      constructor(x1, y1, x2, y2) {
        this.x1 = x1; this.y1 = y1; this.x2 = x2; this.y2 = y2; this.len = hypot(x2 - x1, y2 - y1);
        let a = atan2(y2 - y1, x2 - x1) / RAD; if (a < -90) a += 180; else if (a > 90) a -= 180; this.angle = a;
      }
      yAt(x) { return abs(this.x2 - this.x1) < 1e-6 ? (this.y1 + this.y2) / 2 : this.y1 + (this.y2 - this.y1) * (x - this.x1) / (this.x2 - this.x1); }
      xAt(y) { return abs(this.y2 - this.y1) < 1e-6 ? (this.x1 + this.x2) / 2 : this.x1 + (this.x2 - this.x1) * (y - this.y1) / (this.y2 - this.y1); }
    }
    function cross(a, b) {
      const d = (a.x1 - a.x2) * (b.y1 - b.y2) - (a.y1 - a.y2) * (b.x1 - b.x2);
      if (abs(d) < 1e-9) return null;
      const t1 = a.x1 * a.y2 - a.y1 * a.x2, t2 = b.x1 * b.y2 - b.y1 * b.x2;
      return P((t1 * (b.x1 - b.x2) - (a.x1 - a.x2) * t2) / d, (t1 * (b.y1 - b.y2) - (a.y1 - a.y2) * t2) / d);
    }
    const minBy = (a, f) => a.reduce((b, x) => (b === null || f(x) < f(b) ? x : b), null);
    const maxBy = (a, f) => a.reduce((b, x) => (b === null || f(x) > f(b) ? x : b), null);
    const oddAtLeast = (v, m) => max(trunc(v) | 1, m);

    // ======================= 종이 찾기 (DocDetector.kt) =======================
    function detect(bgr) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 1000 / max(w, h));
        const small = resize(bgr, w * s, h * s, cv.INTER_AREA);
        const sw = small.cols, sh = small.rows, imgArea = sw * sh, cands = [];
        const g = gray(small), closed = M(), blur = M();
        morph(g, closed, cv.MORPH_CLOSE, kern(9, 9));
        cv.GaussianBlur(closed, blur, Z(5, 5), 0);
        // 방법 1: 윤곽선
        const tmp = M();
        const otsu = cv.threshold(blur, tmp, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
        for (const f of [0.5, 0.25]) {
          const e = M(); cv.Canny(blur, e, max(8, otsu * f), max(20, otsu * f * 2.5));
          cv.dilate(e, e, kern(3, 3));
          gather(e, imgArea, sw, sh, cands, 1.5, blur);
        }
        // 방법 2: 밝기
        const bin = M(); cv.threshold(blur, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
        const k15 = kern(15, 15, cv.MORPH_ELLIPSE);
        morph(bin, bin, cv.MORPH_OPEN, k15); morph(bin, bin, cv.MORPH_CLOSE, k15);
        gather(bin, imgArea, sw, sh, cands, 0, blur);
        // 방법 3: 색이 거의 없는 곳
        const lab = M(); cv.cvtColor(small, lab, cv.COLOR_BGR2Lab);
        const c8 = M(sh, sw, cv.CV_8U);
        { const a = lab.data, o = u8c(c8); for (let i = 0, j = 0; i < o.length; i++, j += 3) o[i] = hypot(a[j + 1] - 128, a[j + 2] - 128) * 4; }
        cv.GaussianBlur(c8, c8, Z(9, 9), 0);
        const cbin = M();
        const ct = cv.threshold(c8, cbin, 0, 255, cv.THRESH_BINARY_INV | cv.THRESH_OTSU);
        if (ct > 20) {
          const kk = kern(11, 11, cv.MORPH_ELLIPSE);
          morph(cbin, cbin, cv.MORPH_OPEN, kk); morph(cbin, cbin, cv.MORPH_CLOSE, kk);
          gather(cbin, imgArea, sw, sh, cands, 0, blur);
        }

        const best = maxBy(cands, (c) => c.score), inv = 1 / s;
        let trusted = false;
        if (best && best.score >= 0.12 && !nearFull(best.quad, sw, sh, 0.035)) {
          const bl = M(); cv.GaussianBlur(g, bl, Z(5, 5), 0);
          trusted = edgeSupport(bl, best.quad).every((v) => v >= 0.5) || curvedEdges(best.quad, best.contour) !== null;
        }
        const res = (q, edges, found) => ({ quad: q, edges, found, score: best ? best.score : 0 });
        if (!trusted) {
          const fq = frameQuad(g, small); if (fq) return res(scaleQ(fq, inv), null, true);
          const cq = contentQuad(g, small); if (cq) return res(scaleQ(cq, inv), null, true);
          if (!best || best.score < 0.12) return res(fullQuad(w, h), null, false);
          return res(scaleQ(best.quad, inv), null, true);
        }
        const grown = expandToContent(g, small, best.quad);
        if (grown) return res(scaleQ(grown, inv), null, true);
        const quad = scaleQ(best.quad, inv);
        return res(quad, curvedEdges(quad, scaleQ(best.contour, inv)), true);
      });
    }

    function nearFull(q, w, h, f) { const d = hypot(w, h) * f, c = fullQuad(w, h); return q.every((p, i) => dist(p, c[i]) < d); }

    function inkMask(g, bgr, paperMask, minBg) {
      return scope(() => {
        const w = g.cols, h = g.rows, n = w * h, side = max(w, h);
        const kc = oddAtLeast(side / 40, 15), k = kern(kc, kc);
        const bg = morph(g, M(), cv.MORPH_CLOSE, k); cv.blur(bg, bg, Z(5, 5));
        const bgC = morph(bgr, M(), cv.MORPH_CLOSE, k);
        const lab = M(); cv.cvtColor(bgC, lab, cv.COLOR_BGR2Lab);
        const L = lab.data, gB = g.data, bB = bg.data, hist = new Int32Array(256); let hn = 0;
        for (let i = 0; i < n; i++) if (!paperMask || paperMask[i]) { hist[bB[i]]++; hn++; }
        if (!hn) return null;
        const paper = histPct(hist, hn, paperMask ? 0.5 : 0.8), out = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          const bv = bB[i]; if (bv < paper * minBg) continue;
          const ca = L[i * 3 + 1] - 128, cb = L[i * 3 + 2] - 128; if (ca * ca + cb * cb > 576) continue;
          const gv = gB[i]; if (gv < bv * 0.74 && bv - gv > 14) out[i] = 255;
        }
        return out;
      });
    }

    function frameQuad(g, bgr) {
      return scope(() => {
        const w = g.cols, h = g.rows, side = max(w, h);
        const bl = M(); cv.GaussianBlur(g, bl, Z(3, 3), 0);
        const e = M(); cv.Canny(bl, e, 20, 60);
        const hs = [], vs = [];
        for (const v of hough(e, 1, PI / 720, 60, min(w, h) * 0.25, 25)) {
          const l = new Seg(...v);
          if (abs(l.angle) < 15 && l.len > w * 0.35) hs.push(l);
          else if (abs(abs(l.angle) - 90) < 15 && l.len > h * 0.3) vs.push(l);
        }
        if (hs.length < 2 || vs.length < 2) return null;
        const cx = w / 2, cy = h / 2, edge = side * 0.015;
        const hh = hs.filter((l) => l.yAt(cx) > edge && l.yAt(cx) < h - edge), vv = vs.filter((l) => l.xAt(cy) > edge && l.xAt(cy) < w - edge);
        if (hh.length < 2 || vv.length < 2) return null;
        const top = minBy(hh, (l) => l.yAt(cx)), bot = maxBy(hh, (l) => l.yAt(cx)), lef = minBy(vv, (l) => l.xAt(cy)), rig = maxBy(vv, (l) => l.xAt(cy));
        if (bot.yAt(cx) - top.yAt(cx) < h * 0.4 || rig.xAt(cy) - lef.xAt(cy) < w * 0.5) return null;
        const p = [cross(top, lef), cross(top, rig), cross(bot, rig), cross(bot, lef)];
        if (p.some((x) => !x)) return null;
        const q0 = orderQ(p); if (!reasonable(q0)) return null;
        const ink = inkMask(g, bgr, null, 0.6); if (!ink) return null;
        const grow = side * 0.02, mx = q0.reduce((a, x) => a + x.x, 0) / 4, my = q0.reduce((a, x) => a + x.y, 0) / 4;
        const gp = q0.map((c) => { const dx = c.x - mx, dy = c.y - my, d = max(1, hypot(dx, dy)); return P(c.x + dx / d * grow * 1.41, c.y + dy / d * grow * 1.41); });
        const mask = M(h, w, cv.CV_8U, S(0)); fillPoly(mask, gp, 255);
        const mb = mask.data, bx = trunc(w * 0.03), by = trunc(h * 0.03); let tot = 0, inside = 0;
        for (let y = by; y < h - by; y++) for (let x = bx; x < w - bx; x++) { const k = y * w + x; if (ink[k]) { tot++; if (mb[k]) inside++; } }
        if (tot < side * 3 || inside < tot * 0.95) return null;
        return orderQ(gp.map((c) => P(clamp(c.x, 0, w - 1), clamp(c.y, 0, h - 1))));
      });
    }

    function normAng45(a) { while (a > 45) a -= 90; while (a < -45) a += 90; return a; }

    function contentQuad(g, bgr) {
      return scope(() => {
        const w = g.cols, h = g.rows, side = max(w, h);
        let ink = inkMask(g, bgr, null, 0.6); if (!ink) return null;
        const im = u8Mat(ink, h, w); morph(im, im, cv.MORPH_OPEN, kern(2, 2)); ink = im.data.slice();
        const kb = max(11, side / 25), blob = M(); cv.dilate(im, blob, kern(kb, kb));
        const c = components(blob), cnt = new Int32Array(c.n);
        for (let i = 0; i < w * h; i++) if (ink[i]) cnt[c.lbl[i]]++;
        let main = -1; for (let i = 1; i < c.n; i++) if (main < 0 || cnt[i] > cnt[main]) main = i;
        if (main < 0 || cnt[main] < side * 3) return null;
        const sel = new Uint8Array(c.n); sel[main] = 1;
        let ul = c.x[main], ut = c.y[main], ur = ul + c.w[main], ub = ut + c.h[main];
        const gap = side * 0.08;
        for (let ch = true; ch;) {
          ch = false;
          for (let i = 1; i < c.n; i++) {
            if (sel[i] || cnt[i] < cnt[main] * 0.01) continue;
            const x0 = c.x[i], y0 = c.y[i], x1 = x0 + c.w[i], y1 = y0 + c.h[i];
            const near = x0 < ur + gap && x1 > ul - gap && y0 < ub + gap && y1 > ut - gap;
            const same = c.h[i] <= side * 0.045 && x0 >= ul - gap && x1 <= ur + gap && y0 < ub + side * 0.16 && y1 > ut - side * 0.16;
            if (near || same) { sel[i] = 1; ch = true; ul = min(ul, x0); ut = min(ut, y0); ur = max(ur, x1); ub = max(ub, y1); }
          }
        }
        const mp = [], X = [], Y = [];
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (ink[i] && sel[c.lbl[i]]) { X.push(x); Y.push(y); if (c.lbl[i] === main) mp.push(P(x, y)); }
        if (mp.length < 50) return null;
        const th = normAng45(cv.minAreaRect(ptsF(mp)).angle) * RAD, co = cos(th), si = sin(th);
        let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
        for (let k = 0; k < X.length; k++) { const u = X[k] * co + Y[k] * si, v = -X[k] * si + Y[k] * co; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
        const m = side * 0.045; u0 -= m; u1 += m; v0 -= m; v1 += m;
        const back = (u, v) => P(clamp(u * co - v * si, 0, w - 1), clamp(u * si + v * co, 0, h - 1));
        return orderQ([back(u0, v0), back(u1, v0), back(u1, v1), back(u0, v1)]);
      });
    }

    function edgeSupport(g, q) {
      const w = g.cols, h = g.rows, side = max(w, h), d = g.data;
      const at = (x, y) => d[clamp(trunc(y), 0, h - 1) * w + clamp(trunc(x), 0, w - 1)];
      const k = side * 0.012, border = side * 0.015;
      return [0, 1, 2, 3].map((e) => {
        const a = q[e], b = q[(e + 1) % 4]; let nx = b.y - a.y, ny = -(b.x - a.x); const len = hypot(nx, ny); nx /= len; ny /= len;
        let ok = 0; const N = 40;
        for (let t = 0; t < N; t++) {
          const f = 0.1 + 0.8 * t / (N - 1), x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
          if (x < border || y < border || x > w - 1 - border || y > h - 1 - border) { ok++; continue; }
          if (abs(at(x + nx * k, y + ny * k) - at(x - nx * k, y - ny * k)) >= 18) ok++;
        }
        return ok / N;
      });
    }

    function expandToContent(g, bgr, q) {
      return scope(() => {
        const w = g.cols, h = g.rows, n = w * h, side = max(w, h), block = oddAtLeast(side / 30, 15);
        const qmask = M(h, w, cv.CV_8U, S(0)); fillPoly(qmask, q, 255); const qm = qmask.data.slice();
        let ink = inkMask(g, bgr, qm, 0.38); if (!ink) return null;
        const im = u8Mat(ink, h, w); morph(im, im, cv.MORPH_OPEN, kern(2, 2)); ink = im.data.slice();
        const kb = max(9, side / 45), blob = M(); cv.dilate(im, blob, kern(kb, kb));
        const c = components(blob), ins = new Int32Array(c.n);
        for (let i = 0; i < n; i++) if (qm[i]) ins[c.lbl[i]]++;
        const keep = (i) => i > 0 && ins[i] > 0 && c.area[i] > side * 2;
        const px = [], py = [];
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (ink[i] && keep(c.lbl[i])) { px.push(x); py.push(y); }
        const total = px.length; if (total < 50) return null;
        const cx = q.reduce((a, p) => a + p.x, 0) / 4, cy = q.reduce((a, p) => a + p.y, 0) / 4;
        const E = [0, 1, 2, 3].map((i) => [q[i], q[(i + 1) % 4]]);
        const outward = (ax, ay, bx, by) => {
          let nx = by - ay, ny = -(bx - ax); const l = hypot(nx, ny); nx /= l; ny /= l;
          if ((cx - (ax + bx) / 2) * nx + (cy - (ay + by) / 2) * ny > 0) { nx = -nx; ny = -ny; }
          return [nx, ny];
        };
        const nor = E.map(([a, b]) => outward(a.x, a.y, b.x, b.y)), band = max(block * 0.6, side * 0.02);
        const flag = E.map(([a], e) => { let k = 0; for (let i = 0; i < total; i++) if ((px[i] - a.x) * nor[e][0] + (py[i] - a.y) * nor[e][1] > band) k++; return k >= total * 0.015; });
        if (!flag.some((f) => f)) return null;
        const rr = cv.minAreaRect(ptsF(px.map((x, i) => P(x, py[i])))), rq = orderQ(cv.RotatedRect.points(rr).map((p) => P(p.x, p.y)));
        const RE = [0, 1, 2, 3].map((i) => [rq[i], rq[(i + 1) % 4]]), margin = side * 0.015;
        const lines = E.map(([a, b], e) => {
          if (!flag[e]) return [a.x, a.y, b.x - a.x, b.y - a.y];
          const opp = (e + 2) % 4; let dx, dy;
          if (!flag[opp]) { const [oa, ob] = E[opp]; dx = oa.x - ob.x; dy = oa.y - ob.y; } else { const [ra, rb] = RE[e]; dx = rb.x - ra.x; dy = rb.y - ra.y; }
          const nn = outward(a.x, a.y, a.x + dx, a.y + dy); let bst = -Infinity;
          for (let k = 0; k < total; k++) { const d = px[k] * nn[0] + py[k] * nn[1]; if (d > bst) bst = d; }
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, sft = min(bst + margin - (mx * nn[0] + my * nn[1]), side * 0.6);
          return [mx + nn[0] * sft, my + nn[1] * sft, dx, dy];
        });
        const cr = (a, b) => { const den = a[2] * b[3] - a[3] * b[2]; if (abs(den) < 1e-9) return null; const t = ((b[0] - a[0]) * b[3] - (b[1] - a[1]) * b[2]) / den; return P(a[0] + t * a[2], a[1] + t * a[3]); };
        const np = [cr(lines[3], lines[0]), cr(lines[0], lines[1]), cr(lines[1], lines[2]), cr(lines[2], lines[3])];
        if (np.some((p) => !p)) return null;
        const out = orderQ(np.map((p) => P(clamp(p.x, 0, w - 1), clamp(p.y, 0, h - 1))));
        return reasonable(out) ? out : null;
      });
    }

    function gather(bin, imgArea, sw, sh, out, insetPx, g) {
      const cs = new cv.MatVector(), hier = new cv.Mat();
      cv.findContours(bin, cs, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE); hier.delete();
      for (let i = 0; i < cs.size(); i++) {
        const c = cs.get(i), area = cv.contourArea(c);
        if (area < imgArea * 0.10) { c.delete(); continue; }
        const d = c.data32S, pts = []; for (let k = 0; k < c.rows; k++) pts.push(P(d[k * 2], d[k * 2 + 1]));
        const quad = scope(() => bestQuad(c)); c.delete();
        if (!quad) continue;
        const qa = polyArea(quad); if (qa < imgArea * 0.10 || !reasonable(quad)) continue;
        const fill = min(area, qa) / max(area, qa);
        const score = (qa / imgArea) * fill * fill * (nearFull(quad, sw, sh, 0.035) ? 0.25 : 1) * contrast(g, quad, sw, sh);
        out.push({ quad: insetPx > 0 ? inset(quad, insetPx) : quad, contour: pts, score });
      }
      cs.delete();
    }
    function contrast(g, q, sw, sh) {
      return scope(() => {
        const mask = M(sh, sw, cv.CV_8U, S(0)); fillPoly(mask, q, 255);
        const m = mask.data, d = g.data; let a = 0, an = 0, b = 0, bn = 0;
        for (let i = 0; i < d.length; i++) if (m[i]) { a += d[i]; an++; } else { b += d[i]; bn++; }
        if (an / d.length > 0.95) return 1;
        return clamp(1 + ((an ? a / an : 0) - (bn ? b / bn : 0)) / 80, 0.5, 1.5);
      });
    }
    function bestQuad(c) {
      const hull = M(); cv.convexHull(c, hull, false, true);
      if (hull.rows < 4) return null;
      const hp = []; for (let i = 0; i < hull.rows; i++) hp.push(P(hull.data32S[i * 2], hull.data32S[i * 2 + 1]));
      const hf = ptsF(hp), peri = cv.arcLength(hf, true); let eps = 0.005 * peri, poly;
      for (;;) {
        const a = M(); cv.approxPolyDP(hf, a, eps, true);
        poly = []; for (let i = 0; i < a.rows; i++) poly.push(P(a.data32F[i * 2], a.data32F[i * 2 + 1]));
        if (poly.length <= 16 || eps > 0.1 * peri) break; eps *= 1.5;
      }
      const n = poly.length; if (n < 4) return null;
      let bA = -1, bst = null;
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let e = b + 1; e < n; e++) for (let d = e + 1; d < n; d++) {
        const ar = polyArea([poly[a], poly[b], poly[e], poly[d]]); if (ar > bA) { bA = ar; bst = [poly[a], poly[b], poly[e], poly[d]]; }
      }
      return bst && orderQ(bst);
    }
    function reasonable(p) {
      for (let i = 0; i < 4; i++) {
        const a = p[(i + 3) % 4], b = p[i], c = p[(i + 1) % 4], x1 = a.x - b.x, y1 = a.y - b.y, x2 = c.x - b.x, y2 = c.y - b.y, l = hypot(x1, y1) * hypot(x2, y2);
        if (l < 1e-6) return false;
        const ang = acos(clamp((x1 * x2 + y1 * y2) / l, -1, 1)) / RAD; if (ang < 40 || ang > 140) return false;
      }
      return true;
    }
    function inset(q, d) {
      const cx = q.reduce((a, p) => a + p.x, 0) / 4, cy = q.reduce((a, p) => a + p.y, 0) / 4;
      return q.map((p) => { const dx = cx - p.x, dy = cy - p.y, l = hypot(dx, dy); return l < 1e-6 ? p : P(p.x + dx / l * d * 1.41, p.y + dy / l * d * 1.41); });
    }
    function curvedEdges(q, ct) {
      const n = ct.length; if (n < 40) return null;
      const near = (p) => { let b = 0, bd = Infinity; for (let i = 0; i < n; i++) { const d = dist(ct[i], p); if (d < bd) { bd = d; b = i; } } return b; };
      const diag = dist(q[0], q[2]), idx = q.map(near);
      for (let i = 0; i < 4; i++) if (dist(ct[idx[i]], q[i]) > diag * 0.05) return null;
      const path = (from, to, avoid) => {
        const walk = (st) => { const r = []; let i = from; for (;;) { if (i !== from && i !== to && avoid.includes(i)) return null; r.push(ct[i]); if (i === to) return r; i = (i + st + n) % n; if (r.length > n) return null; } };
        return walk(1) || walk(-1);
      };
      const [a, b, c, d] = idx, top = path(a, b, [c, d]), right = path(b, c, [a, d]), bottom = path(d, c, [a, b]), left = path(a, d, [b, c]);
      if (!top || !right || !bottom || !left) return null;
      const es = [top, right, bottom, left].map((e) => smoothP(resample(e, 80), 3)); let mxd = 0;
      for (const e of es) {
        const A = e[0], B = e[e.length - 1], ch = dist(A, B); if (ch < diag * 0.1 || polyLen(e) > ch * 1.35) return null;
        const dev = max(...e.map((p) => abs((B.x - A.x) * (A.y - p.y) - (A.x - p.x) * (B.y - A.y)) / ch)) / ch;
        if (dev > 0.15) return null; mxd = max(mxd, dev);
      }
      return mxd < 0.015 ? null : { top: es[0], right: es[1], bottom: es[2], left: es[3] };
    }
    function polyLen(p) { let s = 0; for (let i = 1; i < p.length; i++) s += dist(p[i - 1], p[i]); return s; }
    function resample(p, n) {
      const cum = [0]; for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + dist(p[i - 1], p[i]));
      const tot = cum[p.length - 1]; if (tot <= 0) return Array.from({ length: n }, () => p[0]);
      const out = []; let j = 0;
      for (let k = 0; k < n; k++) { const t = tot * k / (n - 1); while (j < p.length - 2 && cum[j + 1] < t) j++; const sg = cum[j + 1] - cum[j], f = sg <= 0 ? 0 : (t - cum[j]) / sg; out.push(P(p[j].x + (p[j + 1].x - p[j].x) * f, p[j].y + (p[j + 1].y - p[j].y) * f)); }
      return out;
    }
    function smoothP(p, r) {
      return p.map((q, i) => { if (i === 0 || i === p.length - 1) return q; const a = max(0, i - r), b = min(p.length - 1, i + r); let x = 0, y = 0; for (let k = a; k <= b; k++) { x += p[k].x; y += p[k].y; } return P(x / (b - a + 1), y / (b - a + 1)); });
    }

    // ======================= 원근·굴곡 펴기 (Dewarp.kt) =======================
    function warp(src, q, edges) {
      return scope(() => {
        let W = max(dist(q[0], q[1]), dist(q[3], q[2])), H = max(dist(q[0], q[3]), dist(q[1], q[2]));
        const dst = [P(0, 0), P(W - 1, 0), P(W - 1, H - 1), P(0, H - 1)], hm = persp(q, dst), out = M();
        if (!edges) {
          cv.warpPerspective(src, out, m64(3, 3, hm), Z(round(W), round(H)), cv.INTER_CUBIC, cv.BORDER_REPLICATE, S(0));
          return trim(out, 0.004);
        }
        const hinv = persp(dst, q), N = 65, rect = (e) => resample(e.map((p) => hmap(hm, p)), N);
        const pin = (e, a, b) => { const ax = a.x - e[0].x, ay = a.y - e[0].y, bx = b.x - e[N - 1].x, by = b.y - e[N - 1].y; return e.map((p, i) => { const t = i / (N - 1); return P(p.x + (1 - t) * ax + t * bx, p.y + (1 - t) * ay + t * by); }); };
        const [c00, c10, c11, c01] = dst;
        const top = pin(rect(edges.top), c00, c10), bottom = pin(rect(edges.bottom), c01, c11), left = pin(rect(edges.left), c00, c01), right = pin(rect(edges.right), c10, c11);
        W = max(W, polyLen(top), polyLen(bottom)); H = max(H, polyLen(left), polyLen(right));
        const ow = round(W), oh = round(H), gw = 48, gh = max(8, round(gw * H / W)), G = [];
        const at = (e, t) => { const f = t * (e.length - 1), i = min(trunc(f), e.length - 2), r = f - i; return P(e[i].x + (e[i + 1].x - e[i].x) * r, e[i].y + (e[i + 1].y - e[i].y) * r); };
        for (let j = 0; j <= gh; j++) {
          const v = j / gh;
          for (let i = 0; i <= gw; i++) {
            const u = i / gw, t = at(top, u), b = at(bottom, u), l = at(left, v), r = at(right, v);
            const f = (k) => (1 - v) * t[k] + v * b[k] + (1 - u) * l[k] + u * r[k] - ((1 - u) * (1 - v) * c00[k] + u * (1 - v) * c10[k] + (1 - u) * v * c01[k] + u * v * c11[k]);
            G.push(hmap(hinv, P(f('x'), f('y'))));
          }
        }
        const mx = M(oh, ow, cv.CV_32FC1), my = M(oh, ow, cv.CV_32FC1), dx = mx.data32F, dy = my.data32F;
        for (let y = 0, o = 0; y < oh; y++) {
          const gy = y / (oh - 1) * gh, j0 = min(trunc(gy), gh - 1), fy = gy - j0;
          for (let x = 0; x < ow; x++, o++) {
            const gx = x / (ow - 1) * gw, i0 = min(trunc(gx), gw - 1), fx = gx - i0, k = j0 * (gw + 1) + i0;
            const a = G[k], b = G[k + 1], c = G[k + gw + 1], d = G[k + gw + 2], w0 = (1 - fx) * (1 - fy), w1 = fx * (1 - fy), w2 = (1 - fx) * fy, w3 = fx * fy;
            dx[o] = w0 * a.x + w1 * b.x + w2 * c.x + w3 * d.x; dy[o] = w0 * a.y + w1 * b.y + w2 * c.y + w3 * d.y;
          }
        }
        cv.remap(src, out, mx, my, cv.INTER_CUBIC, cv.BORDER_REPLICATE, S(0));
        return trim(out, 0.006);
      });
    }
    function trim(m, f) {
      const dx = round(m.cols * f), dy = round(m.rows * f);
      if ((!dx && !dy) || m.cols - 2 * dx < 10 || m.rows - 2 * dy < 10) return m;
      const r = reg(m.roi(new cv.Rect(dx, dy, m.cols - 2 * dx, m.rows - 2 * dy))), c = clone(r); free(r, m); return c;
    }

    // ======================= 반듯하게·굴곡 (Straighten.kt) =======================
    function warpKeepAll(src, H, fill, wantValid) {
      return scope(() => {
        const w = src.cols, h = src.rows, p = [P(0, 0), P(w, 0), P(w, h), P(0, h)].map((c) => hmap(H, c));
        const x0 = min(...p.map((q) => q.x)), y0 = min(...p.map((q) => q.y)), x1 = max(...p.map((q) => q.x)), y1 = max(...p.map((q) => q.y));
        const mm = m64(3, 3, mul3([1, 0, -x0, 0, 1, -y0, 0, 0, 1], H)), size = Z(round(x1 - x0), round(y1 - y0)), out = M();
        cv.warpPerspective(src, out, mm, size, cv.INTER_CUBIC, cv.BORDER_CONSTANT, fill);
        let valid = null;
        if (wantValid) { valid = M(); cv.warpPerspective(M(h, w, cv.CV_8U, S(255)), valid, mm, size, cv.INTER_NEAREST, cv.BORDER_CONSTANT, S(0)); }
        return { mat: out, valid };
      });
    }
    function straighten(bgr, fill) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 1400 / max(w, h)), diag = hypot(w, h);
        const small = resize(gray(bgr), w * s, h * s, cv.INTER_AREA); cv.GaussianBlur(small, small, Z(3, 3), 0);
        const e = M(); cv.Canny(small, e, 50, 150);
        const segs = hough(e, 1, PI / 720, 80, min(small.cols, small.rows) * 0.18, 8).map((v) => new Seg(v[0] / s, v[1] / s, v[2] / s, v[3] / s));
        const hs = segs.filter((g) => abs(g.angle) < 32 && g.len > w * 0.25), vs = segs.filter((g) => abs(abs(g.angle) - 90) < 32 && g.len > h * 0.15);
        const same = () => ({ mat: clone(bgr), valid: null });
        const tryQuad = (q, tol) => {
          if (!q) return null;
          const l = (q[0].x + q[3].x) / 2, r = (q[1].x + q[2].x) / 2, t = (q[0].y + q[1].y) / 2, b = (q[2].y + q[3].y) / 2;
          const tg = [P(l, t), P(r, t), P(r, b), P(l, b)], mv = max(...q.map((p, i) => dist(p, tg[i])));
          if (mv <= diag * tol) return same();
          return mv < diag * 0.3 ? warpKeepAll(bgr, persp(q, tg), fill, true) : null;
        };
        const a = tryQuad(frameFromLines(hs, vs, w, h), 0.002) || tryQuad(textFrame(bgr), 0.003); if (a) return a;
        const ang = hs.length >= 3 ? wMedian(hs.map((g) => [g.angle, g.len])) : vs.length >= 2 ? wMedian(vs.map((g) => [g.angle > 0 ? g.angle - 90 : g.angle + 90, g.len])) : null;
        if (ang !== null && abs(ang) > 0.15 && abs(ang) < 30) {
          const c = cos(ang * RAD), n = sin(ang * RAD), cx = w / 2, cy = h / 2;
          return warpKeepAll(bgr, [c, n, (1 - c) * cx - n * cy, -n, c, n * cx + (1 - c) * cy, 0, 0, 1], fill, true);
        }
        return same();
      });
    }
    function wMedian(v) { const s = v.slice().sort((a, b) => a[0] - b[0]), t = s.reduce((a, x) => a + x[1], 0); let acc = 0; for (const [a, k] of s) { acc += k; if (acc >= t / 2) return a; } return s[s.length - 1][0]; }
    function frameFromLines(hs, vs, w, h) {
      if (hs.length < 2 || vs.length < 2) return null;
      const cx = w / 2, cy = h / 2, hM = max(...hs.map((l) => l.len)), vM = max(...vs.map((l) => l.len));
      const hh = hs.filter((l) => l.len > hM * 0.5), vv = vs.filter((l) => l.len > vM * 0.5);
      const t = minBy(hh, (l) => l.yAt(cx)), b = maxBy(hh, (l) => l.yAt(cx)), l = minBy(vv, (x) => x.xAt(cy)), r = maxBy(vv, (x) => x.xAt(cy));
      if (b.yAt(cx) - t.yAt(cx) < h * 0.25 || r.xAt(cy) - l.xAt(cy) < w * 0.35) return null;
      const q = [cross(t, l), cross(t, r), cross(b, r), cross(b, l)]; if (q.some((p) => !p)) return null;
      for (let i = 0; i < 4; i++) { const A = q[i], B = q[(i + 1) % 4], C = q[(i + 2) % 4]; if ((B.x - A.x) * (C.y - B.y) - (B.y - A.y) * (C.x - B.x) <= 0) return null; }
      return q;
    }
    /** 글자 줄 덩어리: 이진화 → 사진 같은 빽빽한 곳 빼기 → 가로로 잇기 */
    function textLines(g, kxF) {
      const side = max(g.cols, g.rows), bin = M();
      cv.adaptiveThreshold(g, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, oddAtLeast(side / 40, 15), 14);
      const dens = M(); cv.blur(bin, dens, Z(side / 15, side / 15));
      const dense = M(); cv.threshold(dens, dense, 255 * 0.35, 255, cv.THRESH_BINARY); cv.subtract(bin, dense, bin);
      const joined = morph(bin, M(), cv.MORPH_CLOSE, kern(max(9, side * kxF), 1)); morph(joined, joined, cv.MORPH_OPEN, kern(3, 2));
      return { bin, joined };
    }
    function textFrame(bgr) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 1400 / max(w, h)), g = resize(gray(bgr), w * s, h * s, cv.INTER_AREA), sw = g.cols, sh = g.rows;
        const { bin, joined } = textLines(g, 0.022), stroke = strokeTilt(g, bin), c = components(joined), pts = new Map();
        const keep = new Uint8Array(c.n); for (let i = 1; i < c.n; i++) if (c.w[i] > sw * 0.22 && c.h[i] < sh * 0.06 && c.w[i] / c.h[i] > 7 && c.area[i] > c.w[i] * 2) { keep[i] = 1; pts.set(i, []); }
        for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) if (keep[c.lbl[i]]) pts.get(c.lbl[i]).push(P(x, y));
        const lines = [];
        for (const p of pts.values()) {
          if (!p.length) continue;
          const ln = M(); cv.fitLine(ptsF(p), ln, cv.DIST_HUBER, 0, 0.01, 0.01); const [vx, vy, x0, y0] = ln.data32F; if (abs(vx) < 1e-6) continue;
          let a = atan2(vy, vx) / RAD; if (a > 90) a -= 180; else if (a < -90) a += 180; if (abs(a) > 32) continue;
          let mnx = Infinity, mxx = -Infinity; for (const q of p) { if (q.x < mnx) mnx = q.x; if (q.x > mxx) mxx = q.x; }
          const yAt = (x) => y0 + (x - x0) * vy / vx;
          lines.push({ y: yAt(sw / 2) / s, ang: a, wt: mxx - mnx, lx: mnx / s, ly: yAt(mnx) / s, rx: mxx / s, ry: yAt(mxx) / s });
        }
        if (lines.length < 5) return null;
        const ys = lines.map((l) => l.y); if (max(...ys) - min(...ys) < h * 0.35) return null;
        const fit = (ls) => { let n = 0, y = 0, a = 0, yy = 0, ya = 0; for (const l of ls) { n += l.wt; y += l.wt * l.y; a += l.wt * l.ang; yy += l.wt * l.y * l.y; ya += l.wt * l.y * l.ang; } const d = n * yy - y * y; if (abs(d) < 1e-9) return [a / n, 0]; const b = (n * ya - y * a) / d; return [(a - b * y) / n, b]; };
        let [a0, b0] = fit(lines);
        const res = lines.map((l) => abs(l.ang - (a0 + b0 * l.y))), med = res.slice().sort((a, b) => a - b)[res.length >> 1];
        const good = lines.filter((_, i) => res[i] <= max(0.4, med * 2.5)); if (good.length < 5) return null;
        [a0, b0] = fit(good);
        const margin = (ps, leftSide) => {
          let best = null, bN = 0, bPos = 0; const tol = w * 0.02;
          for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
            const [xi, yi] = ps[i], [xj, yj] = ps[j]; if (abs(yj - yi) < h * 0.2) continue;
            const d = (xj - xi) / (yj - yi); if (abs(d) > 0.12) continue; const k = xi - d * yi, inl = ps.filter((q) => abs(q[0] - (k + d * q[1])) < tol);
            if (inl.length < 3) continue; const iy = inl.map((q) => q[1]); if (max(...iy) - min(...iy) < h * 0.35) continue;
            const pos = k + d * h / 2;
            if (inl.length > bN || (inl.length === bN && (leftSide ? pos < bPos : pos > bPos))) {
              const my = iy.reduce((a, v) => a + v, 0) / inl.length, mx = inl.reduce((a, q) => a + q[0], 0) / inl.length; let nu = 0, de = 0;
              for (const [x, y] of inl) { nu += (y - my) * (x - mx); de += (y - my) * (y - my); }
              const dd = de > 1e-9 ? nu / de : 0; best = [mx - dd * my, dd]; bN = inl.length; bPos = pos;
            }
          }
          return best;
        };
        const gy = good.map((l) => l.y), yT = min(...gy), yB = max(...gy), yM = (yT + yB) / 2, xL = min(...good.map((l) => l.lx)), xR = max(...good.map((l) => l.rx));
        let lm, rm;
        if (stroke) { const [c0, d0] = stroke, tl = c0 + d0 * xL * s, tr = c0 + d0 * xR * s; lm = [xL - tl * yM, tl]; rm = [xR - tr * yM, tr]; } else {
          const L = margin(good.map((l) => [l.lx, l.ly]), true), R = margin(good.map((l) => [l.rx, l.ry]), false); if (!L && !R) return null;
          lm = L || [R[0] - (xR - xL), R[1]]; rm = R || [lm[0] + (xR - xL), lm[1]];
        }
        const cx = w / 2, hl = (y) => { const t = tan((a0 + b0 * y) * RAD); return new Seg(cx - 100, y - 100 * t, cx + 100, y + 100 * t); }, vl = (m) => new Seg(m[0], 0, m[0] + m[1] * h, h);
        const T = hl(yT), B = hl(yB), L = vl(lm), R = vl(rm), q = [cross(T, L), cross(T, R), cross(B, R), cross(B, L)];
        return q.some((p) => !p) || q[1].x - q[0].x < w * 0.3 ? null : q;
      });
    }
    function strokeTilt(g, ink) {
      return scope(() => {
        const w = g.cols, h = g.rows, gx = M(), gy = M(), near = M();
        cv.Sobel(g, gx, cv.CV_32F, 1, 0, 3); cv.Sobel(g, gy, cv.CV_32F, 0, 1, 3); cv.dilate(ink, near, kern(5, 5));
        const A = gx.data32F, Bb = gy.data32F, nm = near.data, B = 8, xx = new Float64Array(B), xy = new Float64Array(B), yy = new Float64Array(B), ct = new Int32Array(B);
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (!nm[i]) continue; const a = A[i], b = Bb[i]; if (a * a < 1600 || abs(a) < 2.5 * abs(b)) continue; const k = clamp(trunc(x * B / w), 0, B - 1); xx[k] += a * a; xy[k] += a * b; yy[k] += b * b; ct[k]++; }
        const xs = [], ts = [], ws = [];
        for (let k = 0; k < B; k++) { if (ct[k] < 300) continue; const an = 0.5 * atan2(2 * xy[k], xx[k] - yy[k]); xs.push((k + 0.5) * w / B); ts.push(-tan(an)); ws.push(ct[k]); }
        if (xs.length < 3 || max(...xs) - min(...xs) < w * 0.4) return null;
        let n = 0, sx = 0, st = 0, sxx = 0, sxt = 0; xs.forEach((x, i) => { n += ws[i]; sx += ws[i] * x; st += ws[i] * ts[i]; sxx += ws[i] * x * x; sxt += ws[i] * x * ts[i]; });
        const d = n * sxx - sx * sx, dd = abs(d) > 1e-9 ? (n * sxt - sx * st) / d : 0, c = (st - dd * sx) / n;
        return abs(c) > 0.2 || abs(dd * w) > 0.15 ? null : [c, dd];
      });
    }
    /** 굴곡 펴기: 글줄·표 가로선의 휨(2차 곡선)을 재서 세로로 조금씩 민다 */
    function flatten(bgr, fill) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 1400 / max(w, h)), g = resize(gray(bgr), w * s, h * s, cv.INTER_AREA), sw = g.cols, sh = g.rows;
        const { joined } = textLines(g, 0.02), c = components(joined), STEP = 8, nc = trunc(sw / STEP) + 1, sums = new Map();
        const keep = new Uint8Array(c.n); for (let i = 1; i < c.n; i++) if (c.w[i] > sw * 0.3 && c.h[i] < sh * 0.05 && c.w[i] / c.h[i] > 10) { keep[i] = 1; sums.set(i, [new Float64Array(nc), new Int32Array(nc)]); }
        for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) { const l = c.lbl[i]; if (keep[l]) { const q = sums.get(l), k = trunc(x / STEP); q[0][k] += y; q[1][k]++; } }
        const fls = [];
        for (const [sy, cy] of sums.values()) {
          const xs = [], ys = []; for (let i = 0; i < nc; i++) if (cy[i] >= 2) { xs.push(i * STEP + STEP / 2); ys.push(sy[i] / cy[i]); }
          if (xs.length < 12) continue;
          const xm = xs.reduce((a, x) => a + x, 0) / xs.length, x0 = min(...xs), x1 = max(...xs), xr = max(1, x1 - x0), t = xs.map((x) => (x - xm) / xr);
          const A = [0, 1, 2].map(() => [0, 0, 0, 0]); t.forEach((v, i) => { const p = [1, v, v * v]; for (let r = 0; r < 3; r++) { A[r][3] += p[r] * ys[i]; for (let q = 0; q < 3; q++) A[r][q] += p[r] * p[q]; } });
          const o = solve(A); if (!o) continue; let re = 0; t.forEach((v, i) => { const f = o[0] + o[1] * v + o[2] * v * v; re += (ys[i] - f) ** 2; }); if (Math.sqrt(re / t.length) > sh * 0.004) continue;
          const c2 = o[2] / (xr * xr), c1 = o[1] / xr - 2 * o[2] * xm / (xr * xr), c0 = o[0] - o[1] * xm / xr + o[2] * xm * xm / (xr * xr);
          fls.push({ x0, x1, y: (x) => c0 + c1 * x + c2 * x * x });
        }
        if (fls.length < 4) return null;
        const cx = sw / 2; fls.sort((a, b) => a.y(cx) - b.y(cx));
        const ys = fls.map((f) => f.y(cx)), dm = M(sh, nc, cv.CV_32F), D = dm.data32F, L = ys.length - 1; let mxD = 0;
        for (let i = 0; i < nc; i++) {
          const x = i * STEP + STEP / 2, ds = fls.map((f, j) => f.y(clamp(x, f.x0, f.x1)) - ys[j]); let j = 0;
          for (let y = 0; y < sh; y++) { let d; if (y <= ys[0]) d = ds[0]; else if (y >= ys[L]) d = ds[L]; else { while (ys[j + 1] < y) j++; const f = (y - ys[j]) / max(1e-6, ys[j + 1] - ys[j]); d = ds[j] * (1 - f) + ds[j + 1] * f; } D[y * nc + i] = d; if (abs(d) > mxD) mxD = abs(d); }
        }
        if (mxD < 1.5 || mxD > sh * 0.04) return null;
        cv.GaussianBlur(dm, dm, new cv.Size(0, 0), 2, sh * 0.01);
        const my = resize(dm, w, h, cv.INTER_LINEAR), mx = M(h, w, cv.CV_32F), fx = mx.data32F, fy = my.data32F;
        for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o++) { fx[o] = x; fy[o] = y + fy[o] / s; }
        const out = M(); cv.remap(bgr, out, mx, my, cv.INTER_CUBIC, cv.BORDER_CONSTANT, fill); return out;
      });
    }

    // ======================= 필터 (Enhancer.kt) =======================
    function enhance(bgr, filter, removeShadow, bold) {
      return scope(() => {
        if (filter === 'ORIGINAL') return clone(bgr);
        const color = filter === 'COLOR';
        let base = removeShadow ? evenLight(bgr, !color) : color ? clone(bgr) : whiteBalance(bgr);
        if (color) { unsharp(base, 1.2, 0.35); } else base = sharpen(base);
        return bold ? boldInk(base, color ? 0.55 : 1, !color) : base;
      });
    }
    function unsharp(m, sigma, amt) { const b = M(); cv.GaussianBlur(m, b, new cv.Size(0, 0), sigma); cv.addWeighted(m, 1 + amt, b, -amt, 0, m); free(b); }
    function splitCh(m) { const v = new cv.MatVector(); cv.split(m, v); const r = []; for (let i = 0; i < v.size(); i++) r.push(reg(v.get(i))); v.delete(); return r; }
    function mergeCh(ch) { const v = new cv.MatVector(); ch.forEach((c) => v.push_back(c)); const o = M(); cv.merge(v, o); v.delete(); return o; }
    function sharpen(base) {
      return scope(() => {
        const lab = M(); cv.cvtColor(base, lab, cv.COLOR_BGR2Lab); free(base);
        const ch = splitCh(lab); free(lab);
        const a = 255 / 225; ch[0].convertTo(ch[0], -1, a, -20 * a); unsharp(ch[0], 1, 0.7);
        for (const i of [1, 2]) ch[i].convertTo(ch[i], -1, 1.25, -32);
        const m = mergeCh(ch), o = M(); ch.forEach((c) => free(c)); cv.cvtColor(m, o, cv.COLOR_Lab2BGR); return o;
      });
    }
    function whiteBalance(bgr) { return scope(() => mergeCh(splitCh(bgr).map((c) => { const p = max(40, percentile(c, 0.97)); c.convertTo(c, -1, 248 / p, 0); return c; }))); }
    function boldInk(bgr, strength, thicken) {
      return scope(() => {
        const lab = M(); cv.cvtColor(bgr, lab, cv.COLOR_BGR2Lab);
        const ch = splitCh(lab); free(lab);
        const L = ch[0], side = max(bgr.cols, bgr.rows), k = clamp(trunc(side / 70), 15, 61), kt = clamp(trunc(side / 90), 9, 41);
        const bg8 = M(), bg = M(); cv.dilate(L, bg8, kern(k, k)); bg8.convertTo(bg, cv.CV_32F); free(bg8); cv.GaussianBlur(bg, bg, new cv.Size(0, 0), k / 3);
        const closed = morph(L, M(), cv.MORPH_CLOSE, kern(kt, kt));
        // bg 자리에 그대로 가중치를 계산해서 큰 메모리를 아낀다
        { const w = bg.data32F, c = closed.data, l = L.data; for (let i = 0; i < w.length; i++) { const v = ((c[i] - l[i]) / max(1, w[i]) - 0.10) / 0.22; w[i] = v < 0 ? 0 : v > 1 ? 1 : v; } }
        free(closed); cv.GaussianBlur(bg, bg, Z(3, 3), 0);
        { const w = bg.data32F, l = L.data; for (let i = 0; i < w.length; i++) w[i] = l[i] * (1 - 0.6 * strength * w[i]); }
        if (thicken && side >= 1400) { const er = M(); cv.erode(bg, er, kern(3, 3, cv.MORPH_ELLIPSE)); cv.addWeighted(bg, 0.45, er, 0.55, 0, bg); free(er); }
        bg.convertTo(L, cv.CV_8U); free(bg);
        const m = mergeCh(ch), o = M(); ch.forEach((c) => free(c)); cv.cvtColor(m, o, cv.COLOR_Lab2BGR); return o;
      });
    }
    /** 조명(그림자·구김 그늘) 고르게 펴기 */
    function evenLight(bgr, whiten) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 800 / max(w, h)), small = resize(bgr, max(1, w * s), max(1, h * s), cv.INTER_AREA), sw = small.cols, sh = small.rows, n = sw * sh, side = max(sw, sh);
        const lab = M(); cv.cvtColor(small, lab, cv.COLOR_BGR2Lab); const ch = splitCh(lab), l = ch[0];
        const k = max(7, round(side * 0.02) | 1), lm = M(); cv.dilate(l, lm, kern(k, k, cv.MORPH_ELLIPSE)); cv.blur(lm, lm, Z(k, k));
        const gp = percentile(l, 0.95), colored = M(sh, sw, cv.CV_8U);
        { const a = ch[1].data, b = ch[2].data, o = colored.data; for (let i = 0; i < n; i++) o[i] = hypot(a[i] - 128, b[i] - 128) > 22 ? 255 : 0; }
        const kc = max(5, round(side * 0.015) | 1); cv.dilate(colored, colored, kern(kc, kc, cv.MORPH_ELLIPSE));
        const mask = M(sh, sw, cv.CV_32F); let cover = 0;
        { const o = mask.data32F, L = l.data, X = lm.data, c = colored.data, lo = max(40, gp * 0.42); for (let i = 0; i < n; i++) { const v = L[i] >= X[i] * 0.78 && !c[i] && L[i] >= lo ? 1 : 0; o[i] = v; cover += v; } }
        cover /= n;
        const sg = side * 0.006, sB = side * 0.06, z = new cv.Size(0, 0), den = M(), denB = M(); cv.GaussianBlur(mask, den, z, sg); cv.GaussianBlur(mask, denB, z, sB);
        const gains = [0, 1, 2].map((c) => {
          const num = M(sh, sw, cv.CV_32F); let sum = 0;
          { const o = num.data32F, d = small.data, m = mask.data32F; for (let i = 0; i < n; i++) { const v = d[i * 3 + c] * m[i]; o[i] = v; sum += v; } }
          const nf = M(), nb = M(); cv.GaussianBlur(num, nf, z, sg); cv.GaussianBlur(num, nb, z, sB);
          const mean = cover > 1e-4 ? sum / n / cover : 255, bg = M(sh, sw, cv.CV_32F);
          { const o = bg.data32F, F = nf.data32F, B = nb.data32F, df = den.data32F, db = denB.data32F; for (let i = 0; i < n; i++) o[i] = df[i] >= 0.03 ? F[i] / df[i] : db[i] >= 0.003 ? B[i] / db[i] : mean; }
          cv.GaussianBlur(bg, bg, z, sg * 0.5);
          let target = 248;
          if (!whiten) { const b8 = M(); bg.convertTo(b8, cv.CV_8U); target = percentile(b8, 0.97, den.data32F.map((v) => (v >= 0.03 ? 1 : 0))); }
          { const o = bg.data32F; for (let i = 0; i < n; i++) o[i] = clamp(target / max(1e-3, o[i]), 0.75, 2.6); }
          return bg;
        });
        const out = M(h, w, cv.CV_8UC3);
        for (let c = 0; c < 3; c++) { const gf = resize(gains[c], w, h, cv.INTER_LINEAR), G = gf.data32F, a = bgr.data, o = u8c(out); for (let i = 0, j = c; i < G.length; i++, j += 3) o[j] = a[j] * G[i]; free(gf); }
        return out;
      });
    }

    // ======================= 가장자리 정리 (Cleaner.kt) =======================
    function cleanEdges(bgr, valid) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 1200 / max(w, h)), sw = max(1, round(w * s)), sh = max(1, round(h * s)), n = sw * sh, side = max(sw, sh);
        const g = gray(resize(bgr, sw, sh, cv.INTER_AREA)), kc = oddAtLeast(side / 40, 15), bgM = morph(g, M(), cv.MORPH_CLOSE, kern(kc, kc));
        const gB = g.data.slice(), bB = bgM.data.slice(), paper = percentile(g, 0.85), dark = new Uint8Array(n);
        for (let i = 0; i < n; i++) { const a = gB[i], b = bB[i]; if ((a < b * 0.8 && b - a > 16) || a < paper * 0.62) dark[i] = 255; }
        const dd = M(); cv.dilate(u8Mat(dark, sh, sw), dd, kern(3, 3));
        const { n: nc, lbl, x: bx, y: by, w: bw, h: bh } = components(dd), voidB = new Uint8Array(n);
        if (valid && valid.cols === w && valid.rows === h) { const v = resize(valid, sw, sh, cv.INTER_NEAREST); cv.bitwise_not(v, v); cv.dilate(v, v, kern(7, 7)); voidB.set(v.data); }
        const bandX = sw * 0.09, bandY = sh * 0.09, stX = max(2, sw * 0.012), stY = max(2, sh * 0.012);
        const inBand = (x, y) => x < bandX || x >= sw - bandX || y < bandY || y >= sh - bandY;
        const atEdge = (x, y, i) => x < stX || x >= sw - stX || y < stY || y >= sh - stY || voidB[i] !== 0;
        const cnt = new Int32Array(nc), bc = new Int32Array(nc), touch = new Uint8Array(nc);
        for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) { const l = lbl[i]; if (l > 0) { cnt[l]++; if (inBand(x, y)) bc[l]++; if (atEdge(x, y, i)) touch[l] = 1; } }
        const aloneIn = (c, N, X, Y, W, H, C, pad, minC) => { const l = X[c] - pad, t = Y[c] - pad, r = X[c] + W[c] + pad, b = Y[c] + H[c] + pad; for (let o = 1; o < N; o++) { if (o === c || C[o] < minC) continue; if (X[o] < r && X[o] + W[o] > l && Y[o] < b && Y[o] + H[o] > t) return false; } return true; };
        const junk = new Uint8Array(nc), minS = min(sw, sh);
        for (let c = 1; c < nc; c++) {
          if (!cnt[c] || bc[c] < cnt[c] * 0.85) continue;
          const W = bw[c], H = bh[c], lg = max(W, H), sm = min(W, H), line = sm <= minS * 0.025 && lg >= (W >= H ? sw : sh) * 0.22, di = hypot(W, H);
          const scratch = di >= side * 0.03 && cnt[c] / di <= max(4, side * 0.005) && aloneIn(c, nc, bx, by, bw, bh, cnt, trunc(side * 0.03), 12);
          junk[c] = touch[c] || line || scratch ? 1 : 0;
        }
        const keep = M(sh, sw, cv.CV_8U); { const d = keep.data; for (let k = 0; k < n; k++) d[k] = lbl[k] > 0 && !junk[lbl[k]] ? 255 : 0; }
        cv.dilate(keep, keep, kern(7, 7, cv.MORPH_ELLIPSE)); const keepB = keep.data.slice();
        // 글자 줄 지키기
        const rowI = new Int32Array(sh), colI = new Int32Array(sw);
        for (let y = 0, q = 0; y < sh; y++) for (let x = 0; x < sw; x++, q++) if (dark[q] && x >= bandX && x < sw - bandX && y >= bandY && y < sh - bandY) { rowI[y]++; colI[x]++; }
        const sm = (a, r) => a.map((_, k) => { let m = 0; for (let d = -r; d <= r; d++) { const j = k + d; if (j >= 0 && j < a.length && a[j] > m) m = a[j]; } return m; });
        const rS = sm(rowI, max(2, trunc(sh * 0.006))), cS = sm(colI, max(2, trunc(sw * 0.006))), prot = new Uint8Array(nc);
        for (let c = 1; c < nc; c++) {
          if (cnt[c] < 6 || bh[c] > sh * 0.05 || bw[c] > sw * 0.25) continue;
          const W = bw[c], H = bh[c]; if (H < sh * 0.006 || W < 2 || W / H > 5 || H / W > 5) continue;
          if (bx[c] <= 1 || by[c] <= 1 || bx[c] + W >= sw - 1 || by[c] + H >= sh - 1 || cnt[c] < W * H * 0.08) continue;
          let hit = 0, tot = 0;
          if (bx[c] < bandX || bx[c] + W > sw - bandX) for (let y = by[c]; y < by[c] + H; y++) { tot++; if (rS[y] > sw * 0.02) hit++; } else for (let x = bx[c]; x < bx[c] + W; x++) { tot++; if (cS[x] > sh * 0.02) hit++; }
          if (tot > 0 && hit >= tot * 0.6) { prot[c] = 1; junk[c] = 0; }
        }
        for (let k = 0; k < n; k++) if (prot[lbl[k]]) keepB[k] = 255;
        // 종이 끝 선 → 선 바깥은 종이 밖
        const faintB = new Uint8Array(n); for (let k = 0; k < n; k++) if (bB[k] - gB[k] > 9) faintB[k] = 255;
        const faint = u8Mat(faintB, sh, sw), outside = new Uint8Array(n);
        for (let sd = 0; sd < 4; sd++) {
          const ver = sd === 1 || sd === 3, rx = sd === 1 ? trunc(sw - bandX) : 0, ry = sd === 2 ? trunc(sh - bandY) : 0, rw = ver ? trunc(bandX) : sw, rh = ver ? sh : trunc(bandY);
          if (rw < 4 || rh < 4) continue;
          const roi = clone(reg(faint.roi(new cv.Rect(rx, ry, rw, rh)))), len = (ver ? sh : sw) * 0.35; let bL = 0, la = 0, lb = 0;
          for (const v of hough(roi, 1, PI / 360, max(20, trunc(len * 0.5)), len, max(6, len * 0.08))) {
            const x1 = v[0] + rx, y1 = v[1] + ry, dx = v[2] - v[0], dy = v[3] - v[1], l = hypot(dx, dy); if (l <= bL) continue;
            if (ver) { if (abs(dx) > abs(dy) * 0.11) continue; bL = l; lb = dx / dy; la = x1 - lb * y1; } else { if (abs(dy) > abs(dx) * 0.11) continue; bL = l; lb = dy / dx; la = y1 - lb * x1; }
          }
          if (!bL) continue;
          const isOut = (x, y, m) => (sd === 0 ? y < la + lb * x - m : sd === 2 ? y > la + lb * x + m : sd === 1 ? x > la + lb * y + m : x < la + lb * y - m);
          const oc = new Int32Array(nc); let area = 0;
          for (let y = 0, k = 0; y < sh; y++) for (let x = 0; x < sw; x++, k++) if (isOut(x, y, 3)) { area++; if (lbl[k] > 0) oc[lbl[k]]++; }
          if (!area) continue;
          let has = false; for (let c = 1; c < nc; c++) if (!junk[c] && cnt[c] >= 12 && oc[c] >= cnt[c] * 0.6) { has = true; break; }
          if (has) continue;
          for (let y = 0, k = 0; y < sh; y++) for (let x = 0; x < sw; x++, k++) if (isOut(x, y, -2)) outside[k] = 1;
        }
        // 종이 밖 회색
        const off = new Uint8Array(n); for (let k = 0; k < n; k++) if (bB[k] < paper * 0.86) off[k] = 255;
        const O = components(u8Mat(off, sh, sw)), oT = new Uint8Array(O.n), oI = new Int32Array(O.n), oC = new Int32Array(O.n), oS = new Float64Array(O.n), oX = new Int32Array(O.n), oY = new Int32Array(O.n);
        for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) { const l = O.lbl[i]; if (l > 0) { oC[l]++; oS[l] += bB[i]; if (inBand(x, y)) oI[l]++; if (atEdge(x, y, i)) oT[l] = 1; if (y < stY || y >= sh - stY) oX[l]++; if (x < stX || x >= sw - stX) oY[l]++; } }
        const offP = new Uint8Array(n), ok = new Uint8Array(O.n);
        for (let c = 1; c < O.n; c++) if (oT[c] && oC[c]) { const big = oS[c] / oC[c] < paper * 0.55 && oI[c] >= oC[c] * 0.4 && max(oX[c] / stY / sw, oY[c] / stX / sh) >= 0.15; ok[c] = oI[c] >= oC[c] * 0.8 || big ? 1 : 0; }
        for (let k = 0; k < n; k++) if (ok[O.lbl[k]]) offP[k] = 1;
        {
          const gm = new Uint8Array(n); for (let k = 0; k < n; k++) if (gB[k] < paper * 0.92) gm[k] = 255;
          const G = components(u8Mat(gm, sh, sw)), T = new Uint8Array(G.n), I = new Int32Array(G.n), C = new Int32Array(G.n), Su = new Float64Array(G.n), sol = new Uint8Array(G.n);
          for (let y = 0, q = 0; y < sh; y++) for (let x = 0; x < sw; x++, q++) { const l = G.lbl[q]; if (l > 0) { C[l]++; Su[l] += gB[q]; if (inBand(x, y)) I[l]++; if (atEdge(x, y, q)) T[l] = 1; } }
          for (let c = 1; c < G.n; c++) {
            if (C[c] < 20 || I[c] < C[c] * 0.9) continue; const W = G.w[c], H = G.h[c], mean = Su[c] / C[c], m = max(W, H);
            if (m < side * 0.25 && C[c] / (W * H) >= 0.3 && mean > paper * 0.5 && T[c]) sol[c] = 1;
            else if (m < side * 0.08 && mean > paper * 0.6 && aloneIn(c, G.n, G.x, G.y, G.w, G.h, C, trunc(side * 0.025), 8)) sol[c] = 1;
          }
          for (let k = 0; k < n; k++) if (sol[G.lbl[k]]) offP[k] = 1;
        }
        // 가장자리 가까이 길게 뻗은 곧은 선
        const lineB = new Uint8Array(n), eX = sw * 0.05, eY = sh * 0.05;
        for (const ver of [true, false]) {
          const L = max(15, (ver ? sh : sw) * 0.12), lm = morph(faint, M(), cv.MORPH_OPEN, ver ? kern(1, L) : kern(L, 1)), pm = morph(faint, M(), cv.MORPH_OPEN, ver ? kern(L * 0.5, 1) : kern(1, L * 0.5));
          cv.dilate(pm, pm, kern(5, 5)); const c = components(lm), pB = pm.data.slice(), lB = lm.data.slice(), cr = new Int32Array(c.n), near = new Uint8Array(c.n);
          for (let i = 1; i < c.n; i++) near[i] = (ver ? c.x[i] + c.w[i] < eX || c.x[i] > sw - eX : c.y[i] + c.h[i] < eY || c.y[i] > sh - eY) ? 1 : 0;
          for (let k = 0; k < n; k++) { const l = c.lbl[k]; if (l > 0) { if (pB[k]) cr[l]++; if (voidB[k]) near[l] = 1; } }
          for (let k = 0; k < n; k++) {
            const l = c.lbl[k]; if (l <= 0 || !near[l] || cr[l] > 40) continue; const x = k % sw, y = trunc(k / sw);
            const a1 = ver ? (x >= 4 ? k - 4 : -1) : y >= 4 ? k - 4 * sw : -1, a2 = ver ? (x < sw - 4 ? k + 4 : -1) : y < sh - 4 ? k + 4 * sw : -1;
            if (!(a1 >= 0 && dark[a1] && !lB[a1] && a2 >= 0 && dark[a2] && !lB[a2])) lineB[k] = 1;
          }
        }
        // 칠할 곳
        const paintB = new Uint8Array(n), forceB = new Uint8Array(n), protB = new Uint8Array(n); let any = 0;
        for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) {
          if (!keepB[i] || (outside[i] && !dark[i])) if ((lbl[i] > 0 && junk[lbl[i]]) || outside[i] || (inBand(x, y) && gB[i] < paper * 0.93)) { paintB[i] = 255; any++; }
          if (lineB[i] || (offP[i] && (!keepB[i] || !dark[i]))) { any++; if (!prot[lbl[i]]) forceB[i] = 255; }
          if (prot[lbl[i]]) protB[i] = 255;
        }
        const out = clone(bgr); if (!any) return out;
        const paint = u8Mat(paintB, sh, sw); cv.dilate(paint, paint, kern(5, 5, cv.MORPH_ELLIPSE));
        const force = u8Mat(forceB, sh, sw); cv.dilate(force, force, kern(3, 3, cv.MORPH_ELLIPSE));
        const pm = u8Mat(protB, sh, sw); cv.dilate(pm, pm, kern(7, 7, cv.MORPH_ELLIPSE));
        { const a = paint.data, k = keep.data, f = force.data, p = pm.data; for (let i = 0; i < n; i++) a[i] = ((a[i] && !k[i]) || f[i]) && !p[i] ? 255 : 0; }
        const full = resize(paint, w, h, cv.INTER_NEAREST), pc = paperColor(bgr), F = full.data, o = out.data;
        for (let i = 0, j = 0; i < F.length; i++, j += 3) if (F[i]) { o[j] = pc[0]; o[j + 1] = pc[1]; o[j + 2] = pc[2]; }
        return out;
      });
    }

    // ======================= 한 장 만들기 (ScanPipeline.kt) =======================
    function paperColor(bgr) {
      const d = bgr.data, H = [new Int32Array(256), new Int32Array(256), new Int32Array(256)], n = d.length / 3;
      for (let i = 0; i < d.length; i += 3) { H[0][d[i]]++; H[1][d[i + 1]]++; H[2][d[i + 2]]++; }
      return [...H.map((x) => histPct(x, n, 0.85)), 255];
    }
    function cutSides(q, w, h) {
      const tx = w * 0.015, ty = h * 0.015, [a, b, c, d] = q;
      const r = { left: a.x < tx && d.x < tx, top: a.y < ty && b.y < ty, right: b.x > w - 1 - tx && c.x > w - 1 - tx, bottom: d.y > h - 1 - ty && c.y > h - 1 - ty };
      r.any = r.left || r.top || r.right || r.bottom; return r;
    }
    function contentBox(bgr) {
      return scope(() => {
        const w = bgr.cols, h = bgr.rows, s = min(1, 1000 / max(w, h)), g = resize(gray(bgr), w * s, h * s, cv.INTER_AREA), ink = M();
        cv.adaptiveThreshold(g, ink, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 31, 18); morph(ink, ink, cv.MORPH_OPEN, kern(2, 2));
        const W = ink.cols, H = ink.rows, d = ink.data, cv_ = new Float64Array(W), rv = new Float64Array(H); let t = 0;
        for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (d[i]) { cv_[x]++; rv[y]++; t++; }
        if (!t) return null;
        const bnd = (a) => { let acc = 0, lo = 0, hi = a.length - 1; for (let i = 0; i < a.length; i++) { acc += a[i]; if (acc >= t * 0.003) { lo = i; break; } } acc = 0; for (let i = a.length - 1; i >= 0; i--) { acc += a[i]; if (acc >= t * 0.003) { hi = i; break; } } return [lo, hi]; };
        const [x0, x1] = bnd(cv_), [y0, y1] = bnd(rv);
        return new Int32Array([round(x0 / s), round(y0 / s), min(w, round((x1 + 1) / s)), min(h, round((y1 + 1) / s))]);
      });
    }
    function balance(bgr, cut, fill) {
      const w = bgr.cols, h = bgr.rows, box = contentBox(bgr); if (!box) return null;
      const l = box[0], t = box[1], r = w - box[2], b = h - box[3];
      const tg = (own, oth, oc, otc, mf, dim, cap) => (!oc ? own : !otc ? max(own, min(oth, round(dim * cap))) : max(own, round(dim * mf)));
      const p = [tg(t, b, cut.top, cut.bottom, 0.04, h, 0.06) - t, tg(b, t, cut.bottom, cut.top, 0.04, h, 0.06) - b, tg(l, r, cut.left, cut.right, 0.05, w, 0.12) - l, tg(r, l, cut.right, cut.left, 0.05, w, 0.12) - r];
      if (!p.some((v) => v)) return null;
      const o = M(); cv.copyMakeBorder(bgr, o, p[0], p[1], p[2], p[3], cv.BORDER_CONSTANT, fill); return { mat: o, pad: p };
    }
    function skew(bgr) {
      return scope(() => {
        const sc = min(1, 1000 / max(bgr.cols, bgr.rows)), g = resize(gray(bgr), bgr.cols * sc, bgr.rows * sc, cv.INTER_AREA); cv.GaussianBlur(g, g, Z(3, 3), 0);
        const e = M(); cv.Canny(g, e, 50, 150); let sum = 0, wt = 0, n = 0;
        for (const v of hough(e, 1, PI / 720, 60, min(g.cols, g.rows) * 0.2, 6)) { const l = new Seg(...v), a = abs(l.angle), dev = a < 30 ? a : abs(a - 90) < 30 ? abs(a - 90) : null; if (dev === null) continue; sum += dev * l.len; wt += l.len; n++; }
        return n >= 2 ? sum / wt : null;
      });
    }
    const WHITE_LUT = Uint8Array.from({ length: 256 }, (_, v) => clamp(round(v < 160 ? v * 0.92 : v < 196 ? 147.2 + (v - 160) * 48.8 / 36 : v < 224 ? 196 + (v - 196) * 59 / 28 : 255), 0, 255));
    function whitenPaper(bgr) { const d = bgr.data; for (let i = 0; i < d.length; i++) d[i] = WHITE_LUT[d[i]]; }
    function placeOnA4(bgr) {
      return scope(() => {
        const g = gray(bgr), ink = M(); cv.threshold(g, ink, 170, 255, cv.THRESH_BINARY_INV); morph(ink, ink, cv.MORPH_OPEN, kern(2, 2));
        const w = bgr.cols, h = bgr.rows, d = ink.data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (d[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
        if (x1 < 0) return null; const cw = x1 + 1 - x0, ch = y1 + 1 - y0; if (cw < 50 || ch < 50) return null;
        const po = h >= w, ratio = po ? h / w : w / h; if (ratio < 1.15 || ratio > 1.75) return null;
        const ss = max(po ? cw : ch, (po ? ch : cw) / 1.4142) / 0.86, ow = po ? ss : ss * 1.4142, oh = po ? ss * 1.4142 : ss;
        const left = floor((ow - cw) / 2), top = floor(min(min(ow, oh) * 0.07, (oh - ch) / 2)), W = round(ow), H = round(oh), out = M(H, W, cv.CV_8UC3, S(255, 255, 255));
        // 글씨 상자(+4칸)만 그대로 옮겨 담는다: 상자 밖은 순백
        const a = bgr.data, o = out.data, pad = 4, sx0 = max(0, x0 - pad, x0 - left), sx1 = min(w, x1 + 1 + pad, x0 - left + W);
        for (let y = max(0, y0 - pad); y < min(h, y1 + 1 + pad); y++) { const ty = y - y0 + top; if (ty < 0 || ty >= H) continue; o.set(a.subarray((y * w + sx0) * 3, (y * w + sx1) * 3), (ty * W + sx0 - x0 + left) * 3); }
        return out;
      });
    }
    function fineRotate(m, ang) {
      return scope(() => { const r = reg(cv.getRotationMatrix2D(new cv.Point(m.cols / 2, m.rows / 2), -ang, 1)), o = M(); cv.warpAffine(m, o, r, new cv.Size(m.cols, m.rows), cv.INTER_CUBIC, cv.BORDER_CONSTANT, paperColor(m)); return o; });
    }
    function rotate90(m, rot) { const r = ((rot % 4) + 4) % 4; if (!r) return m; const o = M(); cv.rotate(m, o, [0, cv.ROTATE_90_CLOCKWISE, cv.ROTATE_180, cv.ROTATE_90_COUNTERCLOCKWISE][r]); free(m); return o; }

    /** src(BGR), quad(네 점, 픽셀), edges(굽은 변|null), o = { filter, shadow, rotation, straighten, bold, clean, angle } */
    function process(src, quad, edges, o) {
      return scope(() => {
        const cut = cutSides(quad, src.cols, src.rows); let page = warp(src, quad, edges), valid = null; const fill = paperColor(page);
        if (o.straighten) { const r = straighten(page, fill); free(page); page = r.mat; valid = r.valid; }
        if (cut.any) {
          const b = balance(page, cut, fill);
          if (b) { const v0 = valid || M(page.rows, page.cols, cv.CV_8U, S(255)), v1 = M(), p = b.pad; cv.copyMakeBorder(v0, v1, p[0], p[1], p[2], p[3], cv.BORDER_CONSTANT, S(0)); free(v0, page); valid = v1; page = b.mat; }
        }
        const perfect = o.filter === 'PERFECT'; let out = enhance(page, perfect ? 'SHARP' : o.filter, o.shadow, o.bold); free(page);
        if (o.clean && o.filter !== 'ORIGINAL') { const c = cleanEdges(out, valid); free(out); out = c; }
        free(valid);
        if (perfect) {
          const f = flatten(out, S(255, 255, 255));
          if (f) { const s0 = skew(out), s1 = skew(f); if (s0 === null || s1 === null || s1 <= s0 + 0.05) { free(out); out = f; } else free(f); }
          whitenPaper(out); const a = placeOnA4(out); if (a) { free(out); out = a; }
        }
        if (abs(o.angle || 0) > 0.05) { const r = fineRotate(out, o.angle); free(out); out = r; }
        return rotate90(out, o.rotation || 0);
      });
    }

    /** 모자이크 펜: 칠한 칸 전체를 큰 칸으로 뭉개서 그림에 굽는다 (원래 글자가 남지 않음) */
    function mosaic(bgr, lines) {
      scope(() => {
        if (!lines || !lines.length) return;
        const w = bgr.cols, h = bgr.rows, m = M(h, w, cv.CV_8U, S(0));
        for (const l of lines) {
          const th = max(2, round(l.w * w)), p = []; for (let i = 0; i + 1 < l.p.length; i += 2) p.push(new cv.Point(round(l.p[i] * w), round(l.p[i + 1] * h)));
          if (p.length === 1) cv.circle(m, p[0], max(1, th >> 1), S(255), -1); else for (let k = 1; k < p.length; k++) cv.line(m, p[k - 1], p[k], S(255), th);
        }
        const cell = max(10, round(w * 0.025)), d = m.data, o = bgr.data;
        for (let cy = 0; cy < h; cy += cell) for (let cx = 0; cx < w; cx += cell) {
          const x1 = min(w, cx + cell), y1 = min(h, cy + cell); let hit = false;
          for (let y = cy; y < y1 && !hit; y++) for (let x = cx; x < x1; x++) if (d[y * w + x]) { hit = true; break; }
          if (!hit) continue; let a = 0, b = 0, c = 0; const n = (x1 - cx) * (y1 - cy);
          for (let y = cy; y < y1; y++) for (let x = cx; x < x1; x++) { const k = (y * w + x) * 3; a += o[k]; b += o[k + 1]; c += o[k + 2]; }
          a = round(a / n); b = round(b / n); c = round(c / n);
          for (let y = cy; y < y1; y++) for (let x = cx; x < x1; x++) { const k = (y * w + x) * 3; o[k] = a; o[k + 1] = b; o[k + 2] = c; }
        }
      });
    }

    // ======================= 동영상에서 페이지 고르기 (VideoPages.kt) =======================
    class VideoPages {
      constructor(minStable = 500) { this.ms = minStable; this.s = []; this.mo = []; }
      add(t, rgba) {
        scope(() => {
          const g = M(); cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY); const k = 480 / max(g.cols, g.rows), mid = resize(g, g.cols * k, g.rows * k, cv.INTER_AREA), lap = M(), me = M(), sd = M();
          cv.Laplacian(mid, lap, cv.CV_64F); cv.meanStdDev(lap, me, sd); const sharp = sd.data64F[0] ** 2;
          const ti = resize(mid, 96, max(8, round(96 * mid.rows / mid.cols)), cv.INTER_AREA); cv.GaussianBlur(ti, ti, Z(3, 3), 0);
          const tiny = ti.data.slice(), pv = this.s[this.s.length - 1]; this.mo.push(pv ? VideoPages.diff(pv.tiny, tiny) : 0); this.s.push({ t, tiny, sharp });
        });
      }
      static diff(a, b) { if (a.length !== b.length) return 255; let s = 0; for (let i = 0; i < a.length; i++) s += abs(a[i] - b[i]); return s / a.length; }
      static same(a, b) { if (a.length !== b.length) return false; let c = 0; for (let i = 0; i < a.length; i++) if (abs(a[i] - b[i]) > 22) c++; return c / a.length < 0.06; }
      finish() {
        const s = this.s, n = s.length; if (n < 2) return [];
        const m = this.mo.slice(1).sort((a, b) => a - b), thr = clamp(m[clamp(trunc(m.length * 0.25), 0, m.length - 1)] * 2.5 + 1, 1.5, 9);
        const st = s.map((_, i) => i > 0 && this.mo[i] <= thr); st[0] = st[1]; const picks = [];
        for (let i = 0; i < n;) {
          if (!st[i]) { i++; continue; } let j = i; while (j + 1 < n && st[j + 1]) j++;
          if (s[j].t - s[i].t >= this.ms) {
            const c = j - i + 1, a = i + trunc(c * 0.1), b = max(a, j - trunc(c * 0.1)); let q = a; for (let k = a; k <= b; k++) if (s[k].sharp > s[q].sharp) q = k;
            picks.push({ t: s[q].t, sharp: s[q].sharp, tiny: s[q].tiny });
          }
          i = j + 1;
        }
        return picks;
      }
      /** 멈춘 곳마다 나온 장면을 순서대로 넣으면 앞 장과 견준다: 'new'(다른 종이) | 'better'(같은 종이, 더 또렷함) | 'same' */
      static judge(last, p) {
        if (!last) return 'new';
        const r = last.page && p.page ? pageDiffers(last.page, p.page) : null, same = r === null ? VideoPages.same(last.tiny, p.tiny) : !r;
        return !same ? 'new' : p.sharp > last.sharp ? 'better' : 'same';
      }
    }

    // ======================= 같은 종이인지 글자까지 견주기 (PageCompare.kt) =======================
    const PAGE = 960;
    /** 긴 변 960 으로 맞춘 그림. 800 보다 작으면 글자를 못 견주므로 null */
    function pageOf(bgr) { const L = max(bgr.cols, bgr.rows); if (L < 800) return null; return scope(() => { const k = PAGE / L; return L <= PAGE ? clone(bgr) : resize(bgr, round(bgr.cols * k), round(bgr.rows * k), cv.INTER_AREA); }); }
    /** 두 장면을 겹쳐 놓고 글자를 견준 값. density = 다른 자국이 가장 몰린 곳의 비율, null = 글자가 너무 적어 못 견줌, inliers 만 있으면 겹쳐지지 않음 */
    function comparePages(A, B) {
      return scope(() => {
        // 색 있는 글씨도 진하게 보이도록 세 색 가운데 가장 어두운 값
        const dark = (m) => { const o = M(m.rows, m.cols, cv.CV_8U), s = m.data, d = o.data; for (let i = 0, j = 0; i < d.length; i++, j += 3) { const x = s[j] < s[j + 1] ? s[j] : s[j + 1]; d[i] = x < s[j + 2] ? x : s[j + 2]; } return o; };
        const a = dark(A), b = dark(B), W = a.cols, H = a.rows, L = max(W, H), mine = [], own = (x) => { mine.push(x); return x; };
        let Hm;
        try {
          const orb = own(new cv.ORB(2000)), none = M(), ka = own(new cv.KeyPointVector()), kb = own(new cv.KeyPointVector()), da = M(), db = M();
          orb.detectAndCompute(a, none, ka, da); orb.detectAndCompute(b, none, kb, db); if (ka.size() < 30 || kb.size() < 30) return { density: null };
          const bf = own(new cv.BFMatcher(cv.NORM_HAMMING, true)), dm = own(new cv.DMatchVector()); bf.match(db, da, dm); const n = dm.size(); if (n < 30) return { inliers: 0 };
          const src = [], dst = []; for (let i = 0; i < n; i++) { const d = dm.get(i); src.push(kb.get(d.queryIdx).pt); dst.push(ka.get(d.trainIdx).pt); }
          const inl = M(); Hm = reg(cv.findHomography(ptsF(src), ptsF(dst), cv.RANSAC, 3, inl)); const ni = inl.rows ? cv.countNonZero(inl) : 0;
          if (Hm.rows !== 3 || ni < 40 || ni < n * 0.15) return { inliers: ni };
        } finally { mine.forEach((x) => x.delete()); }
        // 반으로 줄여 한 번 더 꼭 맞춘다
        try {
          const half = (m) => { const o = M(), f = resize(m, W * 0.5, H * 0.5, cv.INTER_AREA); f.convertTo(o, cv.CV_32F); return o; }, hb = (() => { const o = M(), f = resize(b, b.cols * 0.5, b.rows * 0.5, cv.INTER_AREA); f.convertTo(o, cv.CV_32F); return o; })();
          const h = Hm.data64F, w = M(), v = m64(3, 3, [h[0], h[1], h[2] / 2, h[3], h[4], h[5] / 2, h[6] * 2, h[7] * 2, h[8]]); cv.invert(v, w, cv.DECOMP_LU); const w32 = M(); w.convertTo(w32, cv.CV_32F, 1 / w.data64F[8]);
          cv.findTransformECC(half(a), hb, w32, cv.MOTION_HOMOGRAPHY, new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_COUNT, 60, 1e-5), M(), 3);
          const x = M(), y = M(); w32.convertTo(x, cv.CV_64F); cv.invert(x, y, cv.DECOMP_LU); const g = y.data64F; Hm = m64(3, 3, [g[0], g[1], g[2] * 2, g[3], g[4], g[5] * 2, g[6] / 2, g[7] / 2, g[8]]);
        } catch (e) { /* 더 못 맞추면 처음 맞춘 대로 */ }
        const size = new cv.Size(W, H), lay = (m, f) => { const o = M(); cv.warpPerspective(m, o, Hm, size, f, cv.BORDER_CONSTANT, S()); return o; };
        const valid = lay(M(b.rows, b.cols, cv.CV_8U, S(255)), cv.INTER_LINEAR); cv.erode(valid, valid, kern(21, 21));
        // 빛과 그림자를 고르게
        const flat = (g) => { const bg = resize(morph(g, M(), cv.MORPH_DILATE, kern(7, 7)), W / 4, H / 4, cv.INTER_AREA), o = M(); cv.GaussianBlur(bg, bg, Z(0, 0), L / 240); cv.divide(g, resize(bg, W, H, cv.INTER_LINEAR), o, 220); return o; };
        let fa = flat(a), fb = flat(lay(b, cv.INTER_LINEAR));
        // 한쪽만 흐리면 또렷한 쪽을 그만큼 흐리게
        const crisp = (x) => { const l = M(), me = M(), sd = M(); cv.Laplacian(x, l, cv.CV_32F); cv.meanStdDev(l, me, sd, valid); return sd.data64F[0] ** 2; }, blur = (x, s) => { const o = M(); cv.GaussianBlur(x, o, Z(0, 0), s); return o; };
        const va = crisp(fa), vb = crisp(fb);
        if (max(va, vb) > 1.3 * min(va, vb)) { const x = va > vb ? fa : fb; let y = x; for (const s of [0.5, 0.7, 0.9, 1.2, 1.5, 1.9, 2.4, 3]) { y = blur(x, s); if (crisp(y) <= min(va, vb)) break; } if (va > vb) fa = y; else fb = y; }
        fa = blur(fa, 1); fb = blur(fb, 1);
        const d = M(), t = M(); cv.absdiff(fa, fb, d); cv.threshold(d, t, 60, 255, cv.THRESH_BINARY); cv.bitwise_and(t, valid, t);
        // 지나가는 손은 뺀다
        const skin = (m) => { const h = M(), o = M(); cv.cvtColor(m, h, cv.COLOR_BGR2HSV); cv.inRange(h, M(h.rows, h.cols, h.type(), S(0, 40, 80, 0)), M(h.rows, h.cols, h.type(), S(25, 170, 255, 255)), o); cv.dilate(o, o, kern(9, 9)); cv.bitwise_not(o, o); cv.bitwise_and(t, o, t); };
        skin(A); skin(lay(B, cv.INTER_LINEAR));
        const f = M(), box = M(); t.convertTo(f, cv.CV_32F, 1 / 255); cv.boxFilter(f, box, cv.CV_32F, Z(max(3, L * 0.05), max(3, L * 0.02))); let top = 0; const bd = box.data32F, vd = valid.data; for (let i = 0; i < bd.length; i++) if (vd[i] && bd[i] > top) top = bd[i];
        return { inliers: 1, density: top };
      });
    }
    /** true = 다른 종이, false = 같은 종이, null = 모름 */
    function pageDiffers(a, b) { const r = comparePages(a, b); return r.density === null ? null : r.density === undefined ? true : r.density >= 0.015; }

    // ---------- 그림 넣고 빼기 ----------
    function fromRgba(data, w, h, maxSide) {
      return scope(() => { const r = M(h, w, cv.CV_8UC4); r.data.set(data); const b = M(); cv.cvtColor(r, b, cv.COLOR_RGBA2BGR); free(r); return limit(b, maxSide || 1e9); });
    }
    function limit(m, maxSide) { const k = max(m.cols, m.rows); if (k <= maxSide) return m; const s = maxSide / k; return resize(m, m.cols * s, m.rows * s, cv.INTER_AREA); }
    function toRgba(bgr) { return scope(() => { const r = M(); cv.cvtColor(bgr, r, cv.COLOR_BGR2RGBA); return { w: r.cols, h: r.rows, data: new Uint8ClampedArray(r.data).buffer }; }); }

    return { detect, process, skew, mosaic, VideoPages, pageOf, comparePages, pageDiffers, fromRgba, toRgba, limit, resize, scaleQ, normQ, fromNormQ, fullQuad, scope, free };
  }

  if (typeof module === 'object' && module.exports) module.exports = createEngine; else root.createEngine = createEngine;
})(typeof self !== 'undefined' ? self : this);
