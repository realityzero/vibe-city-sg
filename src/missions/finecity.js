// "Fine City": Singapore's enforcement as a running gag with teeth. The enforcement cameras at the big junctions
// (entities/wanted.js) clock speeders — a white flash and a stamped ticket (S$150 and 4 demerit points at 1-20 km/h
// over, more beyond); running a red costs 12 points, leaning on the horn by a hospital and jaywalking across a main road
// small fines. A fine comes off the cash at once, into debt if need be (the counter goes red; whatever is earned next
// pays it back). Demerit points stay on the licence (`progress.licence`, saved; the HUD's meter): at 24 it is suspended,
// and from then on any enforcement camera that sees the player at the wheel reports him — a wanted star — until it is
// reinstated at an AXS kiosk (missions/axs.js). Every fine goes into stats.fines and is announced ('fined' event); the
// ERP gantries (extras.js) drop a −S$ floater off the cash counter. Free roam only (story missions, Claudia's autopilot
// and police chases have their own rules), except a job that asks for the rules (`enforce`, with its own slow `zones`:
// the Fine City Getaway, where the points go on Uncle Ah Seng's licence, not the player's). The cold open's staged speed
// trap (speedTrap()) is a warning letter.
import * as THREE from 'three';

const LIMIT = 70;            // km/h at the enforcement cameras
const CAM_R = 26;            // m: a camera's speed trap
const SEEN_R = 32;           // m: a camera sees who is at the wheel (its witness range)
const LANE_HZ = 10;          // red-light / jaywalk checks a second
const HOSPITAL_R = 140;      // m of quiet around a hospital
// [km/h over the limit, fine, demerit points] (light vehicles); beyond the last tier it's a court case
const SPEEDING = [[20, 150, 4], [30, 200, 6], [40, 300, 8]];
export const SUSPEND_AT = 24; // demerit points that suspend a licence
const FLASH_T = 0.14;        // s the camera flash lights the street
const _at = new THREE.Vector3();

export class FineCity {
  constructor(game) {
    this.game = game;
    this.hospitals = (game.city.data.pois || []).filter(p => p.k === 'hospital').map(p => ({ x: p.x, z: p.z, n: p.n }));
    this.camT = 0;           // s until any camera may flash again (one ticket at a time)
    this.redT = 0; this.walkT = 0; this.hornT = 0;
    this.suspT = 0;          // s until a camera reports a suspended driver again
    this.laneT = 0;
    this.app = null; this.appS = 0; // the signalised lane the car is on, and how far along it (its stop line is at s1)
    this.flashT = 0;
    this.camFined = new Map(); // camera -> time its 30 s rest ends
    this.enforce = false;    // a mission wants the rules applied to it
    this.zones = [];         // { x, z, r, limit, name }: slow zones (km/h) a mission adds
    this.zoneT = 0;          // s spent over a zone's limit
    this._near = []; this._hit = { lane: null, s: 0 };
    // stepping out of a car where it stopped isn't jaywalking: a few seconds to reach the kerb
    game.events.on('exitVehicle', () => { this.walkT = Math.max(this.walkT, 8); });
    addEventListener('keydown', e => {
      if (e.code !== 'KeyH' || e.repeat || e.__cheatTyping || e.__uiHandled) return;
      const v = game.player?.vehicle;
      if (v && !v.isAircraft && !v.isBoat && v.type !== 'police' && game.player.controlsEnabled) this.honk();
    });
  }

  /** the player's driving licence: { points, suspended } (part of the save) */
  get licence() { return (this.game.progress.licence ||= { points: 0, suspended: false }); }

  /** a fine: cash (into debt if need be), the stats, demerit points on the licence (not in a job: there they are its
   *  own business), the ticket (flash: a camera took the picture, lit from `at`; warning: a letter, nothing to pay; by:
   *  who issues it, if not the Traffic Police; stamp: across it, if not FINE CITY) */
  charge(what, amount, detail, { flash = false, at = null, points = 0, warning = false, by, stamp } = {}) {
    const g = this.game;
    if (!warning) {
      g.money -= amount;
      g.progress.stats.fines += amount;
      g.events.emit('fined', { what, amount, points, x: g.player.position.x, z: g.player.position.z });
      if (points && !this.enforce) this.demerit(points);
      g.ui.floater(`−S$${amount.toLocaleString('en-US')}`);
    }
    g.ui.ticket({ what, amount, detail, flash, warning, by, stamp });
    g.audio?.sfx?.(flash ? 'camera_flash' : 'stamp', { volume: 0.9 });
    if (flash) setTimeout(() => g.audio?.sfx?.('stamp', { volume: 0.8 }), 380);
    if (flash && at) this.strobe(at);
  }

