// The durian, end to end in free roam (world/durians.js): take one off the nearest fruit display, throw it at someone
// (G; on a phone the THROW button, shown only while carrying), they go down, the street films it (#durianattack),
// "Assault with a durian" puts a star on (a police witness is stubbed in: the test can't wait for a patrol), one
// dropped on a car rocks it, then the MRT gantry and a taxi confiscate the next ones with a Fine City ticket. Also checks no
// program compiled for any of it (DURIANRAIN's fruit included).
//   node tests/scratch/durian.mjs [--url http://127.0.0.1:4334/] [--set phone|desktop] [--out /tmp/vc-durian]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4334/'), SET = arg('set', 'desktop'), OUT = arg('out', '/tmp/vc-durian');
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
await page.evaluate(() => {
  const g = __game; g.timeScale = 0; window.__p0 = g.R.renderer.info.programs.length;
  window.__ev = { views: [], hits: [] };
  g.events.on('views', e => __ev.views.push({ kind: e.kind, tag: e.tag, views: e.views }));
  g.events.on('durianHit', e => __ev.hits.push(e.kind));
});
const fail = [];
const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) fail.push(what); };

// ---- the nearest shop's wares: stand by them, a durian shows on the display, walk up and take it
const near = await page.evaluate(async () => {
  const g = __game, V = g.player.position.constructor, F = g.streetFurniture.F, P = g.player.position, D = g.durians;
  // teleport next to the nearest display the durians module would pick: walk the furniture for one it shows
  const order = []; for (let i = 0; i < F.length / 6; i++) order.push([Math.hypot(F[i * 6 + 1] - P.x, F[i * 6 + 3] - P.z), i]);
  order.sort((a, b) => a[0] - b[0]);
  for (const [, i] of order.slice(0, 400)) {
    g.player.teleport(new V(F[i * 6 + 1] + 2.5, F[i * 6 + 2], F[i * 6 + 3] + 2.5), 0);
    D.lookT = 0; D.update(0);
    const s = D.show.find(s => s.i >= 0);
    if (s) return { at: [Math.round(s.p.x), Math.round(s.p.y * 100) / 100, Math.round(s.p.z)], piece: s.i };
  }
  return null;
});
check(!!near, `a durian on a display near the player ${JSON.stringify(near)}`);
if (near) {
  // (in front of the display and a step aside, looking at it: its wares line up along the shopfront, the piece's x)
  for (const side of [1, -1]) {
    await page.evaluate(side => { const g = __game, s = g.durians.show.find(s => s.i >= 0), V = g.player.position.constructor, dx = Math.sin(s.yaw) * 2.6 * side, dz = Math.cos(s.yaw) * 2.6 * side, ox = Math.cos(s.yaw) * 1.1, oz = -Math.sin(s.yaw) * 1.1; g.player.teleport(new V(s.p.x + dx + ox, s.p.y - 0.7, s.p.z + dz + oz), Math.atan2(dx, dz)); g.cameraRig.yaw = g.player.facing; }, side);
    await page.waitForTimeout(1500); await shot(`1-display${side > 0 ? 'a' : 'b'}`);
  }
  await page.evaluate(() => { const g = __game, s = g.durians.show.find(s => s.i >= 0), V = g.player.position.constructor; g.player.teleport(new V(s.p.x + 0.8, s.p.y - 0.75, s.p.z + 0.4), 0); });
  await page.waitForFunction(() => __game.durians.carried > 0, null, { timeout: 8000, polling: 100 }).catch(() => {});
}
const carried = await page.evaluate(() => __game.durians.carried);
check(carried === 1, `picked up (carrying ${carried})`);
await page.evaluate(() => { __game.durians.carried = 3; }); // (a full hand for the throws)
if (phone) {
  await page.waitForTimeout(500);
  const btn = await page.evaluate(() => { const b = document.querySelector('.vc-touch .b-durian'); return b && { shown: getComputedStyle(b).display !== 'none', text: b.textContent }; });
  check(btn?.shown && /THROW/.test(btn.text), `THROW button while carrying ${JSON.stringify(btn)}`);
}

