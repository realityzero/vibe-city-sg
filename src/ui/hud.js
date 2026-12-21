// Top-right VC-style HUD + bottom-right district flash + speedometer (it names the car). update() diffs so per-frame
// calls are cheap.
import { ICONS } from './icons.js';
import { el, fmtInt, fmtCompact, fmtCount, restartClass } from './util.js';
import { FlightInstruments } from './flight.js';

export class Hud {
  constructor(parent, attention) {
    this.root = el('div', 'vc-hud');
    this.weapon = el('div', 'vc-weapon');
    const col = el('div', 'vc-hud-col');
    this.clock = el('div', 'vc-clock vc-outline', '12:00');
    this.money = el('div', 'vc-money vc-outline', '<span class="cur">S$</span><span class="lz">0000000</span>0');
    // the driving licence's demerit points (Fine City): six pips of 4, shown once there is a point on it
    this.licence = el('div', 'vc-licence vc-outline-thin vc-hidden', `<span class="lb">Licence</span><span class="pips">${'<i></i>'.repeat(6)}</span><b></b>`);
    // the Kaypoh meter (Kena Stomp): five phones, shown once he has been posted; who is coming while an officer is
    this.kaypoh = el('div', 'vc-kaypoh vc-outline-thin vc-hidden', `<span class="lb">Kaypoh</span><span class="ph">${'<i></i>'.repeat(5)}</span>`);
    // the startup's valuation and users on one line, compact; opened out to the full labels for a moment when one moves
    this.biz = el('div', 'vc-biz vc-outline-thin vc-hidden');
    const vitals = el('div', 'vc-vitals');
    this.hp = el('div', 'vc-vital hp vc-outline', `${ICONS.heart}<span>100</span>`);
    this.ar = el('div', 'vc-vital ar vc-outline vc-hidden', `${ICONS.shield}<span>0</span>`);
    vitals.append(this.ar, this.hp);
    this.stars = el('div', 'vc-stars');
    this.starEls = [];
    for (let i = 0; i < 5; i++) { const s = el('span', 'off', ICONS.star); this.starEls.push(s); this.stars.appendChild(s); }
    col.append(this.clock, this.money, this.licence, this.kaypoh, this.biz, vitals, this.stars);
    this.root.append(this.weapon, col);
    this.topRight = el('div', 'vc-topright');
    this.topRight.appendChild(this.root);
    parent.appendChild(this.topRight);

    this.zone = el('div', 'vc-flash-zone');
    this.radio = el('div', 'vc-flash-radio vc-outline');
    this.speedo = el('div', 'vc-speedo vc-outline off');
    parent.append(this.zone, this.radio, this.speedo);
    this.flight = new FlightInstruments(parent, parent.closest('.vc-root') || parent.parentElement);
    this._timers = {};
    this.attention = attention;
    attention.add('zone', {
      show: name => this._flash(this.zone, name, 3600, 'zone', () => attention.done('zone')),
      yield: () => this._unflash(this.zone, 'zone'),
    });
    this.prev = {};
    this.visible = true;
    this.update({ time: 12, money: 0, health: 150, armor: 0, wanted: 0, weaponIcon: 'fist' });
  }

  setVisible(v) {
    this.visible = v;
    for (const e of [this.root, this.speedo, this.flight.compass, this.flight.alt]) e.classList.toggle('off', !v);
    if (!v) { this._unflash(this.radio, 'radio'); this._unflash(this.zone, 'zone'); this.attention.done('zone'); }
  }

