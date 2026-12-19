// What stands at the lens in the first on-foot frame: the safehouse spawn as play starts there (game.js SAFEHOUSE:
// a continued game, free roam) and as the gallery frames it, plus any yaws (turned on the spot) and poses asked for. For each: a screenshot, the
// trunks within 8 m of the lens (depth, how wide a slice of the screen each covers, cut or not), the wall's clearance,
// the near plane, and the cars round the lens with the share of the screen their box covers.
//   node tests/scratch/spawnframe.mjs --url http://127.0.0.1:5201/ --out /tmp/vc-spawn/run [--set phone|desktop] [--yaw -2.14,-2.49]
//                                     [--at x,z,yaw/x,z,yaw] [--stop]   (--stop: the player at the nearest bus
//                                     shelter, in front of it facing the road, the lens behind its back panel)
import { launch, IPHONE12 } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:5201/'), OUT = arg('out', '/tmp/vc-spawn/run'), SET = arg('set', 'phone');
const YAWS = arg('yaw', '-2.14').split(',').filter(Boolean).map(Number);
const POSES = arg('at', '').split('/').filter(Boolean).map(s => s.split(',').map(Number));
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? IPHONE12 : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const { page } = h;
const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11&${phone ? 'q=low' : 'q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await page.evaluate(() => { __game.timeScale = 0; });
await page.waitForTimeout(3000);

const probe = () => page.evaluate(() => {
  const g = __game, cam = g.camera, rig = g.cameraRig, veg = g.veg, V = cam.position.constructor;
  const f = cam.getWorldDirection(new V()), c = cam.position;
  const tanV = Math.tan(cam.getEffectiveFOV() * Math.PI / 360), tanH = tanV * cam.aspect;
  const r2 = x => Math.round(x * 100) / 100;
  const trees = [];
  for (let i = 0; i < veg.count; i++) {
    const x = veg.pos[i * 2], z = veg.pos[i * 2 + 1], d = Math.hypot(x - c.x, z - c.z);
    if (d > 8) continue;
    const dEye = (x - c.x) * f.x + (z - c.z) * f.z, r = Math.min(1, Math.max(0.4, 0.25 + 0.5 * veg.scale[i]));
    const lat = ((x - c.x) * -f.z + (z - c.z) * f.x) / Math.hypot(f.x, f.z);
    trees.push({ i, x: r2(x), z: r2(z), d: r2(d), dEye: r2(dEye), lat: r2(lat), r: r2(r), kind: veg.types[i], inView: dEye > 0 && Math.abs(lat) < dEye * tanH + r, screenShare: dEye > 0.1 ? r2(r / (dEye * tanH)) : null });
  }
  const box = new cam.position.constructor(), cars = [];
  const vp = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse);
  for (const car of g.traffic.cars) {
    const d = Math.hypot(car.pos.x - c.x, car.pos.z - c.z); if (d > 10) continue;
    const s = car.spec, cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1, behind = 0;
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const hh of [0, s.height]) {
      const lx = a * s.width / 2, lz = b * s.length / 2;
      box.set(car.pos.x + lx * cy + lz * sy, car.pos.y + hh, car.pos.z - lx * sy + lz * cy).applyMatrix4(vp);
      if (box.z > 1) { behind++; continue; }
      x0 = Math.min(x0, box.x); x1 = Math.max(x1, box.x); y0 = Math.min(y0, box.y); y1 = Math.max(y1, box.y);
    }
    const w = Math.max(0, Math.min(1, x1) - Math.max(-1, x0)), hgt = Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
    cars.push({ state: car.state, type: car.type, d: r2(d), body: !!car.body, hidden: !!car.lensHidden, cornersBehind: behind, boxShare: r2(w * hgt / 4), bottomY: r2(Math.max(-1, y0)) });
  }
  const q = g.physics.world.projectPoint(c, true, undefined, (129 << 16) | 129);
  return {
    cam: [r2(c.x), r2(c.y), r2(c.z)], yaw: r2(rig.yaw), pitch: r2(rig.pitch), curDist: r2(rig.curDist), near: r2(cam.near), occl: r2(rig.occluders.near), cutTrees: [...rig.occluders.trees.list], cutShelters: [...rig.occluders.shelters.list],
    wall: q ? r2(Math.hypot(q.point.x - c.x, q.point.y - c.y, q.point.z - c.z)) : null, player: [r2(g.player.position.x), r2(g.player.position.z)],
    trees: trees.sort((a, b) => a.d - b.d), cars: cars.sort((a, b) => a.d - b.d),
  };
});

const report = {};
// as play starts: no teleport (a free roam checkpoint leaves the player at the safehouse, facing SAFEHOUSE.facing)
report.start = await probe();
await page.screenshot({ path: `${OUT}/${SET}-start.png` });
console.log('start', JSON.stringify(report.start));
for (const yaw of YAWS) {
  await page.evaluate(y => { const g = __game; g.player.teleport(g.player.position.clone(), y); g.cameraRig.yaw = y; g.cameraRig.pitch = -0.18; }, yaw);
  await page.waitForTimeout(3000);
  report[yaw] = await probe();
  await page.screenshot({ path: `${OUT}/${SET}-yaw${yaw}.png` });
  console.log(yaw, JSON.stringify(report[yaw]));
}
for (const [x, z, yaw] of POSES) {
  await page.evaluate(([x, z, y]) => { const g = __game; g.player.teleport(new g.camera.position.constructor(x, 0, z), y); g.cameraRig.yaw = y; g.cameraRig.pitch = -0.18; }, [x, z, yaw]);
  await page.waitForTimeout(3500);
  const k = `at${x},${z},${yaw}`;
  report[k] = await probe();
  await page.screenshot({ path: `${OUT}/${SET}-${k}.png` });
  console.log(k, JSON.stringify(report[k]));
}
if (process.argv.includes('--stop')) {
  await page.evaluate(() => {
    const g = __game, S = g.streetProps.stops, P = g.player.position, V = P.constructor;
    const s = S.slice().sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0];
    // (the shelter's front, +z local, faces the road: stand 1.2 m out, look the way it faces)
    const nx = Math.sin(s.yaw), nz = Math.cos(s.yaw), y = Math.atan2(-nx, -nz);
    g.player.teleport(new V(s.x + nx * 1.2 + Math.cos(s.yaw) * 1.4, 0, s.z + nz * 1.2 - Math.sin(s.yaw) * 1.4), y); g.cameraRig.yaw = y; g.cameraRig.pitch = -0.18;
  });
  await page.waitForTimeout(3500);
  report.stop = await probe();
  await page.screenshot({ path: `${OUT}/${SET}-stop.png` });
  console.log('stop', JSON.stringify(report.stop));
}
if (errs.length) report.pageErrors = errs.slice(0, 3);
fs.writeFileSync(`${OUT}/${SET}.json`, JSON.stringify(report, null, 1));
await h.browser.close();
