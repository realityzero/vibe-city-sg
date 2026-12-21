// The outer world's water is water to the game: city.isWater past the core's edge agrees with the tiles' ground
// classes (public/data/island, world/islandFormat.js) at points round a coast, and the player dropped in the sea off
// it swims. node tests/scratch/islandwater.mjs [--url http://127.0.0.1:5201/] [--at 7500,-1500]
import fs from 'fs';
import zlib from 'zlib';
import { chromium } from '../lib/browser.mjs';
import { ISLAND_FORMAT, ISLAND_TILE, ISLAND_RES } from '../../src/world/islandFormat.js';
const arg = (k, d) => process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d;
const URL0 = arg('--url', 'http://127.0.0.1:5201/'), [AX, AZ] = arg('--at', '7500,-1500').split(',').map(Number);

/** the tile's ground class raster (R: 0 water, 1 pond, 2 land) */
function classes(i, j) {
  const f = `public/data/island/t${i}_${j}.bin`; if (!fs.existsSync(f)) return null;
  const raw = zlib.gunzipSync(fs.readFileSync(f)), b = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), H = new Uint32Array(b, 0, ISLAND_FORMAT.headWords);
  const [, , nB, nBV, nP, nPV, nS, nSV, size] = H, al4 = n => Math.ceil(n / 4) * 4;
  const o = ISLAND_FORMAT.headWords * 4 + nB * 20 + nBV * 4 + nP * 20 + nPV * 4 + al4(nPV) + nS * 8 + nSV * 4;
  return size ? { size, cls: new Uint8Array(b, o, size * size) } : null;
}
// sample points in the tile round --at: every water texel's centre and as many land ones, deterministic
const ti = Math.floor(AX / ISLAND_TILE), tj = Math.floor(AZ / ISLAND_TILE), T = classes(ti, tj);
if (!T) { console.log(`no ground in tile ${ti},${tj}`); process.exit(1); }
const pts = [];
for (let k = 0; k < T.size * T.size; k += 97) {
  const x = ti * ISLAND_TILE + (k % T.size + 0.5) * ISLAND_RES, z = tj * ISLAND_TILE + (Math.floor(k / T.size) + 0.5) * ISLAND_RES;
  pts.push([x, z, (T.cls[k] & 3) < 2]);
}
// the sea point the player is dropped at: a water texel with water 12 m round it
let sea = null;
for (let k = 0; k < T.size * T.size && !sea; k++) {
  const i = k % T.size, j = Math.floor(k / T.size); if (i < 3 || j < 3 || i >= T.size - 3 || j >= T.size - 3) continue;
  let all = true; for (let a = -3; a <= 3 && all; a++) for (let b = -3; b <= 3; b++) if ((T.cls[(j + b) * T.size + i + a] & 3) !== 0) { all = false; break; }
  if (all) sea = [ti * ISLAND_TILE + (i + 0.5) * ISLAND_RES, tj * ISLAND_TILE + (j + 0.5) * ISLAND_RES];
}
console.log(`tile ${ti},${tj}: ${pts.filter(p => p[2]).length} water and ${pts.filter(p => !p[2]).length} land samples; sea at ${sea}`);

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto(URL0 + '?skipTitle&newgame&freeroam=1&fixedres&t=12', { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 180000 });
const res = await page.evaluate(async ({ pts, sea }) => {
  const g = __game, V = g.camera.position.constructor;
  await g.island.settle(sea[0], sea[1]);
  const wrong = pts.filter(([x, z, w]) => g.city.isWater(x, z) !== w);
  g.player.teleport(new V(sea[0], 0, sea[1]), 0);
  await new Promise(r => setTimeout(r, 4000));
  const p = g.player.position;
  return { wrong: wrong.slice(0, 5), nWrong: wrong.length, swimming: g.player.swimming, y: +p.y.toFixed(2), at: [+p.x.toFixed(1), +p.z.toFixed(1)], seaIsWater: g.city.isWater(sea[0], sea[1]) };
}, { pts, sea });
await browser.close();
const ok = res.nWrong === 0 && res.swimming && res.seaIsWater;
console.log(JSON.stringify(res));
console.log(ok ? 'PASS outer water' : 'FAIL outer water');
process.exit(ok ? 0 : 1);
