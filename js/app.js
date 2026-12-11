/* JPCam · interfaz */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const st = { src: null, work: null, quad: null, stream: null, track: null, torch: false, last: null, lines: [], pos: null, ready: { dic: false, ocr: false, sw: false } };
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } } };

  // ── utilidades ──
  function show(id) { $$('.screen').forEach(s => s.classList.toggle('active', s.id === id)); if (id === 'scr-cam') startCam(); else stopCam(); }
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tick = () => new Promise(r => setTimeout(r, 30));

  function setStatus() {
    const chip = $('#status-chip'), txt = $('#status-text');
    const r = st.ready;
    chip.classList.remove('ok', 'err');
    let msg;
    if (r.error) { msg = r.error; chip.classList.add('err'); }
    else if (!r.dic) msg = 'Cargando diccionario…';
    else if (!r.ocr) msg = 'Cargando lector…';
    else if (r.sw) { msg = 'Listo · funciona offline'; chip.classList.add('ok'); }
    else { msg = location.protocol === 'https:' || location.hostname === 'localhost' ? 'Listo' : 'Listo (offline requiere HTTPS)'; chip.classList.add('ok'); }
    txt.textContent = msg;
    $('#about-status').textContent = 'Estado: ' + msg;
  }

  // ── ubicación (opcional) ──
  const geoOn = () => LS.get('jpcam.geo', false);
  function getPos() {
    if (!geoOn() || !navigator.geolocation) return Promise.resolve(null);
    return new Promise(res => {
      navigator.geolocation.getCurrentPosition(
        p => { st.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; res(st.pos); },
        () => res(st.pos && Date.now() - st.pos.t < 10 * 60000 ? st.pos : null),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
    });
  }
  function distKm(a, b) {
    const R = 6371, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function bearing(a, b) {
    const r = Math.PI / 180;
    const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
    const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
    const deg = (Math.atan2(y, x) / r + 360) % 360;
    return ['al norte', 'al noreste', 'al este', 'al sureste', 'al sur', 'al suroeste', 'al oeste', 'al noroeste'][Math.round(deg / 45) % 8];
  }
  const fmtKm = k => k < 1 ? Math.round(k * 1000 / 10) * 10 + ' m' : k.toFixed(k < 10 ? 1 : 0).replace('.', ',') + ' km';
  // de varias estaciones con el mismo nombre, la más cercana
  function nearestOf(list, pos) {
    let best = null, bd = Infinity;
    for (const s of list) { const d = distKm(pos, s); if (d < bd) { bd = d; best = s; } }
    return best ? { s: best, d: bd } : null;
  }
  function nearbyStations(pos, n = 3) {
    const out = [];
    for (const list of JPDict.D.stations.values()) for (const s of list) {
      if (Math.abs(s.lat - pos.lat) > 0.05 || Math.abs(s.lon - pos.lon) > 0.06) continue;
      out.push({ s, d: distKm(pos, s) });
    }
    return out.sort((a, b) => a.d - b.d).slice(0, n);
  }
  const mapLink = (q, lat, lon) => lat ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

  // ── cámara ──
  async function startCam() {
    if (st.stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { camOff('Este navegador no permite usar la cámara acá (¿la página está en HTTPS?).'); return; }
    try {
      st.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      const v = $('#video'); v.srcObject = st.stream; await v.play().catch(() => { });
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
      camOff(e && e.name === 'NotAllowedError' ? 'No hay permiso para usar la cámara. Habilitalo en los ajustes del navegador.' : 'No se pudo abrir la cámara.');
    }
  }
  function camOff(msg) { $('#cam-off-msg').textContent = msg; $('#cam-off').classList.remove('hidden'); }
  function stopCam() {
    if (st.stream) { st.stream.getTracks().forEach(t => t.stop()); st.stream = null; st.track = null; st.torch = false; $('#btn-torch').classList.remove('on'); }
  }
  $('#btn-retry-cam').onclick = () => { stopCam(); startCam(); };
  $('#zoom').addEventListener('input', e => { if (st.track) st.track.applyConstraints({ advanced: [{ zoom: +e.target.value }] }).catch(() => { }); });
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
    if (navigator.vibrate) navigator.vibrate(15);
    loadSource(c);
  };

  $('#file').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
      loadSource(c);
    };
    img.onerror = () => toast('No se pudo abrir esa imagen');
    img.src = URL.createObjectURL(f);
    e.target.value = '';
  });

  // foto nueva: se analiza completa enseguida (el recorte es opcional)
  function loadSource(canvas) {
    st.src = JPImg.scaleCanvas(canvas, 2400);
    st.quad = null;
    st.work = st.src;
    analyze({});
  }

  // ── editor de recorte ──
  const ec = $('#edit-canvas'), stage = $('#edit-stage');
  let view = { s: 1, ox: 0, oy: 0, dpr: 1 };
  function fullQuad(c, inset = 0.05) {
    const w = c.width, h = c.height, dx = w * inset, dy = h * inset;
    return [[dx, dy], [w - dx, dy], [w - dx, h - dy], [dx, h - dy]];
  }
  function openEditor() {
    if (!st.src) return;
    st.quad = st.quad || fullQuad(st.src);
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
    const lp = $('#loupe'), lc = $('#loupe-canvas').getContext('2d');
    const sx = view.ox + x * view.s, sy = view.oy + y * view.s;
    lp.style.left = Math.max(0, Math.min(r.width - 120, sx - 60)) + 'px';
    lp.style.top = Math.max(0, sy - 150) + 'px';
    const half = 20 / view.s;
    lc.fillStyle = '#000'; lc.fillRect(0, 0, 120, 120);
    lc.drawImage(st.src, x - half, y - half, half * 2, half * 2, 0, 0, 120, 120);
    lc.strokeStyle = '#ff7a59'; lc.lineWidth = 2;
    lc.beginPath(); lc.moveTo(60, 48); lc.lineTo(60, 72); lc.moveTo(48, 60); lc.lineTo(72, 60); lc.stroke();
  }
  $('#btn-edit-reset').onclick = () => { st.quad = fullQuad(st.src, 0); drawEditor(); };
  $('#btn-edit-back').onclick = () => show(st.last ? 'scr-res' : 'scr-cam');
  function rot(dir) { st.src = JPImg.rotateCanvas90(st.src, dir); st.quad = fullQuad(st.src); layoutEditor(); }
  $('#btn-rot-l').onclick = () => rot(-1);
  $('#btn-rot-r').onclick = () => rot(1);
  function orderQuad(q) {
    const c = q.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    const s = [...q].sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
    let tl = 0, best = Infinity;
    s.forEach((p, i) => { const v = p[0] + p[1]; if (v < best) { best = v; tl = i; } });
    return [0, 1, 2, 3].map(i => s[(tl + i) % 4]);
  }
  $('#btn-analyze').onclick = () => {
    st.work = JPImg.quadToCanvas(st.src, orderQuad(st.quad), 1600);
    analyze({});
  };

  // ── análisis ──
  async function analyze(opt) {
    show('scr-res');
    $('#res-body').classList.add('hidden');
    $('#busy').classList.remove('hidden');
    $('#res-boxes').innerHTML = '';
    $('#busy-bar').style.width = '0';
    $('#near').classList.add('hidden');
    const setBusy = t => $('#busy-text').textContent = t;
    drawResImage(st.work);
    const posP = getPos();
    try {
      if (!st.ready.dic) { setBusy('Esperando el diccionario…'); await dicPromise; }
      JPOcr.onStatus = setBusy;
      JPOcr.onProgress = p => { $('#busy-bar').style.width = Math.round(p * 100) + '%'; };
      await tick();
      const t0 = performance.now();
      const res = await JPOcr.recognize(st.work, { limit: opt.limit || 1280 });
      st.ready.ocr = true; setStatus();
      st.lines = res.lines;
      drawBoxes(res.lines);
      const secs = ((performance.now() - t0) / 1000).toFixed(1).replace('.', ',');
      const meta = res.lines.length ? `${res.lines.length} renglones · ${secs} s` : '';
      const pos = await posP;
      render(res.text, meta, pos);
      saveHistory(res.text, pos);
    } catch (e) {
      console.error(e);
      render('', 'error: ' + (e.message || e), null);
      toast('Hubo un problema leyendo la imagen');
    }
  }

  function drawResImage(c) {
    const rc = $('#res-canvas');
    rc.width = c.width; rc.height = c.height;
    rc.getContext('2d').drawImage(c, 0, 0);
  }
  function drawBoxes(lines) {
    const wrap = $('#res-boxes'); wrap.innerHTML = '';
    const rc = $('#res-canvas');
    requestAnimationFrame(() => {
      const r = rc.getBoundingClientRect(), pr = $('#res-img-wrap').getBoundingClientRect();
      const k = r.width / rc.width, ox = r.left - pr.left, oy = r.top - pr.top;
      lines.forEach(l => {
        const d = document.createElement('div');
        d.className = 'lbox';
        Object.assign(d.style, { left: (ox + l.box.x0 * k) + 'px', top: (oy + l.box.y0 * k) + 'px', width: ((l.box.x1 - l.box.x0) * k) + 'px', height: ((l.box.y1 - l.box.y0) * k) + 'px' });
        d.onclick = () => {
          const sel = d.classList.contains('sel');
          $$('.lbox').forEach(x => x.classList.remove('sel'));
          if (sel) { showAll(); return; }
          d.classList.add('sel'); renderAnalysis(l.text, [l]); $('#line-filter').classList.remove('hidden');
          $('#what').scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
        wrap.appendChild(d);
      });
    });
  }
  function showAll() { $$('.lbox').forEach(x => x.classList.remove('sel')); renderAnalysis($('#ocr-text').value, st.lines); $('#line-filter').classList.add('hidden'); }
  $('#btn-all-lines').onclick = showAll;

  function render(text, meta, pos) {
    $('#busy').classList.add('hidden');
    $('#res-body').classList.remove('hidden');
    $('#ocr-text').value = text;
    $('#ocr-meta').textContent = meta || '';
    $('#line-filter').classList.add('hidden');
    $('#full-tr').className = 'full-tr muted small';
    $('#full-tr').textContent = 'Las palabras de arriba funcionan sin conexión. Para traducir la frase entera hace falta conexión (o un Chrome con traductor integrado).';
    st.renderPos = pos;
    renderAnalysis(text, st.lines);
    $('#scr-res .res-scroll').scrollTop = 0;
  }

  function stationInfo(list, pos) {
    if (!list) return '';
    if (pos) {
      const n = nearestOf(list, pos);
      if (n && n.d < 60) return `<span class="note">📍 ${fmtKm(n.d)} ${bearing(pos, n.s)} · <a href="${mapLink('', n.s.lat, n.s.lon)}" target="_blank" rel="noopener">mapa</a></span>`;
    }
    return list.length === 1 ? `<span class="note"><a href="${mapLink('', list[0].lat, list[0].lon)}" target="_blank" rel="noopener">ver en el mapa</a></span>` : '';
  }

  function renderAnalysis(text, lines) {
    const words = $('#words'), pos = st.renderPos;
    if (!text.trim()) {
      $('#what-icon').textContent = '🤔';
      $('#what-label').textContent = 'Sin texto';
      $('#what-text').textContent = 'No encontré texto japonés';
      $('#quick').textContent = 'Probá acercarte o recortar solo el cartel. Si la foto quedó de costado, usá "Girar la foto".';
      words.innerHTML = '';
      $('#romaji').textContent = '';
      $('#near').classList.add('hidden');
      return;
    }
    const a = JPDict.analyze(text);
    st.last = a;
    $('#what-icon').textContent = a.catInfo.icon;
    $('#what-label').textContent = a.catInfo.label;
    $('#what-text').textContent = a.catInfo.text;
    // lectura rápida por renglón, con el romaji/inglés que trae el propio cartel
    const textLines = text.split('\n');
    const latinFor = i => { const l = lines && lines.find(x => x.text === textLines[i]); return l && l.latin ? l.latin : ''; };
    const q = $('#quick');
    const qh = a.quickLines.slice(0, 30).map((l, i) => {
      let lat = latinFor(i);
      const squash = x => x.toLowerCase().replace(/[^a-z]/g, '');
      if (lat && squash(l).includes(squash(lat))) lat = '';
      if (!l && !lat) return '';
      return `<div class="ql">${esc(l)}${lat ? ` <span class="lat">«${esc(lat)}»</span>` : ''}</div>`;
    }).join('');
    // estaciones que nombra el cartel, con distancia y rumbo desde donde estás
    let stq = '';
    if (pos) {
      const seenSt = new Set(), parts = [];
      for (const d of a.items) {
        if (!d.st || seenSt.has(d.jp)) continue;
        seenSt.add(d.jp);
        const n = nearestOf(d.st, pos);
        if (n && n.d < 60) parts.push(`${esc(n.s.r || d.jp)} ${fmtKm(n.d)} ${bearing(pos, n.s)}`);
      }
      if (parts.length) stq = `<div class="ql st-q">📍 ${parts.join(' · ')}</div>`;
    }
    q.innerHTML = (qh || '(no pude interpretar las palabras)') + stq;
    const ta = $('#ocr-text'); ta.rows = Math.min(8, Math.max(2, text.split('\n').length));
    $('#romaji').textContent = a.items.filter(d => d.romaji).map(d => d.romaji).join(' ');
    const seen = new Set();
    words.innerHTML = a.items.map(d => {
      const key = d.jp + '|' + d.es + '|' + d.en;
      if (seen.has(key)) return '';
      seen.add(key);
      const tagTxt = { es: 'ES', en: 'EN', kanji: 'KANJI', unk: '?', price: '#', st: 'ESTACIÓN' }[d.kind] || '';
      let m = '';
      if (d.es) m += `<span class="es">${esc(d.es)}</span>`;
      if (d.en && (d.kind === 'en' || d.kind === 'kanji')) m += (d.es ? '<span class="note">' : '<span class="en">') + esc(d.kind === 'kanji' ? d.en : d.en.split(' | ').slice(0, 2).join(' · ')) + '</span>';
      if (!d.es && !d.en && d.kind === 'unk') m += '<span class="en">sin coincidencia</span>';
      if (d.st && d.kind !== 'st') m += `<span class="note">También es el nombre de una estación${(d.st.find(x => x.r) || {}).r ? ' (' + esc(d.st.find(x => x.r).r) + ')' : ''}</span>`;
      if (d.st) m += stationInfo(d.st, pos);
      if (d.base) m += `<span class="note">forma base: ${esc(d.base)}</span>`;
      if (d.fixed) m += `<span class="note">corregido del OCR como ${esc(d.fixed)}</span>`;
      if (d.guess) m += `<span class="note">${d.how === 'cut' ? 'texto cortado, probablemente' : 'probablemente quiso decir'} ${esc(d.guess)}</span>`;
      const rd = d.reading && d.reading !== d.jp ? `${esc(d.reading)} · ${esc(d.romaji)}` : esc(d.romaji);
      return `<div class="w${d.particle ? ' prt' : ''}"><div><div class="jp" lang="ja">${esc(d.jp)}</div><div class="rd">${rd}</div></div><div class="m"><span class="tag ${d.kind}">${tagTxt}</span>${m}</div></div>`;
    }).join('');
    renderNear(a, pos);
  }

  function renderNear(a, pos) {
    const box = $('#near');
    if (!pos || !JPDict.D.stations) { box.classList.add('hidden'); return; }
    const near = nearbyStations(pos, 3);
    let html = '<div class="card-h">📍 Cerca tuyo</div>';
    if (near.length) html += near.map(n => `<div class="st"><span><b lang="ja">${esc(n.s.n)}</b> ${n.s.r ? esc(n.s.r) : ''}</span><span>${fmtKm(n.d)} ${bearing(pos, n.s)} · <a href="${mapLink('', n.s.lat, n.s.lon)}" target="_blank" rel="noopener">mapa</a></span></div>`).join('');
    else html += '<div class="small muted">No hay estaciones de tren a menos de 5 km.</div>';
    html += `<div class="small muted" style="margin-top:6px">Precisión de tu ubicación: ±${Math.round(pos.acc)} m</div>`;
    box.innerHTML = html;
    box.classList.remove('hidden');
  }

  $('#btn-relook').onclick = () => { const t = JPDict.cleanOCR($('#ocr-text').value); $('#ocr-text').value = t; renderAnalysis(t, st.lines); };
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
    if (!st.work) return toast('Esta lectura es del historial: sacá una foto nueva');
    if (b.dataset.retry === 'rot') { st.work = JPImg.rotateCanvas90(st.work, 1); st.src = JPImg.rotateCanvas90(st.src, 1); st.quad = null; analyze({}); }
    else analyze({ limit: 2048 });
  });
  $('#btn-recrop').onclick = () => { if (st.src) openEditor(); else toast('Esta lectura es del historial: sacá una foto nueva'); };
  $('#btn-res-back').onclick = () => show('scr-cam');
  $('#btn-res-cam').onclick = () => show('scr-cam');

  // ── historial ──
  const HK = 'jpcam.hist';
  const getHist = () => LS.get(HK, []);
  function saveHistory(text, pos) {
    if (!text.trim()) return;
    try {
      const c = JPImg.scaleCanvas(st.work, 200);
      const thumb = c.toDataURL('image/jpeg', 0.6);
      const h = getHist();
      h.unshift({ t: Date.now(), text, quick: st.last ? st.last.quick : '', cat: st.last ? st.last.cat : 'general', thumb, pos: pos ? { lat: +pos.lat.toFixed(5), lon: +pos.lon.toFixed(5) } : null });
      LS.set(HK, h.slice(0, 40));
    } catch (e) { /* almacenamiento lleno o bloqueado */ }
  }
  function renderHist() {
    const h = getHist();
    $('#hist-list').innerHTML = h.length ? h.map((it, i) => `<div class="h-item" data-i="${i}"><img src="${it.thumb}" alt=""><div style="min-width:0"><div class="t" lang="ja">${esc(it.text.split('\n')[0])}</div><div class="q">${(JPDict.CAT[it.cat] || {}).icon || ''} ${esc(it.quick)}</div><div class="d">${new Date(it.t).toLocaleString('es-AR')}${it.pos ? ` · <a href="${mapLink('', it.pos.lat, it.pos.lon)}" target="_blank" rel="noopener">📍 dónde lo vi</a>` : ''}</div></div></div>`).join('')
      : '<div class="h-empty">Todavía no hay lecturas guardadas.</div>';
    $$('.h-item').forEach(el => el.onclick = e => {
      if (e.target.closest('a')) return;
      const it = getHist()[+el.dataset.i];
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); drawResImage(c); };
      img.src = it.thumb;
      st.src = null; st.work = null; st.lines = [];
      show('scr-res'); $('#res-boxes').innerHTML = '';
      render(it.text, new Date(it.t).toLocaleString('es-AR'), it.pos ? { ...it.pos, acc: 0 } : null);
    });
  }
  $('#btn-history').onclick = () => { renderHist(); show('scr-hist'); };
  $('#btn-hist-back').onclick = () => show('scr-cam');
  $('#btn-hist-clear').onclick = () => { if (confirm('¿Borrar todo el historial?')) { localStorage.removeItem(HK); renderHist(); } };
  $('#status-chip').onclick = () => toast($('#status-text').textContent);

  const geoBox = $('#opt-geo');
  geoBox.checked = geoOn();
  geoBox.onchange = () => {
    if (!geoBox.checked) { LS.set('jpcam.geo', false); st.pos = null; return; }
    if (!navigator.geolocation) { geoBox.checked = false; return toast('Este navegador no da ubicación'); }
    navigator.geolocation.getCurrentPosition(
      p => { LS.set('jpcam.geo', true); st.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; toast('Ubicación activada'); },
      () => { geoBox.checked = false; LS.set('jpcam.geo', false); toast('No se dio permiso de ubicación'); },
      { enableHighAccuracy: true, timeout: 10000 });
  };

  // ── arranque ──
  let dicPromise;
  function boot() {
    setStatus();
    show('scr-cam');
    dicPromise = JPDict.load().then(() => { st.ready.dic = true; setStatus(); })
      .catch(e => { st.ready.error = 'Error cargando diccionario'; setStatus(); console.error(e); });
    const ocrP = JPOcr.warm().then(() => { st.ready.ocr = true; setStatus(); })
      .catch(e => { console.error(e); st.ready.error = 'Error cargando el lector'; setStatus(); });
    Promise.all([dicPromise, ocrP]).then(() => JPOcr.buildMask(new Set(JPDict.D.kanji.keys())));
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => { st.ready.sw = true; setStatus(); }).catch(() => { });
    }
    if (location.protocol === 'file:') { st.ready.error = 'Abrila desde un servidor (http/https), no como archivo'; setStatus(); }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCam(); else if ($('#scr-cam').classList.contains('active')) startCam(); });
  window.JPCamApp = { st, analyze, loadSource, renderAnalysis, nearbyStations };
  boot();
})();
