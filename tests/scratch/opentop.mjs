// Who drives an open top: the Stinger (the one convertible) in each of the ways it is seen, on the phone (Low) and
// desktop (High) profiles, at night: a traffic one, made on a lane beside the player and looked down into from 7 m off
// its side; the player's own; Ah Beng's at the drag race's start lights (the gallery's dragrace staging). Screenshots
// of each, with the models' triangle counts (a seated driver is ~180 on Low) and whether the player is drawn in his
// own. Exit code 1 if he isn't, or on a page error.
//   node tests/scratch/opentop.mjs [--url http://127.0.0.1:4173/] [--sets phone,desktop] [--out /tmp/vc-opentop]
import { launch, IPHONE12 } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(','), OUT = arg('out', '/tmp/vc-opentop');
fs.mkdirSync(OUT, { recursive: true });
let bad = 0;
for (const set of SETS) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? IPHONE12 : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 } });
  const { page } = h, errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21&q=${phone ? 'low' : 'high'}&fixedres`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 300000, polling: 200 });
  // 1. a traffic Stinger, stopped on the lane nearest the player (who steps 9 m off), seen from 7 m off its side, 4 m up
  const traffic = await page.evaluate(() => {
    const g = __game, P = g.player.position, V = P.constructor, net = g.roadnet;
    const n = net.nearestLane(P.x, P.z, 60, l => l.cls <= 5 && l.s1 - l.s0 > 30);
    if (!n) return { err: 'no lane' };
    const l = n.lane, s = Math.min(l.s1 - 10, Math.max(l.s0 + 10, n.s));
    for (const c of [...l.cars]) g.traffic.despawn(c);
    const c = g.traffic.spawnAt(l, s, 'stinger', 0xc8141c, 0);
    if (!c) return { err: 'no room on the lane' };
    c.keep = true; c.vmax = 0; c.speed = 0;
    const p = new V(), d = new V(); l.path.sample(s, p, d);
    g.player.teleport(new V(p.x + d.z * 9, p.y, p.z - d.x * 9), 0);
    g.cameraRig.override = { position: new V(p.x + d.z * 7 - d.x * 2, p.y + 4, p.z - d.x * 7 - d.z * 2), lookAt: new V(p.x, p.y + 0.8, p.z), snap: true, fov: 40 };
    const T = g.traffic.renderer.types?.get('stinger'), geo = T?.A?.geometry;
    return { id: c.id, tris: geo ? (geo.index ? geo.index.count : geo.attributes.position.count) / 3 : null };
  });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/${set}-traffic.png` });
  console.log(set, 'traffic stinger', JSON.stringify(traffic));
  // 2. the player in his own Stinger, on the road beside, the chase camera behind
  const mine = await page.evaluate(async () => {
    const g = __game; g.cameraRig.override = null;
    g.debugCar('stinger');
    await new Promise(r => setTimeout(r, 1500));
    return { in: g.player.vehicle?.type, drawn: g.player.root.visible };
  });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/${set}-player.png` });
  console.log(set, 'player', JSON.stringify(mine));
  if (!mine.drawn || mine.in !== 'stinger') bad++;
  // 3. Ah Beng at the start lights (as the gallery's dragrace view stages it)
  await page.evaluate(() => {
    const g = __game, net = g.roadnet; g.cameraRig.override = null;
    const run = l => { let m = 0, cur = l, k = 0; while (cur && k++ < 8 && m < 450) { const b = cur.next.filter(o => Math.abs(o.turn) < 0.25).sort((a, b) => Math.abs(a.lane.idx - cur.idx) - Math.abs(b.lane.idx - cur.idx))[0]; cur = b?.lane; if (cur) m += cur.s1 - cur.s0; } return m; };
    const right = l => net.lanes.find(o => o.edge === l.edge && o.to === l.to && o.idx === l.idx + 1);
    const cand = net.lanes.filter(l => l.cls <= 3 && !l.edge.y && l.idx === 0 && l.nLanes >= 2 && net.nodes[l.to].signal && l.s1 - l.s0 > 80 && right(l) && run(right(l)) >= 440);
    cand.sort((a, b) => Math.hypot(a.path.x(0) - 300, a.path.z(0) - 300) - Math.hypot(b.path.x(0) - 300, b.path.z(0) - 300));
    const l = cand[0], pos = new (g.player.position.constructor)(), dir = pos.clone(); l.path.sample(l.s1 - 6, pos, dir);
    // (into the Infernus where he is and the two of them over: his Stinger stays behind)
    g.debugCar('infernus'); g.debugTp(pos.x, pos.z, Math.atan2(-dir.x, -dir.z)); g.relocate(pos, Math.atan2(-dir.x, -dir.z), { exact: true });
    const n = net.nodes[l.to], local = (l.phase || 0) === 0 ? n.signal.t : (n.signal.t + 23) % 46; net.signalClock += ((22 - local) % 46 + 46) % 46;
    g.dragRace.coolT = 0; g.dragRace.chance = 1;
    const side = right(l), clear = () => { if (g.dragRace.state !== 'idle') return; for (const c of [...side.cars]) g.traffic.despawn(c); setTimeout(clear, 200); }; clear();
  });
  let beng = { err: 'no challenge' };
  try {
    await page.waitForFunction(() => __game.dragRace.state === 'ask', null, { timeout: 40000, polling: 100 });
    await page.waitForTimeout(700);
    if (phone) await page.locator('.b-flash').tap(); else await page.keyboard.press('KeyL');
    await page.waitForFunction(() => __game.dragRace.lit >= 2, null, { timeout: 30000, polling: 50 });
    beng = await page.evaluate(() => { const b = __game.dragRace.beng, geo = b.model.root.children.find(o => o.isMesh)?.geometry; return { type: b.type, tris: geo ? (geo.index ? geo.index.count : geo.attributes.position.count) / 3 : null }; });
    await page.screenshot({ path: `${OUT}/${set}-dragrace.png` });
  } catch (e) { beng.err = e.message.split('\n')[0]; }
  console.log(set, 'Ah Beng', JSON.stringify(beng));
  if (errs.length) { bad++; console.log(set, 'page errors:', errs.slice(0, 3).join(' | ')); }
  await h.browser.close();
}
process.exitCode = bad ? 1 : 0;
