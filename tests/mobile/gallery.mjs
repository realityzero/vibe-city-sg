// Scene gallery for judging the look of the game: fixed camera views (landmarks, streets, junctions, bridges) at three
// times of day, on the phone profile (Low preset, iPhone 12 landscape) and/or desktop High, traffic and crowds live;
// and action views (ACTIONS: a chase, a speed camera, a durian, the drag race, ...) staged in play with the HUD.
//   node tests/mobile/gallery.mjs --out /tmp/vc-gallery/run1 [--url http://127.0.0.1:4173/] [--sets phone,desktop]
//                                 [--only merlion,bridge-east] [--t 12,21 (re-shoot the views at these hours: name@12)]
//                                 [--engine webkit] [--qs rain=1 (more URL parameters for every view)]
import { launch } from './lib.mjs';
import { flatShare, FLAT_MAX } from './flat.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ENGINE = arg('engine', 'chromium'), OUT = arg('out', '/tmp/vc-gallery/run'), URL0 = arg('url', 'http://127.0.0.1:4173/'), SETS = arg('sets', 'phone,desktop').split(','), ONLY = arg('only', ''), QS = arg('qs', '');
fs.mkdirSync(OUT, { recursive: true });

// [name, time, camera position, look-at, hud?]  (hud: third-person gameplay with the HUD, camera from the game itself)
export const VIEWS = [
  ['merlion', 17.2, [652, 7, 62], [611, 7, 22]],
  ['merlion-wide', 17.2, [720, 22, 120], [600, 6, 10]],
  // the statue itself, three-quarter from the bay side: mane, face, scales and tail
  ['merlion-close', 10.5, [631, 8.5, 34], [612.5, 7.2, 22.5]],
  // (from the Merlion promenade looking east: MBS's west faces take the low sun)
  ['marina-bay-golden', 18.9, [640, 14, 70], [1290, 70, 380]],
  ['mbs-night', 21, [880, 25, 620], [1291, 90, 377]],
  ['supertrees-night', 20.5, [1555, 32, 445], [1665, 25, 555]],
  // (across the grove from the south-east: MBS looms behind it, the Flyer and the domes to the right; from inside the
  // grove's plaza (landmarks/gardens.js clearings): the lawn it stood on was a misplaced outlier's, now park trees)
  ['supertrees-grove', 21.3, [1734, 6, 628], [1600, 38, 500]],
  ['supertrees-day', 10.5, [1760, 24, 668], [1600, 30, 500]],
  // the skyline Singaporeans compare against: Raffles Place across the bay from the MBS promenade, at blue hour
  ['raffles-skyline', 19.4, [930, 14, 230], [280, 100, 420]],
  ['flyer', 9.5, [1400, 28, -70], [1572, 75, -266]],
  ['esplanade', 10, [620, 25, -190], [700, 8, -300]],
  ['esplanade-bay', 17.5, [860, 22, -150], [700, 15, -310]],
  // the Raffles Place wall across the bay by day (OUB, UOB Plaza, Republic, OUE Bayfront)
  ['raffles-skyline-day', 9.5, [1010, 24, 250], [300, 95, 360]],
  // down Pagoda Street under its lantern strings (the views stood inside Masjid Jamae, missing from the data until its
  // minaret stopped standing in for it)
  ['chinatown-street', 11, [-465, 4, 428], [-537, 5.5, 387]],
  ['chinatown-night', 21, [-465, 4, 428], [-537, 5.5, 387]],
  ['cbd-street', 13, [272, 3, 488], [310, 8, 538]],
  // a night market down a square at Marina Centre: bulbs under the canopies, warm pools on the paving
  ['pasar-night', 21, [1080, 2.2, -183], [1105, 1.5, -177]],
  ['clarke-quay-evening', 19.25, [-470, 6, -330], [-300, 10, -250]],
  ['clarke-quay-river', 20.5, [-520, 8, -300], [-460, 4, -380]],
  ['merlion-night', 20.5, [652, 7, 62], [611, 7, 22]],
  ['hdb-estate', 9, [-2230, 75, 880], [-2583, 15, 557]],
  // (hdb-estate above looks at River Valley's condos; these are Bukit Merah's HDB blocks, playground and hawker centre;
  // looking level, so the towers at the edges of a phone's ~105 degrees stand upright instead of leaning out)
  ['hdb-blocks', 9, [-1745, 30, -13], [-1885, 27, -103]],
  ['hdb-voiddeck', 11, [-1866, 1.7, -74], [-1882, 1.4, -94]],
  // the estate's playground between the blocks (the view looks past it, so the player, set a quarter of the way back
  // from where it looks, stands on the lawn beyond the mat rather than on it)
  ['playground', 11, [-1866.7, 4.2, 83.2], [-1849.5, 0.8, 61.7]],
  ['hawker-centre', 11, [-2580, 3, 814], [-2559, 2.5, 790]],
  // (from the square west of the KADA shophouse: the camera stood inside it, its back wall's condensers hanging in view)
  ['hawker-maxwell', 11, [-434, 3, 731], [-470, 2.5, 748]],
  ['aerial-city', 15, [-200, 420, 900], [200, 0, 100]],
  ['junction-traffic', 12, [-95, 42, 92], [-133, 0, 54]],
  ['sidewalk-crowd', 12, [-375, 1.7, 406], [-350, 1.5, 385]],
  // Benjamin Sheares Bridge from the Kallang Basin: the high deck on its piers across the water, the Flyer and the
  // city behind; then from the deck at its crown, down into the bay (the Flyer, the Gardens' domes, the CBD); and at
  // night, the lamps along its parapets over the basin
  ['bridge-sheares', 12, [1815, 26, -975], [1700, 22, -640]],
  ['sheares-deck', 12, [1765, 33, -776], [1640, 20, -400]],
  ['sheares-night', 20.5, [1815, 26, -975], [1700, 22, -640]],
  // an ERP gantry over the AYE towards the city (at noon: the morning sun is behind it, the 4 pm storm hides it), and an
  // expressway direction board on Sheares Avenue before the ECP
  // (from 14 m back in the outer lane: near enough that the rate on the panel reads on a phone)
  ['erp-gantry', 12, [-614, 10.6, 1579.5], [-600, 12.4, 1584]],
  ['xway-sign', 17.5, [1391, 29.5, 64], [1387, 28.5, 25]],
  ['bridge-ayer-rajah', 12, [-490, 70, 1670], [-559, 7, 1593]],
  ['play-onfoot', 11, null, null, 'foot'],
  ['play-driving', 18.4, null, null, 'drive'],
];

