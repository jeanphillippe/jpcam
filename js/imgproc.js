/* JPCam · procesamiento de imagen: perspectiva, enderezado, contraste, binarizado */
(function () {
  'use strict';

  // Resuelve la homografía que lleva el rectángulo destino (0,0)-(w,h) al cuadrilátero origen
  function homography(src, w, h) {
    const dst = [[0, 0], [w, 0], [w, h], [0, h]];
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = dst[i], [u, v] = src[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    // eliminación gaussiana
    for (let i = 0; i < 8; i++) {
      let p = i;
      for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      for (let r = i + 1; r < 8; r++) {
        const f = A[r][i] / A[i][i];
        for (let c = i; c < 8; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    const x = new Array(8);
    for (let i = 7; i >= 0; i--) {
      let s = b[i];
      for (let c = i + 1; c < 8; c++) s -= A[i][c] * x[c];
      x[i] = s / A[i][i];
    }
    return [...x, 1];
  }

  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // Endereza el cuadrilátero (TL, TR, BR, BL) del canvas origen. Devuelve canvas en escala de grises.
  function warpQuad(srcCanvas, quad, maxSide) {
    let w = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]));
    let h = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
    const longest = Math.max(w, h);
    let scale = maxSide / longest;
    if (scale > 3) scale = 3;
    if (scale > 1 && longest > maxSide * 0.75) scale = 1;
    w = Math.max(8, Math.round(w * scale)); h = Math.max(8, Math.round(h * scale));
    const H = homography(quad, w, h);
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const sdata = srcCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
    // gris del origen
    const out = new Uint8ClampedArray(w * h), rgb = new Uint8ClampedArray(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = H[6] * x + H[7] * y + 1;
        const u = (H[0] * x + H[1] * y + H[2]) / d;
        const v = (H[3] * x + H[4] * y + H[5]) / d;
        const x0 = u | 0, y0 = v | 0;
        const o = y * w + x;
        if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { out[o] = 255; rgb[o * 3] = rgb[o * 3 + 1] = rgb[o * 3 + 2] = 255; continue; }
        const fx = u - x0, fy = v - y0, i0 = (y0 * sw + x0) * 4, i1 = i0 + sw * 4;
        for (let ch = 0; ch < 3; ch++) {
          const a = sdata[i0 + ch] + (sdata[i0 + 4 + ch] - sdata[i0 + ch]) * fx;
          const c = sdata[i1 + ch] + (sdata[i1 + 4 + ch] - sdata[i1 + ch]) * fx;
          rgb[o * 3 + ch] = a + (c - a) * fy;
        }
        out[o] = (rgb[o * 3] * 77 + rgb[o * 3 + 1] * 150 + rgb[o * 3 + 2] * 29) >> 8;
      }
    }
    return { w, h, g: out, rgb };
  }

  function otsu(g) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) hist[g[i]]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, th = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = g.length - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; th = t; }
    }
    return th;
  }

  // Estira contraste (percentiles 1-99)
  function stretch(img) {
    const { g } = img;
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) hist[g[i]]++;
    const lo_t = g.length * 0.01, hi_t = g.length * 0.99;
    let acc = 0, lo = 0, hi = 255;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= lo_t) { lo = i; break; } }
    acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= hi_t) { hi = i; break; } }
    if (hi - lo < 10) return img;
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) lut[i] = (i - lo) * 255 / (hi - lo);
    const o = new Uint8ClampedArray(g.length);
    for (let i = 0; i < g.length; i++) o[i] = lut[g[i]];
    return { w: img.w, h: img.h, g: o };
  }

  // ¿Texto claro sobre fondo oscuro? Se mira qué clase de Otsu es minoritaria.
  function isLightText(img) {
    const t = otsu(img.g);
    let dark = 0;
    for (let i = 0; i < img.g.length; i++) if (img.g[i] <= t) dark++;
    return dark / img.g.length > 0.55;
  }
  function invert(img) {
    const o = new Uint8ClampedArray(img.g.length);
    for (let i = 0; i < o.length; i++) o[i] = 255 - img.g[i];
    return { w: img.w, h: img.h, g: o };
  }

  // Umbral adaptativo (Bradley) con imagen integral: bueno para luz despareja y sombras
  function adaptive(img, k = 0.12) {
    const { w, h, g } = img;
    const S = Math.max(8, Math.round(Math.max(w, h) / 16));
    const ii = new Float64Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) {
      let row = 0;
      for (let x = 1; x <= w; x++) { row += g[(y - 1) * w + x - 1]; ii[y * (w + 1) + x] = ii[(y - 1) * (w + 1) + x] + row; }
    }
    const o = new Uint8ClampedArray(w * h);
    const r = S >> 1;
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - r), y2 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - r), x2 = Math.min(w, x + r + 1);
        const cnt = (x2 - x1) * (y2 - y1);
        const s = ii[y2 * (w + 1) + x2] - ii[y1 * (w + 1) + x2] - ii[y2 * (w + 1) + x1] + ii[y1 * (w + 1) + x1];
        o[y * w + x] = g[y * w + x] * cnt < s * (1 - k) ? 0 : 255;
      }
    }
    return { w, h, g: o };
  }

  // Redimensiona (promedio de área al achicar, bilineal al agrandar)
  function resize(img, scale) {
    const W = Math.max(1, Math.round(img.w * scale)), H = Math.max(1, Math.round(img.h * scale));
    const o = new Uint8ClampedArray(W * H), { w, h, g } = img;
    if (scale < 1) {
      const inv = 1 / scale;
      for (let y = 0; y < H; y++) {
        const sy0 = Math.floor(y * inv), sy1 = Math.min(h, Math.max(sy0 + 1, Math.floor((y + 1) * inv)));
        for (let x = 0; x < W; x++) {
          const sx0 = Math.floor(x * inv), sx1 = Math.min(w, Math.max(sx0 + 1, Math.floor((x + 1) * inv)));
          let sum = 0, n = 0;
          for (let yy = sy0; yy < sy1; yy++) { const row = yy * w; for (let xx = sx0; xx < sx1; xx++) { sum += g[row + xx]; n++; } }
          o[y * W + x] = sum / n;
        }
      }
    } else {
      for (let y = 0; y < H; y++) {
        const v = Math.min(h - 1.001, y / scale), y0 = v | 0, fy = v - y0;
        for (let x = 0; x < W; x++) {
          const u = Math.min(w - 1.001, x / scale), x0 = u | 0, fx = u - x0, i0 = y0 * w + x0;
          const a = g[i0] + (g[i0 + 1] - g[i0]) * fx, c = g[i0 + w] + (g[i0 + w + 1] - g[i0 + w]) * fx;
          o[y * W + x] = a + (c - a) * fy;
        }
      }
    }
    return { w: W, h: H, g: o };
  }
  const small = (img, max) => { const s = Math.min(1, max / Math.max(img.w, img.h)); return { s, im: s < 1 ? resize(img, s) : img }; };

  // Aplana la iluminación: divide por la media local. El fondo (aunque sea gris o con sombra) queda blanco
  // y el texto conserva su antialiasing, que a Tesseract le sirve más que un binarizado duro.
  function flatten(img, div = 10) {
    const { w, h, g } = img;
    const S = Math.max(12, Math.round(Math.max(w, h) / div)), r = S >> 1;
    const ii = new Float64Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) {
      let row = 0;
      for (let x = 1; x <= w; x++) { row += g[(y - 1) * w + x - 1]; ii[y * (w + 1) + x] = ii[(y - 1) * (w + 1) + x] + row; }
    }
    const o = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) {
      const y1 = Math.max(0, y - r), y2 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - r), x2 = Math.min(w, x + r + 1);
        const mean = (ii[y2 * (w + 1) + x2] - ii[y1 * (w + 1) + x2] - ii[y2 * (w + 1) + x1] + ii[y1 * (w + 1) + x1]) / ((x2 - x1) * (y2 - y1));
        const v = g[y * w + x] * 255 / (mean * 0.9 + 1);
        // curva para empujar grises claros a blanco
        o[y * w + x] = v >= 235 ? 255 : v * 255 / 235;
      }
    }
    return { w, h, g: o };
  }
  // Distancia de color al fondo dominante: separa texto de color sobre fondo de color (amarillo sobre azul, rojo sobre negro)
  function chroma(img) {
    const { w, h, rgb } = img;
    if (!rgb) return img;
    const hist = new Uint32Array(4096);
    for (let i = 0; i < w * h; i++) hist[((rgb[i * 3] >> 4) << 8) | ((rgb[i * 3 + 1] >> 4) << 4) | (rgb[i * 3 + 2] >> 4)]++;
    let bi = 0; for (let i = 1; i < 4096; i++) if (hist[i] > hist[bi]) bi = i;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < w * h; i++) {
      if ((((rgb[i * 3] >> 4) << 8) | ((rgb[i * 3 + 1] >> 4) << 4) | (rgb[i * 3 + 2] >> 4)) === bi) { r += rgb[i * 3]; g += rgb[i * 3 + 1]; b += rgb[i * 3 + 2]; n++; }
    }
    r /= n; g /= n; b /= n;
    const o = new Uint8ClampedArray(w * h);
    for (let i = 0; i < w * h; i++) {
      const d = Math.hypot(rgb[i * 3] - r, rgb[i * 3 + 1] - g, rgb[i * 3 + 2] - b);
      o[i] = 255 - Math.min(255, d * 1.8);
    }
    return { w, h, g: o };
  }
  const hard = (img, t = 150) => { const o = new Uint8ClampedArray(img.g.length); for (let i = 0; i < o.length; i++) o[i] = img.g[i] < t ? 0 : 255; return { w: img.w, h: img.h, g: o }; };

  // Estima inclinación por perfil de proyección sobre un binarizado adaptativo (ignora fondos y bordes)
  function estimateSkew(img) {
    const { im } = small(img, 520);
    const bin = hard(flatten(im));
    const sw = im.w, sh = im.h;
    const pts = [];
    for (let y = 1; y < sh - 1; y++) for (let x = 1; x < sw - 1; x++) if (bin.g[y * sw + x] === 0) pts.push(x - sw / 2, y - sh / 2);
    if (pts.length < 40) return { angle: 0, vAngle: 0, hRaw: 1, vRaw: 0 };
    const n = pts.length / 2;
    const size = Math.ceil(Math.hypot(sw, sh)) + 4, off = size >> 1;
    const bins = new Float64Array(size);
    const prof = (ang, vertical) => {
      const c = Math.cos(ang), s = Math.sin(ang);
      bins.fill(0);
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        const p = vertical ? (x * c + y * s) : (-x * s + y * c);
        bins[(p + off) | 0]++;
      }
      let ss = 0; for (let i = 0; i < size; i++) ss += bins[i] * bins[i];
      return ss / (n * n);
    };
    let best = { a: 0, s: -1 }, bestV = { a: 0, s: -1 };
    for (let d = -30; d <= 30; d += 1.5) {
      const a = d * Math.PI / 180;
      const s1 = prof(a, false); if (s1 > best.s) best = { a: d, s: s1 };
      const s2 = prof(a, true); if (s2 > bestV.s) bestV = { a: d, s: s2 };
    }
    for (const [B, vert] of [[best, false], [bestV, true]]) {
      const a0 = B.a;
      for (let d = a0 - 1.2; d <= a0 + 1.2; d += 0.3) { const s = prof(d * Math.PI / 180, vert); if (s > B.s) { B.s = s; B.a = d; } }
    }
    return { angle: best.a, hRaw: best.s, vAngle: bestV.a, vRaw: bestV.s };
  }

  // Altura típica de línea (horizontal) o ancho típico de columna (vertical), en px de la imagen original
  function textSize(img, vertical) {
    const { s, im } = small(img, 640);
    const bin = hard(flatten(im));
    const W = im.w, H = im.h;
    const len = vertical ? W : H, across = vertical ? H : W;
    const prof = new Uint32Array(len);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bin.g[y * W + x] === 0) prof[vertical ? x : y]++;
    const th = Math.max(2, across * 0.012);
    const runs = [];
    let st = -1;
    for (let i = 0; i <= len; i++) {
      const on = i < len && prof[i] > th;
      if (on && st < 0) st = i;
      if (!on && st >= 0) { const L = i - st; if (L >= 3 && L < len * 0.9) runs.push(L); st = -1; }
    }
    if (!runs.length) return 0;
    if (runs.length === 1 && runs[0] > len * 0.6) return 0;
    runs.sort((a, b) => a - b);
    // mediana ponderada por tamaño: las líneas de texto pesan más que el ruido fino
    const tot = runs.reduce((a, b) => a + b, 0);
    let acc = 0, med = runs[runs.length - 1];
    for (const r of runs) { acc += r; if (acc >= tot / 2) { med = r; break; } }
    return med / s;
  }

  // Texto vertical → se cortan las columnas y sus caracteres, y se rearman como renglones horizontales
  // (de derecha a izquierda). El modelo horizontal de Tesseract es bastante más preciso que el vertical.
  function restackVertical(img) {
    const { w, h, g } = img;
    const t = Math.min(170, otsu(g) + 10);
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < ink.length; i++) ink[i] = g[i] < t ? 1 : 0;
    const colProf = new Uint32Array(w);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) colProf[x] += ink[y * w + x];
    const runs = (prof, len, th, minGap) => {
      const out = []; let st = -1, last = -1;
      for (let i = 0; i <= len; i++) {
        const on = i < len && prof[i] > th;
        if (on) { if (st < 0) st = i; last = i; }
        else if (st >= 0 && i - last > minGap) { out.push([st, last + 1]); st = -1; }
      }
      if (st >= 0) out.push([st, last + 1]);
      return out;
    };
    let cols = runs(colProf, w, Math.max(1, h * 0.004), 2);
    if (!cols.length) return null;
    const widths = cols.map(c => c[1] - c[0]).sort((a, b) => a - b);
    const cw = widths[widths.length >> 1];
    // une columnas partidas (kanji con trazos separados) y descarta ruido
    const merged = [];
    for (const c of cols) {
      const p = merged[merged.length - 1];
      if (p && c[0] - p[1] < cw * 0.22 && (c[1] - p[0]) < cw * 1.5) p[1] = c[1]; else merged.push([...c]);
    }
    cols = merged.filter(c => c[1] - c[0] > cw * 0.35);
    if (!cols.length || cols.length > 30) return null;
    const CW = Math.max(...cols.map(c => c[1] - c[0]));
    const lines = [];
    for (let ci = cols.length - 1; ci >= 0; ci--) {
      const [x0, x1] = cols[ci];
      const rp = new Uint32Array(h);
      for (let y = 0; y < h; y++) { let n = 0; for (let x = x0; x < x1; x++) n += ink[y * w + x]; rp[y] = n; }
      const segs = runs(rp, h, 0, Math.max(1, Math.round(CW * 0.06)));
      // agrupa trozos en caracteres de tamaño ~cuadrado
      const chars = [];
      for (const sg of segs) {
        const p = chars[chars.length - 1];
        if (p && (sg[1] - p[0]) <= CW * 1.12 && (sg[0] - p[1]) < CW * 0.3) p[1] = sg[1];
        else chars.push([...sg]);
      }
      const ch = chars.filter(c => c[1] - c[0] > 1);
      if (ch.length) lines.push({ x0, x1, chars: ch });
    }
    if (!lines.length) return null;
    const gap = Math.round(CW * 0.12), lineH = Math.round(CW * 1.35);
    const W = Math.max(...lines.map(l => l.chars.reduce((s, c) => s + Math.max(c[1] - c[0], l.x1 - l.x0) + gap, 0))) + gap * 2;
    const H = lines.length * lineH + gap * 2;
    const o = new Uint8ClampedArray(W * H).fill(255);
    lines.forEach((l, li) => {
      let cx = gap;
      const baseY = gap + li * lineH + Math.round((lineH - CW) / 2);
      for (const [y0, y1] of l.chars) {
        const chH = y1 - y0;
        const oy = baseY + Math.round((CW - chH) / 2);
        // cada carácter se copia girado 0° (los caracteres verticales ya están derechos)
        for (let y = y0; y < y1; y++) for (let x = l.x0; x < l.x1; x++) {
          const ty = oy + (y - y0), tx = cx + (x - l.x0);
          if (ty >= 0 && ty < H && tx >= 0 && tx < W) o[ty * W + tx] = g[y * w + x];
        }
        cx += Math.max(chH, l.x1 - l.x0) + gap;
      }
    });
    return { w: W, h: H, g: o, nLines: lines.length };
  }

  function rotate(img, deg) {
    if (Math.abs(deg) < 0.4) return img;
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const { w, h, g } = img;
    const W = Math.round(Math.abs(w * c) + Math.abs(h * s)), H = Math.round(Math.abs(w * s) + Math.abs(h * c));
    const o = new Uint8ClampedArray(W * H);
    const bg = isLightText(img) ? 0 : 255;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x - W / 2, dy = y - H / 2;
      const u = dx * c + dy * s + w / 2, v = -dx * s + dy * c + h / 2;
      const x0 = u | 0, y0 = v | 0;
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { o[y * W + x] = bg; continue; }
      const fx = u - x0, fy = v - y0, i0 = y0 * w + x0;
      const p = g[i0] + (g[i0 + 1] - g[i0]) * fx, q = g[i0 + w] + (g[i0 + w + 1] - g[i0 + w]) * fx;
      o[y * W + x] = p + (q - p) * fy;
    }
    return { w: W, h: H, g: o };
  }

  // Agrega margen blanco (Tesseract rinde mejor con aire alrededor)
  function pad(img, p) {
    const W = img.w + 2 * p, H = img.h + 2 * p;
    const o = new Uint8ClampedArray(W * H).fill(255);
    for (let y = 0; y < img.h; y++) o.set(img.g.subarray(y * img.w, (y + 1) * img.w), (y + p) * W + p);
    return { w: W, h: H, g: o };
  }

  function toCanvas(img) {
    const c = document.createElement('canvas');
    c.width = img.w; c.height = img.h;
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(img.w, img.h);
    for (let i = 0, j = 0; i < img.g.length; i++, j += 4) { id.data[j] = id.data[j + 1] = id.data[j + 2] = img.g[i]; id.data[j + 3] = 255; }
    ctx.putImageData(id, 0, 0);
    return c;
  }

  function rotateCanvas90(src, dir) {
    const c = document.createElement('canvas');
    c.width = src.height; c.height = src.width;
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(dir * Math.PI / 2);
    ctx.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  window.JPImg = { restackVertical, chroma, flatten, hard, resize, textSize, warpQuad, stretch, isLightText, invert, adaptive, estimateSkew, rotate, pad, toCanvas, rotateCanvas90, otsu };
})();
