// Follow-camera clipping probe: every frame, does the near plane cut into geometry (the city's walls, the landmarks'
// colliders, the sight blockers: roofs, gables, five-foot-way ceilings), and is the subject hidden from the lens by a wall?
// Scenarios: the new game's spawn by Masjid Jamae (settled, then a yaw sweep at three pitches), a walk down a
// five-foot way, an alley drive and a yaw sweep in the alley. Also times CameraRig.update (micro-benchmark).
//   node tests/scratch/camclip.mjs --url http://127.0.0.1:4345/ --out /tmp/vc-cam/run [--set phone|desktop]
import { launch, IPHONE12 } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4345/'), OUT = arg('out', '/tmp/vc-cam/run'), SET = arg('set', 'desktop');
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? IPHONE12 : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } });
const { page } = h;
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11&${phone ? 'q=low' : 'q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await page.evaluate(() => { __game.timeScale = 0; });
await page.waitForTimeout(2000);

await page.evaluate(() => {
  const g = __game, R = g.physics.R, rig = g.cameraRig, cam = g.camera, P = g.physics;
  const SIGHT_RAY = (129 << 16) | 129; // physics.js FILTER.sightRay: the city, landmarks, ground and sight blockers
  const PAD = 0.15;
  const V = cam.position.constructor, f = new V(), c = new V(), d = new V();
  const rec = { on: false, frames: [] };
  const orig = rig.update.bind(rig);
  rig.update = (dt, input) => {
    orig(dt, input);
    if (!rec.on || rig.override) return;
    const n = cam.near, tanV = Math.tan(cam.getEffectiveFOV() * Math.PI / 360), tanH = tanV * cam.aspect;
    cam.getWorldDirection(f);
    c.copy(cam.position).addScaledVector(f, n);
    const rot = cam.quaternion;
    const hit = s => P.world.intersectionWithShape(c, rot, s, undefined, SIGHT_RAY) !== null;
    const clip = hit(new R.Cuboid(n * tanH, n * tanV, 0.002));
    const clipPad = hit(new R.Cuboid(n * tanH + PAD, n * tanV + PAD, PAD));
    // the lens behind a wall: geometry between the subject and the near plane's centre
    d.subVectors(c, rig.target); const L = d.length(); d.divideScalar(L);
    const b = P.raycast(rig.target, d, L, SIGHT_RAY);
    rec.frames.push({ dist: rig.curDist, near: n, clip, clipPad, blocked: !!b && b.toi < L - 0.02, x: cam.position.x, y: cam.position.y, z: cam.position.z });
  };
  const idle = { mouse: { dx: 0, dy: 0, wheel: 0 }, hit: () => false, down: () => false, gamepad: () => null };
  window.__probe = {
    start() { rec.frames = []; rec.on = true; },
    stop() { rec.on = false; return rec.frames; },
    bench(n = 2000) { const t0 = performance.now(); for (let i = 0; i < n; i++) orig(1 / 60, idle); return (performance.now() - t0) / n * 1000; },
    // µs per query, at the current pose
    benchQueries(n = 2000) {
      const t = rig.target, c = cam.position, d = { x: Math.sin(rig.yaw), y: 0.18, z: Math.cos(rig.yaw) }, ball = new R.Ball(0.6), NO = { x: 0, y: 0, z: 0, w: 1 };
      const time = fn => { const t0 = performance.now(); for (let i = 0; i < n; i++) fn(); return +((performance.now() - t0) / n * 1000).toFixed(2); };
      return {
        ray: time(() => P.raycast(t, d, 4.9)), ball: time(() => P.world.castShape(t, NO, d, ball, 0, 4.6, false, undefined, SIGHT_RAY)),
        point: time(() => P.world.projectPoint(c, true, undefined, SIGHT_RAY)), pointNoGround: time(() => P.world.projectPoint(c, true, undefined, SIGHT_RAY, P.ground)),
      };
    },
    // a five-foot way: the longest straight run under a sight-blocker ceiling, clear of walls at chest height
    fiveFoot(cx, cz, r) {
      const up = { x: 0, y: 1, z: 0 }, SIGHT = (128 << 16) | 128;
      const ceil = (x, z) => { const hh = P.raycast({ x, y: 0.5, z }, up, 5, SIGHT); return hh && hh.toi > 1.8 && hh.toi < 4.5; };
      let best = null;
      for (let x = cx - r; x <= cx + r; x += 3) for (let z = cz - r; z <= cz + r; z += 3) {
        if (!ceil(x, z)) continue;
        for (let k = 0; k < 16; k++) {
          const a = k * Math.PI / 8, dx = Math.sin(a), dz = Math.cos(a);
          let L = 0; while (L < 40 && ceil(x + dx * (L + 1.5), z + dz * (L + 1.5)) && !P.raycast({ x: x + dx * L, y: 1.2, z: z + dz * L }, { x: dx, y: 0, z: dz }, 1.5, SIGHT_RAY)) L += 1.5;
          if (!best || L > best.L) best = { x, z, dx, dz, L };
        }
      }
      return best;
    },
    // an alley: the narrowest drivable street near (cx, cz) with walls close on both sides, 30 m or longer and straight
    alley(cx, cz, r) {
      let best = null;
      for (const rd of g.city.data.roads) {
        if (rd.b || rd.w > 7) continue;
        const p = rd.p;
        for (let i = 0; i < p.length - 2; i += 2) {
          const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], L = Math.hypot(bx - ax, bz - az);
          if (L < 30 || Math.hypot((ax + bx) / 2 - cx, (az + bz) / 2 - cz) > r) continue;
          const dx = (bx - ax) / L, dz = (bz - az) / L;
          let walls = 0;
          for (const t of [0.3, 0.5, 0.7]) for (const s of [-1, 1]) { const hh = P.raycast({ x: ax + dx * L * t, y: 2, z: az + dz * L * t }, { x: -dz * s, y: 0, z: dx * s }, rd.w / 2 + 3, SIGHT_RAY); if (hh) walls++; }
          if (walls >= 5 && (!best || rd.w < best.w || (rd.w === best.w && L > best.L))) best = { ax, az, bx, bz, dx, dz, L, w: rd.w };
        }
      }
      return best;
    },
  };
});