// ---- action views: a moment of play staged through the game's own systems (window.__game) on a fresh new game, the
// HUD on, the game's own camera (a tracking shot for the chase and the flypast). stage(page, phone) returns once the
// moment is in frame, and may return screenshot options (animations: 'disabled' settles the HUD's blinking parts on
// their lit phase).
const log = (...a) => console.log('  ', ...a);

// in a car on a long main road, Claudia's autopilot at the wheel along the straightest way on (renewed as it runs
// out) at `pace` of the road's speed, lights all green (a car held at a red is boxed in), then `stars`; caught, he isn't
// taken in (the chase goes on: tests/scratch/chase.mjs)
const pursuit = (page, stars, pace = 0.85) => page.evaluate(([stars, pace]) => {
  const g = __game, net = g.roadnet, P = g.player.position, V = P.constructor;
  const ahead = (lane, s) => { const pts = []; let acc = 0; for (let k = 0; k < 80 && acc < 4000; k++) { for (let i = 0; i < lane.path.n; i++) if (lane.path.arc(i) > s) pts.push([lane.path.x(i), lane.path.z(i)]); acc += lane.path.length - s; let nx = null; for (const x of lane.next) if (Math.abs(x.turn) < 2 && x.lane.cls >= 2 && !x.lane.edge.y && (!nx || Math.abs(x.turn) < Math.abs(nx.turn))) nx = x; if (!nx) break; for (let i = 0; i < nx.path.n; i++) pts.push([nx.path.x(i), nx.path.z(i)]); lane = nx.lane; s = lane.s0; } return pts; };
  const len = pts => { let a = 0; for (let i = 1; i < pts.length; i++) a += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return a; };
  let l = null, r = null;
  for (const c of net.lanes.filter(l => l.cls >= 2 && l.cls <= 4 && !l.edge.y && l.s1 - l.s0 > 150).sort((a, b) => Math.hypot(a.path.x(0) - P.x, a.path.z(0) - P.z) - Math.hypot(b.path.x(0) - P.x, b.path.z(0) - P.z)).slice(0, 60)) { const q = ahead(c, c.s0 + 15); if (len(q) > 2000) { l = c; r = q; break; } }
  const pos = new V(), dir = new V();
  l.path.sample(l.s0 + 15, pos, dir);
  g.relocate(pos, Math.atan2(-dir.x, -dir.z), { exact: true }); const v = g.debugCar('sedan');
  net.allGreen = true; g.playerArrested = async () => { };
  const end = r[r.length - 1];
  g.setWaypoint(end[0], end[1]); g.autopilot.engage(); g.autopilot.state.drv.setRoute(r);
  setInterval(() => { const s = g.autopilot.state; if (!s) return; s.drv.follow = true; s.drv.speedMul = pace; if (s.drv.total - s.drv.progress < 120) { const f = new V(0, 0, -1).applyQuaternion(v.quaternion), n = g.wanted.laneAt(v.position.x, v.position.z, f.x, f.z, 15); if (n) s.drv.setRoute(ahead(n.lane, n.s)); } }, 400);
  g.wanted.add(stars);
}, [stars, pace]);
const units = page => page.evaluate(() => __game.wanted.units.map(u => `${u.kind}:${u.mode}:${Math.round(u.dist)}m`).join(' ') || 'none');
const until = (page, what, fn, timeout) => page.waitForFunction(fn, null, { timeout, polling: 250 }).then(() => true, async () => { log(`(${what}: not within ${timeout / 1000} s)`); return false; });

