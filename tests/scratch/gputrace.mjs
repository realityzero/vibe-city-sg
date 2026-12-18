// GPU-process allocators (IOAccelerator, IOSurface, owned unmapped) over a cold start (WebKit, iPhone 12 profile, the
// low-memory signal every second as iphone.mjs --pressure) beside what the page does: internal resolution, WebGL
// buffer / texture / renderbuffer bytes, canvas size, game state.
//   node tests/scratch/gputrace.mjs <url> [seconds after worldReady] [--nopressure | --cycle] [--nobasedraw | --cpubase] [--finish]
// --cycle sends the signal's end too; --nobasedraw never draws the radar's whole-city base map into another canvas,
// --cpubase paints it in page memory (willReadFrequently); --finish waits for the GPU after every large buffer upload.
import { launch, pagePids, footprint, GPU_ACCOUNTING } from '../mobile/lib.mjs';
import { execFile } from 'child_process';
const url = process.argv[2], AFTER = +(process.argv[3] || 30);
const h = await launch('webkit');
await h.page.addInitScript(GPU_ACCOUNTING);
if (process.argv.includes('--nobasedraw')) await h.page.addInitScript(() => {
  const P = CanvasRenderingContext2D.prototype, o = P.drawImage;
  P.drawImage = function (src, ...a) { if (src?.width > 2048) return; return o.call(this, src, ...a); };
});
if (process.argv.includes('--cpubase')) await h.page.addInitScript(() => {
  const o = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, opts) { return o.call(this, t, t === '2d' && this.width > 2048 ? { ...opts, willReadFrequently: true } : opts); };
});
if (process.argv.includes('--finish')) await h.page.addInitScript(() => {
  const P = WebGL2RenderingContext.prototype;
  for (const k of ['bufferData', 'bufferSubData']) { const o = P[k]; P[k] = function (...a) { const r = o.apply(this, a); const n = typeof a[1] === 'number' ? a[1] : a[1]?.byteLength || 0; if (n > 4 << 20) this.finish(); return r; }; }
});
await h.page.goto(url + (url.includes('?') ? '&' : '?') + 'skipTitle&newgame', { waitUntil: 'commit' });
const pids = await pagePids(h);
let on = true, ready = 0; const t0 = Date.now(), rows = [];
const CYCLE = process.argv.includes('--cycle'), NOP = process.argv.includes('--nopressure');
(async () => { while (on && !NOP) { execFile('notifyutil', ['-p', 'org.WebKit.lowMemory']); await new Promise(r => setTimeout(r, CYCLE ? 500 : 1000)); if (CYCLE) { execFile('notifyutil', ['-p', 'org.WebKit.lowMemory.end']); await new Promise(r => setTimeout(r, 500)); } } })();
while (on) {
  const [c, g, p] = await Promise.all([footprint(pids.content), footprint(pids.gpu), h.page.evaluate(() => { const g = window.__game, M = window.__mem, R = g?.R; return { st: g ? (g.worldReady ? g.state : 'load') : 'boot', px: R ? `${R.width}x${R.height}` : '', dyn: R?.dynScale, cv: R ? `${R.renderer.domElement.width}x${R.renderer.domElement.height}` : '', buf: M ? Math.round(M.buf / 1048576) : 0, tex: M ? Math.round(M.tex / 1048576) : 0, rb: M ? Math.round(M.rb / 1048576) : 0, load: !!document.querySelector('.vc-loading:not(.vc-hidden)') }; }).catch(() => null)]);
  if (!p) break;
  if (p.st !== 'load' && p.st !== 'boot' && !ready) ready = Date.now();
  const k = g?.cats || {};
  rows.push(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s ${p.st.padEnd(5)} ${p.load ? 'L' : ' '} content ${String(Math.round(c?.mb || 0)).padStart(4)} gpu ${String(Math.round(g?.mb || 0)).padStart(4)} = accel ${String(Math.round(k.accel || 0)).padStart(4)} surf ${String(Math.round(k.surf || 0)).padStart(3)} unmapped ${String(Math.round(k.unmapped || 0)).padStart(4)} | webgl buf ${p.buf} tex ${p.tex} rb ${p.rb} | px ${p.px} dyn ${p.dyn?.toFixed?.(2)} canvas ${p.cv}`);
  if (ready && Date.now() - ready > AFTER * 1000) break;
  await new Promise(r => setTimeout(r, 400));
}
on = false;
console.log(rows.join('\n'));
await h.browser.close();