const summary = {};
const wait = ms => page.waitForTimeout(ms);
const run = async (name, fn) => {
  await page.evaluate(() => __probe.start());
  await fn();
  const fr = await page.evaluate(() => __probe.stop());
  let osc = 0, maxStep = 0;
  for (let i = 2; i < fr.length; i++) {
    const a = fr[i - 1].dist - fr[i - 2].dist, b = fr[i].dist - fr[i - 1].dist;
    if (Math.abs(a) > 0.01 && Math.abs(b) > 0.01 && Math.sign(a) !== Math.sign(b)) osc++;
    maxStep = Math.max(maxStep, Math.abs(b));
  }
  const near = fr.map(x => x.near).sort((a, b) => a - b);
  summary[name] = {
    frames: fr.length, clip: fr.filter(x => x.clip).length, clipPad: fr.filter(x => x.clipPad).length, blocked: fr.filter(x => x.blocked).length,
    near: [near[0], near[near.length >> 1], near[near.length - 1]].map(v => +v.toFixed(2)),
    dist: [Math.min(...fr.map(x => x.dist)), Math.max(...fr.map(x => x.dist))].map(v => +v.toFixed(2)),
    distReversals: osc, maxDistStep: +maxStep.toFixed(3),
  };
  fs.writeFileSync(`${OUT}/${SET}-${name}.json`, JSON.stringify(fr));
  console.log(name, JSON.stringify(summary[name]));
};
const shot = name => page.screenshot({ path: `${OUT}/${SET}-${name}.png` });

