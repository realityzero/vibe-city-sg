// A non-finite value in one frame's glow must not outlive that frame. Writes NaN over the left half of the bloom history
// at the mbs-night view (as a single bad fragment does once the mip chain has blurred it), then checks the screen while
// the view holds still and after it moves: a held NaN shows as a flat dark-navy block (flat.mjs).
//   node tests/scratch/nanhold.mjs [--url http://127.0.0.1:4173/] [--out /tmp/vc-nanhold] [--engine webkit]
import { launch } from '../mobile/lib.mjs';
import { flatShare, FLAT_MAX } from '../mobile/flat.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/vc-nanhold'), ENGINE = arg('engine', 'chromium');
fs.mkdirSync(OUT, { recursive: true });
const h = await launch(ENGINE, { exclusive: false, device: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21&q=high&fixedres`, { waitUntil: 'load' });
await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
await h.page.evaluate(() => {
  const g = __game, V = g.camera.position.constructor;
  g.timeScale = 0; document.getElementById('ui').style.display = 'none';
  g.player.teleport(g.safe.find(new V(1188, 0, 438)) || new V(1188, 0, 438), 0);
  g.cameraRig.override = { position: new V(880, 25, 620), lookAt: new V(1291, 90, 377), snap: true, fov: 62 };
});
await h.page.waitForTimeout(3500);
const injected = await h.page.evaluate(() => {
  const R = __game.R, gl = R.renderer.getContext(), tex = R.bloom.uniforms.get('map').value;
  const w = tex.image.width >> 1, hh = tex.image.height, t = R.renderer.properties.get(tex).__webglTexture;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, hh, gl.RGBA, gl.HALF_FLOAT, new Uint16Array(w * hh * 4).fill(0x7e00)); // half-float NaN
  gl.bindTexture(gl.TEXTURE_2D, null);
  const fb = gl.createFramebuffer(), px = new Float32Array(4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  gl.readPixels(w >> 1, hh >> 1, 1, 1, gl.RGBA, gl.FLOAT, px); gl.deleteFramebuffer(fb); R.renderer.resetState();
  return { keep: R.bloomKeep, took: Number.isNaN(px[0]) };
});
if (!injected.took) { console.log('FAIL: the NaN did not land in the bloom history (nothing tested)'); process.exit(1); }
const results = [];
const shot = async name => { await h.page.waitForTimeout(1000); const png = await h.page.screenshot({ path: `${OUT}/${name}.png` }); results.push([name, flatShare(png).share]); };
await shot('still');
await h.page.evaluate(() => { const o = __game.cameraRig.override; o.position.x += 30; o.snap = true; });
await shot('moved');
await h.browser.close();
let fail = false;
for (const [name, share] of results) { const bad = share > FLAT_MAX; fail ||= bad; console.log(`${bad ? 'FAIL' : 'ok  '} ${name}: ${(share * 100).toFixed(1)}% of the frame flat (bloomKeep ${injected.keep.toFixed(2)} at injection)`); }
process.exit(fail ? 1 : 0);
