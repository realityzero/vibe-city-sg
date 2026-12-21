// What went wrong, kept across reloads. A phone has no console: the title screen shows the last entry (ui/screens.js)
// and a frame loop that keeps throwing puts up a message instead of a black screen (game.js).
const KEY = 'vibecity.diag.v1', MAX = 6;
const seen = new Set();

/** record an error once per session and place; e: Error or string */
export function report(where, e) {
  const msg = String(e?.message || e).slice(0, 160), id = where + '|' + msg;
  if (seen.has(id)) return;
  seen.add(id);
  const at = String(e?.stack || '').split('\n').filter(l => !l.includes(msg)).slice(0, 2).map(l => l.trim().replace(/https?:\/\/[^/]+\//, '').slice(0, 90)).join(' < ');
  try { localStorage.setItem(KEY, JSON.stringify([...reports(), { t: Date.now(), where, msg, at }].slice(-MAX))); } catch { }
}
export function reports() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } }
export function clearReports() { try { localStorage.removeItem(KEY); } catch { } }

/** a full-screen message with one button, for the states nothing can be drawn in (no context, a dead frame loop) */
export function fatal(text, detail, label, act) {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;inset:0;z-index:300;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:#08020f;color:#fff;font:600 15px/1.4 sans-serif;text-align:center;padding:24px';
  d.innerHTML = '<div></div><div style="font:400 12px/1.4 ui-monospace,monospace;opacity:.7;max-width:90vw;overflow-wrap:anywhere"></div><button style="all:unset;padding:12px 26px;border-radius:99em;background:#ff3fa4;font-weight:800;letter-spacing:.1em"></button>';
  d.children[0].innerHTML = text; d.children[1].textContent = String(detail || '').slice(0, 200); d.children[2].textContent = label;
  d.children[2].addEventListener('click', act);
  document.body.appendChild(d);
}

// A canvas whose context can't be had (iOS refuses one once the tab's canvas memory is spent) gives null, and the first
// draw into it throws "null is not an object": what was refused goes on record instead
for (const C of [globalThis.HTMLCanvasElement, globalThis.OffscreenCanvas]) {
  const get = C?.prototype.getContext;
  if (!get) continue;
  C.prototype.getContext = function (type, ...a) {
    const ctx = get.call(this, type, ...a);
    if (!ctx) report('graphics', new Error(`no ${type} context for a ${this.width}x${this.height} canvas (out of memory?)`));
    return ctx;
  };
}

if (typeof addEventListener === 'function') {
  addEventListener('error', e => { if (e.error || e.message) report('page', e.error || e.message); });
  addEventListener('unhandledrejection', e => { if (!e.reason?.isMissionFail) report('promise', e.reason); });
}
