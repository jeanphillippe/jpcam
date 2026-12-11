/* JPCam · geometría de imagen: homografías, recortes en perspectiva, rotaciones */
(function () {
  'use strict';

  // Homografía que lleva el rectángulo destino (0,0)-(w,h) al cuadrilátero origen [TL, TR, BR, BL]
  function homography(src, w, h) {
    const dst = [[0, 0], [w, 0], [w, h], [0, h]];
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = dst[i], [u, v] = src[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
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

  // Muestreo bilineal del cuadrilátero hacia un rectángulo W×H. Llama a put(i, r, g, b) por píxel.
  function sampleQuad(src, quad, W, H, put) {
    const { width: sw, height: sh, data } = src;
    const M = homography(quad, W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = M[6] * (x + 0.5) + M[7] * (y + 0.5) + 1;
        let u = (M[0] * (x + 0.5) + M[1] * (y + 0.5) + M[2]) / d - 0.5;
        let v = (M[3] * (x + 0.5) + M[4] * (y + 0.5) + M[5]) / d - 0.5;
        if (u < 0) u = 0; if (v < 0) v = 0;
        if (u > sw - 1.001) u = sw - 1.001; if (v > sh - 1.001) v = sh - 1.001;
        const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
        const i0 = (y0 * sw + x0) * 4, i1 = i0 + sw * 4;
        const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
        put(y * W + x,
          data[i0] * w00 + data[i0 + 4] * w01 + data[i1] * w10 + data[i1 + 4] * w11,
          data[i0 + 1] * w00 + data[i0 + 5] * w01 + data[i1 + 1] * w10 + data[i1 + 5] * w11,
          data[i0 + 2] * w00 + data[i0 + 6] * w01 + data[i1 + 2] * w10 + data[i1 + 6] * w11);
      }
    }
  }

  // Recorte en perspectiva a un canvas color (para el editor: enderezar lo marcado con las 4 esquinas)
  function quadToCanvas(srcCanvas, quad, maxSide) {
    let w = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]));
    let h = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
    let k = Math.min(2.5, maxSide / Math.max(w, h));
    if (k > 1 && Math.max(w, h) > maxSide * 0.6) k = 1;
    const W = Math.max(8, Math.round(w * k)), H = Math.max(8, Math.round(h * k));
    const src = srcCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    const out = new ImageData(W, H);
    const o = out.data;
    sampleQuad(src, quad, W, H, (i, r, g, b) => { o[i * 4] = r; o[i * 4 + 1] = g; o[i * 4 + 2] = b; o[i * 4 + 3] = 255; });
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').putImageData(out, 0, 0);
    return c;
  }

  // Recorte de una caja de texto hacia el tensor del reconocedor: [1,3,48,W], BGR, (x/255-0.5)/0.5
  function quadToTensor(src, quad, W, H) {
    const plane = W * H, t = new Float32Array(3 * plane);
    sampleQuad(src, quad, W, H, (i, r, g, b) => {
      t[i] = b / 127.5 - 1; t[plane + i] = g / 127.5 - 1; t[2 * plane + i] = r / 127.5 - 1;
    });
    return t;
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

  function scaleCanvas(src, maxSide) {
    const k = Math.min(1, maxSide / Math.max(src.width, src.height));
    if (k === 1) return src;
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  window.JPImg = { homography, quadToCanvas, quadToTensor, rotateCanvas90, scaleCanvas, dist };
})();
