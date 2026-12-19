// A capture that is mostly one flat colour is a broken frame, not a view: a non-finite value held in a feedback buffer
// (bloom, TAA history) paints a dark block, a lens inside a vehicle fills the screen with its inside. flatShare() is the
// share of the image covered by the largest connected run of flat 16 px cells of one colour; the gallery warns past FLAT_MAX.
//   node tests/mobile/flat.mjs <png or dir>...   (prints each image's share; flags those past FLAT_MAX)
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export const FLAT_MAX = 0.4;
const CELL = 16, RANGE = 14, DRIFT = 6;

/** 8-bit RGB(A), non-interlaced PNG (what Playwright writes) to { w, h, px: RGB bytes } */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, ch = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = { 2: 3, 6: 4 }[d[9]]; if (d[8] !== 8 || !ch || d[12]) throw new Error('unsupported PNG'); }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch, img = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride, up = row - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? img[row + x - ch] : 0, b = y ? img[up + x] : 0, c = x >= ch && y ? img[up + x - ch] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      img[row + x] = v;
    }
  }
  if (ch === 3) return { w, h, px: img };
  const px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) { px[i * 3] = img[i * 4]; px[i * 3 + 1] = img[i * 4 + 1]; px[i * 3 + 2] = img[i * 4 + 2]; }
  return { w, h, px };
}

export function flatShare(png) {
  const { w, h, px } = decodePng(png), cw = Math.floor(w / CELL), chh = Math.floor(h / CELL);
  // per cell: its mean colour if every channel stays within RANGE across it, else null
  const mean = new Array(cw * chh).fill(null);
  for (let cy = 0; cy < chh; cy++) for (let cx = 0; cx < cw; cx++) {
    const lo = [255, 255, 255], hi = [0, 0, 0], sum = [0, 0, 0];
    for (let y = cy * CELL; y < (cy + 1) * CELL; y++) for (let x = cx * CELL; x < (cx + 1) * CELL; x++) {
      const i = (y * w + x) * 3;
      for (let k = 0; k < 3; k++) { const v = px[i + k]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); sum[k] += v; }
    }
    if (hi[0] - lo[0] <= RANGE && hi[1] - lo[1] <= RANGE && hi[2] - lo[2] <= RANGE) mean[cy * cw + cx] = sum.map(s => s / (CELL * CELL));
  }
  // largest 4-connected run of flat cells within DRIFT of its first cell's colour (a sky's gradient drifts out of it)
  const seen = new Uint8Array(cw * chh);
  let best = 0, color = null;
  for (let s = 0; s < mean.length; s++) {
    if (!mean[s] || seen[s]) continue;
    const c0 = mean[s], stack = [s];
    let n = 0; seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % cw, y = (i / cw) | 0; n++;
      for (const j of [x > 0 ? i - 1 : -1, x < cw - 1 ? i + 1 : -1, y > 0 ? i - cw : -1, y < chh - 1 ? i + cw : -1]) {
        if (j < 0 || seen[j] || !mean[j] || mean[j].some((v, k) => Math.abs(v - c0[k]) > DRIFT)) continue;
        seen[j] = 1; stack.push(j);
      }
    }
    if (n > best) { best = n; color = c0.map(Math.round); }
  }
  return { share: best / (cw * chh), color };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const files = process.argv.slice(2).flatMap(a => fs.statSync(a).isDirectory() ? fs.readdirSync(a).filter(f => f.endsWith('.png')).map(f => path.join(a, f)) : [a]);
  for (const f of files) {
    const { share, color } = flatShare(fs.readFileSync(f));
    console.log(`${share > FLAT_MAX ? 'FLAT' : 'ok  '} ${(share * 100).toFixed(1).padStart(5)}% rgb(${color}) ${f}`);
  }
}
