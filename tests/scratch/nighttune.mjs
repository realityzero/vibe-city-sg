// Night-light look-dev: the gallery's night views under variants of the night lighting, set live in one page load
// (hemisphere and IBL diffuse at full night, base exposure, the eye-adaptation ceiling, bloom's hue weight).
//   node tests/scratch/nighttune.mjs --url http://127.0.0.1:4338/ --out /tmp/nt [--sets phone,desktop]
//        [--only chinatown-night,mbs-night] [--variants '{"base":{},"dark":{"hemi":0.1,"ibl":0.45,"maxE":1.4}}']
// A variant's keys replace the full-night end of each ramp: hemi (night term of the hemisphere, 0.03 today), ibl
// (iblDiffuse at night, 0.4), exp (base exposure at night, 1.38), maxE (eye-adaptation ceiling at night, 1.6),
// hue (0..1 at night: how far bloom keys on the brightest channel instead of luminance), bloomT (night threshold, 0.35),
// glow (the street-lamp map's strength, 1), moon (multiplier on the moonlight).
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4338/'), OUT = arg('out', '/tmp/nt'), SETS = arg('sets', 'phone,desktop').split(','), ONLY = arg('only', '');
const VARIANTS = JSON.parse(arg('variants', '{"base":{}}'));
fs.mkdirSync(OUT, { recursive: true });

const VIEWS = [
  ['clarke-quay-evening', 19.25, [-470, 6, -330], [-300, 10, -250]],
  ['raffles-skyline', 19.4, [930, 14, 230], [280, 100, 420]],
  ['merlion-night', 20.5, [652, 7, 62], [611, 7, 22]],
  ['supertrees-night', 20.5, [1555, 32, 445], [1665, 25, 555]],
  ['clarke-quay-river', 20.5, [-520, 8, -300], [-460, 4, -380]],
  ['chinatown-night', 21, [-465, 4, 428], [-537, 5.5, 387]],
  ['mbs-night', 21, [880, 25, 620], [1291, 90, 377]],
  ['pasar-night', 21, [1080, 2.2, -183], [1105, 1.5, -177]],
  ['supertrees-grove', 21.3, [1745, 6, 650], [1600, 38, 500]],
].filter(v => !ONLY || ONLY.split(',').includes(v[0]));

async function shoot(set) {
  const phone = set === 'phone';
  const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
  const errs = []; h.page.on('pageerror', e => errs.push(e.message));
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  await h.page.evaluate(() => {
    const g = __game, sky = g.sky, R = g.R;
    __game.timeScale = 0; document.getElementById('ui').style.display = 'none';
    window.__tune = {};
    const lerp = (a, b, t) => a + (b - a) * t, sstep = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const upd = sky.update.bind(sky);
    sky.update = (...a) => {
      upd(...a);
      const T = window.__tune, n = g.U.night.value, rain = g.U.rain.value;
      if (T.hemi != null) sky.hemi.intensity += n * (T.hemi - 0.03);
      if (T.ibl != null) g.U.iblDiffuse.value = lerp(0.9, T.ibl, n) * (1 + rain * 0.1);
      if (T.exp != null) sky.exposure = lerp(0.62, T.exp, n) * (1 + rain * 0.12);
      if (T.moon != null && sky.sun.y <= -0.04) { sky.dir.intensity *= T.moon; g.U.sunColor.value.copy(sky.dir.color).multiplyScalar(sky.dir.intensity); }
      if (glowU) glowU.value = T.glow ?? glow0;
    };
    // the street-lamp map's strength (materials.js STREET.glow), reached through any material that samples it
    let glowU = null; g.scene.traverse(o => { for (const m of [].concat(o.material || [])) glowU ||= m.userData?.shader?.uniforms?.uStreetGlow; });
    const glow0 = glowU?.value;
    const lm = R.bloom.luminanceMaterial;
    if (!lm.uniforms.bloomHue) { // (a build from before bloom keyed on hue)
      lm.uniforms.bloomHue = { value: 0 };
      lm.fragmentShader = 'uniform float bloomHue;\n' + lm.fragmentShader.replace('float l=luminance(texel.rgb);', 'float l=mix(luminance(texel.rgb),max(texel.r,max(texel.g,texel.b)),bloomHue);');
      lm.needsUpdate = true;
    }
    const cr = R.composer.render.bind(R.composer);
    R.composer.render = dt => {
      const T = window.__tune, n = g.U.night.value, nb = Math.min(1, n * 1.4);
      if (T.maxE != null) { const golden = 1 - sstep(g.U.sunDir.value.y, 0.04, 0.28); R.autoExposure.maxE = lerp(lerp(1.4, 2.3, golden), T.maxE, n); }
      if (T.hue != null) lm.uniforms.bloomHue.value = T.hue * n;
      if (T.bloomT != null) lm.threshold = lerp(0.6, T.bloomT, nb);
      if (T.bloomI != null) R.bloom.intensity = (R._bloomI ?? 1) * lerp(0.2, T.bloomI, nb);
      cr(dt);
    };
  });
  await h.page.waitForTimeout(3000);
  for (const [name, t, pos, look] of VIEWS) {
    await h.page.evaluate(([pos, look, t]) => {
      const g = __game, V = g.camera.position.constructor;
      g.sky.time = t; g.sky.lastEnvTime = -100; // (a jump: the haze snaps to the new sky)
      const at = new V(look[0] + (pos[0] - look[0]) * 0.25, 0, look[2] + (pos[2] - look[2]) * 0.25);
      g.player.teleport(g.safe.find(at) || at, 0);
      g.cameraRig.override = { position: new V(...pos), lookAt: new V(...look), snap: true, fov: 62 };
    }, [pos, look, t]);
    await h.page.waitForTimeout(3500);
    for (const [vn, v] of Object.entries(VARIANTS)) {
      await h.page.evaluate(v => { window.__tune = v; }, v);
      await h.page.waitForTimeout(300);
      await h.page.evaluate(() => { __game.R.autoExposure.adaptMat.uniforms.reset.value = 1; });
      await h.page.waitForTimeout(900);
      const ae = await h.page.evaluate(() => {
        const A = __game.R.autoExposure, px = new Uint16Array(4);
        __game.R.renderer.readRenderTargetPixels(A.adapt[A.idx], 0, 0, 1, 1, px);
        const h = px[0], e = (h >> 10) & 31, f = h & 1023, ae = e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * (f / 1024);
        return { night: +__game.U.night.value.toFixed(2), base: +__game.sky.exposure.toFixed(2), maxE: +A.maxE.toFixed(2), ae: +ae.toFixed(2), total: +(ae * __game.sky.exposure).toFixed(2) };
      });
      await h.page.screenshot({ path: `${OUT}/${set}-${name}-${vn}.png`, scale: 'css' });
      console.log(set, name, vn, JSON.stringify(ae));
    }
  }
  if (errs.length) console.log(set, 'page errors:', errs.slice(0, 3));
  await h.browser.close();
}
for (const set of SETS) await shoot(set);
console.log('shots ->', OUT);
