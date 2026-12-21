// Drives out of the core across its edge on expressways and an arterial and back, and asserts the car stays on the
// road: its wheels on the ground (height within a metre of it) all the way, and its speed kept up, past the core's
// last metre of road onto the outer world's (world/island.js).
//   node tests/scratch/island.mjs [--url http://127.0.0.1:5201/] [--only ECP,AYE] [--shots /tmp/vc-island/drive]
// Routes are chained from the data: the core's way that crosses the edge (public/data/city.json), then the outer
// world's road pieces (public/data/island tiles) that carry on from its end, node to node.
import fs from 'fs';
import zlib from 'zlib';
import { chromium } from '../lib/browser.mjs';
import { ISLAND_FORMAT, ISLAND_TILE, PIECE } from '../../src/world/islandFormat.js';
const arg = (k, d) => process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const URL0 = arg('--url', 'http://127.0.0.1:5201/'), only = arg('--only', '').split(',').filter(Boolean), SHOTS = arg('--shots', '');
const city = JSON.parse(fs.readFileSync('public/data/city.json', 'utf8')), M = city.meta;
const tileCache = new Map();
function pieces(i, j) {
  const k = `${i},${j}`; if (tileCache.has(k)) return tileCache.get(k);
  const f = `public/data/island/t${i}_${j}.bin`, out = [];
  if (fs.existsSync(f)) {
    const raw = zlib.gunzipSync(fs.readFileSync(f)), b = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), H = new Uint32Array(b, 0, ISLAND_FORMAT.headWords), dv = new DataView(b);
    let o = ISLAND_FORMAT.headWords * 4 + H[2] * 20 + H[3] * 4;
    const pRec = o; o += H[4] * PIECE.bytes;
    const pV = new Int16Array(b, o, H[5] * 2);
    for (let p = 0, vo = 0; p < H[4]; p++) {
      const n = dv.getUint16(pRec + p * PIECE.bytes, true), c = dv.getUint8(pRec + p * PIECE.bytes + 2), pts = [];
      for (let v = 0; v < n; v++) pts.push([i * ISLAND_TILE + pV[(vo + v) * 2] / 10, j * ISLAND_TILE + pV[(vo + v) * 2 + 1] / 10]);
      vo += n; out.push({ c, pts });
    }
  }
  tileCache.set(k, out); return out;
}
/** the core way named `name` (class <= cls) that leaves the core, then outer pieces on from its end for `len` metres */
function route(name, cls, len = 900, pick = 0) {
  const out = (x, z) => x > M.xmax || x < M.xmin || z > M.zmax || z < M.zmin;
  const ways = city.roads.filter(r => r.c <= cls && (r.n || '') === name && r.p.length >= 4 && out(r.p[r.p.length - 2], r.p[r.p.length - 1]) && !out(r.p[0], r.p[1]));
  const w = ways[pick]; if (!w) return null;
  const pts = []; for (let i = 0; i < w.p.length; i += 2) pts.push([w.p[i], w.p[i + 1]]);
  // back along the core's ways of that name to have a run-up before the edge
  for (let back = 0, guard = 0; back < 300 && guard < 20; guard++) {
    const s0 = pts[0], prev = city.roads.find(r => r.c <= cls && (r.n || '') === name && Math.hypot(r.p[r.p.length - 2] - s0[0], r.p[r.p.length - 1] - s0[1]) < 1 && !(r.p[0] === s0[0] && r.p[1] === s0[1]));
    if (!prev) break;
    for (let i = prev.p.length - 4; i >= 0; i -= 2) { back += Math.hypot(prev.p[i] - pts[0][0], prev.p[i + 1] - pts[0][1]); pts.unshift([prev.p[i], prev.p[i + 1]]); }
  }
  let end = pts[pts.length - 1], run = 0;
  for (let guard = 0; guard < 60 && run < len; guard++) {
    let best = null, bd = 1.5; // (the core's cache and the island's fetch are weeks apart: a node may have moved a little)
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const p of pieces(Math.floor(end[0] / ISLAND_TILE) + di, Math.floor(end[1] / ISLAND_TILE) + dj)) {
      const d = Math.hypot(p.pts[0][0] - end[0], p.pts[0][1] - end[1]);
      if (d < bd && p.c <= Math.max(cls, 2)) { bd = d; best = p; }
    }
    if (!best) break;
    for (const q of best.pts.slice(1)) { run += Math.hypot(q[0] - end[0], q[1] - end[1]); pts.push(q); end = q; }
  }
  return { name, pts, outer: run };
}
// (not the CTE: past the core's north edge it goes into the Kampong Java tunnel, and tunnels are left out, the core's too)
const ROUTES = [route('East Coast Parkway', 0, 2000), route('Ayer Rajah Expressway', 0), route('Serangoon Road', 2), route('Bukit Timah Road', 2)].filter(r => r && (!only.length || only.some(o => r.name.includes(o) || r.name.split(' ').map(w => w[0]).join('') === o)));
for (const r of ROUTES) console.log(`${r.name}: ${r.pts.length} points, ${r.outer.toFixed(0)} m of outer road chained`);

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto(URL0 + '?skipTitle&newgame&freeroam=1&fixedres&t=12', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 180000 });
let fails = 0;
for (const r of ROUTES) {
  // start 250 m before the core's edge
  const P = r.pts, S = [0]; for (let i = 1; i < P.length; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const edgeK = P.findIndex(([x, z]) => x > M.xmax || x < M.xmin || z > M.zmax || z < M.zmin), sEdge = S[edgeK];
  let k0 = 0; while (k0 + 1 < P.length && S[k0 + 1] < sEdge - 250) k0++;
  const res = await page.evaluate(async ({ P, k0, sEdge, S, M }) => {
    const g = __game, V = g.camera.position.constructor;
    const [x0, z0] = P[k0], [x1, z1] = P[k0 + 1], yaw = Math.atan2(-(x1 - x0), -(z1 - z0));
    await g.island.settle(x0, z0);
    // empty roads: the core's traffic at the junctions of the run-up wedged the car before the edge (what is checked is
    // the road and the ground across the edge, not driving in traffic)
    g.traffic.target = 0; for (const c of [...g.traffic.cars]) g.traffic.despawn(c);
    g.player.teleport(new V(x0, 0, z0), yaw);
    const v = g.debugCar('infernus');
    // drive it ourselves: pure pursuit along the route at up to ~80 km/h
    g.player.autopilot = { disengage() { } };
    const log = [], long = [], most = {}; let k = k0, done = false, last = 0, frames = 0, work = [];
    // the island's main-thread work, timed (a long frame lists what ran in it)
    const I = g.island;
    for (const name of ['_show', '_solidify', '_plan']) { const f = I[name]; I[name] = function (...a) { const t = performance.now(); const r = f.apply(this, a); const ms = performance.now() - t; most[name] = Math.max(most[name] || 0, Math.round(ms)); work.push(`${name.slice(1)} ${Math.round(ms)}`); return r; }; }
    const t0 = performance.now();
    await new Promise(resolve => {
      const step = now => {
        // frame times while driving (the first second is the teleport and the car's spawn)
        if (last && now - t0 > 1000) { frames++; if (now - last > 50) long.push([Math.round(now - last), +(now - t0).toFixed(0), work.join(',')]); }
        last = now; work = [];
        const p = v.position, sp = v.speed ?? 0;
        while (k + 1 < P.length && Math.hypot(P[k + 1][0] - p.x, P[k + 1][1] - p.z) < 22) k++;
        const tgt = P[Math.min(P.length - 1, k + 1)], f = new V(0, 0, -1).applyQuaternion(v.quaternion);
        const want = Math.atan2(tgt[0] - p.x, tgt[1] - p.z), have = Math.atan2(f.x, f.z);
        // (positive steer turns towards +atan2, as entities/aiDriver.js)
        let d = want - have; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        v.setDriverControls({ throttle: Math.abs(sp) < 26 ? 0.9 : 0, brake: 0, steer: Math.max(-1, Math.min(1, d * 2)), handbrake: false }, 1 / 60);
        log.push([+(performance.now() - t0).toFixed(0), +p.x.toFixed(1), +p.y.toFixed(2), +p.z.toFixed(1), +sp.toFixed(1), k]);
        if (k >= P.length - 2 || performance.now() - t0 > 90000) { done = true; resolve(); return; }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    g.player.autopilot = null;
    for (const name of ['_show', '_solidify', '_plan']) delete I[name];
    return { log, done, long, frames, most };
  }, { P, k0, sEdge, S, M });
  // the car's y must stay near the road and its speed up once moving, on both sides of the edge
  const L = res.log, outside = L.filter(([, x, , z]) => x > M.xmax || x < M.xmin || z > M.zmax || z < M.zmin);
  const minY = Math.min(...L.map(l => l[2])), maxY = Math.max(...L.map(l => l[2]));
  const reached = Math.max(...L.map(l => l[5])), farOut = outside.length ? Math.max(...outside.map(([, x, , z]) => Math.max(x - M.xmax, M.xmin - x, z - M.zmax, M.zmin - z))) : 0;
  const slow = L.filter(l => l[0] > 6000 && Math.abs(l[4]) < 3).length;
  const ok = minY > -0.6 && maxY < 2.5 && farOut > 300 && slow < 30;
  if (!ok) fails++;
  const driven = L.reduce((s, l, i) => i ? s + Math.hypot(l[1] - L[i - 1][1], l[3] - L[i - 1][3]) : 0, 0);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${r.name}: ${L.length} samples, y ${minY.toFixed(2)}..${maxY.toFixed(2)}, ${farOut.toFixed(0)} m past the core's edge, route point ${reached}/${P.length - 1}, slow samples ${slow}`);
  console.log(`  frames: ${driven.toFixed(0)} m driven, ${res.frames} frames, ${res.long.length} over 50 ms (${res.long.filter(l => l[2]).length} with island work in them)${res.long.length ? ' ' + JSON.stringify(res.long.slice(0, 12)) : ''}; longest island steps (ms) ${JSON.stringify(res.most)}`);
  const firstSlow = L.find(l => l[0] > 6000 && Math.abs(l[4]) < 3); if (firstSlow) console.log(`  first slow sample at ${firstSlow[0]} ms: x ${firstSlow[1]} z ${firstSlow[3]} route point ${firstSlow[5]}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}_${r.name.replace(/\W+/g, '')}.png` });
}
await browser.close();
console.log(fails ? `${fails} route(s) failed` : 'all routes PASS');
process.exit(fails ? 1 : 0);
