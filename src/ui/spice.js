// "Spice" overlays: the Fine City ticket (speed / red-light cameras, small fines) with its camera flash, money floaters
// under the cash counter (ERP, fines, payouts), the "people are filming you" view counter (also a job's objective bar),
// a bystander's clip as a phone video, the always-on one-line objective, and the drag-race light. Each is one pooled
// DOM node re-armed with restartClass: nothing is created per event, and the full-screen flash and the clip card only
// have a layer while they play.
import './spice.css';
import { el, fmtMoney, fmtCount, restartClass } from './util.js';

/** Notice of offence, stamped FINE CITY: { what, amount, detail, flash, warning, by, stamp } (flash: a camera saw it;
 *  warning: a warning letter, the amount struck through and stamped WARNING instead; by: who issues it, the Traffic
 *  Police unless said; stamp: another stamp, STOMPED). The camera's flash goes off at once; the slip lands in the
 *  column under the cash once the moment and the column are free (ui/attention.js: a CLOSE SHAVE or a clip card first,
 *  and one that comes up as it lands sends it back to land after), and after LAND_MS settles into a one-line stub that
 *  a clip card takes the place of. */
const LAND_MS = 1500, STUB_MS = 3200, OUT_MS = 400;
export function makeTicket(ui) {
  const t = el('div', 'vc-ticket', `<div class="slip"><div class="hd">Traffic Police · Notice of Offence</div><div class="what"></div>
    <div class="amt"></div><div class="det"></div><div class="stamp">Fine City</div></div><div class="stub"><b></b><span></span></div>`);
  const flash = el('div', 'vc-camflash');
  ui._fx.append(flash);
  ui.hud.topRight.appendChild(t);
  const q = s => t.querySelector(s), hd = q('.hd'), what = q('.what'), amt = q('.amt'), det = q('.det'), stamp = q('.stamp'), sWhat = q('.stub b'), sAmt = q('.stub span');
  let timer = 0;
  flash.addEventListener('animationend', () => flash.classList.remove('go'));
  const fill = ({ what: w, amount, detail = '', warning = false, by = 'Traffic Police', stamp: st }) => {
    hd.textContent = `${by} · Notice of Offence`; what.textContent = w; amt.textContent = fmtMoney(amount); det.innerHTML = detail;
    t.classList.toggle('warn', warning); stamp.textContent = warning ? 'Warning' : st || 'Fine City';
    sWhat.textContent = w; sAmt.textContent = warning ? 'Warning' : `−${fmtMoney(amount)}`;
  };
  const out = () => { clearTimeout(timer); if (t.classList.contains('go') || t.classList.contains('stub')) t.classList.add('out'); };
  t.addEventListener('animationend', e => { if (e.animationName === 'vc-ticket-out') t.classList.remove('go', 'stub', 'out'); });
  ui.attention.add('ticket', {
    show: o => {
      fill(o); t.classList.remove('stub', 'out'); restartClass(t, 'go');
      clearTimeout(timer); timer = setTimeout(() => { ui.attention.done('ticket'); ui.attention.request('stub', o); }, LAND_MS);
    },
    yield: o => { clearTimeout(timer); t.classList.remove('go'); ui.attention.request('ticket', o); },
    expire: o => ui.attention.request('stub', o),
  });
  ui.attention.add('stub', {
    show: o => {
      fill(o); t.classList.remove('go', 'out'); t.classList.add('stub');
      clearTimeout(timer); timer = setTimeout(() => { out(); timer = setTimeout(() => ui.attention.done('stub'), OUT_MS); }, STUB_MS);
    },
    // (gone at once: what takes the column comes in now, not after it has slid away)
    yield: () => { clearTimeout(timer); t.classList.remove('stub', 'out'); },
  });
  return o => {
    if (o.flash) restartClass(flash, 'go');
    ui.attention.request('ticket', o);
  };
}

