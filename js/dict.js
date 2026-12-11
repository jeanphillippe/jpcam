/* JPCam · diccionario offline, segmentación, deinflexión, romaji y clasificación */
(function () {
  'use strict';

  const D = {
    ready: false,
    words: new Map(),   // clave -> resto de la línea
    canon: new Map(),   // forma canónica (confusiones OCR) -> clave real
    kanji: new Map(),   // 字 -> {on, kun, es, en}
    frases: new Map(),  // escritura -> {r, es, cat}
  };

  // ── Carga ───────────────────────────────────────────────
  async function fetchGz(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('No se pudo cargar ' + url);
    const buf = new Uint8Array(await res.arrayBuffer());
    // algunos servidores ya lo descomprimen solos: se revisa la firma gzip
    if (buf[0] !== 0x1f || buf[1] !== 0x8b) return new TextDecoder().decode(buf);
    if (!('DecompressionStream' in window)) throw new Error('Este navegador no soporta DecompressionStream (actualizá Safari o Chrome)');
    const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(ds).text();
  }

  const CONF = { '一': 'ー', '－': 'ー', '—': 'ー', '―': 'ー', '‐': 'ー', '-': 'ー', '~': 'ー', '〜': 'ー',
    '口': 'ロ', '力': 'カ', '工': 'エ', '夕': 'タ', '卜': 'ト', '二': 'ニ', '八': 'ハ',
    'へ': 'ヘ', 'べ': 'ベ', 'ぺ': 'ペ', '才': 'オ', '千': 'チ', '丼': '井', '汗': '汁', '末': '未', '曰': '日', '己': '已', '巳': '已' };
  const CONF_RE = /[一－—―‐\-~〜口力工夕卜二八へべぺ才千丼井汗汁末未曰己巳已]/;
  function canonize(s) { let o = ''; for (const c of s) o += CONF[c] || c; return o; }

  async function load(onStep) {
    // Frasario curado
    for (const [jp, r, es, cat] of (window.JPCAM_FRASES || [])) {
      const k = norm(jp);
      D.frases.set(k, { r, es, cat });
    }
    D.frCanon = new Map();
    for (const k of D.frases.keys()) { const c = canonize(k); if (c !== k && !D.frCanon.has(c)) D.frCanon.set(c, k); }
    D.byLen = new Map();
    for (const [k, v] of D.frases) { if (k.length < 3) continue; if (!D.byLen.has(k.length)) D.byLen.set(k.length, []); D.byLen.get(k.length).push([k, v]); }
    D.fr3 = [...D.frases.entries()].filter(([k]) => k.length >= 3);
    onStep && onStep('kanji');
    const ktxt = await fetchGz('data/kanji.bin');
    for (const line of ktxt.split('\n')) {
      const [k, on, kun, es, en] = line.split('\t');
      if (k) D.kanji.set(k, { on, kun, es, en });
    }
    onStep && onStep('stations');
    D.stations = new Map();
    try {
      const stxt = await fetchGz('data/stations.bin');
      for (const line of stxt.split('\n')) {
        const [n, r, lat, lon, nl] = line.split('\t');
        if (!n) continue;
        if (!D.stations.has(n)) D.stations.set(n, []);
        D.stations.get(n).push({ n, r, lat: +lat, lon: +lon, lines: +nl });
      }
    } catch (e) { /* sin estaciones */ }
    onStep && onStep('dic');
    const txt = await fetchGz('data/dic.bin');
    let start = 0;
    const len = txt.length;
    while (start < len) {
      let end = txt.indexOf('\n', start);
      if (end < 0) end = len;
      const tab = txt.indexOf('\t', start);
      if (tab > start && tab < end) {
        const key = txt.slice(start, tab);
        D.words.set(key, txt.slice(tab + 1, end));
        if (CONF_RE.test(key)) {
          const c = canonize(key);
          if (c !== key && !D.canon.has(c)) D.canon.set(c, key);
        }
      }
      start = end + 1;
    }
    D.ready = true;
  }

  // ── Normalización ───────────────────────────────────────
  const CJK = '぀-ヿ㐀-鿿豈-﫿々〆ー';
  const RE_JP_SPACE = new RegExp('([' + CJK + '])[ \\t\\u3000]+(?=[' + CJK + '])', 'g');
  function norm(s) {
    if (!s) return '';
    s = s.normalize('NFKC');
    s = s.replace(RE_JP_SPACE, '$1');
    return s;
  }
  // limpia el ruido típico del OCR
  function cleanOCR(s) {
    s = norm(s);
    s = s.replace(/[|｜¦]/g, '').replace(/[“”"`´]/g, '');
    // ー mal leído como 一 dentro de katakana
    s = s.replace(/([゠-ヿ])[一－—―‐](?=[゠-ヿ]|$|\s)/g, '$1ー');
    // ロ (katakana) leído como 口 tras kanji: 出ロ -> 出口
    s = s.replace(/([一-鿿])ロ/g, '$1口');
    s = s.split('\n').map(l => l.replace(/\s{2,}/g, ' ').trim()).filter(l => l && !/^[\s\p{P}\p{S}_]{1,3}$/u.test(l)).join('\n');
    return s;
  }

  const isKanji = c => /[㐀-鿿豈-﫿々]/.test(c);
  const isKana = c => /[぀-ヿー]/.test(c);
  const isKata = c => /[゠-ヿ]/.test(c);
  const isJP = c => isKanji(c) || isKana(c);
  function toHira(s) { return s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)); }
  function toKata(s) { return s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60)); }

  // ── Romaji (Hepburn) ───────────────────────────────────
  const RO = { あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',わ:'wa',ゐ:'i',ゑ:'e',を:'o',ん:'n',が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',だ:'da',ぢ:'ji',づ:'zu',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',ゔ:'vu',ぁ:'a',ぃ:'i',ぅ:'u',ぇ:'e',ぉ:'o',ゃ:'ya',ゅ:'yu',ょ:'yo',ゎ:'wa' };
  const DIG = { きゃ:'kya',きゅ:'kyu',きょ:'kyo',しゃ:'sha',しゅ:'shu',しょ:'sho',ちゃ:'cha',ちゅ:'chu',ちょ:'cho',にゃ:'nya',にゅ:'nyu',にょ:'nyo',ひゃ:'hya',ひゅ:'hyu',ひょ:'hyo',みゃ:'mya',みゅ:'myu',みょ:'myo',りゃ:'rya',りゅ:'ryu',りょ:'ryo',ぎゃ:'gya',ぎゅ:'gyu',ぎょ:'gyo',じゃ:'ja',じゅ:'ju',じょ:'jo',びゃ:'bya',びゅ:'byu',びょ:'byo',ぴゃ:'pya',ぴゅ:'pyu',ぴょ:'pyo',ぢゃ:'ja',ぢゅ:'ju',ぢょ:'jo',
    てぃ:'ti',でぃ:'di',とぅ:'tu',どぅ:'du',ふぁ:'fa',ふぃ:'fi',ふぇ:'fe',ふぉ:'fo',うぃ:'wi',うぇ:'we',うぉ:'wo',ゔぁ:'va',ゔぃ:'vi',ゔぇ:'ve',ゔぉ:'vo',しぇ:'she',じぇ:'je',ちぇ:'che',つぁ:'tsa',つぃ:'tsi',つぇ:'tse',つぉ:'tso',いぇ:'ye',くぁ:'kwa',ぐぁ:'gwa' };
  function romaji(s) {
    s = toHira(norm(s));
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i], two = s.substr(i, 2);
      if (c === 'っ') {
        const nx = DIG[s.substr(i + 1, 2)] || RO[s[i + 1]] || '';
        out += nx ? (nx.startsWith('ch') ? 't' : nx[0]) : '';
        continue;
      }
      if (c === 'ー') { const v = out.match(/[aeiou]$/); out += v ? v[0] : '-'; continue; }
      if (DIG[two]) { out += DIG[two]; i++; continue; }
      if (RO[c] !== undefined) {
        if (c === 'ん' && /[aiueoy]/.test((RO[s[i + 1]] || '')[0] || '')) { out += "n'"; continue; }
        out += RO[c]; continue;
      }
      out += c;
    }
    return out;
  }

  // ── Deinflexión (simplificada, estilo Yomichan) ───────────
  const U = 'うくぐすつぬぶむる', I = 'いきぎしちにびみり', A = 'わかがさたなばまら', E = 'えけげせてねべめれ', O = 'おこごそとのぼもろ';
  const RULES = [];
  const add = (from, to, type) => RULES.push([from, to, type]);
  const STEM_SUF = ['ます', 'ました', 'ません', 'ませんでした', 'ましょう', 'たい', 'たかった', 'たくない', 'ながら', 'なさい', 'そう', 'に'];
  const NEG_SUF = ['ない', 'なかった', 'なくて', 'ず', 'ずに', 'ないで', 'なければ'];
  for (let k = 0; k < 9; k++) {
    for (const s of STEM_SUF) add(I[k] + s, U[k], 'v5');
    for (const s of NEG_SUF) add(A[k] + s, U[k], 'v5');
    add(E[k] + 'る', U[k], 'v5'); add(E[k] + 'ば', U[k], 'v5'); add(E[k], U[k], 'v5');
    add(A[k] + 'れる', U[k], 'v5'); add(A[k] + 'せる', U[k], 'v5');
    add(O[k] + 'う', U[k], 'v5');
  }
  const TE = { 'く': ['いて', 'いた'], 'ぐ': ['いで', 'いだ'], 'す': ['して', 'した'], 'う': ['って', 'った'], 'つ': ['って', 'った'], 'る': ['って', 'った'], 'ぬ': ['んで', 'んだ'], 'ぶ': ['んで', 'んだ'], 'む': ['んで', 'んだ'] };
  for (const u in TE) for (const t of TE[u]) { add(t, u, 'v5'); add(t + 'ら', u, 'v5'); add(t + 'り', u, 'v5'); }
  add('って', 'く', 'v5'); add('った', 'く', 'v5'); // 行く
  for (const s of [...STEM_SUF, ...NEG_SUF, 'て', 'た', 'たら', 'たり', 'よう', 'れば', 'られる', 'させる', 'ろ', 'れる'])
    add(s, 'る', 'v1');
  for (const s of [...STEM_SUF, 'て', 'た', 'たら', 'ない', 'なかった', 'よう', 'ろ'].map(x => 'し' + x).concat(['される', 'させる', 'すれば', 'せず', 'せずに', 'しない', 'できる', 'できます', 'できません']))
    add(s, 'する', 'vs');
  for (const s of ['かった', 'くない', 'くなかった', 'くて', 'く', 'さ', 'そう', 'ければ', 'くありません', 'すぎる'])
    add(s, 'い', 'adj-i');
  // auxiliares que cuelgan de la forma て
  for (const aux of ['いる', 'います', 'いた', 'いました', 'る', 'ます', 'ください', '下さい', 'ある', 'あります', 'おく', 'しまう', 'もいい', 'はいけない'])
    { add('て' + aux, 'て', '*'); add('で' + aux, 'で', '*'); }
  add('です', '', '*'); add('でした', '', '*');

  function posType(pos) {
    const t = new Set();
    for (const p of pos) {
      if (p.startsWith('v5')) t.add('v5');
      else if (p === 'v1' || p === 'v1-s' || p === 'vk') t.add('v1');
      else if (p.startsWith('vs')) t.add('vs');
      else if (p === 'adj-i' || p === 'adj-ix') t.add('adj-i');
    }
    return t;
  }
  function deinflect(word) {
    const out = [];
    const seen = new Set([word]);
    let frontier = [{ w: word, n: 0 }];
    for (let depth = 0; depth < 4 && frontier.length; depth++) {
      const next = [];
      for (const f of frontier) {
        for (const [from, to, type] of RULES) {
          if (f.w.length > from.length && f.w.endsWith(from)) {
            const w = f.w.slice(0, -from.length) + to;
            const sk = w + '|' + type;
            if (seen.has(sk)) continue;
            seen.add(sk);
            if (!seen.has(w)) { seen.add(w); next.push({ w, n: depth + 1 }); }
            if (type !== '*') out.push({ w, type });
            else out.push({ w, type: 'any' });
          }
        }
      }
      frontier = next;
    }
    return out;
  }

  // ── Búsqueda ─────────────────────────────────────────────
  function parseEntry(key, rest) {
    const f = rest.split('\t');
    return { key, reading: f[0] || (isKana(key[0]) ? key : ''), pos: f[1] ? f[1].split(',') : [], gloss: f[2] || '', rank: f[3] ? +f[3] : 999999 };
  }
  function getEntry(key) {
    const rest = D.words.get(key);
    if (rest === undefined) return null;
    if (rest[0] === '=') {
      const keys = rest.slice(1).split(',');
      const main = D.words.get(keys[0]);
      if (!main || main[0] === '=') return null;
      const e = parseEntry(keys[0], main);
      e.written = key;
      e.alts = keys.slice(1);
      return e;
    }
    const e = parseEntry(key, rest);
    e.written = key;
    return e;
  }
  function lookupExact(s) {
    let e = getEntry(s);
    if (e) return e;
    if (CONF_RE.test(s) || /[ロカエタトニハヘベペオチ井汁未日已]/.test(s)) {
      const c = canonize(s);
      let k = D.canon.get(c);
      if (k === s) k = null;
      if (!k && c !== s && D.words.has(c)) k = c;
      if (k) { e = getEntry(k); if (e) { e.written = s; e.fixed = k; return e; } }
    }
    if (/[ァ-ヶ]/.test(s)) { e = getEntry(toHira(s)); if (e) { e.written = s; return e; } }
    return null;
  }
  function getFrase(s) {
    const f = D.frases.get(s);
    if (f) return f;
    const c = canonize(s);
    const k = D.frCanon.get(c);
    if (k && k !== s) return D.frases.get(k);
    return c !== s ? D.frases.get(c) : undefined;
  }
  function lookup(s) {
    const fr = getFrase(s);
    const e = lookupExact(s);
    const st = s.length >= 2 && D.stations ? D.stations.get(s) : null;
    if (fr || e || st) return { fr, e, st };
    // deinflexión si termina en kana
    if (s.length >= 2 && isKana(s[s.length - 1])) {
      for (const c of deinflect(s)) {
        if (c.w.length < 1) continue;
        const e2 = lookupExact(c.w);
        if (e2) {
          const t = posType(e2.pos);
          if (c.type === 'any' || t.has(c.type)) { e2.written = s; e2.base = c.w; return { fr: getFrase(c.w), e: e2 }; }
        }
      }
    }
    return null;
  }

  // Coincidencia aproximada contra el frasario: 1 carácter distinto (error de OCR) o frase cortada al final de la línea
  function fuzzy(text, i, minLen, atLineStart) {
    const lineEnd = (() => { const n = text.indexOf('\n', i); return n < 0 ? text.length : n; })();
    const rest = text.slice(i, lineEnd);
    let best = null;
    // a) sustitución de 1 carácter (frases de 3+ caracteres)
    let jpLen = 0;
    while (jpLen < rest.length && isJP(rest[jpLen])) jpLen++;
    for (let L = Math.min(12, jpLen); L >= Math.max(4, minLen + 1); L--) {
      const s = rest.slice(0, L), list = D.byLen.get(L);
      if (!list) continue;
      for (const [k, v] of list) {
        let d = 0;
        for (let j = 0; j < L && d < 2; j++) if (k[j] !== s[j]) d++;
        if (d === 1) { best = { s, L, fr: v, guess: k, how: 'ocr' }; break; }
      }
      if (best) return best;
    }
    // b) frase cortada: lo que queda del renglón es el comienzo de una frase conocida
    if (rest.length >= 2 && rest.length > minLen && jpLen === rest.length) {
      for (const [k, v] of D.fr3) {
        if (k.length > rest.length && k.length - rest.length <= 3 && k.startsWith(rest)) return { s: rest, L: rest.length, fr: v, guess: k, how: 'cut' };
      }
    }
    // c) cortada al principio: el renglón arranca con el final de una frase conocida
    if (atLineStart) {
      for (let L = Math.min(10, jpLen); L >= Math.max(2, minLen + 1); L--) {
        const s = rest.slice(0, L);
        for (const [k, v] of D.fr3) if (k.length > L && k.length - L <= 2 && k.endsWith(s)) return { s, L, fr: v, guess: k, how: 'cut' };
      }
    }
    return null;
  }

  // ── Segmentación ─────────────────────────────────────────
  let LC = new Map();
  const cachedLookup = s => { if (LC.has(s)) return LC.get(s); const r = lookup(s); LC.set(s, r); return r; };
  function segmentRun(run, lineStart) {
    const n = run.length;
    const best = new Float64Array(n + 1).fill(Infinity), prev = new Array(n + 1);
    best[0] = 0;
    for (let p = 0; p < n; p++) {
      if (best[p] === Infinity) continue;
      const relax = (L, cost, tok) => { const c = best[p] + cost; if (c < best[p + L]) { best[p + L] = c; prev[p + L] = { p, tok }; } };
      for (let L = 1; L <= Math.min(14, n - p); L++) {
        const sub = run.substr(p, L);
        const r = cachedLookup(sub);
        if (!r) continue;
        const e = r.e;
        let cost = 1;
        if (e) cost += Math.min(0.6, e.rank >= 999999 ? 0.6 : e.rank / 40000);
        if (r.fr) cost -= 0.35;
        if (L === 1) cost += 0.45;
        if (e && e.base) cost += 0.1;
        if (e && e.fixed) cost += 0.25;
        if (!e && !r.fr && r.st) cost = 1.2;
        if (r.st && (e || r.fr)) cost -= 0.05;
        relax(L, cost, { t: 'word', s: sub, fr: r.fr, e, st: r.st });
      }
      const fz = fuzzy(run, p, 0, lineStart && p === 0);
      if (fz) relax(fz.L, 1.4, { t: 'word', s: fz.s, fr: fz.fr, e: lookupExact(fz.guess), guess: fz.guess, how: fz.how });
      // katakana larga desconocida: nombre propio o palabra extranjera, mejor entera que partida en pedazos
      if (isKata(run[p]) && (p === 0 || !isKata(run[p - 1]))) {
        let q = p; while (q < n && (isKata(run[q]) || run[q] === 'ー')) q++;
        const kw = run.slice(p, q);
        if (kw.length >= 4 && !cachedLookup(kw)) relax(kw.length, 2.2, { t: 'kana', s: kw });
      }
      const c = run[p];
      if (isKanji(c)) relax(1, 2.6, { t: 'kanji', s: c, k: D.kanji.get(c) });
      else relax(1, 3, { t: 'kana', s: c });
    }
    const out = [];
    for (let q = n; q > 0; q = prev[q].p) out.push(prev[q].tok);
    return out.reverse();
  }

  function segment(text) {
    LC = new Map();
    text = norm(text);
    const toks = [];
    let i = 0;
    const N = text.length;
    while (i < N) {
      const c = text[i];
      if (c === '\n') { toks.push({ t: 'nl' }); i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      // teléfonos, horarios, distancias
      const rest = text.slice(i);
      const tel = rest.match(/^0\d{1,4}[-‐ー−－]\d{1,4}(?:[-‐ー−－]\d{2,4})?/);
      if (tel) { toks.push({ t: 'tel', s: tel[0] }); i += tel[0].length; continue; }
      const hr = rest.match(/^\d{1,2}[:：]\d{2}(?:[ \t]?[~〜～\-－ー][ \t]?\d{1,2}[:：]\d{2})?/);
      if (hr) { toks.push({ t: 'hora', s: hr[0] }); i += hr[0].length; continue; }
      const dm = rest.match(/^\d[\d,.]*[ \t]?(km|m|ｍ|メートル|キロ)(?![A-Za-z])/);
      if (dm) { toks.push({ t: 'dist', s: dm[0], value: dm[0].replace(/[^\d.,]/g, ''), unit: /km|キロ/.test(dm[1]) ? 'km' : 'm' }); i += dm[0].length; continue; }
      // precios y números
      const num = text.slice(i).match(/^[¥￥]?[ \t]?\d[\d,.]*[ \t]?(円|yen|YEN)?/);
      if (num && /\d/.test(num[0])) {
        const raw = num[0];
        const isPrice = /[¥￥]|円|yen/i.test(raw);
        const value = raw.replace(/[^\d.,]/g, '');
        toks.push({ t: isPrice ? 'price' : 'num', s: raw, value });
        i += raw.length; continue;
      }
      // texto latino
      const lat = text.slice(i).match(/^[A-Za-z][A-Za-z0-9.'&\-]*/);
      if (lat) {
        const fr = D.frases.get(lat[0]) || D.frases.get(lat[0].toUpperCase());
        toks.push({ t: 'latin', s: lat[0], fr }); i += lat[0].length; continue;
      }
      if (!isJP(c)) { if (!/[・、。，．,.!！?？:：;；()（）「」『』【】\[\]〔〕・…]/.test(c)) toks.push({ t: 'sym', s: c }); i++; continue; }
      // tramo japonés: segmentación por programación dinámica (menor costo = menos palabras y más comunes)
      let j = i;
      while (j < N && isJP(text[j])) j++;
      const lineStart = i === 0 || text[i - 1] === '\n';
      for (const t of segmentRun(text.slice(i, j), lineStart)) toks.push(t);
      i = j;
    }
    // unir katakana desconocida consecutiva (nombres, palabras extranjeras)
    const merged = [];
    for (const t of toks) {
      const prev = merged[merged.length - 1];
      if (t.t === 'kana' && prev && prev.t === 'kana') prev.s += t.s; else merged.push(t);
    }
    return merged;
  }

  // ── Presentación ─────────────────────────────────────────
  const PARTICLES = new Set(['は', 'が', 'を', 'に', 'へ', 'で', 'と', 'の', 'も', 'や', 'か', 'から', 'まで', 'より', 'ね', 'よ', 'な', 'です', 'ます', 'だ', 'て', 'た']);
  function shortGloss(g) {
    if (!g) return '';
    return g.split(' | ')[0].split(';')[0].replace(/\(.*?\)/g, '').trim();
  }
  function stationLabel(list) {
    const r = (list.find(x => x.r) || {}).r;
    return r ? 'Estación ' + r : 'Nombre de estación de tren o metro';
  }
  function describe(tok) {
    // devuelve {jp, reading, romaji, es, en, kind, cat}
    if (tok.t === 'word') {
      const e = tok.e;
      const reading = tok.fr ? tok.fr.r : (e ? e.reading : '');
      const stR = tok.st && !tok.fr && !e ? ((tok.st.find(x => x.r) || {}).r || '') : '';
      const kanjiEs = (!tok.fr && tok.s.length === 1 && isKanji(tok.s)) ? (D.kanji.get(tok.s) || {}).es : '';
      return {
        jp: tok.s, reading: reading || '', romaji: stR ? stR.toLowerCase() : romaji(reading || tok.s),
        es: tok.fr ? tok.fr.es : (kanjiEs || (tok.st && !e ? stationLabel(tok.st) : '')), en: e ? e.gloss : '',
        cat: tok.fr ? tok.fr.cat : (tok.st && !e ? 'lugar' : ''), base: e && e.base ? e.key : '', fixed: e && e.fixed && !tok.guess ? e.fixed : '',
        guess: tok.guess || '', how: tok.how || '', st: tok.st || null,
        particle: !tok.fr && e && (e.pos.includes('prt') || e.pos.includes('aux') || e.pos.includes('cop') || PARTICLES.has(tok.s)),
        kind: tok.fr ? 'es' : (e ? 'en' : 'st')
      };
    }
    if (tok.t === 'kanji') {
      const k = tok.k || {};
      const rd = (k.kun || '').split(',')[0].replace(/\..*/, '').replace(/-/g, '') || toHira((k.on || '').split(',')[0]);
      return { jp: tok.s, reading: rd, romaji: romaji(rd), es: k.es || '', en: k.en || '', kind: 'kanji', cat: '' };
    }
    if (tok.t === 'kana') {
      const kata = isKata(tok.s[0]);
      return { jp: tok.s, reading: toHira(tok.s), romaji: romaji(tok.s), es: kata ? 'Posible nombre o palabra extranjera' : '', en: '', kind: 'unk', cat: '' };
    }
    if (tok.t === 'price') {
      const n = tok.value.replace(/,/g, '');
      const fmt = Number(n).toLocaleString('es-AR');
      return { jp: tok.s, reading: '', romaji: '', es: fmt + ' yenes', en: '', kind: 'price', cat: 'dinero' };
    }
    if (tok.t === 'tel') return { jp: tok.s, reading: '', romaji: '', es: /^0120|^0800/.test(tok.s) ? 'Teléfono gratuito (desde Japón)' : 'Número de teléfono', en: '', kind: 'price', cat: '' };
    if (tok.t === 'hora') return { jp: tok.s, reading: '', romaji: '', es: 'Horario ' + tok.s.replace(/[~〜～\-－ー]/, ' a '), en: '', kind: 'price', cat: 'horario' };
    if (tok.t === 'dist') return { jp: tok.s, reading: '', romaji: '', es: tok.value + ' ' + (tok.unit === 'km' ? 'km' : 'metros'), en: '', kind: 'price', cat: 'direccion' };
    if (tok.t === 'latin' && tok.fr) return { jp: tok.s, reading: '', romaji: '', es: tok.fr.es, en: '', kind: 'es', cat: tok.fr.cat };
    return null;
  }

  const CAT = {
    comida: { icon: '🍜', label: 'Comida o menú', text: 'Parece un menú o cartel de comida' },
    transporte: { icon: '🚉', label: 'Transporte', text: 'Cartel de estación o transporte' },
    aviso: { icon: '⚠️', label: 'Aviso', text: 'Es un aviso, advertencia o prohibición' },
    bano: { icon: '🚻', label: 'Baños', text: 'Señala baños o vestuarios' },
    horario: { icon: '🕒', label: 'Horario / estado', text: 'Informa horario o si el local está abierto' },
    edificio: { icon: '🏛️', label: 'Edificio o lugar', text: 'Nombre o tipo de edificio, institución o lugar' },
    direccion: { icon: '🧭', label: 'Orientación', text: 'Señalización de dirección o ubicación' },
    tienda: { icon: '🛍️', label: 'Comercio', text: 'Cartel de un comercio o promoción' },
    dinero: { icon: '💴', label: 'Precios', text: 'Muestra precios o tarifas' },
    lugar: { icon: '📍', label: 'Lugar', text: 'Nombre de un lugar, barrio o estación' },
    general: { icon: '📝', label: 'Texto general', text: 'Texto informativo' }
  };
  const FOOD_HINT = /麺|丼|飯|肉|魚|鶏|豚|牛|焼|揚|汁|茶|酒|寿司|ラーメン|定食|カレー|そば|うどん|メニュー|ビール/;

  function analyze(text) {
    const toks = segment(text);
    const items = [];
    const score = {};
    let prices = 0, jpChars = 0, covered = 0;
    for (const t of toks) {
      if (t.s && t.t !== 'price' && t.t !== 'num') for (const c of t.s) if (isJP(c)) jpChars++;
      if (t.t === 'word' && t.s.length >= 2) covered += t.s.length;
      if (t.t === 'word' && t.s.length === 1 && (t.fr || (t.e && t.e.rank < 20000))) covered += 1;
      const d = describe(t);
      t._d = d;
      if (!d) continue;
      if (t.t === 'price') prices++;
      if (d.cat) score[d.cat] = (score[d.cat] || 0) + (d.cat === 'lugar' ? 1 : (d.jp.length >= 2 ? 2 : 1));
      items.push(d);
    }
    if (prices) { score.dinero = (score.dinero || 0) + prices; if (FOOD_HINT.test(text)) score.comida = (score.comida || 0) + prices * 2; }
    let top = Object.entries(score).sort((a, b) => b[1] - a[1]);
    let cat = top.length ? top[0][0] : 'general';
    if (cat === 'dinero' && (score.comida || 0) > 0) cat = 'comida';
    // lectura rápida, renglón por renglón
    const quickLines = [];
    let cur = [];
    const flush = () => { quickLines.push(cur.join(' · ')); cur = []; };
    for (const t of toks) {
      if (t.t === 'nl') { flush(); continue; }
      const d = t._d;
      if (!d || d.particle) continue;
      let m = d.es || shortGloss(d.en);
      if (d.kind === 'unk') m = '«' + d.romaji + '»';
      if (d.kind === 'kanji' && !d.es) m = (d.en || '').split(';')[0];
      if (m && cur[cur.length - 1] !== m) cur.push(m);
    }
    flush();
    const coverage = jpChars ? covered / jpChars : 0;
    return { tokens: toks, items, cat, catInfo: CAT[cat], quick: quickLines.filter(Boolean).join(' / '), quickLines, coverage, jpChars, prices };
  }

  window.JPDict = { D, load, analyze, segment, romaji, toHira, toKata, norm, cleanOCR, isJP, lookup, CAT };
})();
