// Mission 4's foot chase (story.js footChase), from its checkpoint: the scout bails out of his car and runs for it
// along the pavements; the bot sprints after him (W + Shift, the camera turned towards him every frame). Passes when
// he is caught, the laptop picked up and the mission moves on to WeHustle, with no program compiled for it.
//   node tests/scratch/footchase.mjs [--url http://127.0.0.1:4330/] [--set phone|desktop] [--out /tmp/vc-footchase]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4330/'), SET = arg('set', 'desktop'), OUT = arg('out', '/tmp/vc-footchase');
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await page.goto(`${URL0}?skipTitle&checkpoint=m4:foot${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && [...__game.missions.markers].some(h => h.blip.type === 'objective'), null, { timeout: 300000, polling: 200 });
const T0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const shot = async n => { const f = `${OUT}/${SET}-${n}.png`; await page.screenshot({ path: f, timeout: 90000 }).then(() => log('shot', f), e => log('shot failed', f, e.message.split('\n')[0])); };
await page.evaluate(() => { window.__p0 = __game.R.renderer.info.programs.length; });
const gap = () => page.evaluate(() => { const g = __game, m = [...g.missions.markers].find(h => h.blip.type === 'objective'), P = g.player.position; return m ? Math.round(Math.hypot(m.m.position.x - P.x, m.m.position.z - P.z)) : -1; });
await page.waitForTimeout(1800); await shot('1-he-runs');
log('gap', await gap());
// after him: the camera (and so W) turned towards the marker every frame
await page.evaluate(() => { const g = __game; window.__steer = setInterval(() => { const m = [...g.missions.markers].find(h => h.blip.type === 'objective'), P = g.player.position; if (m) g.cameraRig.yaw = Math.atan2(-(m.m.position.x - P.x), -(m.m.position.z - P.z)); }, 30); });
await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft');
let caught = false;
for (let k = 0; k < 60 && !caught; k++) {
  await page.waitForTimeout(1000);
  caught = await page.evaluate(() => /Bring the laptop|Grab the/.test(document.querySelector('.vc-goal')?.textContent || ''));
  if (k === 3) await shot('2-chasing');
  if (k % 5 === 0) log('gap', await gap());
}
await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
await page.evaluate(() => clearInterval(window.__steer));
await page.waitForTimeout(1500); await shot('3-caught');
const r = await page.evaluate(() => ({ goal: document.querySelector('.vc-goal')?.textContent, active: __game.missions.active?.mission.id, progs: __game.R.renderer.info.programs.length - window.__p0 }));
log(JSON.stringify(r));
const ok = caught && /Bring the laptop/.test(r.goal || '') && r.progs === 0 && !errs.length;
console.log(ok ? 'PASS' : 'FAIL', 'footchase', SET, 'errors:', errs.length, errs.slice(0, 5));
await h.browser.close();
