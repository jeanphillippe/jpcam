/* JPCam · interfaz */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const st = { mode: 'auto', src: null, quad: null, stream: null, track: null, torch: false, last: null, ready: { dic: false, ocr: false, sw: false } };

  // ── utilidades ──
  function show(id) { $$('.screen').forEach(s => s.classList.toggle('active', s.id === id)); if (id === 'scr-cam') startCam(); else stopCam(); }
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400); }
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function setStatus() {
    const chip = $('#status-chip'), txt = $('#status-text');
    const r = st.ready;
    chip.classList.remove('ok', 'err');
    let msg;
    if (r.error) { msg = r.error; chip.classList.add('err'); }
    else if (!r.dic) msg = 'Cargando diccionario…';
    else if (!r.ocr) msg = 'Cargando lector OCR…';
    else if (r.sw) { msg = 'Listo · funciona offline'; chip.classList.add('ok'); }
    else { msg = location.protocol === 'https:' || location.hostname === 'localhost' ? 'Listo' : 'Listo (offline requiere HTTPS)'; chip.classList.add('ok'); }
    txt.textContent = msg;
    $('#about-status').textContent = 'Estado: ' + msg;
  }

  // ── modo de lectura ──
  $$('.seg').forEach(b => b.addEventListener('click', () => {
    st.mode = b.dataset.mode;
    $$('.seg').forEach(x => x.classList.toggle('active', x.dataset.mode === st.mode));
  }));

  // ── cámara ──
  async function startCam() {
    if (st.stream || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (!navigator.mediaDevices) camOff('Este navegador no permite usar la cámara acá (¿la página está en HTTPS?).');
      return;
    }
    try {
      st.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      const v = $('#video'); v.srcObject = st.stream; await v.play().catch(() => {});
      $('#cam-off').classList.add('hidden');
      st.track = st.stream.getVideoTracks()[0];
      const cap = st.track.getCapabilities ? st.track.getCapabilities() : {};
      $('#btn-torch').classList.toggle('hidden', !cap.torch);
      if (cap.zoom && cap.zoom.max > cap.zoom.min) {
        const z = $('#zoom'); z.min = cap.zoom.min; z.max = Math.min(cap.zoom.max, 10); z.step = cap.zoom.step || 0.1; z.value = cap.zoom.min;
        $('#zoom-max').textContent = Math.round(z.max) + '×';
        $('#zoom-row').classList.remove('hidden');
      }
    } catch (e) {
      st.stream = null;
      camOff(e && e.name === 'NotAllowedError' ? 'Diste permiso denegado a la cámara. Habilitalo en los ajustes del navegador.' : 'No se pudo abrir la cámara.');
    }
  }
  function camOff(msg) { $('#cam-off-msg').textContent = msg; $('#cam-off').classList.remove('hidden'); }
  function stopCam() {
    if (st.stream) { st.stream.getTracks().forEach(t => t.stop()); st.stream = null; st.track = null; st.torch = false; $('#btn-torch').classList.remove('on'); }
  }
  $('#btn-retry-cam').onclick = () => { stopCam(); startCam(); };
  $('#zoom').addEventListener('input', e => { if (st.track) st.track.applyConstraints({ advanced: [{ zoom: +e.target.value }] }).catch(() => {}); });
  $('#btn-torch').onclick = async () => {
    if (!st.track) return;
    st.torch = !st.torch;
    try { await st.track.applyConstraints({ advanced: [{ torch: st.torch }] }); $('#btn-torch').classList.toggle('on', st.torch); }
    catch { st.torch = false; toast('Este teléfono no deja usar la linterna desde la web'); }
  };

  $('#btn-shoot').onclick = () => {
    const v = $('#video');
    if (!st.stream || !v.videoWidth) { $('#file').click(); return; }
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    // recuadro guía de pantalla -> coordenadas del video (object-fit: cover)
    const g = $('.guide').getBoundingClientRect(), vr = v.getBoundingClientRect();
    const sc = Math.max(vr.width / c.width, vr.height / c.height);
    const ox = (vr.width - c.width * sc) / 2, oy = (vr.height - c.height * sc) / 2;
    const tx = x => Math.max(0, Math.min(c.width, (x - vr.left - ox) / sc));
    const ty = y => Math.max(0, Math.min(c.height, (y - vr.top - oy) / sc));
    const x0 = tx(g.left), x1 = tx(g.right), y0 = ty(g.top), y1 = ty(g.bottom);
    if (navigator.vibrate) navigator.vibrate(15);
    openEditor(c, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  };

  $('#file').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const max = 2400, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      openEditor(c, null);
    };
    img.onerror = () => toast('No se pudo abrir esa imagen');
    img.src = URL.createObjectURL(f);
    e.target.value = '';
  });

  // ── editor de recorte ──
  const ec = $('#edit-canvas'), stage = $('#edit-stage');
  let view = { s: 1, ox: 0, oy: 0 };
  function fullQuad(c, inset = 0.02) {
    const w = c.width, h = c.height, dx = w * inset, dy = h * inset;
    return [[dx, dy], [w - dx, dy], [w - dx, h - dy], [dx, h - dy]];
  }
  function openEditor(canvas, quad) {
    st.src = canvas;
    st.quad = quad || fullQuad(canvas);
    show('scr-edit');
    requestAnimationFrame(layoutEditor);
  }
  function layoutEditor() {
    const r = stage.getBoundingClientRect();
    const s = Math.min(r.width / st.src.width, r.height / st.src.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ec.width = Math.round(st.src.width * s * dpr); ec.height = Math.round(st.src.height * s * dpr);
    ec.style.width = (st.src.width * s) + 'px'; ec.style.height = (st.src.height * s) + 'px';
    const cr = ec.getBoundingClientRect();
    view = { s, ox: cr.left - r.left, oy: cr.top - r.top, dpr };
    drawEditor();
  }
  function drawEditor() {
    const ctx = ec.getContext('2d'), k = view.s * view.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(st.src, 0, 0, ec.width, ec.height);
    const q = st.quad.map(([x, y]) => [x * k, y * k]);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.beginPath(); ctx.rect(0, 0, ec.width, ec.height);
    ctx.moveTo(q[0][0], q[0][1]); for (let i = 3; i >= 1; i--) ctx.lineTo(q[i][0], q[i][1]); ctx.closePath();
    ctx.fill('evenodd');
    ctx.strokeStyle = '#ff7a59'; ctx.lineWidth = 2 * view.dpr;
    ctx.beginPath(); q.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.stroke();
    ctx.restore();
    $$('.handle').forEach((h, i) => { h.style.left = (view.ox + st.quad[i][0] * view.s) + 'px'; h.style.top = (view.oy + st.quad[i][1] * view.s) + 'px'; });
  }
  window.addEventListener('resize', () => { if ($('#scr-edit').classList.contains('active')) layoutEditor(); });

  let drag = null;
  $$('.handle').forEach(h => {
    h.addEventListener('pointerdown', e => { drag = +h.dataset.i; h.setPointerCapture(e.pointerId); $('#loupe').classList.remove('hidden'); moveHandle(e); e.preventDefault(); });
    h.addEventListener('pointermove', e => { if (drag !== null) moveHandle(e); });
    const end = () => { drag = null; $('#loupe').classList.add('hidden'); };
    h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
  });
  function moveHandle(e) {
    const r = stage.getBoundingClientRect();
    let x = (e.clientX - r.left - view.ox) / view.s, y = (e.clientY - r.top - view.oy) / view.s;
    x = Math.max(0, Math.min(st.src.width, x)); y = Math.max(0, Math.min(st.src.height, y));
    st.quad[drag] = [x, y];
    drawEditor();
    // lupa
    const lp = $('#loupe'), lc = $('#loupe-canvas').getContext('2d');
    const sx = view.ox + x * view.s, sy = view.oy + y * view.s;
    lp.style.left = Math.max(0, Math.min(r.width - 120, sx - 60)) + 'px';
    lp.style.top = Math.max(0, sy - 150) + 'px';
    lc.fillStyle = '#000'; lc.fillRect(0, 0, 120, 120);
    const srcHalf = 20 / view.s;
    lc.drawImage(st.src, x - srcHalf, y - srcHalf, srcHalf * 2, srcHalf * 2, 0, 0, 120, 120);
    lc.strokeStyle = '#ff7a59'; lc.lineWidth = 2;
    lc.beginPath(); lc.moveTo(60, 48); lc.lineTo(60, 72); lc.moveTo(48, 60); lc.lineTo(72, 60); lc.stroke();
  }
  $('#btn-edit-reset').onclick = () => { st.quad = fullQuad(st.src, 0); drawEditor(); };
  $('#btn-edit-back').onclick = () => show('scr-cam');
  function rot(dir) { st.src = JPImg.rotateCanvas90(st.src, dir); st.quad = fullQuad(st.src); layoutEditor(); }
  $('#btn-rot-l').onclick = () => rot(-1);
  $('#btn-rot-r').onclick = () => rot(1);
  $('#btn-analyze').onclick = () => analyze({});

  // ── análisis ──
  function orderQuad(q) {
    // ordena TL, TR, BR, BL por si el usuario cruzó las esquinas
    const c = q.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    const s = [...q].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
    // s arranca en el ángulo más negativo (arriba-izquierda aprox)
    let tl = 0, best = Infinity;
    s.forEach((p, i) => { const v = p[0] + p[1]; if (v < best) { best = v; tl = i; } });
    return [0, 1, 2, 3].map(i => s[(tl + i) % 4]);
  }

  async function analyze(opt) {
    show('scr-res');
    $('#res-body').classList.add('hidden');
    $('#busy').classList.remove('hidden');
    $('#res-boxes').innerHTML = '';
    $('#busy-bar').style.width = '0';
    const bt = $('#busy-text');
    const setBusy = t => bt.textContent = t;
    try {
      const quad = orderQuad(st.quad);
      setBusy('Enderezando la imagen…');
      await new Promise(r => setTimeout(r, 30));
      const base = JPImg.warpQuad(st.src, quad, 1500);
      drawResImage(JPImg.toCanvas(JPImg.stretch(base)));
      if (!st.ready.dic) { setBusy('Esperando el diccionario…'); await dicPromise; }
      setBusy('Cargando lector OCR…');
      JPOcr.onStatus = setBusy;
      JPOcr.onProgress = p => { $('#busy-bar').style.width = Math.round(p * 100) + '%'; };
      const mode = opt.mode || st.mode;
      const best = await JPOcr.recognize(base, { mode, deskew: opt.deskew !== false });
      st.ready.ocr = true; setStatus();
      drawResImage(JPImg.toCanvas(best.img));
      drawBoxes(best);
      const meta = (best.mode === 'v' ? 'vertical' : 'horizontal') + ' · confianza ' + Math.round(best.conf) + '%';
      render(best.text, meta, best);
      saveHistory(best.text, quad);
    } catch (e) {
      console.error(e);
      $('#busy').classList.add('hidden');
      $('#res-body').classList.remove('hidden');
      render('', 'error: ' + (e.message || e));
      toast('Hubo un problema leyendo la imagen');
    }
  }

  function drawResImage(c) {
    const rc = $('#res-canvas');
    rc.width = c.width; rc.height = c.height;
    rc.getContext('2d').drawImage(c, 0, 0);
  }
  function drawBoxes(best) {
    const wrap = $('#res-boxes'); wrap.innerHTML = '';
    const rc = $('#res-canvas');
    requestAnimationFrame(() => {
      const r = rc.getBoundingClientRect(), pr = $('#res-img-wrap').getBoundingClientRect();
      const k = r.width / rc.width, ox = r.left - pr.left, oy = r.top - pr.top;
      best.lines.forEach((l, i) => {
        const d = document.createElement('div');
        d.className = 'lbox';
        Object.assign(d.style, { left: (ox + l.box.x0 * k) + 'px', top: (oy + l.box.y0 * k) + 'px', width: ((l.box.x1 - l.box.x0) * k) + 'px', height: ((l.box.y1 - l.box.y0) * k) + 'px' });
        d.onclick = () => {
          const sel = d.classList.contains('sel');
          $$('.lbox').forEach(x => x.classList.remove('sel'));
          if (sel) { renderAnalysis($('#ocr-text').value); $('#line-filter').classList.add('hidden'); return; }
          d.classList.add('sel'); renderAnalysis(l.text); $('#line-filter').classList.remove('hidden');
        };
        wrap.appendChild(d);
      });
    });
  }
  $('#btn-all-lines').onclick = () => { $$('.lbox').forEach(x => x.classList.remove('sel')); renderAnalysis($('#ocr-text').value); $('#line-filter').classList.add('hidden'); };

  function render(text, meta) {
    $('#busy').classList.add('hidden');
    $('#res-body').classList.remove('hidden');
    $('#ocr-text').value = text;
    $('#ocr-meta').textContent = meta || '';
    $('#line-filter').classList.add('hidden');
    $('#full-tr').className = 'full-tr muted small';
    $('#full-tr').textContent = 'Las palabras de arriba funcionan sin conexión. Para traducir la frase entera hace falta conexión (o un Chrome con traductor integrado).';
    renderAnalysis(text);
    $('#scr-res .res-scroll').scrollTop = 0;
  }

  function renderAnalysis(text) {
    const words = $('#words');
    if (!text.trim()) {
      $('#what-icon').textContent = '🤔';
      $('#what-label').textContent = 'Sin texto';
      $('#what-text').textContent = 'No encontré texto japonés';
      $('#quick').textContent = 'Probá acercarte, encuadrar solo el cartel o usar los botones de abajo para leerlo como vertical u horizontal.';
      words.innerHTML = '';
      $('#romaji').textContent = '';
      return;
    }
    const a = JPDict.analyze(text);
    st.last = a;
    $('#what-icon').textContent = a.catInfo.icon;
    $('#what-label').textContent = a.catInfo.label;
    $('#what-text').textContent = a.catInfo.text;
    const q = $('#quick');
    q.innerHTML = a.quickLines.length ? a.quickLines.slice(0, 20).map(l => `<div class="ql">${esc(l)}</div>`).join('') : '(no pude interpretar las palabras)';
    const ta = $('#ocr-text'); ta.rows = Math.min(8, Math.max(2, text.split('\n').length));
    $('#romaji').textContent = a.items.filter(d => d.romaji).map(d => d.romaji).join(' ');
    const seen = new Set();
    words.innerHTML = a.items.map(d => {
      const key = d.jp + '|' + d.es + '|' + d.en;
      if (seen.has(key)) return '';
      seen.add(key);
      const tagTxt = { es: 'ES', en: 'EN', kanji: 'KANJI', unk: '?', price: '¥' }[d.kind] || '';
      let m = '';
      if (d.es) m += `<span class="es">${esc(d.es)}</span>`;
      if (d.en && (d.kind === 'en' || d.kind === 'kanji')) m += (d.es ? '<span class="note">' : '<span class="en">') + esc(d.kind === 'kanji' ? d.en : d.en.split(' | ').slice(0, 2).join(' · ')) + '</span>';
      if (!d.es && !d.en && d.kind === 'unk') m += '<span class="en">sin coincidencia</span>';
      if (d.base) m += `<span class="note">forma base: ${esc(d.base)}</span>`;
      if (d.fixed) m += `<span class="note">corregido del OCR como ${esc(d.fixed)}</span>`;
      if (d.guess) m += `<span class="note">${d.how === 'cut' ? 'texto cortado, probablemente' : 'probablemente quiso decir'} ${esc(d.guess)}</span>`;
      const rd = d.reading && d.reading !== d.jp ? `${esc(d.reading)} · ${esc(d.romaji)}` : esc(d.romaji);
      return `<div class="w${d.particle ? ' prt' : ''}"><div><div class="jp" lang="ja">${esc(d.jp)}</div><div class="rd">${rd}</div></div><div class="m"><span class="tag ${d.kind}">${tagTxt}</span>${m}</div></div>`;
    }).join('');
  }

  $('#btn-relook').onclick = () => { const t = JPDict.cleanOCR($('#ocr-text').value); $('#ocr-text').value = t; renderAnalysis(t); };
  $('#btn-copy').onclick = async () => { try { await navigator.clipboard.writeText($('#ocr-text').value); toast('Copiado'); } catch { toast('No se pudo copiar'); } };
  $('#btn-speak').onclick = () => {
    if (!('speechSynthesis' in window)) return toast('Tu navegador no tiene voz');
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance($('#ocr-text').value.replace(/\n/g, '。'));
    u.lang = 'ja-JP'; u.rate = 0.9;
    const v = speechSynthesis.getVoices().find(v => v.lang && v.lang.startsWith('ja'));
    if (v) u.voice = v; else toast('Puede que tu teléfono no tenga voz japonesa instalada');
    speechSynthesis.speak(u);
  };
  $('#btn-full').onclick = async () => {
    const text = $('#ocr-text').value.trim();
    const box = $('#full-tr');
    if (!text) return;
    box.className = 'full-tr muted small'; box.textContent = 'Traduciendo…';
    try {
      let out = null;
      if ('Translator' in self) {
        try {
          const av = await Translator.availability({ sourceLanguage: 'ja', targetLanguage: 'es' });
          if (av !== 'unavailable') {
            const t = await Translator.create({ sourceLanguage: 'ja', targetLanguage: 'es' });
            out = await t.translate(text);
          }
        } catch (e) { /* sigue con la opción online */ }
      }
      if (!out) {
        if (!navigator.onLine) throw new Error('Sin conexión. La traducción palabra por palabra de arriba sí funciona offline.');
        const r = await fetch('https://api.mymemory.translated.net/get?langpair=ja|es&q=' + encodeURIComponent(text.slice(0, 480)));
        const j = await r.json();
        out = j && j.responseData && j.responseData.translatedText;
        if (!out) throw new Error('El servicio de traducción no respondió');
      }
      box.className = 'full-tr done'; box.textContent = out;
    } catch (e) { box.className = 'full-tr muted small'; box.textContent = e.message || 'No se pudo traducir'; }
  };
  $$('[data-retry]').forEach(b => b.onclick = () => {
    const m = b.dataset.retry;
    if (!st.src) return;
    analyze(m === 'raw' ? { deskew: false } : { mode: m });
  });
  $('#btn-recrop').onclick = () => { if (st.src) { show('scr-edit'); requestAnimationFrame(layoutEditor); } };
  $('#btn-res-back').onclick = () => { if (st.src) { show('scr-edit'); requestAnimationFrame(layoutEditor); } else show('scr-cam'); };
  $('#btn-res-cam').onclick = () => show('scr-cam');

  // ── historial ──
  const HK = 'jpcam.hist';
  const getHist = () => { try { return JSON.parse(localStorage.getItem(HK) || '[]'); } catch { return []; } };
  function saveHistory(text, quad) {
    if (!text.trim()) return;
    try {
      const base = JPImg.warpQuad(st.src, quad, 160);
      const c = JPImg.toCanvas(base);
      const thumb = c.toDataURL('image/jpeg', 0.6);
      const h = getHist();
      h.unshift({ t: Date.now(), text, quick: st.last ? st.last.quick : '', cat: st.last ? st.last.cat : 'general', thumb });
      localStorage.setItem(HK, JSON.stringify(h.slice(0, 40)));
    } catch (e) { /* almacenamiento lleno o bloqueado */ }
  }
  function renderHist() {
    const h = getHist();
    $('#hist-list').innerHTML = h.length ? h.map((it, i) => `<div class="h-item" data-i="${i}"><img src="${it.thumb}" alt=""><div style="min-width:0"><div class="t" lang="ja">${esc(it.text.split('\n')[0])}</div><div class="q">${(JPDict.CAT[it.cat] || {}).icon || ''} ${esc(it.quick)}</div><div class="d">${new Date(it.t).toLocaleString('es-AR')}</div></div></div>`).join('')
      : '<div class="h-empty">Todavía no hay lecturas guardadas.</div>';
    $$('.h-item').forEach(el => el.onclick = () => {
      const it = getHist()[+el.dataset.i];
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); drawResImage(c); };
      img.src = it.thumb;
      st.src = null;
      show('scr-res'); $('#res-boxes').innerHTML = '';
      render(it.text, new Date(it.t).toLocaleString('es-AR'));
    });
  }
  $('#btn-history').onclick = () => { renderHist(); show('scr-hist'); };
  $('#btn-hist-back').onclick = () => show('scr-cam');
  $('#btn-hist-clear').onclick = () => { if (confirm('¿Borrar todo el historial?')) { localStorage.removeItem(HK); renderHist(); } };
  $('#status-chip').onclick = () => toast($('#status-text').textContent);

  // ── arranque ──
  let dicPromise;
  function boot() {
    setStatus();
    show('scr-cam');
    dicPromise = JPDict.load().then(() => { st.ready.dic = true; setStatus(); })
      .catch(e => { st.ready.error = 'Error cargando diccionario'; setStatus(); console.error(e); });
    dicPromise.then(() => JPOcr.warm()).then(() => { st.ready.ocr = true; setStatus(); return JPOcr.warmVert(); })
      .catch(e => { console.error(e); if (!st.ready.ocr) { st.ready.error = 'Error cargando OCR'; setStatus(); } });
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => { st.ready.sw = true; setStatus(); }).catch(() => {});
    }
    if (location.protocol === 'file:') { st.ready.error = 'Abrila desde un servidor (http/https), no como archivo'; setStatus(); }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCam(); else if ($('#scr-cam').classList.contains('active')) startCam(); });
  window.JPCamApp = { st, analyze, openEditor, renderAnalysis };
  boot();
})();
