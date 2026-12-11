/* JPCam · OCR con PP-OCRv5 (detección + reconocimiento) sobre ONNX Runtime Web, todo local
 *
 * 1. Detección (DB): un mapa de probabilidad marca dónde hay texto, en cualquier parte de la foto.
 * 2. Cada zona se convierte en un rectángulo girado (sirve para carteles inclinados o en perspectiva leve).
 * 3. Cada rectángulo se endereza y se reconoce. Las cajas altas se leen como texto vertical.
 */
(function () {
  'use strict';
  const abs = p => new URL(p, location.href).href;
  const OCR = { onStatus: null, ready: false };
  let det = null, rec = null, chars = null, allowed = null, loading = null;

  const tick = () => new Promise(r => setTimeout(r, 0));

  async function loadDict() {
    const res = await fetch('vendor/ppocr/dict.bin');
    const ds = res.body.pipeThrough(new DecompressionStream('gzip'));
    const txt = await new Response(ds).text();
    // índice del modelo i (i ≥ 1) -> renglón i del diccionario; el 0 es el "blank" de CTC
    chars = txt.split('\n').map(l => l.replace(/\r$/, ''));
    if (chars[chars.length - 1] === '') chars.pop();
    chars.push(' ');
  }

  // Solo caracteres que existen en japonés: así el modelo (que también sabe chino simplificado)
  // no devuelve 员 en vez de 員 ni 缘 en vez de 縁.
  OCR.buildMask = function (kanjiSet) {
    if (!chars) return;
    allowed = new Uint8Array(chars.length);
    for (let i = 1; i < chars.length; i++) {
      const c = chars[i];
      const cp = c.codePointAt(0);
      if (c.length === 0) continue;
      if (cp < 0x2000 || (cp >= 0x3000 && cp <= 0x30ff) || (cp >= 0xff00 && cp <= 0xffef) || (cp >= 0x2000 && cp <= 0x27bf) || (cp >= 0x3200 && cp <= 0x33ff)) allowed[i] = 1;
      else if (kanjiSet && kanjiSet.has(c)) allowed[i] = 1;
    }
  };

  OCR.warm = function () {
    if (loading) return loading;
    loading = (async () => {
      ort.env.wasm.wasmPaths = abs('vendor/ort/');
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      await loadDict();
      det = await ort.InferenceSession.create(abs('vendor/ppocr/det.ort'), opt);
      rec = await ort.InferenceSession.create(abs('vendor/ppocr/rec.onnx'), opt);
      OCR.ready = true;
    })();
    loading.catch(() => { loading = null; });
    return loading;
  };

  // ── Detección ───────────────────────────────────────────
  async function detect(canvas, limit) {
    const W = canvas.width, H = canvas.height;
    const k = Math.min(1, limit / Math.max(W, H));
    const nw = Math.max(32, Math.round(W * k / 32) * 32), nh = Math.max(32, Math.round(H * k / 32) * 32);
    const c = document.createElement('canvas');
    c.width = nw; c.height = nh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, nw, nh);
    const px = ctx.getImageData(0, 0, nw, nh).data;
    const plane = nw * nh, t = new Float32Array(3 * plane);
    // BGR, normalización de ImageNet (como PaddleOCR)
    const mean = [0.406, 0.456, 0.485], std = [0.225, 0.224, 0.229];
    for (let i = 0; i < plane; i++) {
      t[i] = (px[i * 4 + 2] / 255 - mean[0]) / std[0];
      t[plane + i] = (px[i * 4 + 1] / 255 - mean[1]) / std[1];
      t[2 * plane + i] = (px[i * 4] / 255 - mean[2]) / std[2];
    }
    const feeds = {}; feeds[det.inputNames[0]] = new ort.Tensor('float32', t, [1, 3, nh, nw]);
    const out = await det.run(feeds);
    const pred = out[det.outputNames[0]].data;
    return boxesFromMap(pred, nw, nh, W / nw, H / nh);
  }

  // Componentes conexas del mapa binarizado -> rectángulo de área mínima -> expansión ("unclip")
  function boxesFromMap(pred, w, h, sx, sy) {
    const TH = 0.3, BOX_TH = 0.55, UNCLIP = 1.6;
    const lab = new Int32Array(w * h);
    const boxes = [];
    const stack = new Int32Array(w * h);
    let id = 0;
    for (let start = 0; start < w * h; start++) {
      if (pred[start] <= TH || lab[start]) continue;
      id++;
      let sp = 0; stack[sp++] = start; lab[start] = id;
      const pts = [];
      let sum = 0;
      while (sp) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        pts.push(x, y); sum += pred[p];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (!lab[q] && pred[q] > TH) { lab[q] = id; stack[sp++] = q; }
        }
      }
      const n = pts.length / 2;
      if (n < 12 || sum / n < BOX_TH) continue;
      const r = minAreaRect(pts);
      if (!r || Math.min(r.w, r.h) < 3) continue;
      const area = r.w * r.h, per = 2 * (r.w + r.h);
      const d = area * UNCLIP / per;
      const W = r.w + 2 * d, H = r.h + 2 * d;
      if (Math.min(W, H) < 6) continue;
      const ux = [Math.cos(r.a), Math.sin(r.a)], uy = [-Math.sin(r.a), Math.cos(r.a)];
      const corner = (a, b) => [(r.cx + ux[0] * a + uy[0] * b) * sx, (r.cy + ux[1] * a + uy[1] * b) * sy];
      boxes.push({ quad: [corner(-W / 2, -H / 2), corner(W / 2, -H / 2), corner(W / 2, H / 2), corner(-W / 2, H / 2)], score: sum / n, angle: W >= H ? r.a : null });
    }
    return boxes;
  }

  function hull(pts) {
    const P = [];
    for (let i = 0; i < pts.length; i += 2) P.push([pts[i], pts[i + 1]]);
    P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    up.pop(); lo.pop();
    return lo.concat(up);
  }
  function minAreaRect(pts) {
    const H = hull(pts);
    if (H.length < 3) return null;
    let best = null;
    for (let i = 0; i < H.length; i++) {
      const p = H[i], q = H[(i + 1) % H.length];
      const a = Math.atan2(q[1] - p[1], q[0] - p[0]);
      const c = Math.cos(a), s = Math.sin(a);
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [x, y] of H) {
        const u = x * c + y * s, v = -x * s + y * c;
        if (u < minU) minU = u; if (u > maxU) maxU = u; if (v < minV) minV = v; if (v > maxV) maxV = v;
      }
      const area = (maxU - minU) * (maxV - minV);
      if (!best || area < best.area) best = { area, a, minU, maxU, minV, maxV };
    }
    let { a, minU, maxU, minV, maxV } = best;
    const cu = (minU + maxU) / 2 + 0.5, cv = (minV + maxV) / 2 + 0.5;
    let w = maxU - minU + 1, h = maxV - minV + 1;
    // normalizar: ángulo cercano a la horizontal
    if (a > Math.PI / 4 || a < -Math.PI / 4) {
      const k = Math.round(a / (Math.PI / 2));
      a -= k * Math.PI / 2;
      if (k % 2) [w, h] = [h, w];
    }
    const c = Math.cos(best.a), s = Math.sin(best.a);
    return { cx: cu * c - cv * s, cy: cu * s + cv * c, w, h, a };
  }

  // ── Reconocimiento ──────────────────────────────────────
  function orderQuad(q) {
    const s = q.map(p => p[0] + p[1]), d = q.map(p => p[1] - p[0]);
    const iMin = a => a.indexOf(Math.min(...a)), iMax = a => a.indexOf(Math.max(...a));
    return [q[iMin(s)], q[iMin(d)], q[iMax(s)], q[iMax(d)]];
  }

  async function recognize(src, box) {
    let [tl, tr, br, bl] = orderQuad(box.quad);
    let w = Math.max(JPImg.dist(tl, tr), JPImg.dist(bl, br)), h = Math.max(JPImg.dist(tl, bl), JPImg.dist(tr, br));
    let vertical = false;
    if (h >= w * 1.5) { vertical = true; [tl, tr, br, bl] = [tr, br, bl, tl]; [w, h] = [h, w]; }
    const RH = 48, RW = Math.max(16, Math.min(2400, Math.ceil(RH * w / h)));
    const t = JPImg.quadToTensor(src, [tl, tr, br, bl], RW, RH);
    const feeds = {}; feeds[rec.inputNames[0]] = new ort.Tensor('float32', t, [1, 3, RH, RW]);
    const out = (await rec.run(feeds))[rec.outputNames[0]];
    const [, T, C] = out.dims, p = out.data;
    let text = '', last = 0, ps = [];
    for (let i = 0; i < T; i++) {
      const o = i * C;
      let bi = 0, bp = p[o];
      for (let j = 1; j < C; j++) if (p[o + j] > bp) { bp = p[o + j]; bi = j; }
      let ci = bi;
      if (bi !== 0 && allowed && !allowed[bi]) {
        // el más probable no es japonés: se toma el mejor carácter válido
        let aj = 0, ap = -1;
        for (let j = 1; j < C; j++) if (allowed[j] && p[o + j] > ap) { ap = p[o + j]; aj = j; }
        ci = aj;
      }
      if (ci !== 0 && ci !== last) { text += chars[ci] || ''; ps.push(bp); }
      last = ci;
    }
    const conf = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0;
    return { text: text.trim(), conf, vertical, quad: box.quad, angle: box.angle };
  }

  // ── Agrupado en renglones ───────────────────────────────
  const hasJP = s => /[぀-ヿ㐀-鿿]/.test(s);
  const isLatinish = s => /^[\x20-\x7eÀ-ſĀ-ſ·‐–]+$/.test(s);
  function bbox(q) {
    const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  function arrange(items) {
    // inclinación dominante del texto (foto torcida o en perspectiva): se agrupa en ese sistema de ejes
    const angs = items.filter(i => !i.vertical && i.angle !== null && i.text.length >= 2).map(i => i.angle).sort((a, b) => a - b);
    const A = angs.length ? angs[angs.length >> 1] : 0;
    const ca = Math.cos(A), sa = Math.sin(A);
    for (const it of items) {
      it.box = bbox(it.quad);
      const r = it.quad.map(([x, y]) => [x * ca + y * sa, -x * sa + y * ca]);
      it.rb = bbox(r);
    }
    // asociar romaji/inglés que el cartel pone debajo del japonés (Shinbashi bajo 新橋)
    const jp = items.filter(i => hasJP(i.text)), lat = items.filter(i => !hasJP(i.text) && isLatinish(i.text) && /[A-Za-z]{3}/.test(i.text));
    for (const l of lat) {
      let best = null, bd = Infinity;
      const lcy = (l.box.y0 + l.box.y1) / 2;
      for (const j of jp) {
        if (j.vertical) continue;
        const jh = j.box.y1 - j.box.y0, jcy = (j.box.y0 + j.box.y1) / 2;
        const dy = lcy - jcy;
        const ov = Math.min(j.box.x1, l.box.x1) - Math.max(j.box.x0, l.box.x0);
        if (dy > jh * 0.3 && l.box.y0 - j.box.y1 < jh * 1.1 && ov > 0.35 * Math.min(j.box.x1 - j.box.x0, l.box.x1 - l.box.x0) && dy < bd) { bd = dy; best = j; }
      }
      if (best) { best.latin = (best.latin ? best.latin + ' ' : '') + l.text; l.used = true; }
    }
    const rest = items.filter(i => !i.used);
    // renglones: cajas horizontales a la misma altura y cerca una de otra (ítem y precio de un menú).
    // Si hay mucho espacio en el medio, son carteles distintos y van separados.
    const isPrice = t => /\d/.test(t) && /^[¥￥\d,.\s円税込込みー\-~〜()（）]+$/.test(t);
    const hor = rest.filter(i => !i.vertical).sort((a, b) => (a.rb.y0 + a.rb.y1) - (b.rb.y0 + b.rb.y1));
    const rows = [];
    const geo = l => ({ h: l.rb.y1 - l.rb.y0, cy: (l.rb.y0 + l.rb.y1) / 2 });
    const gapTo = (l, list) => Math.min(...list.map(o => Math.max(o.rb.x0 - l.rb.x1, l.rb.x0 - o.rb.x1)));
    // 1) texto: misma altura y cerca (si hay mucho espacio, son carteles distintos)
    for (const l of hor.filter(i => !isPrice(i.text))) {
      const { h, cy } = geo(l);
      const row = rows.find(r => {
        const mh = Math.max(h, r.h);
        return Math.abs(cy - r.cy) <= 0.35 * mh && mh <= 1.8 * Math.min(h, r.h) && gapTo(l, r.items) < 1.2 * mh;
      });
      if (row) { row.items.push(l); row.cy = (row.cy * (row.items.length - 1) + cy) / row.items.length; row.h = Math.max(row.h, h); }
      else rows.push({ cy, h, items: [l] });
    }
    // 2) precios y números: al renglón más cercano en altura aunque estén lejos (menús)
    for (const l of hor.filter(i => isPrice(i.text))) {
      const { h, cy } = geo(l);
      let best = null, bd = Infinity;
      for (const r of rows) {
        const d = Math.abs(cy - r.cy), mh = Math.max(h, r.h);
        if (d <= 0.8 * mh && mh <= 2.5 * Math.min(h, r.h) && gapTo(l, r.items) < 12 * mh && d < bd) { bd = d; best = r; }
      }
      if (best) best.items.push(l); else rows.push({ cy, h, items: [l] });
    }
    const lines = rows.map(r => mkLine(r.items.sort((a, b) => a.rb.x0 - b.rb.x0)));
    lines.sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
    // texto vertical: columnas de derecha a izquierda
    for (const v of rest.filter(i => i.vertical).sort((a, b) => b.box.x1 - a.box.x1)) lines.push(mkLine([v]));
    return lines;
  }
  function mkLine(it) {
    const txt = it.map(i => i.text).join(' ');
    const latin = it.map(i => i.latin).filter(Boolean).join(' ');
    const n = it.reduce((s, l) => s + l.text.length, 0) || 1;
    return {
      text: JPDict.cleanOCR(txt), latin, vertical: it.length === 1 && it[0].vertical,
      conf: it.reduce((s, l) => s + l.conf * l.text.length, 0) / n,
      box: { x0: Math.min(...it.map(l => l.box.x0)), y0: Math.min(...it.map(l => l.box.y0)), x1: Math.max(...it.map(l => l.box.x1)), y1: Math.max(...it.map(l => l.box.y1)) },
      quads: it.map(i => i.quad).concat(it.filter(i => i.latinQuad).map(i => i.latinQuad))
    };
  }

  OCR.recognize = async function (canvas, opts = {}) {
    const say = OCR.onStatus || (() => {});
    say('Cargando el lector…');
    await OCR.warm();
    if (!allowed && window.JPDict && JPDict.D.ready) OCR.buildMask(new Set(JPDict.D.kanji.keys()));
    say('Buscando texto en la imagen…');
    await tick();
    const limit = opts.limit || 1280;
    const boxes = await detect(canvas, limit);
    const src = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
    const items = [];
    for (let i = 0; i < boxes.length; i++) {
      say(`Leyendo ${i + 1} de ${boxes.length}…`);
      if (OCR.onProgress) OCR.onProgress((i + 1) / boxes.length);
      if (i % 3 === 0) await tick();
      const r = await recognize(src, boxes[i]);
      if (!r.text) continue;
      if (r.conf < 0.5 || (r.conf < 0.7 && r.text.length < 2)) continue;
      items.push(r);
    }
    const lines = arrange(items);
    OCR._items = items;
    const text = lines.map(l => l.text).join('\n');
    const conf = lines.length ? lines.reduce((s, l) => s + l.conf, 0) / lines.length : 0;
    return { text, lines, conf: conf * 100, boxes: boxes.length };
  };

  window.JPOcr = OCR;
})();