/** a small amount drifting up off the cash counter: tone 'loss' (red), 'erp' (gantry amber) or 'gain' (green) */
export function makeFloater(hud) {
  const f = el('div', 'vc-floater vc-outline');
  hud.root.querySelector('.vc-hud-col').appendChild(f);
  return (text, tone = 'loss') => { f.textContent = text; f.dataset.tone = tone; restartClass(f, 'go'); };
}

/** "people are filming you": a REC pill under the HUD that counts the views up; repeat calls add to the running clip.
 *  views.goal(n) makes it a job's objective bar ("412K / 1M views", a fill along its foot, up until goal(0));
 *  views.boost(x) shows the algorithm's multiplier on it; views.dock(slot) moves it into a clip card's header while the
 *  card is up (dock(null) puts it back) */
export function makeViews(parent) {
  const p = el('div', 'vc-views vc-outline-thin', '<i class="rec"></i><b>0</b><span class="of"></span><span>views</span><strong></strong><em></em><i class="fill"></i>');
  parent.appendChild(p);
  const num = p.querySelector('b'), of = p.querySelector('.of'), boost = p.querySelector('strong'), tag = p.querySelector('em'), fill = p.querySelector('.fill');
  let shown = 0, target = 0, goal = 0, raf = 0, hideT = 0, last = '', home = null;
  const step = () => {
    shown += Math.max(1, (target - shown) * 0.12);
    if (shown >= target) shown = target;
    const s = fmtCount(shown); if (s !== last) { num.textContent = s; last = s; }
    if (goal) fill.style.transform = `scaleX(${Math.min(1, shown / goal)})`;
    raf = shown < target ? requestAnimationFrame(step) : 0;
  };
  const views = (n, label = '') => {
    if (!goal && !p.classList.contains('on')) { shown = 0; target = 0; }
    target += n;
    tag.textContent = label;
    p.classList.add('on');
    if (goal && target >= goal) p.classList.add('hit');
    if (!raf) raf = requestAnimationFrame(step);
    clearTimeout(hideT); if (!goal && !home) hideT = setTimeout(() => p.classList.remove('on'), 4200);
  };
  views.goal = n => {
    goal = n; shown = target = 0; last = '0'; num.textContent = '0'; tag.textContent = ''; boost.textContent = '';
    fill.style.transform = 'scaleX(0)';
    of.textContent = n ? `/ ${fmtCount(n)}` : '';
    p.classList.toggle('goal', !!n); p.classList.remove('hit');
    clearTimeout(hideT); p.classList.toggle('on', !!n || !!home);
  };
  views.boost = x => { const s = x > 1.01 ? `×${+x.toFixed(2)}` : ''; if (boost.textContent !== s) { boost.textContent = s; if (s) restartClass(boost, 'pop'); } };
  views.total = () => target;
  views.dock = slot => {
    if (slot && !home) { home = { parent: p.parentNode, next: p.nextSibling }; slot.appendChild(p); clearTimeout(hideT); p.classList.add('on'); }
    else if (!slot && home) { home.parent.insertBefore(p, home.next); home = null; if (!goal) hideT = setTimeout(() => p.classList.remove('on'), 800); }
  };
  return views;
}

/** A bystander's clip of the player as a vertical phone video: the still they caught (world/bystander.js paints
 *  `canvas`), REC and a running time, the poster's handle, the hashtag and place, Singlish comments rising and a like
 *  burst, the views pill docked on top as its header; a Kena Stomp post (feed 'stomp') under Stomp's banner. One node,
 *  re-armed per clip (restartClass restarts every CSS animation in it); CARD_MS on screen once the column is its
 *  (ui/attention.js: after a ticket landing, within 3 s or not at all). Its Share button (a tap, or J) saves the still
 *  with its caption and comments as a PNG (the phone's share sheet where there is one). show({ handle, tag, where,
 *  views, likes, comments: [3 strings], feed }); show.tap(x, y): a tap on the screen, true if it was Share's */
