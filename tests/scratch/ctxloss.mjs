// What a player sees when iOS drops the WebGL context just after the load (GPU memory pressure): lose the context
// `--at` ms into play, then log what is on screen every 500 ms.
//   node tests/scratch/ctxloss.mjs [--url http://127.0.0.1:4173/] [--at 1500] [--out /tmp/vc/real] [--norestore]
import { launch } from '../mobile/lib.mjs';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('url', 'http://127.0.0.1:4173/'), OUT = arg('out', '/tmp/vc/real'), AT = +arg('at', 1500);
const h = await launch('webkit'); const { page } = h;
const log = [];
page.on('pageerror', e => log.push('pageerror: ' + e.message.slice(0, 200)));
page.on('console', m => { if (m.type() === 'error') log.push('error: ' + m.text().slice(0, 200)); });
page.on('framenavigated', f => { if (f === page.mainFrame()) log.push('NAVIGATED ' + f.url()); });
await page.goto(URL0, { waitUntil: 'commit' });
const until = async (fn, ms) => { try { await page.waitForFunction(fn, null, { timeout: ms, polling: 100 }); return true; } catch { return false; } };
const start = async () => {
  await until(() => document.getElementById('vc-press'), 30000); await page.waitForTimeout(1200);
  await page.touchscreen.tap(422, 195);
  await until(() => [...document.querySelectorAll('.vc-title .vc-menu button')].some(b => b.getBoundingClientRect().width), 15000); await page.waitForTimeout(600);
  const b = await page.evaluate(() => { const r = [...document.querySelectorAll('.vc-title .vc-menu button')].find(b => b.getBoundingClientRect().width).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.touchscreen.tap(...b);
  await until(() => window.__game?.worldReady && window.__game.state === 'play', 240000);
};
await start();
await page.waitForTimeout(AT);
await page.evaluate(() => { const gl = __game.R.renderer.getContext(); window.__lose = gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
console.log('context lost at', AT, 'ms into play');
for (let i = 0; i < 24; i++) {
  await page.waitForTimeout(500);
  const s = await page.evaluate(() => {
    const g = window.__game, vis = sel => [...document.querySelectorAll(sel)].some(e => e.getBoundingClientRect().width && +getComputedStyle(e).opacity > 0.05);
    return { state: g?.state, ready: !!g?.worldReady, splash: !!document.getElementById('vc-press'), title: vis('.vc-title .vc-menu button'), loading: vis('.vc-loading:not(.vc-hidden)'),
      failed: /Mission Failed/i.test(document.body.innerText), text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 90) };
  }).catch(e => ({ err: e.message.split('\n')[0].slice(0, 80) }));
  await page.screenshot({ path: `${OUT}/ctx_${String(i).padStart(2, '0')}.png` }).catch(() => { });
  console.log((i * 0.5 + 0.5).toFixed(1), JSON.stringify(s));
}
for (const l of log) console.log('  ', l);
await h.browser.close();