// 1. the spawn, as the gallery frames it and as a new game starts (game.js SAFEHOUSE)
for (const [tag, facing] of [['gallery', -2.14], ['newgame', Math.PI / 2]]) {
  await run(`spawn-${tag}`, async () => {
    await page.evaluate(fc => { const g = __game; g.player.teleport(new g.camera.position.constructor(-392, 0, 404), fc); g.cameraRig.yaw = fc; g.cameraRig.pitch = -0.18; }, facing);
    await wait(3000); await shot(`spawn-${tag}`);
  });
}
await run('spawn-sweep', async () => {
  for (const pitch of [-0.18, -0.7, 0.35]) for (let k = 0; k < 24; k++) {
    await page.evaluate(([y, p]) => { __game.cameraRig.yaw = y; __game.cameraRig.pitch = p; }, [k * Math.PI / 12, pitch]);
    await wait(350);
  }
});
await run('spawn-wall', async () => { // the boom straight into the mosque's wing, the subject's back to it
  await page.evaluate(() => { const g = __game, t = g.cameraRig.target, q = g.physics.world.projectPoint(t, true, undefined, (1 << 16) | 1); g.cameraRig.yaw = Math.atan2(q.point.x - t.x, q.point.z - t.z); g.cameraRig.pitch = -0.18; });
  await wait(2000); await shot('spawn-wall');
});
summary.queriesUs = await page.evaluate(() => { __game.cameraRig.yaw = Math.PI / 2; return __probe.benchQueries(); });
summary.benchFootUs = +(await page.evaluate(() => { const g = __game; g.cameraRig.yaw = Math.PI / 2; g.cameraRig.pitch = -0.18; return __probe.bench(); })).toFixed(1);

// 2. a five-foot way near the spawn
const ff = await page.evaluate(() => __probe.fiveFoot(-392, 404, 150));
console.log('five-foot way', JSON.stringify(ff));
if (ff) await run('fivefoot-walk', async () => {
  await page.evaluate(w => { const g = __game, yaw = Math.atan2(-w.dx, -w.dz); g.player.teleport(new g.camera.position.constructor(w.x, 0, w.z), yaw); g.cameraRig.yaw = yaw; g.cameraRig.pitch = -0.18; }, ff);
  await wait(1500);
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 3; i++) { await wait(1200); await shot(`fivefoot-${i}`); }
  await page.keyboard.up('KeyW');
  for (let k = 0; k < 16; k++) { await page.evaluate(y => { __game.cameraRig.yaw = y; }, k * Math.PI / 8); await wait(300); }
  await page.evaluate(() => { __game.cameraRig.pitch = -0.8; }); await wait(800); await shot('fivefoot-down');
});

// 3. an alley drive
const al = await page.evaluate(() => __probe.alley(-392, 404, 500));
console.log('alley', JSON.stringify(al));
if (al) {
  await run('alley-drive', async () => {
    await page.evaluate(a => { const g = __game; g.debugTp(a.ax + a.dx * 3, a.az + a.dz * 3, Math.atan2(-a.dx, -a.dz)); return g.debugCar('infernus'); }, al);
    await wait(1500);
    await page.evaluate(a => { const g = __game, v = g.player.vehicle, fx = -Math.sin(v.yaw()), fz = -Math.cos(v.yaw()); if (fx * a.dx + fz * a.dz < 0) g.player.teleport(v.position, v.yaw() + Math.PI); g.cameraRig.yaw = __game.player.vehicle.yaw(); }, al);
    await wait(1000);
    await page.keyboard.down('KeyW'); await wait(900); await shot('alley-0'); await wait(900); await shot('alley-1'); await page.keyboard.up('KeyW');
    await page.keyboard.down('Space'); await wait(1500); await page.keyboard.up('Space');
  });
  await run('alley-sweep', async () => {
    for (let k = 0; k < 16; k++) { await page.evaluate(y => { __game.cameraRig.yaw = y; }, k * Math.PI / 8); await wait(350); if (k === 4 || k === 12) await shot(`alley-side-${k}`); }
  });
  summary.benchCarUs = +(await page.evaluate(() => __probe.bench())).toFixed(1);
}
if (errs.length) summary.pageErrors = errs.slice(0, 3);
fs.writeFileSync(`${OUT}/${SET}-summary.json`, JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
await h.browser.close();
const bad = Object.entries(summary).filter(([, s]) => s.clip || s.blocked).map(([k]) => k);
console.log(bad.length ? `FAIL: the near plane cuts geometry or the lens is behind a wall in ${bad.join(', ')}` : 'PASS: no clipping');
process.exitCode = bad.length ? 1 : 0;
