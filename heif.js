/* 고효율 사진(HEIC)을 이 폰 안에서 푸는 작업자. 사진 한 장만 풀고 끝낸다(메모리를 바로 돌려주려고). */
'use strict';
importScripts('vendor/heif/libheif-bundle.js');
onmessage = async (e) => {
  try {
    const { buf, maxSide } = e.data, lib = libheif(), pics = new lib.HeifDecoder().decode(buf);
    if (!pics.length) throw new Error('none');
    const p = pics.find((x) => x.is_primary && x.is_primary()) || pics[0], w = p.get_width(), h = p.get_height(), src = new Uint8ClampedArray(w * h * 4);
    await new Promise((ok, no) => p.display({ data: src, width: w, height: h }, (r) => (r ? ok() : no(new Error('decode')))));
    // 큰 사진은 여기서 평균 내어 줄인다 (아이폰 캔버스는 큰 그림을 못 받는다)
    const k = Math.min(1, maxSide / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    if (k === 1) { postMessage({ w, h, data: src.buffer }, [src.buffer]); return; }
    const out = new Uint8ClampedArray(W * H * 4), row = new Float32Array(W * 4), xs = new Int32Array(w), fx = new Float32Array(w), sx = W / w, sy = H / h;
    for (let x = 0; x < w; x++) { xs[x] = Math.min(W - 1, Math.floor(x * sx)); const over = (x + 1) * sx - (xs[x] + 1); fx[x] = xs[x] < W - 1 && over > 0 ? over / sx : 0; }
    let Y = 0; const next = new Float32Array(W * 4);
    const flush = () => { const o = Y * W * 4, a = sx * sy; for (let i = 0; i < W * 4; i += 4) { out[o + i] = row[i] * a; out[o + i + 1] = row[i + 1] * a; out[o + i + 2] = row[i + 2] * a; out[o + i + 3] = 255; } row.set(next); next.fill(0); Y++; };
    for (let y = 0; y < h; y++) {
      const over = (y + 1) * sy - (Y + 1), g = Y < H - 1 && over > 0 ? over / sy : 0, a = 1 - g; let s = y * w * 4;
      for (let x = 0; x < w; x++, s += 4) {
        const d = xs[x] * 4, f = fx[x], r = src[s], G = src[s + 1], b = src[s + 2], m = (1 - f) * a; row[d] += r * m; row[d + 1] += G * m; row[d + 2] += b * m;
        if (f) { const n = f * a; row[d + 4] += r * n; row[d + 5] += G * n; row[d + 6] += b * n; }
        if (g) { const n = (1 - f) * g; next[d] += r * n; next[d + 1] += G * n; next[d + 2] += b * n; if (f) { const q = f * g; next[d + 4] += r * q; next[d + 5] += G * q; next[d + 6] += b * q; } }
      }
      if (over >= -1e-6 && Y < H - 1) flush();
    }
    flush(); postMessage({ w: W, h: H, data: out.buffer }, [out.buffer]);
  } catch (err) { postMessage({ err: String((err && err.message) || err) }); }
};
