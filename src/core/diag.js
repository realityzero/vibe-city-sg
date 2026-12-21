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

if (typeof addEventListener === 'function') {
  addEventListener('error', e => { if (e.error || e.message) report('page', e.error || e.message); });
  addEventListener('unhandledrejection', e => { if (!e.reason?.isMissionFail) report('promise', e.reason); });
}
