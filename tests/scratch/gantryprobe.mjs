// Where the overhead gantries stand (world/gantries.js), and the lanes running under a deck within a car's height of it
//   node tests/scratch/gantryprobe.mjs [--url http://127.0.0.1:4173/]
import { chromium } from '../lib/browser.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/');
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 800, height: 450 } })).newPage();
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&q=low&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
const out = await page.evaluate(() => {
  const g = __game, list = g.streetProps.gantries.list.map(G => `${G.kind} ${G.name} (${G.x.toFixed(0)}, ${G.y.toFixed(1)}, ${G.z.toFixed(0)}) dir ${G.dx.toFixed(2)},${G.dz.toFixed(2)} ${G.rate ? '$' + G.rate : 'board ' + G.board}`);
  // lanes passing under a raised carriageway with less than a lorry's 4.2 m (+ the 1.1 m deck) between them
  const decks = g.roadnet.edges.filter(e => e.y);
  const under = [];
  for (const l of g.roadnet.lanes) {
    const P = l.path;
    for (let i = 0; i < P.n; i += 2) {
      const x = P.x(i), y = P.y(i), z = P.z(i);
      for (const e of decks) {
        if (e === l.edge) continue;
        const p = e.p;
        for (let k = 0; k + 3 < p.length; k += 2) {
          const ax = p[k], az = p[k + 1], vx = p[k + 2] - ax, vz = p[k + 3] - az, L2 = vx * vx + vz * vz, t = L2 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2)) : 0;
          if (Math.hypot(ax + vx * t - x, az + vz * t - z) > e.hw - 0.5) continue;
          const dy = e.y[k / 2] + (e.y[k / 2 + 1] - e.y[k / 2]) * t - y;
          if (dy > 0.3 && dy < 5.3) under.push(`lane ${l.id} (${l.edge.n || '-'} c${l.cls}) at (${x.toFixed(0)}, ${y.toFixed(1)}, ${z.toFixed(0)}) ${dy.toFixed(1)} m under ${e.n || '-'}`);
        }
      }
    }
  }
  return { list, under };
});
console.log(out.list.join('\n'));
console.log(`lanes under a deck with < 5.3 m: ${out.under.length}`);
console.log(out.under.slice(0, 40).join('\n'));
await browser.close();
