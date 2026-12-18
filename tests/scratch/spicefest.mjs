// Local spice stills (world/spice.js, world/streetlife.js, missions/axs.js): the karung guni uncle and an e-scooter
// rider staged on a Chinatown street, the "no durians" sign at an MRT entrance, an AXS kiosk, the Hungry Ghost getai at
// a Bukit Merah estate at night, and an NDP rehearsal (the Chinook with the flag, the Red Lions, the fireworks).
// Checks each one appears and that no program compiled for any of it.
//   node tests/scratch/spicefest.mjs [--url http://127.0.0.1:4330/] [--set phone|desktop] [--out /tmp/vc-spicefest] [--only a,b]
import { launch } from '../mobile/lib.mjs';
import fs from 'fs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4330/'), SET = arg('set', 'desktop'), OUT = arg('out', '/tmp/vc-spicefest'), ONLY = arg('only', '').split(',').filter(Boolean);
const want = k => !ONLY.length || ONLY.includes(k);
fs.mkdirSync(OUT, { recursive: true });
const phone = SET === 'phone';
const h = await launch('chromium', { exclusive: false, device: phone ? undefined : { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 } });
const { page } = h, errs = [];
page.on('pageerror', e => errs.push(e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await page.goto(`${URL0}?skipTitle&newgame&freeroam=8&t=10${phone ? '&q=low' : '&q=high'}&fixedres`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.worldReady && __game.state === 'play' && __game.player.controlsEnabled, null, { timeout: 300000, polling: 200 });
const T0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const shot = async n => { const f = `${OUT}/${SET}-${n}.png`; await page.screenshot({ path: f, timeout: 90000 }).then(() => log('shot', f), e => log('shot failed', f, e.message.split('\n')[0])); };
await page.evaluate(() => { const g = __game; g.timeScale = 0; window.__p0 = g.R.renderer.info.programs.length; g.ui.hud.setVisible(true); });
// (which draw compiled a program, if any did: the object chain and the pass)
await page.evaluate(() => {
  const r = __game.R.renderer, sm = r.shadowMap, so = sm.render.bind(sm), orig = r.renderBufferDirect.bind(r);
  let pass = 'main'; window.__who = [];
  sm.render = (...a) => { pass = 'shadow'; try { return so(...a); } finally { pass = 'main'; } };
  r.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    const n = r.info.programs.length, res = orig(camera, scene, geometry, material, object, group);
    if (r.info.programs.length > n) { const chain = []; for (let o = object; o && chain.length < 4; o = o.parent) chain.push(o.name || o.type); __who.push(`${pass} ${material.type} target=${!!r.getRenderTarget()} ${chain.join(' < ')}`); }
    return res;
  };
});
const res = {};
// the player on foot at (x, z) looking towards (tx, tz); the follow camera behind
const stand = (x, z, tx, tz, t) => page.evaluate(([x, z, tx, tz, t]) => { const g = __game, V = g.player.position.constructor; if (t != null) { g.sky.time = t; g.sky.refreshEnv(); } const yaw = Math.atan2(-(tx - x), -(tz - z)); g.relocate(new V(x, 0, z), yaw); g.cameraRig.yaw = yaw; g.cameraRig.override = null; }, [x, z, tx, tz, t]);
const look = (p, l, fov = 50) => page.evaluate(([p, l, fov]) => { const g = __game, V = g.player.position.constructor; g.cameraRig.override = { position: new V(...p), lookAt: new V(...l), snap: true, fov }; }, [p, l, fov]);

// ---- the karung guni and the e-scooter, staged on a street ahead (a few streets tried), then framed from the side
const STREETS = [[-560, 300, -620, 262], [-1745, -13, -1885, -103], [-300, 600, -352, 640], [-465, 428, -537, 387]];
for (const kind of ['karungGuni', 'pmd']) {
  if (!want(kind)) continue;
  let ok = false;
  for (const [x, z, tx, tz] of STREETS) {
    await stand(x, z, tx, tz, 10);
    await page.waitForTimeout(2500);
    for (let k = 0; k < 16 && !ok; k++) {
      ok = await page.evaluate(([kind, k]) => {
        const g = __game, L = g.peds.life, P = g.player.position, f = g.peds._fwd, d = kind === 'pmd' ? 26 + (k % 4) * 4 : g.peds.popDist + 4 + (k % 4) * 5, a = Math.atan2(f.y, f.x) + ((k % 5) - 2) * 0.12;
        if (L.event) { L.event.end(); L.event = null; }
        return !!L.stageAt(kind, { x: P.x + Math.cos(a) * d, z: P.z + Math.sin(a) * d });
      }, [kind, k]);
      if (!ok) await page.waitForTimeout(250);
    }
    if (ok) break;
  }
  res[kind] = ok;
  log(kind, ok ? 'staged' : 'did not fit');
  if (!ok) continue;
  // the camera beside whoever it is (on the scooter: 0.15 m up; the karung guni: the uncle in the cap)
  const follow = () => page.evaluate(kind => {
    const g = __game, V = g.player.position.constructor, p = g.peds.peds.find(q => q.script && (kind === 'pmd' ? Math.abs(q.pos.y - 0.15) < 0.01 : q.variant === 'uncle' && q.look.colors.top === 0xe6e0d2));
    if (!p) return false;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    g.cameraRig.override = { position: new V(p.pos.x + fx * 5 - fz * 4.5, 1.9, p.pos.z + fz * 5 + fx * 4.5), lookAt: new V(p.pos.x + fx * 0.8, 0.95, p.pos.z + fz * 0.8), snap: true, fov: 50 };
    return true;
  }, kind);
  await page.waitForTimeout(kind === 'pmd' ? 3500 : 2000);
  for (let k = 0; k < 20 && !(await follow()); k++) await page.waitForTimeout(100);
  await page.waitForTimeout(400); await follow(); await shot(`${kind}`);
  await page.waitForTimeout(kind === 'pmd' ? 1500 : 6000); await follow(); await page.waitForTimeout(150); await shot(`${kind}-2`);
  await page.evaluate(() => { __game.cameraRig.override = null; });
}

// ---- the "no durians" sign and an AXS kiosk
if (want('signs')) {
  const v = await page.evaluate(() => {
    const g = __game, P = g.player.position, st = g.ambient.stations.filter(s => s.kiosk).sort((a, b) => a.kiosk.distanceTo(P) - b.kiosk.distanceTo(P))[0];
    const c = Math.cos(st.yaw), s = Math.sin(st.yaw), sx = st.kiosk.x - 2.55 * c + 1.27 * s, sz = st.kiosk.z + 2.55 * s + 1.27 * c; // the sign, in the world
    return { sx, sz, fx: s, fz: c, k: g.axs.list.slice().sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0] };
  });
  await stand(v.sx + v.fx * 6, v.sz + v.fz * 6, v.sx, v.sz, 10);
  await look([v.sx + v.fx * 3.2 - v.fz * 1.2, 1.9, v.sz + v.fz * 3.2 + v.fx * 1.2], [v.sx, 1.8, v.sz], 45);
  await page.waitForTimeout(1500); await shot('durian-sign');
  await look([v.sx + v.fx * 9 - v.fz * 5, 3, v.sz + v.fz * 9 + v.fx * 5], [v.sx, 2, v.sz], 50);
  await page.waitForTimeout(1200); await shot('durian-sign-wide');
  const k = v.k, dx = k.fx - k.x, dz = k.fz - k.z;
  await stand(k.fx + dx * 6, k.fz + dz * 6, k.x, k.z, 10);
  await look([k.x + dx * 4.2 + dz * 1.6, 1.7, k.z + dz * 4.2 - dx * 1.6], [k.x, 1.0, k.z], 45);
  await page.waitForTimeout(1500); await shot('axs-kiosk');
  await page.evaluate(() => { __game.cameraRig.override = null; });
}

