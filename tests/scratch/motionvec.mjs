// Temporal AA's motion vectors at the iPhone 12's settings (gfx/taa.js): the game stepped at 1/60 s while driving on
// autopilot (traffic, the player's car) or watching a pavement (people), then this frame's motion target read back and
// saved beside the frame: hue = direction, brightness = speed (black: the static world). Prints the movers drawn, the
// share of pixels they cover and the fastest motion, and the programs compiled after the first frame (must be none).
//   node tests/scratch/motionvec.mjs [--url http://127.0.0.1:4337/] [--out /tmp/vc-motion] [--only drive,crowd]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4337/'), OUT = arg('out', '/tmp/vc-motion'), ONLY = arg('only', '');
fs.mkdirSync(OUT, { recursive: true });
const SCENES = [
  ['drive', 18.4, g => { void g.debugTp(-60, 1000, 0); void g.debugCar('infernus'); g.autopilot.engage({ x: 900, z: 250 }); }, null, 420],
  ['crowd', 12, g => { const V = g.camera.position.constructor; g.player.teleport(new V(-380, 0, 410), 0); }, [[-375, 1.7, 406], [-350, 1.5, 385]], 120],
];

const h = await launch('chromium', { exclusive: false });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
let loadedT = null;
for (const [name, t, setup, cam, warm] of SCENES) {
  if (ONLY && !ONLY.split(',').includes(name)) continue;
  if (loadedT !== t) {
    await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=${t}&q=low&fixedres`, { waitUntil: 'load' });
    await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
    await h.page.evaluate(() => { __game.timeScale = 0; document.getElementById('ui').style.display = 'none'; window.__p0 = __game.R.renderer.info.programs.length; });
    await h.page.waitForTimeout(2000); loadedT = t;
  }
  await h.page.evaluate(([setup, cam]) => {
    const g = __game, V = g.camera.position.constructor; if (!g.__tick) { g.__tick = g.tick; g.tick = () => { }; }
    g.cameraRig.override = cam ? { position: new V(...cam[0]), lookAt: new V(...cam[1]), snap: true, fov: 62 } : null;
    (0, eval)(`(${setup})`)(g);
  }, [setup.toString(), cam]);
  for (let k = 0; k < warm; k += 30) { await h.page.evaluate(n => { for (let i = 0; i < n; i++) __game.__tick(1 / 60); }, Math.min(30, warm - k)); await h.page.waitForTimeout(50); }
  const r = await h.page.evaluate(() => {
    const g = __game, R = g.R, taa = R.taa, rr = R.renderer;
    const draw = taa.drawMotion.bind(taa); let movers = 0;
    taa.drawMotion = r => { movers = taa.movers.length; draw(r); };
    g.__tick(1 / 60);
    taa.drawMotion = draw;
    const t = taa.motion, w = t.width, hh = t.height, px = new Uint8Array(w * hh * 4), gl = rr.getContext();
    rr.setRenderTarget(t); gl.readPixels(0, 0, w, hh, gl.RGBA, gl.UNSIGNED_BYTE, px); // (RG8 read as RGBA: always allowed)
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const cx = c.getContext('2d'), img = cx.createImageData(w, hh);
    let cover = 0, fastest = 0;
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      const i = ((hh - 1 - y) * w + x) * 4, o = (y * w + x) * 4;
      img.data[o + 3] = 255;
      if (!px[i]) continue;
      cover++;
      const ex = (px[i] - 128) / 127, ey = (px[i + 1] - 128) / 127, vx = Math.sign(ex) * ex * ex * 64, vy = Math.sign(ey) * ey * ey * 64, s = Math.hypot(vx, vy);
      fastest = Math.max(fastest, s);
      const a = Math.atan2(vy, vx), b = Math.min(1, 0.25 + s / 8);
      img.data[o] = 255 * b * (0.5 + 0.5 * Math.cos(a)); img.data[o + 1] = 255 * b * (0.5 + 0.5 * Math.cos(a - 2.09)); img.data[o + 2] = 255 * b * (0.5 + 0.5 * Math.cos(a + 2.09));
    }
    cx.putImageData(img, 0, 0);
    return { movers, size: `${w}x${hh}`, cover: cover / (w * hh), fastest, png: c.toDataURL('image/png').split(',')[1], newPrograms: rr.info.programs.length - window.__p0 };
  });
  fs.writeFileSync(`${OUT}/${name}-motion.png`, Buffer.from(r.png, 'base64'));
  await h.page.screenshot({ path: `${OUT}/${name}-frame.png` });
  console.log(`${name}: ${r.movers} movers drawn, ${(r.cover * 100).toFixed(1)}% of ${r.size} px moving, fastest ${r.fastest.toFixed(1)} px/frame, programs since load ${r.newPrograms}  -> ${OUT}/${name}-motion.png`);
  await h.page.evaluate(() => { const g = __game; g.tick = g.__tick; delete g.__tick; g.cameraRig.override = null; g.autopilot?.disengage?.(); });
}
if (errs.length) console.log('page errors:', errs.slice(0, 5));
await h.browser.close();
