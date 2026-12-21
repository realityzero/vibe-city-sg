// Where a non-finite or negative texel first enters the desktop frame at the mbs-night view (the black left half, about
// one capture in five: one NaN pixel, blurred through the bloom's mips, is NaN glow over half the frame). Each frame
// reads back the scene target, the AO pass's output, the bloom's luminance input and its blurred glow, and logs the
// first bad texel per stage. Exits 1 if any load had one.
//   node tests/scratch/nanprobe.mjs [--url http://127.0.0.1:4173/] [--loads 5] [--frames 240] [--force 4]
//                                   [--hide fireworks,mbs-lasers] [--noao] [--why] [--tag] [--shots /tmp/vc-nanprobe]
//   --force n: n more fireworks shells every quarter second, at the show's own spots
//   --tag: every ShaderMaterial in the scene writes red -1000 x its id where its colour came out non-finite, so the
//   scene target names the material that made the NaN
//   --why: the fireworks write red -1000 x a code where their colour came out non-finite (CODES below)
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = k => process.argv.includes('--' + k);
const URL0 = arg('url', 'http://127.0.0.1:4173/'), LOADS = +arg('loads', 5), FRAMES = +arg('frames', 240), FORCE = +arg('force', 0);
const HIDE = arg('hide', '').split(',').filter(Boolean), SHOTS = arg('shots', '');
const OPT = { FRAMES, FORCE, HIDE, NOAO: has('noao'), TAG: has('tag'), WHY: has('why') };
const CODES = { 2: 'past the tail', 4: 'before the head', 8: 'off the side', 16: 'NaN coordinate', 32: 'non-finite colour from the vertex shader' };
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const h = await launch('chromium', { exclusive: false, device: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const errs = []; h.page.on('pageerror', e => errs.push(e.message));
let badLoads = 0;
for (let load = 0; load < LOADS; load++) {
  await h.page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=21&q=high&fixedres`, { waitUntil: 'load' });
  await h.page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play', null, { timeout: 300000 });
  const res = await h.page.evaluate(async ({ FRAMES, FORCE, HIDE, NOAO, TAG, WHY }) => {
    const g = __game, R = g.R, V = g.camera.position.constructor, gl = R.renderer.getContext(), fw = g.ambient.fw;
    g.timeScale = 0; document.getElementById('ui').style.display = 'none';
    const at = new V(1291 + (880 - 1291) * 0.25, 0, 377 + (620 - 377) * 0.25);
    g.player.teleport(g.safe.find(at) || at, 0);
    g.cameraRig.override = { position: new V(880, 25, 620), lookAt: new V(1291, 90, 377), snap: true, fov: 62 };
    if (NOAO) { R.aoAllowed = false; R.applyQualityToPost(); }
    const hidden = [];
    g.scene.traverse(o => { if (HIDE.includes(o.name)) hidden.push(o); });
    if (FORCE) setInterval(() => { for (let i = 0; i < FORCE; i++) { fw.due = 1; fw.launch(new V(950 + (Math.random() - 0.5) * 300, 110 + Math.random() * 90, 120 + (Math.random() - 0.5) * 200)); } }, 250);
    const finite = x => `(${x} > -1e30 && ${x} < 1e30)`;
    if (WHY) {
      fw.mat.fragmentShader = fw.mat.fragmentShader.replace('void main()', 'void probeMain()') + `
void main() {
  probeMain();
  float s = dot(gl_FragColor, vec4(1.0)), c = dot(vCol, vec3(1.0));
  if ${finite('s')} return;
  float code = 1.0 + (vAlong > 1.0 ? 2.0 : 0.0) + (vAlong < 0.0 ? 4.0 : 0.0) + (abs(vAcross) > 1.0 ? 8.0 : 0.0)
    + (!${finite('vAlong')} || !${finite('vAcross')} ? 16.0 : 0.0) + (!${finite('c')} ? 32.0 : 0.0);
  gl_FragColor = vec4(-1000.0 * code, 0.0, 0.0, 1.0);
}`;
      fw.mat.needsUpdate = true;
    }
    const tags = [null];
    if (TAG) g.scene.traverse(o => {
      for (const m of [o.material].flat()) {
        if (!m?.isShaderMaterial || m.__tag || !/void main\s*\(\s*\)/.test(m.fragmentShader)) continue;
        m.__tag = tags.length; tags.push(`${o.name || o.type}/${m.name || m.type}`);
        m.fragmentShader = m.fragmentShader.replace(/void main\s*\(\s*\)/, 'void probeMain()') + `
void main() { probeMain(); float s = dot(gl_FragColor, vec4(1.0)); if (!${finite('s')}) gl_FragColor = vec4(-1000.0 * ${m.__tag}.0, 0.0, 0.0, 1.0); }`;
        m.needsUpdate = true;
      }
    });
    await new Promise(r => setTimeout(r, TAG ? 8000 : 3000));

    const fb = gl.createFramebuffer();
    const read = tex => {
      const { width: w, height: hh } = tex.image, px = new Float32Array(w * hh * 4), prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, R.renderer.properties.get(tex).__webglTexture, 0);
      gl.readPixels(0, 0, w, hh, gl.RGBA, gl.FLOAT, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
      return { px, w };
    };
    // a sentinel (red below -500) counts under its tag: a material's id, or the fireworks' code
    const scan = ({ px, w }) => {
      let nan = 0, inf = 0, neg = 0, first = null, minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
      const ids = {};
      for (let i = 0; i < px.length; i++) {
        const v = px[i];
        if (v !== v) nan++; else if (!Number.isFinite(v)) inf++; else if (v < -1e-3) neg++; else continue;
        if (v < -500 && (i & 3) === 0) { const id = Math.round(-v / 1000); ids[id] = (ids[id] || 0) + 1; }
        const p = i >> 2, x = p % w, y = Math.floor(p / w);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        if (!first) first = { x, y, rgba: Array.from(px.subarray(p * 4, p * 4 + 4), String) };
      }
      return nan + inf + neg ? { nan, inf, neg, ids, first, box: [minX, minY, maxX, maxY] } : null;
    };
    const firsts = {}, counts = {}, badFrames = [], tagged = {};
    let frame = 0, nanFrames = 0;
    const note = (stage, r, extra) => {
      if (!r) return;
      counts[stage] = (counts[stage] || 0) + 1;
      if (stage === 'scene') {
        badFrames.push(frame); nanFrames += r.nan > 0;
        for (const id in r.ids) tagged[TAG ? tags[id] : id] = (tagged[TAG ? tags[id] : id] || 0) + r.ids[id];
      }
      if (!firsts[stage]) firsts[stage] = { frame, ...r, ...extra };
    };
    const rp = R.renderPass, rpRender = rp.render.bind(rp);
    rp.render = (renderer, input, ...rest) => {
      for (const o of hidden) o.visible = false;
      rpRender(renderer, input, ...rest);
      note('scene', scan(read(input.texture)));
    };
    if (R.ao) {
      const ao = R.ao, aoRender = ao.render.bind(ao);
      ao.render = (renderer, input, output, ...rest) => {
        aoRender(renderer, input, output, ...rest);
        if (ao.enabled && !ao.renderToScreen) note('ao', scan(read(output.texture)));
      };
    }
    const mip = R.bloom.mipmapBlurPass, mipRender = mip.render.bind(mip);
    mip.render = (renderer, input, ...rest) => {
      mipRender(renderer, input, ...rest);
      note('luminance', scan(read((input.texture ? input : input.renderTarget).texture)));
      note('glow', scan(read(mip.texture)), { size: [mip.texture.image.width, mip.texture.image.height] });
      frame++;
    };
    const t0 = performance.now();
    await new Promise(res => { const tick = () => frame >= FRAMES || performance.now() - t0 > 240000 ? res() : requestAnimationFrame(tick); tick(); });
    return { frames: frame, nanFrames, tagged, nTags: tags.length - 1, badFrames: badFrames.slice(0, 20), firsts, counts, ao: !!R.ao?.enabled, fwLive: fw.n, hidden: hidden.map(o => o.name) };
  }, OPT);
  if (SHOTS) await h.page.screenshot({ path: `${SHOTS}/load${load}.png` });
  const bad = Object.keys(res.firsts).length > 0;
  badLoads += bad;
  console.log(`load ${load}: ${res.frames} frames, ao ${res.ao}, hidden [${res.hidden}], stars live ${res.fwLive}: ${bad ? 'BAD ' + JSON.stringify(res.counts) : 'clean'}`);
  if (res.badFrames.length) console.log(`  scene bad on frames ${res.badFrames.join(' ')} (NaN in ${res.nanFrames})`);
  if (OPT.WHY) for (const [code, n] of Object.entries(res.tagged)) console.log(`  fireworks non-finite x${n}: ${Object.keys(CODES).filter(b => code & b).map(b => CODES[b]).join(', ') || 'coordinates in range'}`);
  if (OPT.TAG) console.log(`  ${res.nTags} shader materials tagged; non-finite colour by material: ${JSON.stringify(res.tagged)}`);
  for (const [stage, f] of Object.entries(res.firsts)) console.log(`  first ${stage}: ${JSON.stringify(f)}`);
}
if (errs.length) console.log('page errors:', errs.slice(0, 3));
await h.browser.close();
console.log(`${badLoads} of ${LOADS} loads had a bad texel`);
process.exit(badLoads ? 1 : 0);