  /** Also accepts { altitude, vspeed, heading } while flying (altitude: null hides the instruments). */
  update(s) {
    this._flight(s);
    const p = this.prev;
    if (s.time != null) {
      const mins = Math.floor((((s.time % 24) + 24) % 24) * 60);
      const txt = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
      if (txt !== p.clock) { this.clock.textContent = txt; p.clock = txt; }
    }
    if (s.money != null) {
      const m = Math.round(s.money);
      if (m !== p.money) {
        const neg = m < 0;
        // eight digits, Vice City style, with the leading zeros dimmed so the amount itself reads at a glance; a debt is
        // just the amount, in red
        const digits = String(Math.abs(m)), lead = neg ? 0 : Math.max(0, 8 - digits.length);
        this.money.innerHTML = `<span class="cur">${neg ? '−S$' : 'S$'}</span>${lead ? `<span class="lz">${'0'.repeat(lead)}</span>` : ''}${digits}`;
        this.money.classList.toggle('loss', neg);
        if (p.money != null) restartClass(this.money, 'bump');
        p.money = m;
      }
    }
    if (s.demerit != null && (s.demerit !== p.demerit || s.suspended !== p.suspended)) {
      const up = p.demerit != null && s.demerit > p.demerit;
      p.demerit = s.demerit; p.suspended = s.suspended;
      this.licence.classList.toggle('vc-hidden', !s.demerit);
      this.licence.classList.toggle('susp', !!s.suspended);
      this.licence.firstChild.textContent = s.suspended ? 'Suspended' : 'Licence';
      [...this.licence.children[1].children].forEach((e, i) => { e.className = s.demerit >= (i + 1) * 4 ? 'on' : s.demerit > i * 4 ? 'half' : ''; });
      this.licence.lastChild.textContent = `${s.demerit} pts`;
      if (up) restartClass(this.licence, 'bump');
    }
    if (s.kaypoh != null && (s.kaypoh !== p.kaypoh || s.kaypohBy !== p.kaypohBy)) {
      const up = p.kaypoh != null && s.kaypoh > p.kaypoh;
      p.kaypoh = s.kaypoh; p.kaypohBy = s.kaypohBy;
      this.kaypoh.classList.toggle('vc-hidden', !s.kaypoh && !s.kaypohBy);
      this.kaypoh.classList.toggle('hunt', !!s.kaypohBy);
      this.kaypoh.firstChild.textContent = s.kaypohBy ? `${s.kaypohBy} coming` : 'Kaypoh';
      [...this.kaypoh.lastChild.children].forEach((e, i) => { e.className = i < s.kaypoh ? 'on' : ''; });
      if (up) restartClass(this.kaypoh, 'bump');
    }
    const v = 'valuation' in s ? s.valuation : p.valuation, u = 'users' in s ? s.users : p.users;
    if (v !== p.valuation || u !== p.users) {
      p.valuation = v; p.users = u;
      const key = `${v ? fmtCompact(v) : ''}|${u ?? ''}`; // (what the line shows: hype's small bumps don't open it)
      if (key !== p.biz) {
        p.biz = key; this._biz(true);
        if (key !== '|') restartClass(this.biz, 'bump');
        clearTimeout(this._timers.biz); this._timers.biz = setTimeout(() => this._biz(false), 3500);
      }
    }
    if (s.health != null) {
      const h = Math.max(0, Math.round(s.health));
      if (h !== p.health) { this.hp.lastChild.textContent = String(h); this.hp.classList.toggle('low', h <= 35); p.health = h; }
    }
    if (s.armor != null) {
      const a = Math.max(0, Math.round(s.armor));
      if (a !== p.armor) { this.ar.lastChild.textContent = String(a); this.ar.classList.toggle('vc-hidden', a <= 0); p.armor = a; }
    }
    if (s.wanted != null) {
      const w = Math.max(0, Math.min(5, Math.round(s.wanted)));
      if (w !== p.wanted) {
        const up = p.wanted != null && w > p.wanted;
        this.starEls.forEach((e, i) => {
          e.className = i < w ? 'on' : 'off';
          if (up && i < w) e.classList.add('flash');
        });
        this.stars.style.visibility = w > 0 || this.showEmptyStars ? 'visible' : 'hidden';
        p.wanted = w;
      }
    }
    // Vice City: the stars blink while the police search for you (out of their sight)
    if ('wantedFlash' in s && !!s.wantedFlash !== p.wantedFlash) { p.wantedFlash = !!s.wantedFlash; this.stars.classList.toggle('search', p.wantedFlash); }
    const icon = s.weaponIcon || p.weaponIcon || 'fist';
    if (icon !== p.weaponIcon) { this.weapon.innerHTML = ICONS[icon] || ICONS.fist; p.weaponIcon = icon; }
    const n = s.weaponCount || 0; // (durians in hand)
    if (n !== p.weaponCount) { p.weaponCount = n; if (n) this.weapon.dataset.n = `×${n}`; else delete this.weapon.dataset.n; }
    if ('inVehicle' in s || 'speedKmh' in s) {
      const show = !!s.inVehicle && s.speedKmh != null && this.visible;
      this.speedo.classList.toggle('off', !show);
      if (show) {
        const k = Math.round(Math.abs(s.speedKmh));
        const vn = s.vehicleName || '';
        if (k !== p.kmh || vn !== p.vn) {
          this.speedo.innerHTML = `${vn ? `<span class="veh">${vn}</span>` : ''}${k}<small>KM/H</small>`;
          p.kmh = k; p.vn = vn;
        }
      }
    }
  }

  _biz(open) {
    const { valuation: v, users: u } = this.prev, parts = [];
    if (v) parts.push(`<span class="v">${open ? 'Valuation' : 'Val'} <b>${fmtCompact(v)}</b></span>`);
    if (u != null) parts.push(`<span class="u">${open ? `Users <b>${fmtInt(u)}</b>` : `<b>${fmtCount(u)}</b> users`}</span>`);
    this.biz.innerHTML = parts.join('<i>·</i>');
    this.biz.classList.toggle('vc-hidden', !parts.length);
    this.biz.classList.toggle('open', open);
  }

  _flight(s) {
    if ('altitude' in s) this.flight.setFlying(s.altitude != null);
    if (this.flight.on && s.altitude != null) this.flight.update(s);
  }

  _flash(elm, html, ms, key, then) {
    elm.innerHTML = html;
    elm.classList.add('vc-show');
    clearTimeout(this._timers[key]);
    this._timers[key] = setTimeout(() => { elm.classList.remove('vc-show'); then?.(); }, ms);
  }
  _unflash(elm, key) { clearTimeout(this._timers[key]); elm.classList.remove('vc-show'); }
  /** the district's name, when nothing else wants the column under the cash (ui/attention.js) */
  flashZone(name) { if (this.visible && name) this.attention.request('zone', name); }
  flashRadio(name, color = '#ff8fd0') {
    if (!this.visible) return;
    this.radio.style.color = color;
    this._flash(this.radio, `${name}${name === 'Radio Off' ? '' : '<small>now playing</small>'}`, 3500, 'radio');
  }
}