// ---- the getai at an estate, 21:00
if (want('getai')) {
  const site = await page.evaluate(() => {
    const g = __game, S = g.scenes.spice, at = [-1866, -74];
    const es = S.estates.slice().sort((a, b) => Math.hypot(a[0] - at[0], a[1] - at[1]) - Math.hypot(b[0] - at[0], b[1] - at[1]));
    for (const e of es.slice(0, 12)) { const s = S.findSite(e); if (s) { S.sites.set(e, s); return s; } }
    return null;
  });
  log('getai site', JSON.stringify(site));
  if (site) {
    const c = Math.cos(site.yaw), s = Math.sin(site.yaw), w = (lx, lz) => [site.x + lx * c + lz * s, site.z - lx * s + lz * c];
    const [ax, az] = w(0, 30);
    await stand(ax, az, site.x, site.z, 21);
    await page.waitForTimeout(2500);
    await page.evaluate(s => { const S = __game.scenes.spice; if (S.site !== s) S.place(s); }, site);
    const [cx, cz] = w(-3, 19), [lx, lz] = w(0, 2);
    await look([cx, 4.5, cz], [lx, 2.5, lz], 55);
    await page.waitForTimeout(3000); await shot('getai');
    const [bx, bz] = w(-3, 9), [bl, bm] = w(-6.8, 6.8);
    await look([bx, 2.2, bz], [bl, 0.8, bm], 50);
    await page.waitForTimeout(2000); await shot('getai-bins');
    res.getai = await page.evaluate(() => { const S = __game.scenes.spice; return !!S.site && S.getai.visible && S.people.length; });
    await page.evaluate(() => { __game.cameraRig.override = null; });
  }
}

