// Where frame pacing and dynamic resolution settle on a phone-like frame (WebKit, iPhone 12 profile, Low), with the
// limit emulated in the page:
//   --mode lpm   iOS Low Power Mode: requestAnimationFrame delivered at 30 Hz however cheap the frame
//   --mode gpu   a GPU-bound phone: every frame takes --ms (default 24) ms x the share of the full internal resolution's
//                pixels, invisible to the game's tick timer (main thread held after the game's callback)
//   --mode none
// Prints the frame rate, resolution and pacing every second, then where it ended.
//   node tests/mobile/pacing.mjs --mode gpu [--url http://127.0.0.1:4173/] [--secs 40] [--ms 24]
import { launch } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), MODE = arg('mode', 'gpu'), SECS = +arg('secs', 40), MS = +arg('ms', 24);

const h = await launch('webkit', { exclusive: true });
const { page } = h;
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(([mode, ms]) => {
  const raf = window.requestAnimationFrame.bind(window);
  if (mode === 'lpm') {
    let q = [], n = 0;
    const pump = ts => { raf(pump); if (n++ % 2) return; const cbs = q; q = []; for (const cb of cbs) cb(ts); };
    raf(pump);
    window.requestAnimationFrame = cb => { q.push(cb); return 0; };
  }
  if (mode === 'gpu') {
    // after the game's own callback (registered first, so it runs first in each frame); held to the next 60 Hz
    // vsync after the frame's cost, as a phone's display would show it (headless WebKit's rAF timer doesn't snap)
    const VSYNC = 1000 / 60;
    const hold = ts => { raf(hold); const R = window.__game?.R; if (!R || !window.__hold) return; const cost = ms * R.width * R.height / window.__hold;
      const end = ts + (cost < VSYNC - 2 ? cost : Math.ceil(cost / VSYNC) * VSYNC - 2); while (performance.now() < end); };
    window.addEventListener('vc-hold', () => raf(hold), { once: true });
  }
}, [MODE, MS]);
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=11`, { waitUntil: 'commit' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000, polling: 500 });
await page.waitForFunction(() => { const g = __game; return g.player.controlsEnabled && !g.cameraRig.override && !g.ui._sub; }, null, { timeout: 60000, polling: 500 });
await page.evaluate(() => {
  const g = __game, R = g.R;
  window.__hold = R.width * R.height / R.dynScale ** 2; // full-resolution pixels
  window.dispatchEvent(new Event('vc-hold'));
  const track = R.trackFrame.bind(R), T = window.__t = { n: 0 };
  R.trackFrame = o => { T.n++; return track(o); };
});
const log = [];
for (let s = 0; s < SECS; s++) {
  const n0 = await page.evaluate(() => __t.n);
  await page.waitForTimeout(1000);
  const r = await page.evaluate(n0 => { const R = __game.R; return { fps: __t.n - n0, dyn: +R.dynScale.toFixed(2), shed: !!R.shed, hz: R.slotMs ? 30 : 60, miss: +(R.missRatio ?? 0).toFixed(2) }; }, n0);
  log.push(r);
  console.log(`${String(s + 1).padStart(3)} s  ${String(r.fps).padStart(3)} fps  res x${r.dyn}${r.shed ? ' shed' : ''}  paced ${r.hz} Hz  missed ${r.miss}`);
}
await h.browser.close();
const tail = log.slice(-10), avg = tail.reduce((a, r) => a + r.fps, 0) / tail.length, last = log[log.length - 1];
console.log(`mode ${MODE}: last 10 s ${avg.toFixed(1)} fps, ended at res x${last.dyn}${last.shed ? ' shed' : ''}, paced ${last.hz} Hz · errors ${errors.length}`);
