// Roadblocks across 2-, 3- and 4-lane carriageways (entities/wanted.js roadblock()): each one set up with the player
// on foot beside it (traffic streamed in round him), then checked at spawn and 1.5 s later. A car fails if it overlaps
// another roadblock car or a traffic car where it spawns, or if after 1.5 s it still moves (> 0.5 m/s), leans (> 8°) or
// stands off the road (|y - road| > 0.4 m). Exit code 1 on any failure.
//   node tests/scratch/roadblocks.mjs [--url http://127.0.0.1:4173/] [--n 30] [--out /tmp/vc-roadblocks]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), N = +arg('n', 30), OUT = arg('out', '');
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const h = await launch('chromium', { exclusive: false });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=15&q=low&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
// candidate sites: ground carriageways of 2-4 lanes, long enough, spread over the city (a few per lane count)
const sites = await page.evaluate(n => {
  const g = __game, net = g.roadnet, W = g.wanted;
  // (the roadblocks stand until the probe drops them: no stars, nobody chasing)
  W.updateRoadblocks = function () { for (const rb of this.roadblocks) for (const o of rb.obs) this.game.traffic.obstacles?.push(o); };
  g.timeScale = 0;
  const pick = [], used = [];
  for (const k of [2, 3, 4]) {
    const c = net.lanes.filter(l => l.idx === 0 && l.nLanes === k && l.cls <= 5 && !l.edge.y && l.s1 - l.s0 > 90);
    c.sort((a, b) => Math.sin(a.from * 12.9898 + a.to * 4.1) - Math.sin(b.from * 12.9898 + b.to * 4.1));
    let m = 0;
    for (const l of c) {
      const x = l.path.x(0), z = l.path.z(0);
      if (used.some(u => Math.hypot(u[0] - x, u[1] - z) < 400)) continue;
      used.push([x, z]); pick.push(l.id ?? net.lanes.indexOf(l)); if (++m >= Math.ceil(n / 3)) break;
    }
  }
  return pick.map(i => [i, net.lanes[i].nLanes]);
}, N);
console.log(`${sites.length} sites`);
const results = [];
for (const [li, k] of sites) {
  // the player on foot at the kerb 30 m short of the spot, traffic streamed in round him
  const ok = await page.evaluate(li => {
    const g = __game, l = g.roadnet.lanes[li], V = g.player.position.constructor, p = new V(), d = new V();
    const s = (l.s0 + l.s1) / 2; l.path.sample(s - 30, p, d);
    if (g.player.vehicle) g.player.exitVehicle(true);
    g.player.teleport(new V(p.x + d.z * 6, 0, p.z - d.x * 6), Math.atan2(-d.x, -d.z)); g.cameraRig.yaw = Math.atan2(-d.x, -d.z);
    window.__rb = { l, s, d: d.clone() };
    return true;
  }, li);
  if (!ok) continue;
  await page.waitForTimeout(2500);
  const spawn = await page.evaluate(() => {
    const g = __game, W = g.wanted, T = g.traffic, { l, s, d } = window.__rb, V = d.constructor;
    // ask for one 200 m on from 200 m back along this lane (the search walks on to 180-280 m ahead)
    const back = new V(); l.path.sample(Math.max(l.s0, s - 200), back);
    W._vel.copy(d).multiplyScalar(15);
    const seen = T.seen; T.seen = () => false;
    const made = W.roadblock({ position: back });
    T.seen = seen;
    if (!made) return null;
    const rb = W.roadblocks[W.roadblocks.length - 1];
    // boxes on the ground: [x, z, yaw, half length, half width]
    const box = (x, z, yaw, hl, hw) => ({ x, z, c: Math.cos(yaw), s: Math.sin(yaw), hl, hw });
    const axes = b => [[-b.s, -b.c], [-b.c, b.s]]; // forward (-sin, -cos), right
    const overlap = (a, b) => {
      for (const [ax, az] of [...axes(a), ...axes(b)]) {
        const ra = Math.abs(ax * -a.s + az * -a.c) * a.hl + Math.abs(ax * -a.c + az * a.s) * a.hw;
        const rb2 = Math.abs(ax * -b.s + az * -b.c) * b.hl + Math.abs(ax * -b.c + az * b.s) * b.hw;
        if (Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) > ra + rb2) return false;
      }
      return true;
    };
    const cars = rb.cars.map(v => box(v.position.x, v.position.z, v.yaw(), v.spec.length / 2, v.spec.width / 2));
    const fails = [];
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) if (overlap(cars[i], cars[j])) fails.push(`car ${i} overlaps car ${j}`);
    for (const c of T.cars) { const b = box(c.pos.x, c.pos.z, c.yaw, c.len / 2, c.spec.width / 2); cars.forEach((a, i) => { if (overlap(a, b)) fails.push(`car ${i} overlaps a ${c.state} ${c.type}`); }); }
    window.__rbNow = rb;
    return { at: `${Math.round(rb.x)},${Math.round(rb.z)}`, n: rb.cars.length, fails };
  });
  if (!spawn) { results.push({ li, k, skip: 'no road fit' }); console.log(`lane ${li} (${k} lanes): no road fit`); continue; }
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => {
    const g = __game, rb = window.__rbNow, net = g.roadnet, fails = [];
    rb.cars.forEach((v, i) => {
      const lv = v.body.linvel(), sp = Math.hypot(lv.x, lv.y, lv.z);
      const up = new v.position.constructor(0, 1, 0).applyQuaternion(v.quaternion), lean = Math.acos(Math.min(1, up.y)) * 180 / Math.PI;
      const n = net.nearestLane(v.position.x, v.position.z, 8), road = n ? n.pos.y : 0, dy = v.body.translation().y - road;
      if (sp > 0.5) fails.push(`car ${i} moving ${sp.toFixed(1)} m/s`);
      if (lean > 8) fails.push(`car ${i} leaning ${Math.round(lean)}°`);
      if (Math.abs(dy) > 0.4) fails.push(`car ${i} ${dy.toFixed(2)} m off the road`);
      if (v.exploded) fails.push(`car ${i} exploded`);
    });
    return fails;
  });
  if (OUT) await page.screenshot({ path: `${OUT}/rb-${li}.png` });
  const fails = [...spawn.fails, ...after];
  results.push({ li, k, at: spawn.at, fails });
  console.log(`lane ${li} (${k} lanes) at ${spawn.at}, ${spawn.n} cars: ${fails.length ? 'FAIL ' + fails.join('; ') : 'ok'}`);
  await page.evaluate(() => { const W = __game.wanted; for (const rb of W.roadblocks) W.dropRoadblock(rb); W.roadblocks = []; });
}
const ran = results.filter(r => !r.skip), bad = ran.filter(r => r.fails.length);
console.log(`${ran.length} roadblocks, ${bad.length} with a car out of place${errs.length ? ` · page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`);
await h.browser.close();
process.exitCode = bad.length || errs.length ? 1 : 0;
