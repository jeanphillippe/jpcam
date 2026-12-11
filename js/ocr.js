/* JPCam · OCR con Tesseract.js (local, sin CDN) y estrategia de varias pasadas */
(function () {
  'use strict';
  const abs = p => new URL(p, location.href).href;
  const OPTS = () => ({
    workerPath: abs('vendor/worker.min.js'),
    corePath: abs('vendor/core'),
    langPath: abs('vendor/lang'),
    gzip: true,
    workerBlobURL: false,
    cacheMethod: 'write',
    logger: m => { if (OCR.onProgress && m.status === 'recognizing text') OCR.onProgress(m.progress); }
  });

  const OCR = { workers: {}, onProgress: null, onStatus: null };

  async function getWorker(lang) {
    if (!OCR.workers[lang]) {
      OCR.workers[lang] = (async () => {
        const w = await Tesseract.createWorker(lang, 1, OPTS());
        await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
        return w;
      })();
      OCR.workers[lang].catch(() => { delete OCR.workers[lang]; });
    }
    return OCR.workers[lang];
  }
  OCR.warm = () => getWorker('jpn');
  OCR.warmVert = () => getWorker('jpn_vert');

  function linesFrom(data, pad) {
    const out = [];
    for (const b of (data.blocks || [])) for (const p of (b.paragraphs || [])) for (const l of (p.lines || [])) {
      const txt = JPDict.cleanOCR(l.text || '');
      if (!txt || !/[぀-ヿ㐀-鿿A-Za-z0-9]/.test(txt)) continue;
      out.push({ text: txt, conf: l.confidence, box: { x0: l.bbox.x0 - pad, y0: l.bbox.y0 - pad, x1: l.bbox.x1 - pad, y1: l.bbox.y1 - pad } });
    }
    return out;
  }

  // Ordena renglones de arriba a abajo y une los que están a la misma altura (ítem y precio de un menú)
  function byRows(lines) {
    const ls = [...lines].sort((a, b) => a.box.y0 - b.box.y0);
    const rows = [];
    for (const l of ls) {
      const h = l.box.y1 - l.box.y0, cy = (l.box.y0 + l.box.y1) / 2;
      const row = rows.find(r => {
        const rh = r.y1 - r.y0;
        const ov = Math.min(r.y1, l.box.y1) - Math.max(r.y0, l.box.y0);
        return ov > 0.25 * Math.min(h, rh) && Math.abs(cy - (r.y0 + r.y1) / 2) < 0.75 * Math.max(h, rh);
      });
      if (row) { row.items.push(l); row.y0 = Math.min(row.y0, l.box.y0); row.y1 = Math.max(row.y1, l.box.y1); }
      else rows.push({ y0: l.box.y0, y1: l.box.y1, items: [l] });
    }
    return rows.sort((a, b) => a.y0 - b.y0).map(r => {
      const it = r.items.sort((a, b) => a.box.x0 - b.box.x0);
      const n = it.reduce((s, l) => s + l.text.length, 0) || 1;
      return {
        text: it.map(l => l.text).join(' '),
        conf: it.reduce((s, l) => s + l.conf * l.text.length, 0) / n,
        box: { x0: Math.min(...it.map(l => l.box.x0)), y0: r.y0, x1: Math.max(...it.map(l => l.box.x1)), y1: r.y1 }
      };
    });
  }

  async function runOnce(img, mode, label, psm) {
    const lang = mode === 'v' && label !== 'v2h' ? 'jpn_vert' : 'jpn';
    const w = await getWorker(lang);
    const P = 24;
    const padded = JPImg.pad(img, P);
    const canvas = JPImg.toCanvas(padded);
    psm = psm || (mode === 'v' ? '5' : '11');
    await w.setParameters({ tessedit_pageseg_mode: psm });
    const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
    if (label === 'v2h') for (const b of (data.blocks || [])) for (const p of (b.paragraphs || [])) for (const l of (p.lines || []))
      l.text = (l.text || '').replace(/([\u30a0-\u30ff])\s*[|丨1lI｜!]\s*(?=[\u30a0-\u30ff]|$)/g, '$1ー');
    let lines = linesFrom(data, P);
    // descartar líneas basura de muy baja confianza
    lines = lines.filter(l => l.conf > 25 || l.text.length > 2 || (JPDict.D.ready && JPDict.lookup(l.text)));
    OCR.lastRaw = (data.blocks || []).map(b => b.text).join('|');
    if (mode === 'h' && label !== 'v2h') lines = byRows(lines);
    const text = lines.map(l => l.text).join('\n');
    const an = JPDict.D.ready ? JPDict.analyze(text) : { coverage: 0, jpChars: 0 };
    const conf = lines.length ? lines.reduce((s, l) => s + l.conf * l.text.length, 0) / lines.reduce((s, l) => s + l.text.length, 0) : 0;
    const jpFrac = text.length ? an.jpChars / text.replace(/\s/g, '').length : 0;
    const score = (0.35 * conf / 100 + 0.65 * an.coverage) * Math.min(1, an.jpChars / 2) * (0.6 + 0.4 * jpFrac) * (0.7 + 0.3 * Math.min(1, an.jpChars / 10));
    return { text, lines, conf, coverage: an.coverage, score, mode, label, img, psm };
  }

  /*
   * Estrategia:
   *  1. Enderezar perspectiva (lo hace la app antes) y estimar inclinación.
   *  2. Detectar si el texto es claro sobre oscuro e invertir.
   *  3. Probar la orientación más probable; si el resultado es flojo, probar la otra
   *     y luego una versión binarizada adaptativa. Gana el mejor puntaje (confianza + cobertura de diccionario).
   */
  OCR.recognize = async function (base, opts) {
    const want = opts.mode || 'auto';           // auto | h | v
    const deskew = opts.deskew !== false;
    const say = OCR.onStatus || (() => {});
    // variante de luminancia
    let lum = JPImg.stretch(base);
    const lightText = JPImg.isLightText(lum);
    if (lightText) lum = JPImg.invert(lum);
    lum = JPImg.flatten(lum);
    const sk = deskew ? JPImg.estimateSkew(lum) : { angle: 0, vAngle: 0, hRaw: 1, vRaw: 0 };
    const order = want === 'h' ? ['h'] : want === 'v' ? ['v'] : (sk.vRaw > sk.hRaw * 1.15 ? ['v', 'h'] : ['h', 'v']);
    const cache = {}, scaleFor = {};
    // gira y lleva el texto a ~44 px de alto de línea (o ancho de columna), donde Tesseract rinde mejor
    const prep = (src, key, m) => {
      if (cache[key + m]) return cache[key + m];
      let r = JPImg.rotate(src, deskew ? (m === 'v' ? -sk.vAngle : -sk.angle) : 0);
      if (scaleFor[m] === undefined) {
        const ts = JPImg.textSize(key === 'lum' ? r : JPImg.rotate(lum, deskew ? (m === 'v' ? -sk.vAngle : -sk.angle) : 0), m === 'v');
        let k = ts > 0 ? Math.max(0.25, Math.min(2.5, 44 / ts)) : Math.min(1, 1400 / Math.max(r.w, r.h));
        const maxSide = Math.max(r.w, r.h) * k;
        if (maxSide > 2600) k *= 2600 / maxSide;
        scaleFor[m] = Math.abs(k - 1) > 0.15 ? k : 1;
      }
      if (scaleFor[m] !== 1) r = JPImg.resize(r, scaleFor[m]);
      return (cache[key + m] = r);
    };
    const tries = [];
    const good = r => r.score >= 0.72 && r.conf >= 75;
    const pick = () => tries.reduce((a, b) => (b.score > a.score ? b : a));
    const run = async (src, key, m, psm, msg) => {
      say(msg);
      const r = await runOnce(prep(src, key, m), m, key, psm);
      tries.push(r);
      return r;
    };
    // 1) luminancia, orientación más probable primero
    outer: for (const m of order) {
      if (m === 'v') {
        const rs = JPImg.restackVertical(prep(lum, 'lum', 'v'));
        if (rs) {
          say('Leyendo columnas verticales…');
          const r = await runOnce(rs, 'v', 'v2h', '6');
          tries.push(r);
          if (good(r)) break outer;
        }
      }
      const psms = m === 'h' ? ['11', '6'] : ['5'];
      for (const psm of psms) {
        const r = await run(lum, 'lum', m, psm, m === 'v' ? 'Leyendo texto vertical…' : 'Leyendo texto horizontal…');
        if (good(r)) break outer;
      }
    }
    let best = pick();
    // 2) color: texto de color sobre fondo de color (en carteles con texto claro se prueba siempre)
    if (base.rgb && (!good(best) || lightText)) {
      const col = JPImg.flatten(JPImg.chroma(base));
      await run(col, 'col', best.mode, best.psm, 'Probando por color…');
      best = pick();
    }
    // 3) binarizado adaptativo
    if (!good(best)) {
      const src = best.label === 'col' ? JPImg.flatten(JPImg.chroma(base)) : lum;
      await run(JPImg.adaptive(src), 'bin' + best.label, best.mode, best.psm, 'Probando con más contraste…');
      best = pick();
    }
    // 4) dado vuelta
    if (best.score < 0.25 && want === 'auto') {
      say('Probando dado vuelta…');
      const r = await runOnce(JPImg.rotate(prep(lum, 'lum', best.mode), 180), best.mode, 'rot180', best.psm);
      tries.push(r);
      best = pick();
    }
    best.tries = tries.map(t => ({ mode: t.mode, psm: t.psm, label: t.label, score: +t.score.toFixed(3), conf: Math.round(t.conf), text: t.text.slice(0, 40) }));
    return best;
  };

  window.JPOcr = OCR;
})();