  /** the camera's strobe lights the car for a moment (fx's one reusable point light, white for the occasion) */
  strobe(at) {
    const L = this.game.fx?.flash; if (!L) return;
    L.color.setHex(0xeef4ff); L.position.copy(at); this.game.fx.flashT = FLASH_T;
    this.flashT = FLASH_T;
  }

  /** points on the licence; at SUSPEND_AT it is suspended (the HUD meter turns red, the cameras start reporting him) */
  demerit(points) {
    const L = this.licence, g = this.game;
    L.points = Math.min(SUSPEND_AT + 12, L.points + points);
    if (!L.suspended && L.points >= SUSPEND_AT) {
      L.suspended = true;
      g.events.emit('licenceSuspended', L.points);
      setTimeout(() => g.ui.help(`<b>Licence suspended</b> · ${L.points} demerit points. Every enforcement camera that sees you driving now calls the Traffic Police. Reinstate it at an <u>AXS</u> kiosk.`, 9000), 2600);
    }
    g.save();
  }

  /** an AXS kiosk reinstated the licence: a clean record */
  reinstate() { const L = this.licence; L.points = 0; L.suspended = false; this.game.save(); }

  /** the ERP gantry beep's floater (the deduction itself is extras.js's) */
  erp(price) { this.game.ui.floater(`ERP −S$${price.toFixed(2)}`, 'erp'); }

  /** the cold open's first-drive speed trap: a mobile camera on the straight (any speed over `limit` km/h). A story
   *  mission never fines: the first-time visitor gets a warning letter */
  speedTrap(limit = 50) {
    const v = this.game.player.vehicle; if (!v) return false;
    const kmh = Math.round(v.speed * 3.6); if (kmh <= limit) return false;
    this.speeding(kmh, limit, _at.set(0, 0, -6).applyQuaternion(v.quaternion).add(v.position).setY(v.position.y + 2.5), true);
    return true;
  }

  speeding(kmh, limit, at, warning = false) {
    const tier = SPEEDING.find(t => kmh - limit <= t[0]), amount = tier ? tier[1] : 1000, points = tier ? tier[2] : 12;
    const detail = warning ? `${kmh} km/h in a ${limit} zone · first offence: <b>warning letter</b>. Next time S$${amount} and ${points} demerit points.`
      : tier ? `${kmh} km/h in a ${limit} zone · <b>${points} demerit points</b>` : `${kmh} km/h in a ${limit} zone · <b>12 points</b>, see you in court`;
    this.charge('Speed camera', amount, detail, { flash: true, at, points, warning });
  }

  honk() {
    const g = this.game, p = g.player.position;
    if (!this.free() || this.hornT > 0) return;
    const h = this.hospitals.find(h => Math.hypot(h.x - p.x, h.z - p.z) < HOSPITAL_R);
    if (!h) return;
    this.hornT = 90;
    setTimeout(() => this.charge('Horn near a hospital', 70, `${h.n || 'Hospital'} · patients are <b>healing</b> lah`), 450);
  }

  /** fines apply in free roam (or in a job that enforces them), with the controls in the player's hands (not Claudia's
   *  autopilot) and no police on him */
  free() {
    const g = this.game, P = g.player;
    return (this.enforce || !g.missions.active && !g.activities?.busy) && g.wanted.stars === 0 && P.controlsEnabled && !P.autopilot && !g.cameraRig.override;
  }

  update(dt) {
    const g = this.game, P = g.player;
    if (this.flashT > 0 && (this.flashT -= dt) <= 0) g.fx?.flash.color.setHex(0xffaa55); // (back to explosion orange)
    this.camT -= dt; this.redT -= dt; this.walkT -= dt; this.hornT -= dt; this.suspT -= dt;
    if (!this.free() || P.state === 'dead') { this.app = null; return; }
    const v = P.vehicle, car = v && !v.isBoat && !v.isAircraft && !v.exploded;
    const px = P.position.x, pz = P.position.z;
    if (car && this.suspended(v, px, pz)) { this.app = null; return; } // (reported: the police have him now)
    // speed cameras
    if (car && this.camT <= 0 && v.speed * 3.6 > LIMIT + 1) {
      for (const c of g.wanted.cameras || []) {
        const dx = c.x - px, dz = c.z - pz;
        if (dx * dx + dz * dz > CAM_R * CAM_R || (this.camFined.get(c) || 0) > performance.now()) continue;
        this.camFined.set(c, performance.now() + 30000); this.camT = 6;
        this.speeding(Math.round(v.speed * 3.6), LIMIT, _at.set(c.x, 4.8, c.z));
        break;
      }
    }
    if (car && this.zones.length) this.slowZones(v, px, pz, dt);
    if ((this.laneT -= dt) > 0) return;
    this.laneT = 1 / LANE_HZ;
    if (car) this.redLight(v, px, pz);
    else { this.app = null; if (P.state === 'foot' && !P.swimming && this.walkT <= 0) this.jaywalk(px, pz); }
  }

