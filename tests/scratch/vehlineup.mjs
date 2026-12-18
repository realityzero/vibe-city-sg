// Every road vehicle parked on a straight lane and shot side-on and three-quarter from the front: the AI traffic's
// instanced models (low LOD) and the hero models (physics, high LOD). For wheels in their arches, tyres on the road,
// mirrors, contact shadows.
//   node tests/scratch/vehlineup.mjs --url http://127.0.0.1:4173/ --out /tmp/vc-lineup [--t 10] [--set phone|desktop]
//        [--only sedan,bus] [--kind traffic|hero|both]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/vc-lineup'), T = +arg('t', 10), SET = arg('set', 'desktop');
const KIND = arg('kind', 'both'), ONLY = arg('only', '');
const TYPES = ['sedan', 'taxi', 'luxury', 'suv', 'mpv', 'van', 'police', 'bus', 'lorry', 'bike', 'infernus', 'stinger'].filter(t => !ONLY || ONLY.split(',').includes(t));
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1200, height: 700 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${T}${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => { document.getElementById('ui').style.display = 'none'; });
await h.page.waitForTimeout(2000);
// the street along the Chinatown square the player starts on (shot from the square's side), cleared of traffic and
// people, dry
const spot = await h.page.evaluate(() => {
  const g = __game, n = g.roadnet.nearestLane(-372, 402, 60, l => l.cls <= 5);
  g.player.teleport(n.pos.clone(), 0);
  g.weather?.force?.(0);
  const tr = g.traffic.renderer; g.traffic.update = () => { tr.update(); };
  for (const id of [...tr.cars.keys()]) tr.remove(id);
  g.peds.crowd.mesh.visible = false;
  const open = Math.sign((-n.dir.z) * (-386 - n.pos.x) + n.dir.x * (418 - n.pos.z)) || 1; // which side the square is on
  return { x: n.pos.x, y: n.pos.y, z: n.pos.z, dx: n.dir.x * open, dz: n.dir.z * open, lift: 0.05 + (7 - Math.min(7, n.lane.cls)) * 0.004 };
});
async function shoot(name, at, len) {
  for (const [view, side, ahead, up] of [['side', 1, 0, 0.9], ['front', 0.6, -0.9, 1.3], ['low', 1, 0.15, 0.35]]) {
    await h.page.evaluate(([at, len, side, ahead, up, spot]) => {
      const g = __game, V = g.camera.position.constructor;
      const fx = spot.dx, fz = spot.dz, rx = -fz, rz = fx, d = len * 0.75 + 2.2;
      const pos = new V(at.x + rx * d * side + fx * d * ahead, at.y + up, at.z + rz * d * side + fz * d * ahead);
      g.cameraRig.override = { position: pos, lookAt: new V(at.x, at.y + 0.6, at.z), snap: true, fov: 40 };
    }, [at, len, side, ahead, up, spot]);
    await h.page.waitForTimeout(900);
    await h.page.screenshot({ path: `${OUT}/${SET}-${name}-${view}.png` });
  }
}
if (KIND !== 'hero') {
  for (const type of TYPES) {
    const at = await h.page.evaluate(([type, spot]) => {
      const g = __game, tr = g.traffic.renderer, V = g.camera.position.constructor, Q = g.camera.quaternion.constructor;
      g.timeScale = 0;
      for (const id of g.__lineup || []) tr.remove(id);
      const id = tr.add(type); g.__lineup = [id];
      const p = new V(spot.x, spot.y + spot.lift, spot.z), q = new Q().setFromAxisAngle(new V(0, 1, 0), Math.atan2(-spot.dx, -spot.dz)); // (on the drawn road)
      tr.setTransform(id, p, q, 0.3, 0, { head: false });
      tr.update();
      return { x: p.x, y: p.y, z: p.z, len: tr.getModelForPhysics(type).length };
    }, [type, spot]);
    await shoot(`traffic-${type}`, at, at.len);
  }
  await h.page.evaluate(() => { const tr = __game.traffic.renderer; for (const id of __game.__lineup || []) tr.remove(id); __game.__lineup = []; tr.update(); });
}
if (KIND !== 'traffic') {
  for (const type of TYPES) {
    const at = await h.page.evaluate(async ([type, spot]) => {
      const g = __game, V = g.camera.position.constructor;
      for (const v of g.__heroes || []) { const i = g.vehicles.indexOf(v); if (i >= 0) g.vehicles.splice(i, 1); v.dispose(); }
      g.__heroes = [];
      g.player.teleport(new V(spot.x, 0, spot.z), 0);
      g.timeScale = 1;
      const v = g.debugCar(type, false); (g.__heroes ||= []).push(v);
      g.player.teleport(new V(spot.x + 30 * spot.dx, 0, spot.z + 30 * spot.dz), 0);
      const t0 = g.sky.time;
      await new Promise(r => setTimeout(r, 2500)); // settle on its springs
      g.timeScale = 0; g.sky.time = t0;
      const p = v.root.position;
      return { x: p.x, y: 0, z: p.z, len: v.model.dims.length };
    }, [type, spot]);
    await shoot(`hero-${type}`, at, at.len);
  }
}
if (errs.length) console.log('page errors:', errs.slice(0, 3));
await h.browser.close();
console.log(`lineup -> ${OUT}`);
