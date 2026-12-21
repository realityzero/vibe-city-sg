// Are two builds (or variants) uploading the same textures? In play, every live sampled WebGL texture of the game's
// context: internal format, size, mip levels, sampler state (filters, wraps, anisotropy) and a hash of its level-0 and
// level-1 texels, as a sorted list. Render targets and the impostor baker's own context are left out; Math.random is
// seeded. Changes to when or how textures are uploaded should leave the list unchanged, but for textures rewritten
// every frame (marked "wmany": instance and matrix data).
//   node tests/mobile/texstate.mjs [--url http://127.0.0.1:4173/] [--q extra&query] [--out /tmp/vc-mobile/texstate.json]
//                                  [--vs earlier.json (prints what differs)] [--names (three.js owners, when reachable)]
import { launch } from './lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('url', 'http://127.0.0.1:4173/'), q = arg('q', ''), out = arg('out', '/tmp/vc-mobile/texstate.json'), vs = arg('vs', null);
const url = base + '?skipTitle&newgame&freeroam=8&t=11&rain=0' + (q ? '&' + q : '');
fs.mkdirSync(out.replace(/\/[^/]*$/, ''), { recursive: true });
const h = await launch('webkit');
await h.page.addInitScript(() => {
  let s = 0x9e3779b9; Math.random = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const C = WebGL2RenderingContext.prototype, T = window.__tex = new Map();
  const wrap = (n, f) => { const o = C[n]; C[n] = function (...a) { const r = o.apply(this, a); f.call(this, a, r); return r; }; };
  const cur = gl => gl.getParameter(gl.TEXTURE_BINDING_2D);
  wrap('texStorage2D', function (a) { if (a[0] !== this.TEXTURE_2D) return; const t = cur(this); if (t) T.set(t, { fmt: a[2], w: a[3], h: a[4], levels: a[1], writes: 0, rt: false, gl: this }); });
  wrap('texImage2D', function (a) { if (a[0] !== this.TEXTURE_2D) return; const t = cur(this); if (!t) return; const e = T.get(t); if (e && a[1] > 0) { e.writes++; return; } const w = a.length >= 8 ? a[3] : a[5]?.width, hh = a.length >= 8 ? a[4] : a[5]?.height; T.set(t, { fmt: a[2], w, h: hh, levels: 1, writes: (e?.writes || 0) + 1, rt: e?.rt || false, gl: this }); });
  wrap('texSubImage2D', function (a) { if (a[0] !== this.TEXTURE_2D) return; const e = T.get(cur(this)); if (e) e.writes++; });
  wrap('framebufferTexture2D', function (a) { const e = T.get(a[3]); if (e) e.rt = true; });
  wrap('deleteTexture', function (a) { T.delete(a[0]); });
});
if (process.argv.includes('--names')) await h.page.addInitScript(() => { window.__names = 1; });
await h.page.goto(url, { waitUntil: 'commit' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 400000, polling: 500 });
await new Promise(r => setTimeout(r, 3000));
const rows = await h.page.evaluate(() => {
  const gl = __game.R.renderer.getContext(); gl.getExtension('EXT_color_buffer_float'); const af = gl.getExtension('EXT_texture_filter_anisotropic');
  const fb = gl.createFramebuffer(), prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING), prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const F = { [gl.RGBA8]: 'u8', [gl.SRGB8_ALPHA8]: 'u8', [gl.RG8]: 'u8', [gl.R8]: 'u8', [gl.RGBA]: 'u8', [gl.RGB8]: 'u8', [gl.RGBA16F]: 'f', [gl.R16F]: 'f', [gl.RG16F]: 'f', [gl.RGBA32F]: 'f', [gl.R32F]: 'f' };
  const hash = (d) => { let x = 2166136261 >>> 0; const u = new Uint32Array(d.buffer, d.byteOffset, d.byteLength >> 2); for (let i = 0; i < u.length; i++) { x ^= u[i]; x = Math.imul(x, 16777619) >>> 0; } return x.toString(16); };
  const out = [];
  // three.js textures reachable from the scene (maps, uniforms, patched shaders' uniforms) by GL texture
  const R = __game.R.renderer, names = new Map(), seen = new Set();
  const add = (t, who) => { if (!t?.isTexture || seen.has(t)) return; seen.add(t); const w = R.properties.get(t).__webglTexture; if (w) names.set(w, `${t.name || t.constructor.name} ${who} three:${t.minFilter},${t.magFilter},${t.anisotropy}`); };
  __game.scene.traverse(o => { for (const m of [].concat(o.material || [], o.customDepthMaterial || [])) { if (!m) continue; for (const k in m) add(m[k], (o.name || o.type) + '.' + k); for (const [k, u] of Object.entries(m.uniforms || {})) add(u?.value, (o.name || o.type) + '.u.' + k); for (const [k, u] of Object.entries(m.userData?.shader?.uniforms || {})) add(u?.value, (o.name || o.type) + '.s.' + k); } });
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  for (const [t, e] of window.__tex) {
    if (e.rt || e.gl !== gl) continue; // (render targets; textures of the tree impostor baker's own context)
    gl.bindTexture(gl.TEXTURE_2D, t);
    const p = [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER, gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].map(k => gl.getTexParameter(gl.TEXTURE_2D, k));
    if (af) p.push(gl.getTexParameter(gl.TEXTURE_2D, af.TEXTURE_MAX_ANISOTROPY_EXT));
    const kind = F[e.fmt]; const hs = [];
    if (kind) for (let lv = 0; lv < Math.min(2, e.levels); lv++) {
      const w = Math.max(1, e.w >> lv), hh = Math.max(1, e.h >> lv);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, lv);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { hs.push('incomplete'); continue; }
      const d = kind === 'u8' ? new Uint8Array(w * hh * 4) : new Float32Array(w * hh * 4);
      gl.readPixels(0, 0, w, hh, gl.RGBA, kind === 'u8' ? gl.UNSIGNED_BYTE : gl.FLOAT, d);
      hs.push(hash(d));
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    out.push(`${e.fmt.toString(16)} ${e.w}x${e.h} L${e.levels} p${p.join(',')} w${e.writes > 30 ? 'many' : e.writes} ${hs.join('/')}` + (window.__names ? ' | ' + (names.get(t) || '?') : ''));
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb); gl.bindTexture(gl.TEXTURE_2D, prevTex); gl.deleteFramebuffer(fb);
  return out.sort();
});
fs.writeFileSync(out, JSON.stringify(rows, null, 0));
console.log(`${rows.length} sampled textures → ${out}`);
await h.browser.close();
if (vs) {
  const key = r => r.split(' | ')[0], count = l => l.reduce((m, r) => m.set(key(r), (m.get(key(r)) || 0) + 1), new Map());
  const a = JSON.parse(fs.readFileSync(vs, 'utf8')), ca = count(a), cb = count(rows);
  const only = (x, y) => [...x].flatMap(([k, n]) => Array(Math.max(0, n - (y.get(k) || 0))).fill(k));
  const oa = only(ca, cb), ob = only(cb, ca);
  console.log(`vs ${vs}: ${a.length} / ${rows.length} textures, ${oa.length} only there, ${ob.length} only here`);
  for (const k of oa) console.log('  there: ' + k);
  for (const k of ob) console.log('  here:  ' + k);
}
