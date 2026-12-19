// The follow camera with a tall vehicle stopped right behind the player at a red light, on the phone profile (the
// longest boom): the lens must not sit inside it, and the view must not jitter. Reports, over 90 frames, how many put
// the lens inside the vehicle's box and the largest frame-to-frame camera step; saves a screenshot.
//   node tests/scratch/busbehind.mjs [--url http://127.0.0.1:4173/] [--type bus|mpv|...] [--out /tmp/vc-busbehind]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), TYPE = arg('type', 'bus'), OUT = arg('out', '/tmp/vc-busbehind');
fs.mkdirSync(OUT, { recursive: true });
const h = await launch('chromium', { exclusive: false });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21&q=low&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.waitForFunction(() => __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 60000 });
const setup = await h.page.evaluate(type => {
  const g = __game, net = g.roadnet;
  const cand = net.lanes.filter(l => l.cls <= 3 && !l.edge.y && l.idx === 0 && net.nodes[l.to].signal && l.s1 - l.s0 > 80);
  cand.sort((a, b) => Math.hypot(a.path.x(0) - 300, a.path.z(0) - 300) - Math.hypot(b.path.x(0) - 300, b.path.z(0) - 300));
  const l = cand[0], pos = new (g.player.position.constructor)(), dir = pos.clone(), s = l.s1 - 4;
  l.path.sample(s, pos, dir);
  g.debugTp(pos.x, pos.z, Math.atan2(-dir.x, -dir.z)); g.debugCar('infernus'); g.relocate(pos, Math.atan2(-dir.x, -dir.z), { exact: true });
  // a long red at this junction
  const n = net.nodes[l.to], local = (l.phase || 0) === 0 ? n.signal.t : (n.signal.t + 23) % 46; net.signalClock += ((22 - local) % 46 + 46) % 46;
  for (const c of [...l.cars]) g.traffic.despawn(c);
  window.__bus = { lane: l, s, type, own: g.player.vehicle.spec.length };
  return { at: [Math.round(pos.x), Math.round(pos.z)] };
}, TYPE);
await h.page.waitForTimeout(1500);
// the vehicle pulls up behind, 1.5 m off the player's bumper (its centre half its own length further back)
const spawned = await h.page.evaluate(() => {
  const g = __game, B = __bus, c = g.traffic.spawnAt(B.lane, B.s - B.own / 2 - 8, B.type, undefined, 0);
  if (!c) return null;
  B.car = c; c.s = B.s - B.own / 2 - 1.5 - c.spec.length / 2; B.lane.path.sample(c.s, c.pos);
  return { type: c.type, len: c.spec.length, h: c.spec.height, w: c.spec.width };
});
await h.page.waitForTimeout(2500);
const res = await h.page.evaluate(() => new Promise(done => {
  const g = __game, c = __bus.car, cam = g.camera, rows = [];
  let prev = null, n = 0;
  const step = () => {
    const p = cam.position, dx = p.x - c.pos.x, dz = p.z - c.pos.z, cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs, ly = p.y - c.pos.y;
    const inside = Math.abs(lx) < c.spec.width / 2 && Math.abs(lz) < c.spec.length / 2 && ly > 0 && ly < c.spec.height;
    const stepD = prev ? p.distanceTo(prev) : 0; prev = p.clone();
    rows.push({ inside, step: stepD, dist: g.cameraRig.curDist, camY: p.y });
    if (++n < 90) requestAnimationFrame(step); else done(rows);
  };
  requestAnimationFrame(step);
}));
await h.page.screenshot({ path: `${OUT}/busbehind-${TYPE}.png` });
const inside = res.filter(r => r.inside).length, maxStep = Math.max(...res.map(r => r.step)), d = res.map(r => r.dist);
console.log(JSON.stringify({ setup, spawned, framesLensInside: inside, of: res.length, maxStepM: +maxStep.toFixed(3), boomMin: +Math.min(...d).toFixed(2), boomMax: +Math.max(...d).toFixed(2), camY: +res.at(-1).camY.toFixed(2) }));
await h.browser.close();
