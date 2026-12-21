// Cars drawn into each other. A gallery staging (the junction-traffic one: player teleported beside the junction, the
// camera over it; or the Flyer's and the expressway sign's: camera on Sheares Avenue / the ECP deck, the player near
// what it looks at) repeated, and for ~8 s every pair of cars within 120 m of the camera or of what it looks at
// (traffic, and the physics cars: the player's, Ah Beng's, a chase's) checked for overlapping bodies 10 times a
// second (their footprints as boxes, separating axes). Each overlap is told once, when it starts, with where both cars were (same lane, the same road's
// next lane, another road's lane, a junction) and how old the younger one was: a car that appeared inside another
// is a spawn's fault, one that drove into it the driving's. Exit code 1 on any overlap.
//   node tests/scratch/caroverlap.mjs [--url http://127.0.0.1:4173/] [--n 3] [--spots junction,flyer,xway,dragrace] [--q high|low]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), N = +arg('n', 3), Q = arg('q', 'high');
// [camera, what it looks at, hour] (the gallery's views; junction: its junction-traffic staging)
// (dragrace: the gallery's staging, him at a red in the left lane, Ah Beng rolling up beside him, the race taken on:
// sampled through the countdown and the start, round the player, the camera his own)
const SPOTS = { junction: [[-133 + 38, 42, 54 + 38], [-133, 0, 54], 12], flyer: [[1400, 28, -70], [1572, 75, -266], 9.5], xway: [[1391, 29.5, 64], [1387, 28.5, 25], 17.5], dragrace: [null, null, 21.2] };
const dragrace = async page => {
  await page.evaluate(() => {
    const g = __game, net = g.roadnet;
    const run = l => { let m = 0, cur = l, k = 0; while (cur && k++ < 8 && m < 450) { const b = cur.next.filter(o => Math.abs(o.turn) < 0.25).sort((a, b) => Math.abs(a.lane.idx - cur.idx) - Math.abs(b.lane.idx - cur.idx))[0]; cur = b?.lane; if (cur) m += cur.s1 - cur.s0; } return m; };
    const right = l => net.lanes.find(o => o.edge === l.edge && o.to === l.to && o.idx === l.idx + 1);
    const cand = net.lanes.filter(l => l.cls <= 3 && !l.edge.y && l.idx === 0 && l.nLanes >= 2 && net.nodes[l.to].signal && l.s1 - l.s0 > 80 && right(l) && run(right(l)) >= 440);
    cand.sort((a, b) => Math.hypot(a.path.x(0) - 300, a.path.z(0) - 300) - Math.hypot(b.path.x(0) - 300, b.path.z(0) - 300));
    const l = cand[0], pos = new (g.player.position.constructor)(), dir = pos.clone(); l.path.sample(l.s1 - 6, pos, dir);
    g.debugTp(pos.x, pos.z, Math.atan2(-dir.x, -dir.z)); if (!g.player.vehicle) g.debugCar('infernus'); g.relocate(pos, Math.atan2(-dir.x, -dir.z), { exact: true });
    const n = net.nodes[l.to], local = (l.phase || 0) === 0 ? n.signal.t : (n.signal.t + 23) % 46; net.signalClock += ((22 - local) % 46 + 46) % 46;
    g.dragRace.coolT = 0; g.dragRace.chance = 1;
    const side = right(l), clear = () => { if (g.dragRace.state !== 'idle') return; for (const c of [...side.cars]) g.traffic.despawn(c); setTimeout(clear, 200); }; clear();
  });
  const ok = await page.waitForFunction(() => __game.dragRace.state === 'ask', null, { timeout: 40000, polling: 100 }).then(() => true, () => false);
  if (ok) await page.evaluate(() => { __game.dragRace.accepted = true; });
  return ok;
};
const spots = arg('spots', 'junction').split(',');
const h = await launch('chromium', { exclusive: false, device: { viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
let bad = 0, loaded = null;
const tally = {};
for (const name of spots) {
  const [cam, look, t] = SPOTS[name];
  if (loaded !== t) {
    await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}&q=${Q}&fixedres`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
    loaded = t;
  }
  for (let k = 0; k < N; k++) {
    // (away and back: the traffic round the player is let go and laid out afresh, as at the gallery's teleport)
    await page.evaluate(([look, k]) => {
      const g = __game, V = g.player.position.constructor, P = g.player.position; g.timeScale = 0; g.cameraRig.override = null;
      const away = new V((look?.[0] ?? P.x) + 900 * (k % 2 ? 1 : -1), 0, (look?.[2] ?? P.z) + 700); g.player.teleport(g.safe.find(away) || away, 0);
    }, [look, k]);
    await page.waitForTimeout(2500);
    if (!cam && !(await dragrace(page))) { console.log(`${name} round ${k}: no race (Ah Beng didn't show)`); continue; }
    const r = await page.evaluate(([cam, look, junction]) => new Promise(done => {
      const g = __game, V = g.player.position.constructor;
      if (cam) {
        const at = junction ? new V(look[0] + 9.5, 0, look[2] + 9.5) : new V(look[0] + (cam[0] - look[0]) * 0.25, 0, look[2] + (cam[2] - look[2]) * 0.25);
        g.player.teleport(g.safe.find(at) || at, 0);
        g.cameraRig.override = { position: new V(...cam), lookAt: new V(...look), snap: true, fov: 62 };
      }
      cam ??= [g.player.position.x, 0, g.player.position.z]; look ??= cam;
      const box = (p, yaw, len, wid) => { const fx = -Math.sin(yaw), fz = -Math.cos(yaw); return { c: [p.x, p.z], y: p.y, ax: [[fx, fz], [-fz, fx]], e: [len / 2 - 0.1, wid / 2 - 0.1] }; };
      const sep = (A, B) => { for (const [ux, uz] of [...A.ax, ...B.ax]) { const pr = P => P.e[0] * Math.abs(P.ax[0][0] * ux + P.ax[0][1] * uz) + P.e[1] * Math.abs(P.ax[1][0] * ux + P.ax[1][1] * uz); if (Math.abs((B.c[0] - A.c[0]) * ux + (B.c[1] - A.c[1]) * uz) > pr(A) + pr(B)) return true; } return false; };
      const born = new Map(), open = new Set(), out = [], t0 = performance.now(), A = new V(...look), C = new V(...cam).setY(look[1]);
      const near = p => p.distanceTo(A) < 120 || p.distanceTo(C) < 120; // (what the camera sees: round it and round what it looks at)
      const where = c => !c.tc ? `physics ${c.v.driver || 'none'}` : c.tc.state === 'parked' ? 'parked' : c.tc.mode === 'conn' ? `junction ${c.tc.connNodeId}` : `lane ${c.tc.lane.id} (road ${c.tc.lane.edge?.id ?? '?'} #${c.tc.lane.idx}) s ${(c.tc.s - c.tc.lane.s0).toFixed(1)}`;
      const kind = (a, b) => {
        if (!a.tc || !b.tc) return 'physics car';
        const A = a.tc, B = b.tc;
        if (A.state === 'parked' || B.state === 'parked') return 'parked';
        if (A.mode === 'conn' || B.mode === 'conn') return 'junction';
        return A.lane === B.lane ? 'same lane' : A.lane.edge === B.lane.edge ? 'next lane' : 'another road';
      };
      const tick = () => {
        const now = performance.now(), list = [];
        for (const c of g.traffic.cars) if (near(c.pos)) list.push({ id: 't' + c.id, tc: c, type: c.type, b: box(c.pos, c.yaw, c.len, c.spec.width), speed: c.speed });
        for (const v of g.vehicles) if (!v.isAircraft && !v.isBoat && !v.exploded && near(v.position)) list.push({ id: 'v' + v.root.id, v, type: v.type, b: box(v.position, v.yaw(), v.spec.length, v.spec.width), speed: v.speedKmh ? v.speedKmh / 3.6 : 0 });
        for (const c of list) if (!born.has(c.id)) born.set(c.id, now);
        const live = new Set();
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const a = list[i], b = list[j];
          if (Math.abs(a.b.y - b.b.y) > 2.5 || sep(a.b, b.b)) continue;
          const key = a.id + '|' + b.id; live.add(key);
          if (open.has(key)) continue;
          const age = Math.min(now - born.get(a.id), now - born.get(b.id)) / 1000, first = now - t0 < 150;
          const turn = Math.round(Math.acos(Math.max(-1, Math.min(1, a.b.ax[0][0] * b.b.ax[0][0] + a.b.ax[0][1] * b.b.ax[0][1]))) * 180 / Math.PI);
          out.push({ kind: kind(a, b), how: first ? 'there at the start' : age < 0.25 ? 'appeared inside' : 'drove into', txt: `${a.type} (${where(a)}, ${a.speed.toFixed(1)} m/s) x ${b.type} (${where(b)}, ${b.speed.toFixed(1)} m/s) at ${Math.round(a.b.c[0])},${Math.round(a.b.c[1])}, ${turn}° apart, younger ${age.toFixed(1)} s old, ${((now - t0) / 1000).toFixed(1)} s in` });
        }
        for (const k of [...open]) if (!live.has(k)) open.delete(k);
        for (const k of live) open.add(k);
        if (now - t0 < 8000) setTimeout(tick, 100); else done({ n: list.length, out });
      };
      tick();
    }), [cam, look, name === 'junction']);
    bad += r.out.length;
    for (const o of r.out) tally[`${o.kind}, ${o.how}`] = (tally[`${o.kind}, ${o.how}`] || 0) + 1;
    console.log(`${name} round ${k}: ${r.n} cars, ${r.out.length ? 'FAIL\n  ' + r.out.map(o => `[${o.kind}, ${o.how}] ${o.txt}`).join('\n  ') : 'ok'}`);
  }
}
console.log(`${bad} overlap(s) begun${bad ? ': ' + Object.entries(tally).map(([k, n]) => `${n} ${k}`).join('; ') : ''}${errs.length ? ` · page errors: ${errs.slice(0, 3).join(' | ')}` : ''}`);
await h.browser.close();
process.exitCode = bad || errs.length ? 1 : 0;
