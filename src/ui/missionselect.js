// Mission select (title screen and pause menu): every story mission's checkpoints, the side jobs and free roam as rows
// of buttons. Touch and mouse tap them; the arrow keys walk them in reading order, Enter or Space starts one. The game
// supplies the menu (missions/checkpoints.js checkpointMenu) and acts on a pick.
import { el, escapeHtml } from './util.js';

/** @param {{menu: Array<{name, rows: Array<{n?, title, points: Array<{ref, label}>}>}>, onPick: (ref, keep: boolean) => void, sandbox?: boolean}} opts
 *  @returns {{root: HTMLElement, keys: (e: KeyboardEvent) => boolean, focus: () => void}} */
export function missionSelect({ menu, onPick, sandbox }) {
  const root = el('div', 'vc-msel');
  root.appendChild(el('p', 'note', sandbox
    ? 'This is a checkpoint run: nothing from it is saved.'
    : 'Starts with the story, money and time of day as of that point.'));
  const keep = el('button', 'vc-toggle');
  keep.setAttribute('aria-label', 'Save over my game');
  keep.onclick = () => keep.classList.toggle('on');
  const opt = el('div', 'opt', '<span>Save over my game<small>Off: your saved game stays as it is</small></span>');
  opt.appendChild(keep);
  root.appendChild(opt);
  for (const g of menu) {
    root.appendChild(el('div', 'grp', escapeHtml(g.name)));
    for (const r of g.rows) {
      const row = el('div', 'row', `<span class="n">${r.n ?? ''}</span><span class="t">${escapeHtml(r.title)}</span>`);
      const pts = el('div', 'pts');
      for (const p of r.points) {
        const b = el('button', 'pt', escapeHtml(p.label));
        b.dataset.ref = p.ref;
        b.onclick = () => onPick(p.ref, keep.classList.contains('on'));
        pts.appendChild(b);
      }
      row.appendChild(pts);
      root.appendChild(row);
    }
  }
  const buttons = () => [...root.querySelectorAll('button')];
  return {
    root,
    focus: () => root.querySelector('.pt')?.focus({ preventScroll: true }),
    keys(e) {
      const dir = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.code];
      if (!dir) return false;
      const bs = buttons(), i = bs.indexOf(document.activeElement);
      bs[i < 0 ? 0 : (i + dir + bs.length) % bs.length].focus();
      return true;
    },
  };
}