// ---- an NDP rehearsal: from the Esplanade waterfront, 18:45 on a Saturday
if (want('ndp')) {
  await stand(745, -330, 1120, -260, 18.7);
  await page.evaluate(() => { const S = __game.scenes.spice; S.day = 7; S.ndpDay = -1; __game.sky.time = 18.76; __game.sky.refreshEnv(); });
  await page.waitForFunction(() => __game.scenes.spice.ndp.visible, null, { timeout: 10000, polling: 100 }).catch(() => log('no NDP'));
  await page.waitForTimeout(3000);
  await page.evaluate(() => { const S = __game.scenes.spice, k = S.at(S.showT * 32), V = __game.player.position.constructor; window.__ndpFollow = setInterval(() => { const q = S.at(S.showT * 32); if (q) __game.cameraRig.override = { position: new V(q.p.x - 70, q.p.y - 25, q.p.z + 90), lookAt: new V(q.p.x, q.p.y - 12, q.p.z), snap: true, fov: 45 }; }, 50); });
  await page.waitForTimeout(6000); await shot('ndp-chinook');
  await page.evaluate(() => clearInterval(window.__ndpFollow));
  await page.waitForFunction(() => __game.scenes.spice.showT > 58, null, { timeout: 60000, polling: 250 });
  await page.evaluate(() => { const S = __game.scenes.spice, V = __game.player.position.constructor, c = S.jumpers.reduce((a, J) => a.add(J.p.pos), new V()).multiplyScalar(1 / Math.max(1, S.jumpers.length)); __game.cameraRig.override = { position: new V(c.x + 60, Math.max(20, c.y - 60), c.z + 70), lookAt: c, snap: true, fov: 40 }; });
  await page.waitForTimeout(1500); await shot('ndp-red-lions');
  res.jumpers = await page.evaluate(() => __game.scenes.spice.jumpers.length);
  await page.waitForFunction(() => __game.scenes.spice.showT > 98, null, { timeout: 90000, polling: 250 });
  await page.evaluate(() => { __game.sky.time = 19.95; __game.sky.refreshEnv(); });
  await look([930, 25, -160], [1120, 130, -260], 55); // (from over the bay)
  await page.waitForTimeout(2500); await shot('ndp-fireworks');
  res.ndp = true;
}
const progs = await page.evaluate(() => __game.R.renderer.info.programs.length - window.__p0);
log(JSON.stringify(res), 'new programs', progs, await page.evaluate(() => JSON.stringify(window.__who)));
const ok = (!want('karungGuni') || res.karungGuni) && (!want('pmd') || res.pmd) && (!want('getai') || res.getai) && (!want('ndp') || res.jumpers > 0) && progs === 0 && !errs.length;
console.log(ok ? 'PASS' : 'FAIL', 'spicefest', SET, 'errors:', errs.length, errs.slice(0, 5));
await h.browser.close();
