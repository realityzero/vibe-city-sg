// What the GPU holds for the tab once playing, by real allocation: every live WebGL texture, renderbuffer and buffer as
// the GL calls created it (internal format, size, mip levels: not what three's texture object suggests), matched to
// the three.js texture / render target / owner it belongs to, plus the GPU process's footprint by category.
// WebKit by default (Safari's engine, iPhone 12 profile).
//   node tests/mobile/gpumem.mjs [--engine webkit|chromium] [--url http://127.0.0.1:4173/] [--top 40] [--wait 5]
import { launch, pagePids } from './lib.mjs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { writeFileSync, mkdirSync } from 'fs';
const run = promisify(execFile);
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const engine = arg('engine', 'webkit'), base = arg('url', 'http://127.0.0.1:4173/'), TOP = +arg('top', 40), WAIT = +arg('wait', 5);
const url = base + (base.includes('?') ? '&' : '?') + 'skipTitle&newgame&freeroam=8&t=11';

mkdirSync('/tmp/vc-mobile', { recursive: true });
const h = await launch(engine);
await h.page.addInitScript(() => {
  const keep = (x, o) => { if (o.bytes > 1048576 && !o.stack) o.stack = (window.__lastStack || '').split('\n').slice(3).map(l => l.trim().replace(/https?:\/\/[^/]+\//, '')).filter(l => !l.includes('three.module')).slice(0, 6).join(' < '); };
  const BPP = { 0x8058: 4, 0x8C43: 4, 0x881A: 8, 0x8814: 16, 0x822F: 4, 0x8230: 8, 0x822D: 2, 0x822E: 4, 0x8229: 1, 0x822B: 2, 0x8D62: 2, 0x8C3A: 4, 0x8C3D: 4, 0x8059: 4, 0x81A5: 2, 0x81A6: 4, 0x8CAC: 4, 0x88F0: 4, 0x8CAD: 8, 0x1908: 4, 0x1907: 3, 0x8051: 3, 0x1909: 1, 0x190A: 2, 0x1906: 1, 0x8229: 1, 0x8F94: 1, 0x8F95: 2, 0x8F97: 4 };
  const NAME = { 0x8058: 'RGBA8', 0x8C43: 'SRGB8_A8', 0x881A: 'RGBA16F', 0x8814: 'RGBA32F', 0x822F: 'RG16F', 0x8230: 'RG32F', 0x822D: 'R16F', 0x822E: 'R32F', 0x8229: 'R8', 0x822B: 'RG8', 0x8D62: 'RGB565', 0x8C3A: 'R11G11B10F', 0x81A5: 'DEPTH16', 0x81A6: 'DEPTH24', 0x8CAC: 'DEPTH32F', 0x88F0: 'DEPTH24_S8', 0x1908: 'RGBA', 0x1907: 'RGB', 0x8051: 'RGB8', 0x1909: 'LUMINANCE', 0x190A: 'LUM_ALPHA', 0x1906: 'ALPHA' };
  const live = window.__glLive = new Map(); // GL object -> { kind, fmt, w, h, d, levels, bytes }
  const P = WebGL2RenderingContext.prototype, bound = new WeakMap();
  const B = gl => bound.get(gl) || (bound.set(gl, {}), bound.get(gl));
  const wrap = (name, fn) => { const o = P[name]; P[name] = function (...a) { try { fn.call(this, ...a); } catch { } return o.apply(this, a); }; };
  const mipSum = (w, h, lv, d = 1) => { let n = 0; for (let i = 0; i < lv; i++) n += Math.max(1, w >> i) * Math.max(1, h >> i) * d; return n; };
  const tgt = t => (t >= 0x8515 && t <= 0x851A) ? 0x8513 : t;
  wrap('bindTexture', function (t, x) { B(this)['t' + t] = x; });
  wrap('bindBuffer', function (t, b) { B(this)['b' + t] = b; });
  wrap('bindRenderbuffer', function (t, r) { B(this).rb = r; });
  wrap('texStorage2D', function (t, lv, f, w, h) { const x = B(this)['t' + t]; if (x) live.set(x, { kind: t === 0x8513 ? 'cube' : 'tex', fmt: NAME[f] || f.toString(16), w, h, d: 1, levels: lv, bytes: mipSum(w, h, lv) * (BPP[f] ?? 4) * (t === 0x8513 ? 6 : 1) }); keep(x, live.get(x)); });
  wrap('texStorage3D', function (t, lv, f, w, h, d) { const x = B(this)['t' + t]; if (x) live.set(x, { kind: 'tex3d', fmt: NAME[f] || f.toString(16), w, h, d, levels: lv, bytes: mipSum(w, h, lv, d) * (BPP[f] ?? 4) }); });
  wrap('texImage2D', function (t, lv, f, w, h) {
    if (typeof w !== 'number') { const src = arguments[5]; w = src?.width || src?.videoWidth || 0; h = src?.height || src?.videoHeight || 0; }
    const x = B(this)['t' + tgt(t)]; if (!x) return;
    const o = live.get(x) || { kind: tgt(t) === 0x8513 ? 'cube' : 'tex(img)', fmt: NAME[f] || f.toString(16), w: 0, h: 0, d: 1, levels: 0, bytes: 0, lv: {} };
    o.lv = o.lv || {}; o.lv[t + ':' + lv] = w * h * (BPP[f] ?? 4); o.bytes = Object.values(o.lv).reduce((a, b) => a + b, 0);
    if (lv === 0) { o.w = w; o.h = h; } o.levels = Math.max(o.levels, lv + 1); live.set(x, o); keep(x, o);
  });
  wrap('generateMipmap', function (t) { const x = B(this)['t' + t], o = x && live.get(x); if (o && o.kind === 'tex(img)' && o.levels === 1) { o.bytes *= 4 / 3; o.levels = 'gen'; } });
  wrap('renderbufferStorage', function (t, f, w, h) { const r = B(this).rb; if (r) live.set(r, { kind: 'rb', fmt: NAME[f] || f.toString(16), w, h, d: 1, levels: 1, bytes: w * h * (BPP[f] ?? 4) }); });
  wrap('renderbufferStorageMultisample', function (t, s, f, w, h) { const r = B(this).rb; if (r) live.set(r, { kind: 'rb x' + s, fmt: NAME[f] || f.toString(16), w, h, d: 1, levels: 1, bytes: w * h * (BPP[f] ?? 4) * Math.max(1, s) }); });
  wrap('bufferData', function (t, d) { const b = B(this)['b' + t]; if (b) { const o = live.get(b); live.set(b, { kind: 'buf', bytes: typeof d === 'number' ? d : d?.byteLength || 0, layouts: o?.layouts || new Set(), u8: o?.u8 }); } });
  // buffers and textures written again after creation (instance pools, bone textures): ANGLE gives a buffer the GPU may
  // still be reading a fresh copy, so these can hold more than their size
  wrap('bufferSubData', function (t, off, d, so, len) { const b = B(this)['b' + t], o = b && live.get(b); if (o) { o.subs = (o.subs || 0) + 1; o.subBytes = (o.subBytes || 0) + (len ? len * (d.BYTES_PER_ELEMENT || 1) : d?.byteLength || 0); if (!o.stack && o.bytes > 262144) o.stack = new Error().stack.split('\n').slice(2).map(l => l.trim().replace(/https?:\/\/[^/]+\//, '')).filter(l => !l.includes('three.module')).slice(0, 5).join(' < '); } });
  wrap('texSubImage2D', function (t) { const x = B(this)['t' + tgt(t)], o = x && live.get(x); if (o) o.subs = (o.subs || 0) + 1; });
  // Metal wants vertex strides and offsets in multiples of 4 and has no 8-bit indices: ANGLE converts those buffers
  // into copies of its own (GPU memory the GL accounting never sees)
  const TB = { 0x1400: 1, 0x1401: 1, 0x1402: 2, 0x1403: 2, 0x1404: 4, 0x1405: 4, 0x1406: 4, 0x140B: 2 };
  const attr = function (i, size, type, norm, stride, off) { const b = B(this)['b' + 0x8892], o = b && live.get(b); if (o?.layouts) o.layouts.add(`${size}x${type.toString(16)}${norm ? 'n' : ''}/${stride || size * TB[type]}@${off}`); };
  wrap('vertexAttribPointer', attr); wrap('vertexAttribIPointer', function (i, size, type, stride, off) { attr.call(this, i, size, type, false, stride, off); });
  // (the element buffer belongs to the bound vertex array object)
  const vaoEl = new WeakMap(), NOVAO = {};
  wrap('bindVertexArray', function (v) { B(this).vao = v || NOVAO; });
  wrap('bindBuffer', function (t, b) { if (t === 0x8893) vaoEl.set(B(this).vao || NOVAO, b); });
  // Metal draws indices from 4-byte aligned offsets only: ANGLE copies an index range drawn from elsewhere
  const el = function (mode, count, type, off) { const b = vaoEl.get(B(this).vao || NOVAO), o = b && live.get(b); if (!o) return; if (type === 0x1401) o.u8 = true; if (off % 4) { o.odd = (o.odd || 0) + 1; o.oddIdx = (o.oddIdx || 0) + count * (type === 0x1403 ? 2 : type === 0x1405 ? 4 : 1); } o.draws = (o.draws || 0) + 1; };
  wrap('drawElements', el); wrap('drawElementsInstanced', el); wrap('drawRangeElements', function (m, s, e, c, t, off) { el.call(this, m, c, t, off); });
  const ge = P.getExtension;
  P.getExtension = function (name) { const x = ge.call(this, name); if (x && name === 'WEBGL_multi_draw' && !x.__w) { x.__w = true; const gl = this; for (const k of ['multiDrawElementsWEBGL', 'multiDrawElementsInstancedWEBGL']) { const f = x[k]; if (f) x[k] = function (mode, counts, co, type, offs, oo, n, ...r) { for (let i = 0; i < (k.includes('Instanced') ? r[1] : n); i++) el.call(gl, mode, counts[co + i], type, offs[oo + i]); return f.call(this, mode, counts, co, type, offs, oo, n, ...r); }; } } return x; };
  // (wrapped last, so it runs first: the stack is taken here and kept once the size is known)
  for (const n of ['texStorage2D', 'texImage2D', 'texStorage3D']) wrap(n, function (t) { window.__lastStack = new Error().stack; });
  // what was deleted, and how: WebKit's GPU process keeps the memory of deleted buffers and of textures that were drawn
  // into (render targets) for reuse instead of freeing it (tests/mobile/wkalloc.mjs --retain)
  const gone = window.__glGone = { buf: 0, rt: 0, tex: 0, rb: 0, big: [] };
  wrap('framebufferTexture2D', function (t, a, tt, x) { const o = x && live.get(x); if (o) o.rt = true; });
  wrap('framebufferRenderbuffer', function (t, a, rt, x) { const o = x && live.get(x); if (o) o.rt = true; });
  for (const n of ['deleteTexture', 'deleteRenderbuffer', 'deleteBuffer']) wrap(n, function (x) {
    const o = x && live.get(x); if (!o) return;
    const k = o.kind === 'buf' ? 'buf' : o.kind.startsWith('rb') ? 'rb' : o.rt ? 'rt' : 'tex'; gone[k] += o.bytes;
    if (o.bytes > 1048576 || (k !== 'tex' && o.bytes > 262144)) gone.big.push(`${k} ${(o.bytes / 1048576).toFixed(1)} MB ${o.fmt || ''} ${o.w || ''}x${o.h || ''} at ${Math.round(performance.now() / 1000)} s: ` + new Error().stack.split('\n').slice(2).map(l => l.trim().replace(/https?:\/\/[^/]+\//, '')).filter(l => !l.includes('three.module')).slice(0, 4).join(' < '));
    live.delete(x);
  });
});
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
await h.page.goto(url, { waitUntil: 'commit' });
const pids = await pagePids(h);
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 240000, polling: 500 });
await h.page.waitForTimeout(WAIT * 1000);

const res = await h.page.evaluate(() => {
  const g = __game, R = g.R.renderer, props = R.properties, live = window.__glLive;
  // name every GL object reachable from the game through three's objects: textures, render targets, attributes
  const owner = new Map(), visited = new WeakSet(), q = [[g, 'game']]; let head = 0, n = 0;
  const claim = (gl, label) => { if (gl && !owner.has(gl)) owner.set(gl, label); };
  while (head < q.length && n < 5e6) {
    const [v, path] = q[head++]; n++;
    if (!v || typeof v !== 'object' || visited.has(v)) continue; visited.add(v);
    if (v.isTexture) { const p = props.get(v); claim(p.__webglTexture, `${v.name || ''} ${path}`); continue; }
    if (v.isWebGLRenderTarget || v.isRenderTarget) { const p = props.get(v); claim(p.__webglDepthbuffer, `depthRB ${path}`); for (const b of [].concat(p.__webglDepthRenderbuffer || [])) claim(b, `depthRB ${path}`); for (const b of [].concat(p.__webglColorRenderbuffer || [])) claim(b, `colorRB ${path}`); }
    if (v instanceof Node || ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof WebGL2RenderingContext || v instanceof WebGLProgram) continue;
    if (v instanceof Map) { for (const [, b] of v) q.push([b, path + '.<map>']); continue; }
    if (v instanceof Set) { for (const a of v) q.push([a, path + '.<set>']); continue; }
    const keys = Array.isArray(v) ? v.keys() : Object.keys(v);
    for (const k of keys) { let c; try { c = v[k]; } catch { continue; } if (c && typeof c === 'object') q.push([c, path.length < 90 ? path + (Array.isArray(v) ? '[]' : '.' + k) : path]); }
  }
  const rows = [], sum = { tex: 0, rb: 0, buf: 0 }, unnamed = {};
  for (const [gl, o] of live) {
    const k = o.kind === 'buf' ? 'buf' : o.kind.startsWith('rb') ? 'rb' : 'tex'; sum[k] += o.bytes;
    if (k === 'buf') continue;
    const who = owner.get(gl);
    if (!who) { const key = `${o.kind} ${o.fmt} ${o.w}x${o.h}${o.d > 1 ? 'x' + o.d : ''} L${o.levels}`; unnamed[key] = (unnamed[key] || 0) + 1; }
    rows.push({ mb: o.bytes / 1048576, kind: o.kind, fmt: o.fmt, dims: `${o.w}x${o.h}${o.d > 1 ? 'x' + o.d : ''}`, levels: o.levels, who: who || '(unreached)' });
  }
  rows.sort((a, b) => b.mb - a.mb);
  const stacks = [...live].filter(([gl, o]) => o.stack && !owner.has(gl)).map(([, o]) => `${(o.bytes / 1048576).toFixed(1)} MB ${o.fmt} ${o.w}x${o.h}: ${o.stack}`);
  const conv = {}; let convBytes = 0, u8 = 0, allBuf = 0, oddN = 0, oddB = 0, oddDraws = 0, oddIdx = 0;
  for (const [, o] of live) {
    if (o.kind !== 'buf') continue; allBuf += o.bytes;
    if (o.u8) u8 += o.bytes;
    if (o.odd) { oddN++; oddB += o.bytes; oddDraws += o.odd; oddIdx += o.oddIdx; }
    const bad = [...(o.layouts || [])].filter(l => { const [, st, off] = l.match(/\/(\d+)@(\d+)/); return st % 4 || off % 4; });
    if (bad.length) { convBytes += o.bytes; for (const l of bad) conv[l] = (conv[l] || 0) + o.bytes; }
  }
  const mb = x => Math.round(x / 1048576);
  const dyn = [...live].filter(([, o]) => o.subs > 1).map(([gl, o]) => ({ kind: o.kind, mb: o.bytes / 1048576, subs: o.subs, subMB: (o.subBytes || 0) / 1048576, who: owner.get(gl) || o.stack || '' })).sort((a, b) => b.mb - a.mb);
  const all = [...live].map(([gl, o]) => ({ kind: o.kind, fmt: o.fmt, w: o.w, h: o.h, levels: o.levels, bytes: o.bytes, who: owner.get(gl) || o.stack || '' }));
  const gone = window.__glGone;
  return { gone: { buf: mb(gone.buf), rt: mb(gone.rt), tex: mb(gone.tex), rb: mb(gone.rb), big: gone.big }, all, dyn, stacks, conv: Object.fromEntries(Object.entries(conv).map(([k, v]) => [k, Math.round(v / 1048576 * 10) / 10])), convMB: mb(convBytes), u8MB: mb(u8), odd: { n: oddN, mb: mb(oddB), draws: oddDraws, idxMB: Math.round(oddIdx / 1048576 * 10) / 10 }, rows, sum: { tex: mb(sum.tex), rb: mb(sum.rb), buf: mb(sum.buf) }, unnamed, programs: R.info.programs.length, px: `${g.R.width}x${g.R.height}`, quality: g.R.qualityName };
});
const fp = async pid => (await run('footprint', ['-p', String(pid)], { timeout: 8000 })).stdout;
const gpuFp = await fp(pids.gpu), pageFp = await fp(pids.content);
// the GPU process region by region: the largest IOAccelerator / IOSurface / CG raster regions with their sizes
const regions = (await run('footprint', ['-v', '-p', String(pids.gpu)], { timeout: 20000, maxBuffer: 1 << 26 })).stdout;
writeFileSync('/tmp/vc-mobile/gpumem-regions.txt', regions);
writeFileSync('/tmp/vc-mobile/gpumem-objects.json', JSON.stringify(res.all));
await h.browser.close();

console.log(`${engine} ${res.quality} ${res.px} · ${res.programs} programs · live GL: textures ${res.sum.tex} MB · renderbuffers ${res.sum.rb} MB · buffers ${res.sum.buf} MB`);
for (const r of res.rows.slice(0, TOP)) console.log(`${r.mb.toFixed(1).padStart(6)} MB ${r.kind.padEnd(8)} ${String(r.fmt).padEnd(10)} ${r.dims.padEnd(12)} L${String(typeof r.levels === "number" ? Math.floor(r.levels) : r.levels).padEnd(3)} ${r.who.slice(0, 110)}`);
const small = res.rows.slice(TOP); console.log(`  ... ${small.length} more, ${small.reduce((a, r) => a + r.mb, 0).toFixed(1)} MB`);
console.log('unreached GL textures:', JSON.stringify(res.unnamed));
for (const st of res.stacks) console.log('  created at', st.slice(0, 400));
console.log(`deleted so far: buffers ${res.gone.buf} MB · render-target textures ${res.gone.rt} MB · renderbuffers ${res.gone.rb} MB · sampled textures ${res.gone.tex} MB`);
for (const g of res.gone.big.slice(0, 30)) console.log('  ' + g.slice(0, 220));
const dynBuf = res.dyn.filter(d => d.kind === 'buf');
console.log(`written again after creation: ${dynBuf.length} buffers, ${dynBuf.reduce((a, d) => a + d.mb, 0).toFixed(1)} MB · ${res.dyn.length - dynBuf.length} textures, ${res.dyn.filter(d => d.kind !== 'buf').reduce((a, d) => a + d.mb, 0).toFixed(1)} MB`);
for (const d of res.dyn.slice(0, 16)) console.log(`  ${d.mb.toFixed(2).padStart(6)} MB ${d.kind.padEnd(8)} ${String(d.subs).padStart(5)} writes ${d.subMB.toFixed(1).padStart(6)} MB  ${String(d.who).slice(0, 150)}`);
console.log(`vertex buffers with layouts Metal can't take (ANGLE converts them): ${res.convMB} MB`, JSON.stringify(res.conv), `· index buffers drawn as 8-bit: ${res.u8MB} MB · drawn from unaligned offsets: ${res.odd.n} buffers (${res.odd.mb} MB), ${res.odd.draws} draws, ${res.odd.idxMB} MB of indices`);
const cats = txt => txt.split('\n').filter(l => /^\s*[\d.]+\s*(B|KB|MB|GB)\s/.test(l)).slice(0, 14).map(l => '  ' + l.trim().replace(/\s{2,}/g, '  '));
console.log('GPU process footprint:\n' + (gpuFp.match(/Footprint:.*$/m) || [''])[0] + '\n' + cats(gpuFp).join('\n'));
{
  const by = {};
  for (const l of regions.split('\n')) { const m = l.match(/^\s*([\d.]+)\s*(B|KB|MB|GB)\s+([\d.]+)\s*(B|KB|MB|GB)\s+([\d.]+)\s*(B|KB|MB|GB)\s+(.*)$/); if (!m) continue; const name = m[7].trim(); if (!/IOAccelerator|IOSurface|CG raster|MALLOC/.test(name)) continue; const mbv = +m[1] * ({ B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024 })[m[2]]; (by[name] = by[name] || []).push(mbv); }
  for (const [k, v] of Object.entries(by)) { v.sort((a, b) => b - a); console.log(`  ${k}: ${v.length} regions, ${v.reduce((a, b) => a + b, 0).toFixed(0)} MB, largest ${v.slice(0, 12).map(x => x.toFixed(1)).join(' ')}`); }
}
console.log('page process footprint:\n' + (pageFp.match(/Footprint:.*$/m) || [''])[0] + '\n' + cats(pageFp).join('\n'));
if (errs.length) console.log('errors:', errs.slice(0, 5));
