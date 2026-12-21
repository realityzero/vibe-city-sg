// A new player's first minute on a phone, hands off: splash tap, START GAME, then nothing (the cold open is
// watched, not skipped). Fails on a page error, a failed mission, a dead frame loop or a black frame.
//   node tests/scratch/realstart.mjs [--url http://127.0.0.1:4173/] [--out /tmp/vc/real] [--portrait] [--save file.json] [--watch 45]
import { launch, IPHONE12, IPHONE12_PORTRAIT } from '../mobile/lib.mjs';
import { CANVAS_CAP } from '../mobile/canvascap.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = k => process.argv.includes('--' + k);
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/vc/real'), WATCH = +arg('watch', 45), tag = arg('tag', 'run');
fs.mkdirSync(OUT, { recursive: true });
const h = await launch(arg('engine', 'webkit'), { device: has('portrait') ? IPHONE12_PORTRAIT : IPHONE12 });
const { page } = h;
const errors = [];
if (arg('engine') === 'chromium' && +arg('cpu', 1) > 1) { const cdp = await h.ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: +arg('cpu') }); }
page.on('pageerror', e => errors.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(0, 3).join(' | ')));
page.on('console', m => { if (m.type() === 'error' || /warn/.test(m.type())) errors.push(m.type() + ': ' + m.text().slice(0, 300)); });
page.on('crash', () => errors.push('PAGE CRASHED'));
await page.addInitScript(CANVAS_CAP, +arg('canvascap', 0));
if (arg('save')) { const s = fs.readFileSync(arg('save'), 'utf8'); await page.addInitScript(s => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, s); }
await page.goto(URL0, { waitUntil: 'commit' });
const until = async (fn, ms) => { try { await page.waitForFunction(fn, null, { timeout: ms, polling: 100 }); return true; } catch { return false; } };
const vp = page.viewportSize();
await until(() => document.getElementById('vc-press'), 30000);
await page.waitForTimeout(1500);
await page.touchscreen.tap(vp.width / 2, vp.height / 2);
await until(() => [...document.querySelectorAll('.vc-title .vc-menu button')].some(b => b.getBoundingClientRect().width), 15000);
await page.waitForTimeout(800);
const btns = await page.evaluate(() => [...document.querySelectorAll('.vc-title .vc-menu button')].filter(b => b.getBoundingClientRect().width).map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), r.left + r.width / 2, r.top + r.height / 2]; }));
console.log('menu', btns.map(b => b[0]).join(' | '));
const want = arg('menu', ''); const b = btns.find(b => want && b[0].toLowerCase().includes(want)) || btns[0];
// --inject relocate|vehicle|step: one throw in the cold open (what an allocation failure on a phone does)
const inj = arg('inject');
if (inj) await page.evaluate(inj => { const g = __game, once = (o, k) => { const f = o[k]; o[k] = function () { o[k] = f; throw new Error('injected ' + inj + ' failure'); }; };
  if (inj === 'relocate') once(g, 'relocate');
  if (inj === 'vehicle') { const t = setInterval(() => { if (g.player) { clearInterval(t); once(g.player, 'enterVehicleImmediate'); } }, 50); }
  if (inj === 'lane') { const t = setInterval(() => { if (g.roadnet) { clearInterval(t); const f = g.roadnet.nearestLane; let n = 0; g.roadnet.nearestLane = function (...a) { if (g.state === 'play' && n++ < 2) return null; return f.apply(this, a); }; } }, 50); }
}, inj);
await page.touchscreen.tap(b[1], b[2]);
const t0 = Date.now();
while (!(await page.evaluate(() => window.__game?.worldReady && window.__game.state === 'play').catch(() => false))) { if (Date.now() - t0 > 240000) { errors.push('world not ready in 240 s'); break; } await page.waitForTimeout(500); }
console.log('world ready', ((Date.now() - t0) / 1000).toFixed(1), 's');
const cm = () => page.evaluate(() => { const M = __canvasMem, mb = n => Math.round(n / 1048576); return { totalMB: mb(M.total), peakMB: mb(M.peak), refused: M.refused, top: M.top(6) }; });
console.log('canvas at ready', JSON.stringify(await cm()));
const probe = () => page.evaluate(() => {
  const g = __game, f = g.ui._fadeEl, r = document.querySelector('.vc-result, .vc-failed');
  return { t: Math.round(performance.now() / 100) / 10, frame: g.R.renderer.info.render.frame, mission: g.missions.active?.mission?.id || null, failed: [...(g.missions.failedOnce || [])],
    fade: +getComputedStyle(f).opacity, veh: !!g.player.vehicle, ctl: g.player.controlsEnabled, pos: [g.player.position.x, g.player.position.y, g.player.position.z].map(Math.round), txt: (document.body.innerText.match(/Mission Failed[^\n]*\n?[^\n]*/i) || [''])[0], lost: !!g._ctxLost };
}).catch(e => ({ err: e.message.split('\n')[0] }));
let bad = 0, last = -1;
for (let i = 0; i * 1500 < WATCH * 1000; i++) {
  await page.waitForTimeout(1500);
  const p = await probe();
  const shot = `${OUT}/${tag}_${String(i).padStart(2, '0')}.png`;
  await page.screenshot({ path: shot }).catch(() => { });
  const stuck = p.frame === last; last = p.frame;
  if (p.err || p.txt || p.failed?.length || stuck || p.lost) bad++;
  console.log(JSON.stringify(p), stuck ? 'LOOP DEAD' : '');
}
console.log('canvas at end', JSON.stringify(await cm().catch(() => null)));
console.log('errors', errors.length); for (const e of errors.slice(0, 30)) console.log('  ', e);
console.log(bad || errors.some(e => /pageerror|CRASH/.test(e)) ? 'FAIL' : 'PASS');
await h.browser.close();