const CARD_MS = 5500, CARD_OUT_MS = 450;
export function makeClipCard(ui, w, h) {
  const c = el('div', 'vc-clip', `<div class="hd"></div><div class="scr"><canvas width="${w}" height="${h}"></canvas><div class="top"><i class="rec"></i><span class="t">0:00</span></div><b class="feed">Stomp</b>
    <div class="side"><span class="like"><i>♥</i><b></b></span><span class="share"><i>➦</i><b>Share</b><u>J</u></span><i class="h">♥</i><i class="h">♥</i><i class="h">♥</i></div>
    <ul class="cm"><li></li><li></li><li></li></ul><div class="cap"><b class="who"></b><span class="tag"></span></div></div>`);
  ui._fx.appendChild(c);
  const q = s => c.querySelector(s), hd = q('.hd'), t = q('.t'), likes = q('.like b'), who = q('.who'), tag = q('.tag'), cms = [...c.querySelectorAll('.cm li')], shareEl = q('.share');
  const views = ui.views;
  let hideT = 0, offT = 0, tick = 0, cur = null;
  const share = () => {
    if (!cur || shareEl.classList.contains('done')) return;
    shareEl.classList.add('done'); shareEl.querySelector('b').textContent = 'Saved';
    shareStill(q('canvas'), cur, getComputedStyle(c));
  };
  addEventListener('keydown', e => { if (e.code === 'KeyJ' && !e.repeat && !e.__cheatTyping && !e.__uiHandled && cur) share(); });
  ui.attention.add('clip', { show: o => {
    cur = o; shareEl.classList.remove('done'); shareEl.querySelector('b').textContent = 'Share';
    c.classList.toggle('stomp', o.feed === 'stomp');
    who.textContent = o.handle; tag.textContent = `${o.tag} · ${o.where}`;
    likes.textContent = fmtCount(o.likes); o.comments.forEach((s, i) => { cms[i].textContent = s; });
    let s = 0; t.textContent = '0:00';
    clearInterval(tick); tick = setInterval(() => { t.textContent = `0:0${Math.min(9, ++s)}`; }, 1000);
    views.dock(hd);
    c.classList.remove('out'); restartClass(c, 'on');
    clearTimeout(hideT); clearTimeout(offT);
    hideT = setTimeout(() => { clearInterval(tick); c.classList.add('out'); }, CARD_MS);
    offT = setTimeout(() => { cur = null; c.classList.remove('on', 'out'); views.dock(null); ui.attention.done('clip'); }, CARD_MS + CARD_OUT_MS);
  } });
  const show = o => ui.attention.request('clip', o);
  show.canvas = q('canvas');
  show.tap = (x, y) => {
    if (!cur) return false;
    const r = shareEl.getBoundingClientRect(), m = r.width * 0.4; // (a thumb-sized target round the small icon)
    if (x < r.left - m || x > r.right + m || y < r.top - m || y > r.bottom + m) return false;
    share(); return true;
  };
  return show;
}

/** the clip as a shareable PNG at twice the still's size: the still, the feed's banner or REC, the handle and hashtag,
 *  the comments, the game's name; through the share sheet if the browser has one for files, else downloaded. All
 *  synchronous, inside the tap (Safari shares only from within the gesture). */
