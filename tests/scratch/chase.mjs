// Police chase end to end in free roam (entities/wanted.js): one star brings the Traffic Police motorcycles, three the
// patrol cars, the Air Wing and a roadblock across the road ahead; units drive the lane graph and close in; out of
// sight the search area flashes on the radar and, out of it long enough, the stars clear. Claudia's autopilot drives
// the player's car (any steering would take over). Logs units by kind and mode, tactics seen, roadblocks, the search
// area, frame CPU of Wanted.update, and programs compiled for it (must be 0).
//   node tests/scratch/chase.mjs [--url http://127.0.0.1:4330/] [--set phone|desktop] [--out /tmp/vc-chase]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4330/'), SET = arg('set', 'desktop'), OUT = arg('out', '/tmp/vc-chase');
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=15${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
const T0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const shot = async n => { const f = `${OUT}/${SET}-${n}.png`; await page.screenshot({ path: f, timeout: 90000 }).then(() => log('shot', f), e => log('shot failed', f, e.message.split('\n')[0])); };
// a sampler in the page: what the units do, what tactics show up, how long Wanted.update takes
await page.evaluate(() => {
  const g = __game, W = g.wanted, S = window.__chase = { kinds: {}, modes: {}, tactics: {}, roadblocks: 0, area: 0, ms: [], maxUnits: 0 };
  window.__p0 = g.R.renderer.info.programs.length; g.timeScale = 0; S.busted = 0;
  g.playerArrested = async () => { S.busted++; }; // (boxed in and caught: counted, and the chase goes on)
  const upd = W.update.bind(W);
  W.update = dt => { const t0 = performance.now(); upd(dt); S.ms.push(performance.now() - t0); if (S.ms.length > 4000) S.ms.shift(); };
  setInterval(() => {
    for (const u of W.units) { S.kinds[u.kind] = Math.max(S.kinds[u.kind] || 0, W.units.filter(o => o.kind === u.kind).length); S.modes[u.mode] = (S.modes[u.mode] || 0) + 1; if (u.tactic) S.tactics[u.tactic] = (S.tactics[u.tactic] || 0) + 1; }
    S.maxUnits = Math.max(S.maxUnits, W.units.length); S.roadblocks = Math.max(S.roadblocks, W.roadblocks.length); if (W.area.on) S.area++;
  }, 250);
});
const st = () => page.evaluate(() => { const W = __game.wanted, p = __game.player.position; return `stars ${W.stars} units ${W.units.map(u => `${u.kind}:${u.mode}:${Math.round(u.dist)}m${u.tactic ? ':' + u.tactic : ''}`).join(' ')} roadblocks ${W.roadblocks.length} area ${W.area.on ? `${Math.round(W.area.r)}m out ${W.area.outT.toFixed(1)}s` : 'off'} @${Math.round(p.x)},${Math.round(p.z)}`; });

// ---- in a car on a long main road, Claudia's PathDriver at the wheel along the straightest way on, keeping her gap
// behind the traffic (renewed as it
// runs out; lights all green: a car held at a red would be boxed in and busted, which the bust counter records)
log(await page.evaluate(() => {
  const g = __game, net = g.roadnet, P = g.player.position, V = P.constructor;
  // the way on: this lane, then at every junction the straightest connector, ~4 km of it
  const ahead = (lane, s) => { const pts = []; let acc = 0; for (let k = 0; k < 80 && acc < 4000; k++) { for (let i = 0; i < lane.path.n; i++) if (lane.path.arc(i) > s) pts.push([lane.path.x(i), lane.path.z(i)]); acc += lane.path.length - s; let nx = null; for (const x of lane.next) if (Math.abs(x.turn) < 2 && x.lane.cls >= 2 && !x.lane.edge.y && (!nx || Math.abs(x.turn) < Math.abs(nx.turn))) nx = x; if (!nx) break; for (let i = 0; i < nx.path.n; i++) pts.push([nx.path.x(i), nx.path.z(i)]); lane = nx.lane; s = lane.s0; } return pts; };
  const len = pts => { let a = 0; for (let i = 1; i < pts.length; i++) a += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return a; };
  // the nearest main road (on the ground, not an expressway) with 2 km or more of way on from it
  let l = null, r = null;
  for (const c of net.lanes.filter(l => l.cls >= 2 && l.cls <= 4 && !l.edge.y && l.s1 - l.s0 > 150).sort((a, b) => Math.hypot(a.path.x(0) - P.x, a.path.z(0) - P.z) - Math.hypot(b.path.x(0) - P.x, b.path.z(0) - P.z)).slice(0, 60)) { const q = ahead(c, c.s0 + 15); if (len(q) > 2000) { l = c; r = q; break; } }
  const pos = new V(), dir = new V();
  l.path.sample(l.s0 + 15, pos, dir);
  const yaw = Math.atan2(-dir.x, -dir.z);
  g.relocate(pos, yaw, { exact: true }); const v = g.debugCar('sedan'); // (on this lane: the player stands on it)
  net.allGreen = true;
  const end = r[r.length - 1];
  g.setWaypoint(end[0], end[1]); g.autopilot.engage(); g.autopilot.state.drv.setRoute(r);
  window.__drive = setInterval(() => { const s = g.autopilot.state; if (!s) return; s.drv.follow = true; s.drv.speedMul = 0.7; if (s.drv.total - s.drv.progress < 120) { const f = new V(0, 0, -1).applyQuaternion(v.quaternion), n = g.wanted.laneAt(v.position.x, v.position.z, f.x, f.z, 15); if (n) s.drv.setRoute(ahead(n.lane, n.s)); } }, 400);
  g.wanted.add(1, 'Test: one star');
  return `start ${Math.round(pos.x)},${Math.round(pos.z)} on ${l.edge.n || '?'} route ${r.length} pts autopilot ${!!g.autopilot.state}`;
}));
await page.waitForFunction(() => __game.wanted.units.some(u => u.dist < 60), null, { timeout: 60000, polling: 500 }).catch(() => log('no unit closed in'));
log(await st());
await page.keyboard.down('KeyC'); await page.waitForTimeout(500); await shot('1-tp-bikes-behind'); await page.keyboard.up('KeyC');
await page.waitForTimeout(6000); log(await st());

// ---- three stars: patrol cars, the Air Wing, a roadblock ahead
await page.evaluate(() => __game.wanted.add(2, 'Test: three stars'));
await page.waitForFunction(() => __game.wanted.roadblocks.length > 0, null, { timeout: 40000, polling: 500 }).catch(() => log('no roadblock on its own (the car was boxed in): one placed on demand'));
// (boxed in, the car never reaches the speed a roadblock is set up ahead of: put it back on its lane at speed, ask)
if (!(await page.evaluate(() => __game.wanted.roadblocks.length))) log(await page.evaluate(() => {
  const g = __game, W = g.wanted, v = g.player.vehicle; if (!v) return 'on foot';
  const f = new (v.position.constructor)(0, 0, -1).applyQuaternion(v.quaternion), at = W.laneAt(v.position.x, v.position.z, f.x, f.z, 25); if (!at) return 'off the road';
  at.lane.path.sample(at.s, new (v.position.constructor)(), f); f.y = 0; f.normalize();
  W._vel.copy(f).multiplyScalar(15);
  return W.roadblock(v) ? 'roadblock placed' : 'no road ahead fits';
}));
log(await st());
const rb = await page.evaluate(() => { const r = __game.wanted.roadblocks[0]; return r && { x: r.x, z: r.z, fx: r.fx, fz: r.fz }; });
if (rb) {
  await page.evaluate(r => { const g = __game, V = g.player.position.constructor; g.cameraRig.override = { position: new V(r.x - r.fx * 22 + r.fz * 6, 6, r.z - r.fz * 22 - r.fx * 6), lookAt: new V(r.x, 1, r.z), snap: true, fov: 50 }; }, rb);
  await page.waitForTimeout(1200); await shot('2-roadblock');
  await page.evaluate(() => { __game.cameraRig.override = null; });
}
await page.waitForTimeout(8000); log(await st());
log('units', await page.evaluate(() => { const g = __game, W = g.wanted, P = g.player.position; return JSON.stringify(W.units.map(u => { const v = u.v, f = new (P.constructor)(0, 0, -1).applyQuaternion(v.quaternion); return { k: u.kind, m: u.mode, d: Math.round(u.dist), sp: +v.speed.toFixed(1), tot: Math.round(u.drv.total), prog: Math.round(u.drv.progress), done: u.drv.done, plan: (W.plan(v.position.x, v.position.z, f.x, f.z, P.x, P.y, P.z) || []).length }; })); }));
await page.keyboard.down('KeyC'); await page.waitForTimeout(500); await shot('3-three-stars'); await page.keyboard.up('KeyC');

// ---- lose them, at one star: out of the car, the units called off and a fresh star (they know where he is), then
// out of their sight: the search area flashes round where he was; out of it, and the stars clear
await page.evaluate(() => {
  const g = __game, P = g.player.position, V = P.constructor;
  clearInterval(window.__drive); g.autopilot.disengage();
  g.wanted.clear(); g.player.exitVehicle(true); g.wanted.add(1, 'Test: one star again');
  for (let k = 0; k < 40; k++) { const a = k * 0.7, sw = g.roadnet.nearestSidewalk(P.x + Math.cos(a) * 60, P.z + Math.sin(a) * 60, 40); if (sw) { g.relocate(sw.pos, a); break; } }
  g.wanted.unseenT = 4; // (no unit has had eyes on him yet: the search starts now, not after their grace)
});
await page.waitForFunction(() => __game.wanted.area.on, null, { timeout: 30000, polling: 250 }).catch(() => log('no search area'));
await page.waitForTimeout(1500); log(await st()); await shot('4-search-area');
// out of it: on another 300 m
await page.evaluate(() => { const g = __game, A = g.wanted.area, P = g.player.position; for (let k = 0; k < 40; k++) { const a = k * 0.7, sw = g.roadnet.nearestSidewalk(A.x + Math.cos(a) * (A.r + 120), A.z + Math.sin(a) * (A.r + 120), 60); if (sw && Math.hypot(sw.pos.x - A.x, sw.pos.z - A.z) > A.r + 40 && !g.wanted.units.some(u => u.v.position.distanceTo(sw.pos) < 130)) { g.relocate(sw.pos, a); break; } } });
await page.waitForFunction(() => __game.wanted.stars === 0, null, { timeout: 60000, polling: 500 }).catch(() => log('stars did not clear'));
log(await st()); await shot('5-lost-them');
const S = await page.evaluate(() => { const S = window.__chase, ms = S.ms.slice().sort((a, b) => a - b); return { ...S, ms: undefined, p50: ms[ms.length >> 1]?.toFixed(3), p95: ms[Math.floor(ms.length * 0.95)]?.toFixed(3), progs: __game.R.renderer.info.programs.length - window.__p0, stars: __game.wanted.stars }; });
log(JSON.stringify(S));
const ok = (S.kinds.bike || 0) >= 1 && (S.kinds.car || 0) >= 1 && S.roadblocks >= 1 && S.area > 0 && S.stars === 0 && S.progs === 0 && !errs.length;
console.log(ok ? 'PASS' : 'FAIL', 'chase', SET, 'errors:', errs.length, errs.slice(0, 5));
await h.browser.close();