  /** At the wheel on a suspended licence (free roam), in sight of an enforcement camera: it reports him — a wanted star,
   *  and the Traffic Police come out on their bikes. True if it did. */
  suspended(v, px, pz) {
    if (this.enforce || !this.licence.suspended || this.suspT > 0 || v.speed < 2) return false;
    for (const c of this.game.wanted.cameras || []) {
      const dx = c.x - px, dz = c.z - pz;
      if (dx * dx + dz * dz > SEEN_R * SEEN_R) continue;
      this.suspT = 20;
      this.strobe(_at.set(c.x, 4.8, c.z));
      this.game.audio?.sfx?.('camera_flash', { volume: 0.9 });
      this.game.wanted.add(1, 'Driving under suspension — an enforcement camera reported you');
      return true;
    }
    return false;
  }

  // A slow zone (a hospital's): more than a moment over its limit is a ticket, then it leaves you be for a while.
  slowZones(v, px, pz, dt) {
    const kmh = v.speed * 3.6;
    for (const Z of this.zones) {
      if ((Z.x - px) ** 2 + (Z.z - pz) ** 2 > Z.r * Z.r) continue;
      if (kmh <= Z.limit + 2) { this.zoneT = 0; return; }
      if ((this.zoneT += dt) < 0.7 || this.camT > 0) return;
      this.zoneT = 0; this.camT = 8;
      this.charge(`${Z.name} zone`, 150, `${Math.round(kmh)} km/h in a ${Z.limit} zone · <b>4 demerit points</b>`, { flash: true, at: _at.copy(v.position).setY(v.position.y + 4.5), points: 4 });
      return;
    }
    this.zoneT = 0;
  }

  // Through a red: on a signalised lane, the car went over its stop line (s1: lanes run on into the junction) while
  // the lane showed red. Only real approaches count: the stubs between the nodes of a big junction have signals of
  // their own, out of step with the one you just crossed on green.
  redLight(v, px, pz) {
    const g = this.game, net = g.roadnet, q = v.quaternion;
    const fx = -2 * (q.x * q.z + q.w * q.y), fz = -(1 - 2 * (q.x * q.x + q.y * q.y)), fl = Math.hypot(fx, fz) || 1;
    const h = this.laneUnder(px, pz, fx / fl, fz / fl, 2.6);
    if (!h || !net.nodes[h.lane.to].signal || h.lane.s1 - h.lane.s0 < 25) { this.app = null; return; }
    const L = h.lane;
    if (L === this.app && this.appS < L.s1 && h.s >= L.s1 + 0.5 && v.speed > 3 && this.redT <= 0 && net.signalFor(L) === 'red') {
      this.redT = 25;
      L.path.sample(L.s1, _at);
      this.charge('Red-light camera', 400, `Ran a red at ${Math.round(v.speed * 3.6)} km/h · <b>12 demerit points</b>`, { flash: true, at: _at.setY(4.8), points: 12 });
    }
    this.app = L; this.appS = h.s;
  }

  // Jaywalking: on foot on a main road's carriageway, mid-block, with traffic coming.
  jaywalk(px, pz) {
    const g = this.game, h = this.laneUnder(px, pz, 0, 0, 1.8);
    if (!h || h.lane.cls > 3 || h.s < h.lane.s0 + 12 || h.s > h.lane.s1 - 12) return;
    for (const c of g.traffic.cars) {
      if (c.speed < 4 || Math.abs(c.pos.x - px) > 35 || Math.abs(c.pos.z - pz) > 35) continue;
      this.walkT = 120;
      g.bark('nearmiss', c.pos, 2, { text: 'Eh, this one zebra crossing leh!' });
      this.charge('Jaywalking', 20, 'First offence. The crossing is <b>right there</b>.');
      return;
    }
  }

  /** the lane whose centre line passes within maxD of (x,z) — running along (fx,fz) unless that's zero — or null.
   * The result object is reused. */
  laneUnder(x, z, fx, fz, maxD) {
    let best = null, bd = maxD * maxD, bs = 0;
    for (const l of this.game.roadnet.lanesNear(x, z, 12, this._near)) {
      const P = l.path.st.xyz, o = l.path.o, n = l.path.n;
      for (let i = 0; i < n - 1; i++) {
        const q = (o + i) * 3, ax = P[q], az = P[q + 2], dx = P[q + 3] - ax, dz = P[q + 5] - az, L2 = dx * dx + dz * dz || 1;
        if ((fx || fz) && dx * fx + dz * fz < 0.7 * Math.sqrt(L2)) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)), ex = ax + dx * t - x, ez = az + dz * t - z, d2 = ex * ex + ez * ez;
        if (d2 < bd) { bd = d2; best = l; bs = l.path.arc(i) + Math.sqrt(L2) * t; }
      }
    }
    if (!best) return null;
    this._hit.lane = best; this._hit.s = bs;
    return this._hit;
  }
}