function shareStill(src, o, css) {
  const k = 2, W = src.width * k, H = src.height * k, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d'), hud = css.getPropertyValue('--f-hud') || 'sans-serif', ui = css.getPropertyValue('--f-ui') || 'sans-serif', disp = css.getPropertyValue('--f-display') || 'sans-serif';
  x.drawImage(src, 0, 0, W, H);
  const shade = x.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,.45)'); shade.addColorStop(0.18, 'rgba(0,0,0,0)'); shade.addColorStop(0.5, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,.78)');
  x.fillStyle = shade; x.fillRect(0, 0, W, H);
  x.textBaseline = 'alphabetic'; x.shadowColor = 'rgba(0,0,0,.8)'; x.shadowBlur = 4;
  if (o.feed === 'stomp') {
    x.save(); x.translate(W - 22, 34); x.rotate(-0.07); x.font = `italic 400 30px ${disp}`;
    const tw = x.measureText('STOMP').width; x.shadowBlur = 0; x.fillStyle = '#e8202a'; x.fillRect(-tw - 16, -28, tw + 20, 36);
    x.fillStyle = '#fff'; x.textAlign = 'right'; x.fillText('STOMP', -4, 0); x.restore();
  }
  x.fillStyle = '#ff3d54'; x.beginPath(); x.arc(30, 30, 7, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#fff'; x.font = `italic 800 22px ${hud}`; x.textAlign = 'left'; x.fillText(`${fmtCount(o.views)} views`, 44, 38);
  x.font = `600 17px ${ui}`;
  o.comments.forEach((s, i) => {
    const y = H - 168 + i * 34, tw = Math.min(W - 40, x.measureText(s).width);
    x.shadowBlur = 0; x.fillStyle = 'rgba(10,6,20,.55)'; x.fillRect(16, y - 21, tw + 20, 29);
    x.fillStyle = '#fff'; x.fillText(s, 26, y, W - 50);
  });
  x.shadowBlur = 4; x.font = `700 21px ${ui}`; x.fillText(o.handle, 18, H - 50);
  x.font = `600 16px ${ui}`; x.fillStyle = '#9ff3ff'; x.fillText(`${o.tag} · ${o.where}`, 18, H - 26, W - 36);
  x.font = `italic 800 15px ${hud}`; x.fillStyle = 'rgba(255,255,255,.8)'; x.textAlign = 'right'; x.fillText('VIBE CITY SG', W - 16, H - 50);
  const url = cv.toDataURL('image/png'), bin = atob(url.slice(url.indexOf(',') + 1)), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const name = `vibecity-${o.tag.replace(/\W/g, '') || 'clip'}.png`, file = new File([bytes], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file], text: `${o.handle} ${o.tag}` }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** the always-on one-line objective at the top of the screen (html; empty hides it). quiet: no glow (a distance tick).
 *  set.search(html, deg): while the police search an area the way out of it takes the line, in siren colours, its
 *  arrow turned deg clockwise from straight ahead (ui/radar.js); set.search(null) gives the line back */
export function makeGoal(parent) {
  const g = el('div', 'vc-goal', '<span class="d"></span><span class="tx"></span>');
  parent.appendChild(g);
  const d = g.firstChild, tx = g.lastChild;
  let cur = null, search = null, deg = null;
  const show = () => {
    const html = search ?? cur;
    g.classList.toggle('on', !!html);
    if (html) tx.innerHTML = html;
  };
  const set = (html, quiet = false) => {
    if (html === cur) return;
    cur = html;
    if (search) return;
    show();
    if (html && !quiet) restartClass(g, 'pop');
  };
  set.search = (html, a = 0) => {
    if (html !== search) {
      search = html; show(); g.classList.toggle('search', !!html);
      if (!html) { d.style.transform = ''; deg = null; }
    }
    const k = Math.round(a / 5) * 5;
    if (html && k !== deg) { deg = k; d.style.transform = `rotate(${k}deg)`; }
  };
  set.el = g;
  return set;
}

/** drag race: the challenge card and the start lights. set({ title, sub, lights: 0..3 lit, go }) / set(null) */
export function makeRaceLights(ui) {
  const r = el('div', 'vc-race', '<div class="lt"><i></i><i></i><i></i></div><div class="t"></div><div class="s"></div>');
  ui._fx.appendChild(r);
  const lights = [...r.querySelectorAll('.lt i')], t = r.querySelector('.t'), s = r.querySelector('.s');
  const prev = {};
  return o => {
    r.classList.toggle('on', !!o);
    if (!o) { prev.t = prev.s = prev.n = null; return; }
    if (o.title !== prev.t) { t.innerHTML = o.title || ''; prev.t = o.title; }
    if (o.sub !== prev.s) { s.innerHTML = o.sub || ''; prev.s = o.sub; }
    const n = o.go ? 4 : o.lights ?? 0;
    if (n !== prev.n) { prev.n = n; lights.forEach((l, i) => { l.className = n === 4 ? 'go' : i < n ? 'on' : ''; }); r.classList.toggle('lit', n > 0); }
  };
}