// a clip card up (the street's phones are a dice roll: try the moment again a few times)
const clipCard = async (page, again, tries = 4) => {
  for (let k = 0; k < tries; k++) {
    if (await page.waitForSelector('.vc-clip.on', { timeout: 7000 }).then(() => true, () => false)) return page.waitForTimeout(900);
    log('(no clip card: again)'); await again();
  }
};

// at the stall with the longest queue round Maxwell Food Centre, stood at its counter in front of the first in line,
// the camera round to his side; true once the queue cut is posted
const cutQueue = async page => {
  await page.evaluate(() => { const g = __game; g.relocate(new (g.player.position.constructor)(-452, 0, 740), Math.PI / 2); });
  await page.waitForTimeout(3500);
  log(await page.evaluate(() => {
    const g = __game, St = g.scenes.seating, S = St.S, V = g.player.position.constructor;
    let best = null;
    for (const [id] of St.active) {
      if (id >= 0 || id < -St.nS) continue;
      const o = (-1 - id) * 5, c = Math.cos(S[o + 2]), s = Math.sin(S[o + 2]), hx = S[o] + 0.4 * c + 0.3 * s, hz = S[o + 1] - 0.4 * s + 0.3 * c, q = St.queueAt(hx, hz);
      if (q && (!best || q.length > best.n)) best = { x: hx, z: hz, yaw: Math.atan2(s, c), n: q.length };
    }
    if (!best) return 'no queue to cut';
    g.player.teleport(new V(best.x, 0.12, best.z), best.yaw); g.cameraRig.yaw = best.yaw - 1.9; g.cameraRig.pitch = -0.2;
    return `a queue of ${best.n}`;
  }));
  return until(page, 'the queue cut posted', () => __game.stomp.posts > 0, 6000);
};