// ---- someone 7 m in front, standing still: throw (police "see" it), they go down, the street films it
await page.evaluate(() => { const g = __game; g.wanted.witness = () => 'police'; });
let hit = false;
for (let k = 0; k < 3 && !hit; k++) {
  const tgt = await page.evaluate(() => {
    const g = __game, V = g.player.position.constructor, P = g.player.position;
    const p = g.peds.peds.filter(p => p.state !== 'knocked' && !p.pose && !p.script).sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P))[0];
    if (!p) return null;
    g.peds.detach(p); p.state = 'idle'; p.t = 30;
    const yaw = Math.random() * Math.PI * 2, at = new V(p.pos.x + Math.sin(yaw) * 7, p.pos.y, p.pos.z + Math.cos(yaw) * 7);
    g.player.teleport(at, yaw); g.cameraRig.yaw = yaw; window.__tgt = p;
    return { d: Math.round(at.distanceTo(p.pos)), state: p.state };
  });
  log('target', JSON.stringify(tgt));
  await page.waitForTimeout(900);
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(350); if (k === 0) await shot('2-in-flight');
  await page.waitForTimeout(900);
  hit = await page.evaluate(() => __ev.hits.includes('ped'));
}
await shot('3-hit-stink');
await page.waitForTimeout(2500); await shot('4-filmed');
const s1 = await page.evaluate(() => { const g = __game; return { hits: __ev.hits, stars: g.wanted.stars, views: __ev.views, carried: g.durians.carried, flee: g.peds.peds.filter(p => p.state === 'flee').length, film: g.peds.peds.filter(p => p.state === 'film').length, rec: document.querySelector('.vc-rec, .vc-views')?.textContent || null }; });
log('after the hit', JSON.stringify(s1));
check(s1.hits.includes('ped'), 'a pedestrian hit');
check(s1.stars >= 1, `a wanted star (${s1.stars})`);
check(s1.views.some(v => v.kind === 'durian' && v.tag === '#durianattack'), 'filmed: #durianattack');

// ---- a car: one dropped onto the nearest one rocks it on its springs (and it honks)
const car = await page.evaluate(() => {
  const g = __game, P = g.player.position, c = g.traffic.cars.filter(c => c.state !== 'wreck').sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P))[0];
  if (!c) return null;
  const t = g.durians.thrown.find(t => !t.on); t.p.set(c.pos.x, c.pos.y + c.spec.height + 1, c.pos.z); t.v.set(0, -4, 0); t.on = 1; t.t = 3; t.hit = false;
  window.__car = c; return { type: c.type, state: c.state };
});
await page.waitForTimeout(200);
const rocked = await page.evaluate(() => __ev.hits.includes('car') && Math.abs(__car.rollV) + Math.abs(__car.pitchV) > 0.3);
check(!!car && rocked, `a car hit and rocked ${JSON.stringify(car)}`);

// ---- DURIANRAIN draws its fruit with the same mesh and program
await page.evaluate(() => { for (let i = 0; i < 3; i++) __game.cheats.dropDurian(); });
await page.waitForTimeout(600);

// ---- the MRT gantry: the sign means it
await page.evaluate(() => { const g = __game; g.wanted.clear(); delete g.wanted.witness; g.durians.carried = 1; window.__f0 = g.progress.stats.fines; });
const st = await page.evaluate(() => { const g = __game, P = g.player.position, s = g.ambient.stations.slice().sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P))[0]; for (const t of g.ambient.stations) t.cool = 0; g.player.teleport(s.pos.clone(), 0); return s.name; });
await page.waitForTimeout(1500); await shot('5-mrt-ticket');
const s2 = await page.evaluate(() => { const g = __game; return { carried: g.durians.carried, fined: g.progress.stats.fines - __f0, riding: g.ambient.mrtBusy, ticket: document.querySelector('.vc-ticket')?.textContent?.slice(0, 120) || null }; });
log('at', st, JSON.stringify(s2));
check(s2.carried === 0 && s2.fined >= 500 && !s2.riding, 'MRT: fined, confiscated, stopped at the gantry');

// ---- a taxi: the uncle's cleaning fee
await page.waitForTimeout(3500); // (the MRT ticket slides away)
await page.evaluate(() => { const g = __game; g.durians.carried = 2; window.__f1 = g.progress.stats.fines; g.debugCar('taxi'); });
await page.waitForTimeout(1500); await shot('6-taxi-ticket');
const s3 = await page.evaluate(() => { const g = __game; return { carried: g.durians.carried, fined: g.progress.stats.fines - __f1, ticket: document.querySelector('.vc-ticket')?.textContent?.replace(/\s+/g, ' ').slice(0, 90) || null }; });
log('taxi', JSON.stringify(s3));
check(s3.carried === 0 && s3.fined === 600, 'taxi: cleaning fee for two, confiscated');
const progs = await page.evaluate(() => __game.R.renderer.info.programs.length - __p0);
check(progs === 0, `programs compiled during the test: ${progs}`);
check(!errs.length, `no page errors ${errs.slice(0, 3).join(' | ')}`);
await h.browser.close();
console.log(fail.length ? `FAILED: ${fail.join('; ')}` : 'ALL PASS');
process.exit(fail.length ? 1 : 0);
