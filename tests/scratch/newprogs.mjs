// lists shader programs compiled AFTER the warm-up (=> runtime hitches)
//   node tests/scratch/newprogs.mjs [query] [--url http://127.0.0.1:5174/] [--out x,z]
// --out: then out into the outer world (world/island.js) at x, z, and the programs its tiles compiled, if any
import { chromium } from '../lib/browser.mjs';
const opt = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const BASE = opt('--url') || 'http://127.0.0.1:5174/', OUT = opt('--out');
const QUERY = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--')) || '';
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', e => console.log('[pageerror]', e.message));
page.on('console', m => { if (/warmUp/.test(m.text())) console.log(m.text()); });
await page.goto(BASE + QUERY, { waitUntil: 'load' });
await page.waitForTimeout(1000); await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__game?.worldReady, null, { timeout: 120000 });
await page.evaluate(() => { window.__p0 = new Set(__game.R.renderer.info.programs); });
await page.keyboard.press('Enter');
await page.waitForFunction(() => __game.state === 'play', null, { timeout: 60000 });
await page.waitForTimeout(6000);
for (let i = 0; i < 14; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(300); }
await page.waitForTimeout(3000);
const list = () => page.evaluate(() => {
  const old = [...__p0].map(p => p.cacheKey.split(','));
  return __game.R.renderer.info.programs.filter(p => !__p0.has(p)).map(p => {
    const k = p.cacheKey.split(',');
    let best = null, bd = 1e9;
    for (const o of old) { if (o.length !== k.length) continue; let d = 0; for (let i = 0; i < k.length; i++) if (o[i] !== k[i]) d++; if (d < bd) { bd = d; best = o; } }
    const diffs = best ? k.map((v, i) => v !== best[i] ? `[${i}] ${best[i].slice(0, 40)} -> ${v.slice(0, 40)}` : null).filter(Boolean) : ['no same-length match'];
    const users = []; __game.scene.traverse(o => { for (const m of [].concat(o.material || [])) { const pr = __game.R.renderer.properties.get(m); if (pr.currentProgram === p || pr.programs?.has?.(p.cacheKey)) users.push(`${o.type}:${o.name || o.parent?.name || ''} ${m.type}:${m.name} map=${!!m.map}`); } });
    return `${p.name} diff(${bd}): ${diffs.slice(0, 6).join(' ; ')} USERS: ${[...new Set(users)].slice(0, 4).join(' | ')}`;
  });
});
const r = await list();
console.log('new programs after warm-up:', r.length); for (const l of r) console.log('  ', l);
if (OUT) {
  const [x, z] = OUT.split(',').map(Number);
  await page.evaluate(async ([x, z]) => { const g = __game; await g.island?.settle(x, z); g.player.teleport(new g.camera.position.constructor(x, 0, z), 0); }, [x, z]);
  await page.waitForTimeout(5000);
  const o = await list();
  console.log(`new programs after warm-up, out at ${OUT} (${await page.evaluate(() => __game.island?.tiles.size ?? 0)} outer tiles):`, o.length); for (const l of o) console.log('  ', l);
}
await browser.close();