export const ACTIONS = [
  // three stars on a main road: a Traffic Police bike and a patrol car on his tail, sirens going (a tracking shot from
  // ahead of him)
  { name: 'chase', t: 15, stage: async page => {
    await pursuit(page, 3, 0.6);
    // (his road ahead kept clear out of shot, 20-200 m on: slowed down in traffic, they box him in instead of chasing)
    await page.evaluate(() => {
      const g = __game, T = g.traffic;
      setInterval(() => {
        const v = g.player.vehicle, y = v.yaw(), fx = -Math.sin(y), fz = -Math.cos(y);
        for (const c of [...T.cars]) { const dx = c.pos.x - v.position.x, dz = c.pos.z - v.position.z, a = dx * fx + dz * fz; if (a > 20 && a < 200 && Math.abs(dz * fx - dx * fz) < 9) T.despawn(c); }
      }, 300);
    });
    await until(page, 'a bike and a patrol car called out', () => { const u = __game.wanted.units; return u.some(u => u.kind === 'bike') && u.some(u => u.kind === 'car'); }, 40000);
    log('units', await units(page));
    // the catching up skipped: the first bike 8 m behind him off his quarter, a patrol car 15 m back, at his speed
    // (from there on it is their own chase; Claudia's autopilot toast gone first)
    await until(page, 'the toasts gone', () => !document.querySelector('.vc-toast'), 8000);
    await page.evaluate(() => {
      const g = __game, v = g.player.vehicle, P = v.position, y = v.yaw(), fx = -Math.sin(y), fz = -Math.cos(y), lv = v.body.linvel();
      const put = (u, back, side) => {
        const b = u.v.body, x = P.x - fx * back - fz * side, z = P.z - fz * back + fx * side;
        b.setTranslation({ x, y: P.y + 0.3, z }, true); b.setRotation({ x: 0, y: Math.sin(y / 2), z: 0, w: Math.cos(y / 2) }, true);
        b.setLinvel(lv, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true); u.v.pose?.snap(); u.seenT = 0;
      };
      put(g.wanted.units.find(u => u.kind === 'bike'), 8, 1.4); put(g.wanted.units.find(u => u.kind === 'car'), 15, 0);
      // (the camera on the bike's side, out over the road rather than the pavement's posts)
      g.cameraRig.override = { fov: 50, track(cam) { const y = v.yaw(), fx = -Math.sin(y), fz = -Math.cos(y); cam.position.set(P.x + fx * 9 - fz * 3.5, P.y + 1.9, P.z + fz * 9 + fx * 3.5); cam.lookAt(P.x - fx * 9, P.y + 0.7, P.z - fz * 9); } };
    });
    await page.waitForTimeout(800);
    log('units', await units(page));
  } },
  // a roadblock across his road ahead: patrol cars nose to nose, officers at the kerb, traffic queueing
  { name: 'chase-roadblock', t: 15, stage: async page => {
    await pursuit(page, 3);
    await until(page, 'a roadblock', () => __game.wanted.roadblocks.length > 0, 40000);
    log(await page.evaluate(() => {
      const g = __game, W = g.wanted, v = g.player.vehicle, V = v.position.constructor;
      if (!W.roadblocks.length) { // (boxed in, the car never reached the speed one is set up at: ask with it on its lane at speed)
        const f = new V(0, 0, -1).applyQuaternion(v.quaternion), at = W.laneAt(v.position.x, v.position.z, f.x, f.z, 25);
        at.lane.path.sample(at.s, new V(), f); f.y = 0; W._vel.copy(f.normalize()).multiplyScalar(15);
        if (!W.roadblock(v)) return 'no road ahead fits a roadblock';
      }
      // 24 m short of it on its own road, rolling up to it
      const rb = W.roadblocks[0], at = W.laneAt(rb.x - rb.fx * 24, rb.z - rb.fz * 24, rb.fx, rb.fz, 20), p = new V(), d = new V();
      g.autopilot.disengage(); at.lane.path.sample(at.s, p, d);
      const yaw = Math.atan2(-d.x, -d.z); g.player.teleport(p, yaw); g.cameraRig.yaw = yaw;
      v.body.setLinvel({ x: d.x * 4, y: 0, z: d.z * 4 }, true);
      return `roadblock of ${rb.cars.length} cars, ${rb.cops.length} officers`;
    }));
    await page.waitForTimeout(1500);
  } },
  // lost them, on foot down a side street: the search area flashing on the radar round where they last saw him
  { name: 'chase-search', t: 15, stage: async page => {
    await pursuit(page, 2);
    await until(page, 'a unit on his tail', () => __game.wanted.units.some(u => u.dist < 60), 45000);
    log(await page.evaluate(() => {
      const g = __game, P = g.player.position;
      // out of the car and away (the units called off: new ones come looking), out of their sight
      g.autopilot.disengage(); g.wanted.clear(); g.player.exitVehicle(true); g.wanted.add(2);
      const clear = p => !g.vehicles.some(v => v.position.distanceTo(p) < 9) && !g.traffic.cars.some(c => c.pos.distanceTo(p) < 9);
      // (on a street's pavement, not a park path, looking along it)
      for (let k = 0; k < 40; k++) { const a = k * 0.7, sw = g.roadnet.nearestSidewalk(P.x + Math.cos(a) * 60, P.z + Math.sin(a) * 60, 40); if (sw && !sw.sw.foot && clear(sw.pos)) { const y = Math.atan2(-sw.dir.x, -sw.dir.z); g.relocate(sw.pos, y); g.cameraRig.yaw = y; break; } }
      g.wanted.unseenT = 4;
      return `stars ${g.wanted.stars}`;
    }));
    await until(page, 'the search area', () => __game.wanted.area.on, 30000);
    await page.waitForTimeout(2500);
    return { animations: 'disabled' };
  } },
  // a speed camera clocks him at 81 km/h, broke: the flash, the ticket stamped on screen, into debt, 4 demerit points
  { name: 'finecity', t: 10, stage: async page => {
    await page.evaluate(() => {
      const g = __game, P = g.player.position; g.money = 100; g.debugCar('sedan');
      const v = g.player.vehicle, cam = g.wanted.cameras.slice().sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0];
      const n = g.roadnet.nearestLane(cam.x, cam.z, 40, l => l.cls <= 5), yaw = Math.atan2(-n.dir.x, -n.dir.z);
      n.lane.path.sample(Math.max(0, n.s - 35), n.pos);
      for (const c of [...g.traffic.cars]) if (c.pos.distanceTo(n.pos) < 80) g.traffic.despawn(c);
      g.player.teleport(n.pos.clone(), yaw); g.cameraRig.yaw = yaw; v.body.setLinvel({ x: -Math.sin(yaw) * 22.5, y: 0, z: -Math.cos(yaw) * 22.5 }, true);
      const st = g.input.stick; st.active = true; st.x = 0; st.y = 1;
    });
    await page.waitForSelector('.vc-ticket.go', { timeout: 15000 });
    // (just after the shutter: the flash still on the screen as the ticket slaps down)
    await page.waitForTimeout(190);
    await page.evaluate(() => { for (const a of document.getAnimations()) a.pause(); const st = __game.input.stick; st.active = false; st.y = 0; });
  } },
  // a durian thrown at someone: they go down in a green stink cloud, the street scatters, a phone's #durianattack clip
  { name: 'durian', t: 10, stage: async (page, phone) => {
    await page.evaluate(() => {
      const g = __game, V = g.player.position.constructor, F = g.streetFurniture.F, P = g.player.position, D = g.durians;
      const order = []; for (let i = 0; i < F.length / 6; i++) order.push([Math.hypot(F[i * 6 + 1] - P.x, F[i * 6 + 3] - P.z), i]);
      order.sort((a, b) => a[0] - b[0]);
      for (const [, i] of order.slice(0, 400)) { g.player.teleport(new V(F[i * 6 + 1] + 2.5, F[i * 6 + 2], F[i * 6 + 3] + 2.5), 0); D.lookT = 0; D.update(0); if (D.show.some(s => s.i >= 0)) break; }
      const s = D.show.find(s => s.i >= 0); g.player.teleport(new V(s.p.x + 0.8, s.p.y - 0.75, s.p.z + 0.4), 0); // (walk up to the display: take one)
    });
    await page.waitForFunction(() => __game.durians.carried > 0, null, { timeout: 8000, polling: 100 });
    await page.evaluate(() => { const g = __game, E = window.__ev = { hits: [], views: [] }; g.events.on('durianHit', e => E.hits.push(e.kind)); g.events.on('views', e => E.views.push(`${e.tag} ${e.views}`)); });
    const thrown = async () => {
      // someone standing 7 m in front (away from the job markers), then G (THROW on a phone)
      await page.evaluate(() => {
        const g = __game, V = g.player.position.constructor, P = g.player.position, acts = g.activities.list; g.durians.carried = 3;
        const p = g.peds.peds.filter(p => p.state !== 'knocked' && !p.pose && !p.script && acts.every(a => Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) > 25)).sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P))[0];
        g.peds.detach(p); p.state = 'idle'; p.t = 30;
        const yaw = Math.random() * Math.PI * 2; g.player.teleport(new V(p.pos.x + Math.sin(yaw) * 7, p.pos.y, p.pos.z + Math.cos(yaw) * 7), yaw); g.cameraRig.yaw = yaw;
      });
      await page.waitForTimeout(900);
      if (phone) await page.locator('.vc-touch .b-durian').tap(); else await page.keyboard.press('KeyG');
      await page.waitForTimeout(1200);
      log(await page.evaluate(() => `hits ${__ev.hits.join(',') || 'none'} · clips ${__ev.views.join(', ') || 'none'}`));
    };
    await thrown();
    await clipCard(page, thrown);
    // (the camera swung round and up a little: whoever went down is on the ground past his shoulder)
    await page.evaluate(() => { const R = __game.cameraRig; R.yaw = __game.player.facing + 0.45; R.pitch = -0.42; });
    await page.waitForTimeout(500);
  } },
  // Kena Stomp: he cuts the lunch queue at a Maxwell Food Centre stall; the back of the queue films him, the post comes
  // up under Stomp's banner, two phones on the Kaypoh meter (the camera round to his side, the queue in view)
  { name: 'kenastomp', t: 12.5, stage: async page => {
    if (!await cutQueue(page)) return;
    await until(page, 'the Stomp card', () => document.querySelector('.vc-clip.on.stomp'), 9000);
    await page.waitForTimeout(1500);
  } },
  // ... and a thrown durian left lying makes it three: an NEA officer jogs up and writes the summons
  { name: 'kenastomp-summons', t: 12.5, stage: async page => {
    if (!await cutQueue(page)) return;
    await page.waitForTimeout(7000);
    await page.evaluate(() => __game.events.emit('litter', { pos: __game.player.position }));
    await until(page, 'an officer', () => __game.stomp.officer?.state === 'come', 12000);
    await until(page, 'the officer at him', () => __game.stomp.officer?.state === 'write', 25000);
    // (he turns to the officer; the camera over the officer's shoulder, on whichever side has room for it: the one a
    // stall pulls it in least)
    await page.evaluate(async () => {
      const g = __game, o = g.stomp.officer?.p, P = g.player.position, R = g.cameraRig;
      if (!o) return;
      const base = Math.atan2(-(o.pos.x - P.x), -(o.pos.z - P.z));
      g.player.facing = base;
      let best = base + Math.PI + 0.5, room = -1;
      for (const k of [Math.PI + 0.55, Math.PI - 0.55, 1.2, -1.2]) {
        R.yaw = base + k; R.curDist = R.dist * 2; await new Promise(r => setTimeout(r, 150));
        if (R.curDist > room + 0.2) { room = R.curDist; best = R.yaw; }
      }
      R.yaw = best;
    });
    await page.waitForSelector('.vc-ticket.go', { timeout: 8000 }).catch(() => log('(no summons)'));
    await page.waitForTimeout(700);
    return { animations: 'disabled' };
  } },
  // Ah Beng pulls up beside him at a red at night, underglow on: the challenge taken, the start lights coming down
  { name: 'dragrace', t: 21.2, stage: async (page, phone) => {
    await page.evaluate(() => {
      const g = __game, net = g.roadnet;
      const run = l => { let m = 0, cur = l, k = 0; while (cur && k++ < 8 && m < 450) { const b = cur.next.filter(o => Math.abs(o.turn) < 0.25).sort((a, b) => Math.abs(a.lane.idx - cur.idx) - Math.abs(b.lane.idx - cur.idx))[0]; cur = b?.lane; if (cur) m += cur.s1 - cur.s0; } return m; };
      const right = l => net.lanes.find(o => o.edge === l.edge && o.to === l.to && o.idx === l.idx + 1);
      const cand = net.lanes.filter(l => l.cls <= 3 && !l.edge.y && l.idx === 0 && l.nLanes >= 2 && net.nodes[l.to].signal && l.s1 - l.s0 > 80 && right(l) && run(right(l)) >= 440);
      cand.sort((a, b) => Math.hypot(a.path.x(0) - 300, a.path.z(0) - 300) - Math.hypot(b.path.x(0) - 300, b.path.z(0) - 300));
      const l = cand[0], pos = new (g.player.position.constructor)(), dir = pos.clone(); l.path.sample(l.s1 - 6, pos, dir);
      g.debugTp(pos.x, pos.z, Math.atan2(-dir.x, -dir.z)); g.debugCar('infernus'); g.relocate(pos, Math.atan2(-dir.x, -dir.z), { exact: true });
      // this junction's red has 24 s left, and he is in the mood
      const n = net.nodes[l.to], local = (l.phase || 0) === 0 ? n.signal.t : (n.signal.t + 23) % 46; net.signalClock += ((22 - local) % 46 + 46) % 46;
      g.dragRace.coolT = 0; g.dragRace.chance = 1;
      const side = right(l), clear = () => { if (g.dragRace.state !== 'idle') return; for (const c of [...side.cars]) g.traffic.despawn(c); setTimeout(clear, 200); }; clear();
    });
    await page.waitForFunction(() => __game.dragRace.state === 'ask', null, { timeout: 40000, polling: 100 });
    await page.waitForTimeout(700);
    if (phone) await page.locator('.b-flash').tap(); else await page.keyboard.press('KeyL');
    await page.waitForFunction(() => __game.dragRace.lit >= 2, null, { timeout: 30000, polling: 50 });
  } },
  // a close shave at 90 km/h past a car in the next lane, people on the pavement: one of them had their phone out
  { name: 'nearmiss', t: 12.5, stage: async page => {
    const shave = async () => {
      // a car driving a lane with another of its road beside it and people near: the player's car 9 m behind it in that
      // lane at 90 km/h, through the gap as it draws level (at Raffles Place: lunchtime crowds, traffic both ways)
      await page.evaluate(() => { const g = __game; g.player.teleport(new (g.player.position.constructor)(290, 0, 510), 0); });
      await page.waitForTimeout(1500);
      log(await page.evaluate(() => {
        const g = __game, P = g.player.position, V = P.constructor, net = g.roadnet;
        const v = g.player.vehicle, beside = c => net.lanes.find(o => o.edge === c.lane.edge && o.to === c.lane.to && Math.abs(o.idx - c.lane.idx) === 1);
        const c = g.traffic.cars.filter(c => c.state === 'drive' && c.mode === 'lane' && c.type !== 'police' && c.lane.cls <= 5 && !c.lane.edge.y && c.s - c.lane.s0 > 10 && c.lane.s1 - c.s > 12 && beside(c) && g.juice.watchers(c.pos.x, c.pos.z, 25) >= 2)
          .sort((a, b) => a.pos.distanceTo(P) - b.pos.distanceTo(P))[0];
        if (!c) return 'no car with a lane beside it and people near';
        const l = beside(c), p = new V(), d = new V(); l.path.sample(Math.max(l.s0, c.s - 9), p, d);
        const yaw = Math.atan2(-d.x, -d.z); g.player.teleport(p, yaw); g.cameraRig.yaw = yaw;
        v.body.setLinvel({ x: d.x * 25, y: 0, z: d.z * 25 }, true); window.__shaved = c;
        return `past a ${c.type} at ${Math.round(c.pos.x)},${Math.round(c.pos.z)}`;
      }));
      await page.waitForTimeout(380);
      await page.evaluate(() => { const g = __game, v = g.player.vehicle; g.juice.filmT = 0; g.juice.nearMiss({ obj: window.__shaved, ped: false, min: 0.4, rel: 20, spd: v.speed }, v, performance.now() / 1000); });
    };
    await page.evaluate(() => { const g = __game; g.debugTp(290, 510, 0); g.debugCar('sedan'); });
    await page.waitForTimeout(3500);
    await shave();
    await clipCard(page, shave);
  } },
  // NDP rehearsal Saturday (the game starts on one): the Chinook flies the state flag across Marina Bay at dusk
  { name: 'ndp-flypast', t: 18.8, stage: async page => {
    await page.waitForFunction(() => __game.scenes.spice.ndp.visible, null, { timeout: 20000, polling: 200 });
    // (the six o'clock text went out as the game loaded at 18:48: by now it would be long read)
    await until(page, 'the 18:00 text gone', () => !document.querySelector('.vc-text'), 20000);
    await page.evaluate(() => {
      const g = __game, S = g.scenes.spice, V = g.player.position.constructor;
      S.showT = 27; // (over the bay, nearing the Float)
      const k = S.at(S.showT * 32), at = new V(k.p.x, 0, k.p.z); g.player.teleport(g.safe.find(at) || at, 0);
      // a tracking shot from the air ahead of it, off to the side and a little below: nose lit by the low sun, flag
      // streaming under it, the bay behind
      g.cameraRig.override = { fov: 40, track(cam) { const k = S.at(S.showT * 32); if (!k) return; const { p, yaw } = k, fx = -Math.sin(yaw), fz = -Math.cos(yaw); cam.position.set(p.x + fx * 60 - fz * 25, p.y - 8, p.z + fz * 60 + fx * 25); cam.lookAt(p.x, p.y - 7, p.z); } };
    });
    await page.waitForTimeout(5000); // (the district's name flashed up and gone)
  } },
  // the 4 pm storm: the sky opens in seconds and the street runs for the five-foot ways
  { name: 'storm', t: 16, stage: async page => {
    // (the new game's spawn, down the pavement past the five-foot way)
    await page.evaluate(() => { const g = __game; g.player.teleport(new (g.player.position.constructor)(-388.8, 0, 402), -2.14); g.cameraRig.yaw = -2.14; });
    await page.waitForTimeout(5000);
    await page.evaluate(() => __game.weather.downpour(90));
    // (the sky opens over game time: a loaded phone simulates fewer seconds than the wall clock shows)
    await until(page, 'downpour at full strength', () => __game.weather.rain > 0.9 && !__game.missions?.weatherLocked, 30000);
    await page.waitForTimeout(1500);
  } },
  // the Hungry Ghost getai at a void deck: the stage lit up, the singer, the empty front row, joss paper burning
  { name: 'getai', t: 21, stage: async page => {
    await page.evaluate(() => {
      const g = __game, V = g.player.position.constructor;
      g.player.teleport(new V(-1866, 0, -74), 0);
      // (it goes up where nobody sees it: look at the sky meanwhile)
      g.cameraRig.override = { position: new V(-1866, 2, -74), lookAt: new V(-1866, 200, -60), snap: true };
    });
    await page.waitForFunction(() => !!__game.scenes.spice.site, null, { timeout: 30000, polling: 250 });
    await page.evaluate(() => {
      const g = __game, S = g.scenes.spice.site, V = g.player.position.constructor, c = Math.cos(S.yaw), s = Math.sin(S.yaw);
      const x = S.x + 4.5 * c + 13 * s, z = S.z - 4.5 * s + 13 * c, yaw = Math.atan2(-(S.x - x), -(S.z - z));
      g.cameraRig.override = null; g.player.teleport(new V(x, 0, z), yaw); g.cameraRig.yaw = yaw;
    });
    await page.waitForTimeout(4500);
  } },
  // six o'clock in free roam: Claudia texts what's on tonight, and each event gets a star on the radar
  { name: 'whatson', t: 18, stage: async page => {
    await page.evaluate(() => { const g = __game; g.player.teleport(new (g.player.position.constructor)(-388.8, 0, 402), -2.14); g.cameraRig.yaw = -2.49; });
    await page.waitForFunction(() => [...document.querySelectorAll('.vc-text')].some(t => /What's on tonight/.test(t.textContent)), null, { timeout: 30000, polling: 250 });
    await page.waitForTimeout(1200);
  } },
];

// a capture mostly one flat colour is a broken frame (flat.mjs): said at once and again at the end
const flat = [];
function checkFlat(name, png) {
  const { share, color } = flatShare(png);
  if (share <= FLAT_MAX) return;
  flat.push(name);
  console.log(`!!! FLAT FRAME ${name}: ${Math.round(share * 100)}% of it one colour, rgb(${color})`);
}

async function shoot(set, list) {
  const phone = set === 'phone';
  const h = await launch(ENGINE, { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  const errs = []; h.page.on('pageerror', e => errs.push(e.message));
  let loadedT = null;
  for (const [name, t, pos, look, hud] of list) {
    const action = ACTIONS.find(a => a.name === name);
    if (loadedT !== t || action) {
      await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}${phone ? '&q=low' : '&q=high'}&fixedres${QS ? '&' + QS : ''}`, { waitUntil: 'load' });
      await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
      await h.page.evaluate(() => { __game.timeScale = 0; });
      await h.page.waitForTimeout(3000); loadedT = action ? null : t;
    }
    if (action) {
      console.log(set, name);
      // (the new game's own toasts gone first)
      await h.page.waitForFunction(() => __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 60000 });
      const opts = await action.stage(h.page, phone).catch(e => console.log(set, name, 'stage failed:', e.message.split('\n')[0]));
      checkFlat(`${set}-${name}`, await h.page.screenshot({ path: `${OUT}/${set}-${name}.png`, timeout: 90000, ...opts }));
      continue;
    }
    await h.page.evaluate(([pos, look, hud]) => {
      const g = __game, V = g.camera.position.constructor, ui = document.getElementById('ui');
      ui.style.display = hud ? '' : 'none';
      if (hud === 'drive') { g.cameraRig.override = null; void g.debugTp(-60, 1000, 0); void g.debugCar('infernus'); g.autopilot.engage({ x: 900, z: 250 }); }
      else if (hud === 'foot') { g.cameraRig.override = null; g.player.teleport(new V(-388.8, 0, 402), -2.14); } // (the new game's spawn: game.js SAFEHOUSE)
      else {
        // the player stands near what the camera looks at: traffic and crowds spawn around them, as they would in play
        const at = new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25);
        g.player.teleport(g.safe.find(at) || at, 0); // (on land: one dropped in the bay swam in shot)
        g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
        // traffic kept off the lens: the Flyer's view stands on Sheares Avenue's deck, where a passing van filled it
        const cam = g.cameraRig.override.position, keep = () => {
          if (g.cameraRig.override?.position !== cam) return;
          for (const c of [...g.traffic.cars]) if (c.state === 'drive' && c.pos.distanceTo(cam) < 14) g.traffic.despawn(c);
          setTimeout(keep, 100);
        };
        keep();
      }
    }, [pos, look, hud]);
    await h.page.waitForTimeout(hud === 'drive' ? 9000 : 3500);
    checkFlat(`${set}-${name}`, await h.page.screenshot({ path: `${OUT}/${set}-${name}.png` }));
  }
  if (errs.length) console.log(set, 'page errors:', errs.slice(0, 3));
  await h.browser.close();
}
const TIMES = arg('t', '') ? arg('t').split(',').map(Number) : null;
const only = v => !ONLY || ONLY.split(',').includes(v[0]);
const list = VIEWS.filter(only).flatMap(v => TIMES ? TIMES.map(t => [`${v[0]}@${t}`, t, ...v.slice(2)]) : [v])
  .concat(ACTIONS.map(a => [a.name, a.t]).filter(only)).sort((a, b) => a[1] - b[1]);
for (const set of SETS) await shoot(set, list);
console.log(`${list.length * SETS.length} shots → ${OUT}`);
if (flat.length) { console.log(`!!! ${flat.length} FLAT FRAME(S), broken captures: ${flat.join(', ')}`); process.exitCode = 1; }
