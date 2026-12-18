// Fine City with teeth, end to end in free roam (missions/finecity.js, missions/axs.js): broke and fined into debt
// (the red counter), demerit points on the HUD meter, 24 of them suspend the licence, an enforcement camera then reports
// the driver (a wanted star, the Traffic Police bikes come), and an AXS kiosk works off the debt (a Corrective Work
// Order) and reinstates the licence (fee + the theory test, answered right). Also checks no program compiled for it.
//   node tests/scratch/finecity.mjs [--url http://127.0.0.1:4330/] [--set phone|desktop] [--out /tmp/vc-finecity]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4330/'), SET = arg('set', 'desktop'), OUT = arg('out', '/tmp/vc-finecity');
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=10${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
const T0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const shot = async n => { const f = `${OUT}/${SET}-${n}.png`; await page.screenshot({ path: f, timeout: 90000 }).then(() => log('shot', f), e => log('shot failed', f, e.message.split('\n')[0])); };
const state = () => page.evaluate(() => { const g = __game, L = g.fines.licence; return { money: Math.round(g.money), points: L.points, suspended: L.suspended, stars: g.wanted.stars, units: g.wanted.units.map(u => u.kind), meter: document.querySelector('.vc-licence:not(.vc-hidden)')?.textContent || null, red: document.querySelector('.vc-money')?.classList.contains('loss') }; });
await page.evaluate(() => { const g = __game; g.timeScale = 0; g.money = 100; window.__p0 = g.R.renderer.info.programs.length; });

// ---- through the nearest enforcement camera at 95 km/h: S$150 on S$100 -> in debt, 4 points
const camRun = () => page.evaluate(() => {
  const g = __game, P = g.player.position;
  if (!g.player.vehicle) g.debugCar('sedan');
  const v = g.player.vehicle, cam = g.wanted.cameras.slice().sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0];
  const n = g.roadnet.nearestLane(cam.x, cam.z, 40, l => l.cls <= 5), yaw = Math.atan2(-n.dir.x, -n.dir.z);
  n.lane.path.sample(Math.max(0, n.s - 35), n.pos);
  g.traffic.target = 0; for (const c of [...g.traffic.cars]) if (c.pos.distanceTo(n.pos) < 80) g.traffic.despawn(c);
  g.player.teleport(n.pos.clone(), yaw); g.cameraRig.yaw = yaw; v.body.setLinvel({ x: -Math.sin(yaw) * 22.5, y: 0, z: -Math.cos(yaw) * 22.5 }, true); // (81 km/h: the S$150 tier)
  const st = g.input.stick; st.active = true; st.x = 0; st.y = 1;
  return `camera at ${Math.round(cam.x)},${Math.round(cam.z)}`;
});
const stop = () => page.evaluate(() => { const st = __game.input.stick; st.active = false; st.x = st.y = 0; const v = __game.player.vehicle; v?.body.setLinvel({ x: 0, y: 0, z: 0 }, true); });
log(await camRun());
await page.waitForTimeout(2000); await shot('1-ticket-debt');
await stop();
const s1 = await state(); log('after the camera', JSON.stringify(s1));

// ---- 20 more points: 24, suspended (the meter turns red)
await page.evaluate(() => __game.fines.demerit(20));
await page.waitForTimeout(3500); await shot('2-suspended');
const s2 = await state(); log('suspended', JSON.stringify(s2));

// ---- a camera sees him driving: a star, the TP bikes come
await page.evaluate(() => { __game.fines.camT = 99; }); // (no speeding ticket this time: the suspension is under test)
log(await camRun());
await page.waitForTimeout(1500); await stop();
await page.waitForFunction(() => __game.wanted.units.length > 0, null, { timeout: 20000, polling: 250 }).catch(() => {});
await page.waitForTimeout(6000); await shot('3-reported-bikes');
const s3 = await state(); log('reported', JSON.stringify(s3));

// ---- an AXS kiosk: the work order (debt), then the licence (fee + test)
await page.evaluate(() => { const g = __game; g.wanted.clear(); if (g.player.vehicle) g.player.exitVehicle(true); });
const kiosk = await page.evaluate(() => { const g = __game, P = g.player.position, k = g.axs.list.slice().sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0]; window.__k = k; return k && { x: k.x, z: k.z, n: g.axs.list.length }; });
log('kiosks', JSON.stringify(kiosk));
const useKiosk = async () => {
  await page.evaluate(() => { const g = __game, k = window.__k; g.player.teleport(new (g.player.position.constructor)(k.fx + (k.fx - k.x) * 4, 0, k.fz + (k.fz - k.z) * 4), Math.atan2(-(k.x - k.fx), -(k.z - k.fz))); g.cameraRig.yaw = g.player.facing; });
  await page.waitForTimeout(800);
  await page.evaluate(() => { const g = __game, k = window.__k; g.player.teleport(new (g.player.position.constructor)(k.fx, 0, k.fz), Math.atan2(-(k.x - k.fx), -(k.z - k.fz))); g.cameraRig.yaw = g.player.facing; }); // (behind him, the screen ahead)
  await page.waitForSelector('.vc-choice', { timeout: 8000 });
  await page.waitForTimeout(600);
};
const pickOpt = re => page.evaluate(src => { const re = new RegExp(src, 'i'), b = [...document.querySelectorAll('.vc-choice .opt')].find(b => re.test(b.textContent)); b?.click(); return b?.textContent || null; }, re.source);
await useKiosk(); await shot('4-axs-menu');
log('picked', await pickOpt(/Corrective Work Order/));
await page.waitForTimeout(6500);
const s4 = await state(); log('after the work order', JSON.stringify(s4));
await page.evaluate(() => { __game.money = 1200; });
await useKiosk();
log('picked', await pickOpt(/Reinstate/));
const RIGHT = /Stop and let them cross|No overtaking|^\d?Stop$|Kept clear unless your exit is clear|Only to warn of danger|Pay, and cry quietly/;
for (let i = 0; i < 2; i++) {
  await page.waitForFunction(() => /Basic Theory Test/.test(document.querySelector('.vc-choice .q')?.textContent || ''), null, { timeout: 8000 });
  if (i === 0) await shot('5-theory-test');
  log('answered', await page.evaluate(src => { const re = new RegExp(src), b = [...document.querySelectorAll('.vc-choice .opt')].find(b => re.test(b.textContent.trim()) || re.test(b.lastChild.textContent.trim())); b?.click(); return b?.textContent || null; }, RIGHT.source));
  await page.waitForTimeout(900);
}
await page.waitForTimeout(1200); await shot('6-reinstated');
const s5 = await state(); log('reinstated', JSON.stringify(s5));
const progs = await page.evaluate(() => __game.R.renderer.info.programs.length - window.__p0);
const ok = s1.money < 0 && s1.red && s1.points === 4 && /4 pts/.test(s1.meter || '') && s2.suspended && /Suspended/i.test(s2.meter || '') && s3.stars >= 1 && s3.units.includes('bike')
  && s4.money > s1.money && !s5.suspended && s5.points === 0 && progs === 0 && !errs.length;
console.log(ok ? 'PASS' : 'FAIL', 'finecity', SET, 'new programs', progs, 'errors:', errs.length, errs.slice(0, 5));
await h.browser.close();
