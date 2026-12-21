// iOS Safari's canvas memory cap, emulated in the page: WebKit on iOS refuses a canvas context once the pixel memory
// of all live canvases with a context passes a fixed budget (getContext returns null and logs "Total canvas memory
// use exceeds the maximum limit"); macOS WebKit has no such cap, so the harness never saw it. Counts width*height*4
// per canvas with a context, released when the canvas is sized to 0 or collected. window.__canvasMem = { total,
// peak, refused, top() }. Pass as page.addInitScript(CANVAS_CAP, capMB); capMB 0 only measures.
export const CANVAS_CAP = capMB => {
  const M = window.__canvasMem = { total: 0, peak: 0, refused: [], cap: capMB * 1048576, at: [] };
  const held = new WeakMap(), reg = new FinalizationRegistry(h => { M.total -= h.v; h.v = 0; });
  const site = () => (new Error().stack || '').split('\n').slice(3, 6).map(l => l.trim().replace(/https?:\/\/[^/]+\//, '')).join(' < ');
  const set = (c, bytes) => {
    let h = held.get(c); if (!h) { if (!bytes) return; h = { v: 0, site: site() }; held.set(c, h); reg.register(c, h); M.at.push(new WeakRef(c)); }
    M.total += bytes - h.v; h.v = bytes; if (M.total > M.peak) M.peak = M.total;
  };
  for (const K of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
    if (!K) continue;
    const P = K.prototype, get = P.getContext;
    P.getContext = function (...a) {
      const had = held.get(this)?.v, want = this.width * this.height * 4;
      if (!had && M.cap && M.total + want > M.cap) { M.refused.push(`${this.width}x${this.height} ${a[0]} at ${site()} (total ${Math.round(M.total / 1048576)} MB)`); console.error('Total canvas memory use exceeds the maximum limit (' + capMB + ' MB).'); return null; }
      const ctx = get.apply(this, a); if (ctx) set(this, want); return ctx;
    };
    for (const k of ['width', 'height']) {
      const d = Object.getOwnPropertyDescriptor(P, k);
      Object.defineProperty(P, k, { ...d, set(v) { d.set.call(this, v); if (held.has(this)) set(this, this.width * this.height * 4); } });
    }
  }
  M.top = (n = 8) => M.at.map(r => r.deref()).filter(c => c && held.get(c).v).map(c => [Math.round(held.get(c).v / 1048576 * 10) / 10, `${c.width}x${c.height}`, held.get(c).site]).sort((a, b) => b[0] - a[0]).slice(0, n);
};
