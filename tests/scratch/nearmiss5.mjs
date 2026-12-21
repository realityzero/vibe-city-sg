// The gallery's phone-nearmiss view, shot N times from a fresh load each (one browser, a new page per shot), to look
// for the wedge a judge saw once over the road: the same load (?freeroam=8&t=12.5&q=low, iPhone 12 landscape), the
// same staging as tests/mobile/gallery.mjs's nearmiss (a sedan at Raffles Place put 9 m behind a car with a lane
// beside it at 90 km/h, CLOSE SHAVE as it draws level, waiting for the clip card), and its flat-frame check.
//   node tests/scratch/nearmiss5.mjs [--url http://127.0.0.1:4173/] [--n 5] [--out /tmp/vc-nearmiss5]
import { launch } from '../mobile/lib.mjs';
import { flatShare, FLAT_MAX } from '../mobile/flat.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), N = +arg('n', 5), OUT = arg('out', '/tmp/vc-nearmiss5');
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log('  ', ...a);
const h = await launch('chromium', { exclusive: false });
await h.page.close();
let errs = [];
for (let k = 1; k <= N; k++) {
  const page = await h.ctx.newPage();
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=12.5&q=low&fixedres`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  await page.evaluate(() => { __game.timeScale = 0; });
  await page.waitForTimeout(3000);
  await page.waitForFunction(() => __game.player.controlsEnabled && !document.querySelector('.vc-toast'), null, { timeout: 60000 });
  const shave = async () => {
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
  for (let t = 0; t < 4; t++) {
    if (await page.waitForSelector('.vc-clip.on', { timeout: 7000 }).then(() => true, () => false)) { await page.waitForTimeout(900); break; }
    log('(no clip card: again)'); await shave();
  }
  const file = `${OUT}/phone-nearmiss-${k}.png`, png = await page.screenshot({ path: file, timeout: 90000 });
  const { share, color } = flatShare(png);
  console.log(`shot ${k} → ${file}${share > FLAT_MAX ? ` · FLAT FRAME: ${Math.round(share * 100)}% one colour, rgb(${color})` : ''}`);
  await page.close();
}
if (errs.length) console.log('page errors:', errs.slice(0, 3).join(' | '));
await h.browser.close();
