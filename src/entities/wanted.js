// Wanted level (SPF): heat from witnessed crimes, the police response, busted logic.
// The stars bring units: at one the Traffic Police on their motorcycles, from two patrol cars, from three the Air Wing
// and roadblocks across the road ahead. A unit out of reach drives the lane graph — an A* route to where the player is
// (replanned as he moves), steered by PathDriver with the autopilot's gap behind the traffic, and the car ahead pulls
// over for the siren. Within ~45 m, with him in sight, it goes for him directly: a PIT on his rear quarter when it
// draws alongside at speed, boxing him in (front, back, sides) once he slows. Out of every unit's sight the stars
// blink and the search starts: a circle round where he was last seen flashes on the radar, the units comb it, and out
// of it long enough the stars clear. SPF control's chatter runs as subtitles (text only).
import * as THREE from 'three';
import { Vehicle } from './vehicle.js';
import { Aircraft } from './aircraft.js';
import { PathDriver } from './aiDriver.js';
import { createVehicleModel } from './vehicles/index.js';
import { CROWD_ANIM as A, CROWD_ACC, HAIR } from './humanoid/index.js';
import { districtAt } from '../ui/districts.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// units per star: [motorcycles, patrol cars]
const FORCE = [[0, 0], [2, 0], [1, 2], [1, 3], [1, 4], [2, 4]];
const CLOSE = 45;            // m: nearer than this, with him in sight, a unit drives at him instead of the lane graph
const SIGHT = 120;           // m a unit sees (buildings and bridges in the way block it)
const HELI_SIGHT = 130;      // m across the ground the Air Wing sees from above
const LOST = 4;              // s out of every unit's sight before the search starts
const SPAWN = [110, 260];    // m from the player (or the search area) new units appear, out of view
const ROADBLOCK_EVERY = 24;  // s between roadblocks at 3+ stars
const BOX = [[6, 0], [-6, 0], [0, 3.2], [0, -3.2]]; // boxing him in: [m ahead, m to his right] per unit
const _p = new THREE.Vector3(), _f = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion();
const _o = { x: 0, y: 0, z: 0 }, _d = { x: 0, y: 0, z: 0 }, _dl = new THREE.Vector3(), _dr = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = THREE.MathUtils.clamp;

// SPF control on the radio: {road}, {dir}, {veh}, {d} (district), {pl} (call sign)
const CHATTER = {
  start: ['All units, all units: {veh} {dir} on {road}. Driver failed to stop.', 'Control to all stations: suspect in a {veh}, {road}, heading {dir}. Proceed with caution.'],
  bikes: ['{pl} in pursuit on {road}, {dir}. Suspect not stopping, over.', '{pl}: suspect weaving on {road}. Request backup lah.'],
  cars: ['Patrol cars responding to {road}. Box him in, don\'t chase him into a hawker centre.', 'Fast Response Car joining on {road}. ETA one minute, maybe two if got ERP.'],
  heli: ['Air Wing overhead. We have eyes on the suspect.', 'Police helicopter on station over {d}. Spotlight ready.'],
  roadblock: ['Roadblock up on {road}. He won\'t get through.', 'Units setting up a roadblock on {road}. Cones also deployed.'],
  pit: ['Attempting PIT manoeuvre on {road}.', 'Going for the rear quarter. Hold on!'],
  box: ['Box him in! Box him in!', 'Suspect slowing on {road}. All units close in.'],
  lost: ['Lost visual near {road}. Set up a search perimeter.', 'Suspect out of sight in {d}. Search the area, check the void decks.'],
  spotted: ['Visual! Suspect on {road}, heading {dir}.', 'Got him again, {road}. Moving {dir}.'],
  clear: ['Suspect has left the search area. All units resume patrol.', 'Negative contact. Stand down. Somebody update the KPI.'],
  suspended: ['Driver\'s licence is suspended, and he is still driving. Wah, steady.'],
};

class PoliceUnit {
  constructor(game, kind, pos, yaw) {
    const bike = kind === 'bike';
    this.game = game; this.kind = kind;
    this.v = new Vehicle(game, bike ? 'bike_police' : 'police', { position: pos, yaw, model: bike ? createVehicleModel('bike_police', { lod: 'high', rider: true }) : undefined });
    this.v.sirenOn = true; this.v.driver = 'ai'; this.v.locked = true;
    game.vehicles.push(this.v);
    if (game.audio?.createEngine) this.v.engine = game.audio.createEngine({ type: bike ? 'bike' : 'police' });
    this.drv = new PathDriver(game, this.v, [[pos.x, pos.z], [pos.x - Math.sin(yaw) * 30, pos.z - Math.cos(yaw) * 30]], { speed: bike ? 0.85 : 0.8, aggression: 1, follow: true });
    this.mode = 'route';          // 'route' (the lane graph) | 'chase' (straight at him) | 'leave'
    this.routeT = 0;              // s until the route is planned again
    this.aim = new THREE.Vector3(); this.aimV = 0; this.hold = false; // chase: where to, how fast, stop there
    this.tactic = null; this.tacticT = 0; // 'pit' (line up, then 'turn' in) | 'box'
    this.seenT = 99;              // s since this unit last saw him
    this.dist = 1e9; this.slowT = 0; this.stuck = 0; this.reverseT = 0; this.yieldT = Math.random() * 0.5;
    this.ob = { x: pos.x, z: pos.z, r: bike ? 0.6 : 1.2 }; // (traffic waits for it)
    this.ctl = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  }
  /** steer at this.aim (inside the fixed step, from the simulated body) */
  chase(h) {
    const v = this.v, t = v.body.translation(), r = v.body.rotation(), P = this.game.physics;
    _f.set(0, 0, -1).applyQuaternion(_q.set(r.x, r.y, r.z, r.w)); _f.y = 0; _f.normalize();
    const dx = this.aim.x - t.x, dz = this.aim.z - t.z, dist = Math.hypot(dx, dz);
    let ang = Math.atan2(_f.x * dz - _f.z * dx, _f.x * dx + _f.z * dz); // + = aim to the right
    // keep off walls and parked things (not the player's car: that is what it is driving at)
    const look = 6 + v.speed * 0.6;
    _o.x = t.x; _o.y = t.y + 0.8; _o.z = t.z;
    _dl.set(_f.x * 0.94 - _f.z * 0.34, 0, _f.z * 0.94 + _f.x * 0.34); _dr.set(_f.x * 0.94 + _f.z * 0.34, 0, _f.z * 0.94 - _f.x * 0.34);
    const hl = P.raycast(_o, _dl, look), hr = P.raycast(_o, _dr, look); // (the static city only)
    if (hl && (!hr || hl.toi < hr.toi)) ang -= 0.6 * (1 - hl.toi / look);
    if (hr && (!hl || hr.toi < hl.toi)) ang += 0.6 * (1 - hr.toi / look);
    let steer = clamp(-ang * 1.8, -1, 1);
    const sp = Math.max(0, v.forwardSpeed), want = this.hold && dist < 2 ? 0 : this.aimV;
    let thr = sp < want ? (Math.abs(ang) > 1.4 && dist > 10 ? 0.6 : 1) : 0, brk = sp > want + 1.5 || (this.hold && dist < 2) ? 1 : 0;
    if (thr > 0.3 && v.speed < 1) this.stuck += h; else this.stuck = Math.max(0, this.stuck - h);
    if (this.stuck > 1.6) { this.reverseT = 1.3; this.stuck = 0; }
    if (this.reverseT > 0) { this.reverseT -= h; thr = 0; brk = 1; steer = -steer; }
    const c = this.ctl; c.throttle = thr; c.brake = brk; c.steer = steer; c.handbrake = this.hold && dist < 2 && sp < 2;
    v.setDriverControls(c, h);
  }
  dispose() { const i = this.game.vehicles.indexOf(this.v); if (i >= 0) this.game.vehicles.splice(i, 1); this.v.dispose(); }
  /** a wreck stays where it is (Game.cleanupVehicles lets it go once far behind) */
  wreck() { this.v.driver = null; this.v.sirenOn = false; this.v.transient = true; this.v.setDriverControls({ throttle: 0, brake: 1, steer: 0, handbrake: true }, 0.016); }
}

// SPF Air Wing: circles above the player (or the search area) at 3+ stars, searchlight at night
class PoliceHeli {
  constructor(game, pos) {
    this.game = game;
    this.v = new Aircraft(game, 'heli_police', { position: pos, yaw: 0 });
    this.v.driver = 'ai'; this.v.locked = true; this.v.rpm = 1;
    game.vehicles.push(this.v);
    if (game.audio?.createEngine) this.v.engine = game.audio.createEngine({ type: 'heli' });
    this.phase = Math.random() * 6;
    this.ctl = { throttle: 0, brake: 0, strafe: 0, steer: 0, up: false, down: false };
  }
  update(dt, target) {
    const v = this.v, p = v.position, c = this.ctl;
    this.phase += dt * 0.25;
    const gx = target.x + Math.cos(this.phase) * 45, gy = Math.max(target.y, 0) + 55, gz = target.z + Math.sin(this.phase) * 45;
    const lv = v.body.linvel();
    let wx = (gx - p.x) * 0.35, wz = (gz - p.z) * 0.35; const wl = Math.hypot(wx, wz); if (wl > 28) { wx *= 28 / wl; wz *= 28 / wl; }
    const dvx = wx - lv.x, dvz = wz - lv.z;
    _f.set(0, 0, -1).applyQuaternion(v.quaternion); _f.y = 0; _f.normalize();
    const fc = clamp((dvx * _f.x + dvz * _f.z) * 0.12, -1, 1), rc = clamp((dvx * -_f.z + dvz * _f.x) * 0.12, -1, 1);
    const tx = target.x - p.x, tz = target.z - p.z, tl = Math.hypot(tx, tz) || 1;
    const yawErr = Math.atan2(_f.x * tz / tl - _f.z * tx / tl, _f.x * tx / tl + _f.z * tz / tl);
    c.throttle = Math.max(0, fc); c.brake = Math.max(0, -fc); c.strafe = rc; c.steer = clamp(-yawErr * 1.5, -1, 1); c.up = p.y < gy - 3; c.down = p.y > gy + 3;
    v.setDriverControls(c, dt);
  }
  dispose() { const i = this.game.vehicles.indexOf(this.v); if (i >= 0) this.game.vehicles.splice(i, 1); this.v.dispose(); }
}

export class Wanted {
  constructor(game) {
    this.game = game;
    this.spot = new THREE.SpotLight(0xe8f0ff, 0, 220, 0.2, 0.6, 1);
    game.scene.add(this.spot, this.spot.target);
    this.level = 0;
    this.units = [];
    this.roadblocks = [];
    this.bustT = 0;
    this.spawnT = 0;
    this.blockT = ROADBLOCK_EVERY / 2;
    this.enabled = true;
    this.suppress = 0;           // missions can block police temporarily
    this.unseenT = 0;            // s since any unit (or the Air Wing) saw him
    this.lastSeen = new THREE.Vector3();
    this.area = { x: 0, z: 0, r: 0, on: false, outT: 0 }; // the search area (radar circle)
    this.sightI = 0;              // (whose line of sight is tested this frame)
    this.sayT = 0; this.said = new Map();
    this.cap = (game.peds?.maxWalkers ?? 150) < 100 ? 4 : 6; // (a phone runs fewer physics cars)
    this._near = []; this._vel = new THREE.Vector3(); this._fwd = new THREE.Vector3(0, 0, -1);
    this.buildCameras();
    game.physics.onStep(h => this.step(h));
  }

  get searching() { return this.area.on; }

  // Red-light / enforcement cameras (Singapore has them at busy junctions): about one in ten signalised junctions on
  // the bigger roads, on a pole at the corner. They see crimes within ~32 m.
  buildCameras() {
    const net = this.game.roadnet, cams = [];
    const h = i => { const v = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
    for (const n of net.nodes) {
      if (!n.signal || !n.edges.some(e => e.c <= 3) || h(n.id) > 0.1) continue;
      const sw = net.nearestSidewalk(n.x + 4, n.z + 4, 30);
      if (!sw) continue;
      cams.push({ x: sw.pos.x, z: sw.pos.z, r: 32 });
    }
    this.cameras = cams;
    if (!cams.length) return;
    const pole = new THREE.CylinderGeometry(0.07, 0.09, 5.2, 6).translate(0, 2.6, 0);
    const arm = new THREE.BoxGeometry(0.08, 0.08, 0.9).translate(0, 5.0, -0.4);
    const box = new THREE.BoxGeometry(0.34, 0.3, 0.62).translate(0, 4.85, -0.85);
    const geo = mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed(), box.toNonIndexed()]);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x8f969c, roughness: 0.45, metalness: 0.6 }), cams.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    cams.forEach((c, i) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), h(i + 7) * Math.PI * 2); m.compose(new THREE.Vector3(c.x, 0, c.z), q, new THREE.Vector3(1, 1, 1)); mesh.setMatrixAt(i, m); });
    mesh.name = 'enforcementCameras';
    this.game.scene.add(mesh);
  }

  /** can someone at `from` (eye height `eye`) see `pos` within `range`? Buildings and bridges block the view. */
  sees(from, pos, range, eye = 1.4) {
    const dx = pos.x - from.x, dz = pos.z - from.z, dy = (pos.y + 1) - (from.y + eye), L = Math.hypot(dx, dy, dz);
    if (L > range) return false;
    if (L < 6) return true;
    _o.x = from.x; _o.y = from.y + eye; _o.z = from.z; _d.x = dx / L; _d.y = dy / L; _d.z = dz / L;
    return !this.game.physics.raycast(_o, _d, L - 1.5);
  }

  /** Who saw a crime at `pos`? A police car or motorcycle (pursuing, at a roadblock, or in traffic), the Air Wing with a
   * clear line of sight, or an enforcement camera covering the spot — GTA rules: no witness, no stars. */
  witness(pos) {
    for (const u of this.units) if (!u.v.exploded && this.sees(u.v.position, pos, 110)) return 'police';
    for (const rb of this.roadblocks) for (const v of rb.cars) if (!v.exploded && this.sees(v.position, pos, 110)) return 'police';
    if (this.heli && !this.heli.v.exploded && this.sees(this.heli.v.position, pos, 260, -1.5)) return 'police';
    for (const c of this.game.traffic?.cars || []) if (c.type === 'police' && c.state === 'drive' && this.sees(c.pos, pos, 75)) return 'police';
    for (const cam of this.cameras || []) if (Math.hypot(pos.x - cam.x, pos.z - cam.z) < cam.r) return 'camera';
    return null;
  }

  /** a crime: raises the wanted level only if it was witnessed (see witness()); returns who saw it */
  crime(amount, reason, pos) {
    if (!this.enabled || this.suppress > 0 || !pos) return null;
    const w = this.witness(pos);
    if (w) this.add(amount, w === 'camera' ? `${reason} — caught on an enforcement camera` : `${reason} — the police saw that`);
    return w;
  }
  get stars() { return Math.min(5, Math.floor(this.level + 1e-6)); }
  add(amount, reason) {
    if (!this.enabled || this.suppress > 0) return;
    const before = this.stars;
    this.level = Math.min(5, this.level + amount);
    const P = this.game.player.position;
    this.lastSeen.copy(P); this.unseenT = -12; this.area.on = false; // (they know where he is: time to get eyes on him)
    if (this.stars > before) {
      this.game.audio?.sfx?.('wanted_up');
      if (reason) this.game.ui?.toast?.(`WANTED: ${reason}`);
      this.say(before === 0 ? (/suspension/.test(reason || '') ? 'suspended' : 'start') : this.stars === 2 ? 'cars' : this.stars === 3 ? 'heli' : 'start', true);
    }
  }
  clear() {
    this.level = 0; this.bustT = 0; this.area.on = false; this.unseenT = 0;
    for (const u of this.units) u.dispose(); this.units = [];
    for (const rb of this.roadblocks) this.dropRoadblock(rb); this.roadblocks = [];
    this.heli?.dispose(); this.heli = null; this.spot.intensity = 0;
  }

  // ---------------------------------------------------------------- the frame
  update(dt) {
    const game = this.game, player = game.player;
    if (!player) return;
    if (this.suppress > 0) this.suppress -= dt;
    this.sayT -= dt;
    const pp = player.position, pv = player.vehicle, stars = this.stars;
    if (pv) { const lv = pv.body.linvel(); this._vel.set(lv.x, 0, lv.z); } else this._vel.set(0, 0, 0);
    if (this._vel.lengthSq() > 4) this._fwd.copy(this._vel).normalize(); else this._fwd.set(-Math.sin(player.facing || 0), 0, -Math.cos(player.facing || 0));
    this.spawn(dt, stars);
    this.sight(dt, stars);
    // each unit: what it does, the route it drives (one route planned a frame: the most overdue)
    let nearest = 1e9, due = null;
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i], v = u.v;
      u.dist = v.position.distanceTo(pp);
      u.seenT += dt; u.routeT -= dt;
      if (v.exploded || v.health < 0) { u.wreck(); this.units.splice(i, 1); continue; }
      const gone = u.dist > 460 || (u.mode === 'leave' && u.dist > 90 && !game.traffic.seen(v.position));
      // stuck for good out of view: let it go (another comes)
      if (v.speed < 1.5 && u.mode !== 'chase') u.slowT += dt; else u.slowT = 0;
      if (gone || (u.slowT > 10 && u.dist > 60 && !game.traffic.seen(v.position))) { u.dispose(); this.units.splice(i, 1); continue; }
      nearest = Math.min(nearest, u.dist);
      const mode = stars === 0 ? 'leave' : !this.area.on && u.dist < CLOSE && u.seenT < 1.5 ? 'chase' : 'route';
      if (mode !== u.mode) { u.mode = mode; u.routeT = 0; if (mode === 'leave') v.sirenOn = false; }
      if (u.mode === 'chase') this.tactics(u, dt);
      else if (u.routeT <= 0 && (!due || u.routeT < due.routeT)) due = u;
      // cars ahead pull over for the siren; traffic waits for the unit
      if (v.sirenOn && (u.yieldT -= dt) <= 0) { u.yieldT = 0.5; _f.set(0, 0, -1).applyQuaternion(v.quaternion); game.traffic.yieldTo(v.position.x, v.position.z, _f.x, _f.z); }
      u.ob.x = v.position.x; u.ob.z = v.position.z; game.traffic.obstacles?.push(u.ob);
    }
    if (due) this.route(due);
    this.updateRoadblocks(dt, stars);
    this.updateHeli(dt, stars);
    this.search(dt, stars);
    // busted: police close and player (nearly) stationary
    if (stars > 0 && nearest < 7 && player.speed < 1.6) this.bustT += dt; else this.bustT = Math.max(0, this.bustT - dt);
    if (this.bustT > (pv ? 2.5 : 1.5)) { this.bustT = 0; game.events.emit('playerBusted'); }
  }

  /** the fixed step: units on the lane graph steer by PathDriver, the ones chasing straight at their aim */
  step(h) {
    for (const u of this.units) {
      if (u.v.exploded) continue;
      if (u.mode === 'chase') u.chase(h); else u.drv.update(h);
    }
  }

  /** new units as the stars ask for them (one every 2.5 s), out of view on a road towards him (or the search area) */
  spawn(dt, stars) {
    if ((this.spawnT -= dt) > 0 || stars === 0) return;
    this.spawnT = 2.5;
    let bikes = 0, cars = 0;
    for (const u of this.units) if (u.mode !== 'leave') { if (u.kind === 'bike') bikes++; else cars++; }
    const [wb, wc] = FORCE[stars], kind = bikes < wb ? 'bike' : cars < wc ? 'car' : null;
    if (!kind || this.units.length >= this.cap) return;
    const g = this.game, c = this.area.on ? this.area : g.player.position, cx = c.x, cz = c.z;
    const lanes = g.roadnet.lanesNear(cx, cz, SPAWN[1], this._near);
    for (let k = 0; k < 14 && lanes.length; k++) {
      const l = lanes[Math.floor(Math.random() * lanes.length)];
      if (l.cls > 5 || l.s1 - l.s0 < 14) continue;
      const p = l.path.sample(rnd(l.s0 + 5, l.s1 - 5), _p, _f), d = Math.hypot(p.x - cx, p.z - cz);
      if (d < SPAWN[0] || d > SPAWN[1] || (g.traffic.seen(p) && d < 180) || _f.x * (cx - p.x) + _f.z * (cz - p.z) < 0) continue;
      if (g.traffic.cars.some(o => o.pos.distanceTo(p) < 10) || g.vehicles.some(v => v.position.distanceTo(p) < 10)) continue;
      this.units.push(new PoliceUnit(g, kind, p.clone(), Math.atan2(-_f.x, -_f.z)));
      if (kind === 'bike' && stars === 1 && bikes === 0) this.say('bikes');
      return;
    }
  }

  /** who sees him: one unit's line of sight a frame (a unit right by him always does), the Air Wing from above */
  sight(dt, stars) {
    const pp = this.game.player.position;
    this.unseenT += dt;
    if (stars === 0) { this.unseenT = 0; return; }
    const n = this.units.length;
    if (n) {
      const u = this.units[this.sightI++ % n];
      if (u.dist < 8 || (u.dist < SIGHT && this.sees(u.v.position, pp, SIGHT))) u.seenT = 0;
    }
    let seen = false;
    for (const u of this.units) if (u.seenT < 0.6 && u.mode !== 'leave') seen = true;
    for (const rb of this.roadblocks) if (Math.hypot(rb.x - pp.x, rb.z - pp.z) < 40) seen = true;
    const H = this.heli?.v;
    if (H && !H.exploded && Math.hypot(H.position.x - pp.x, H.position.z - pp.z) < HELI_SIGHT && this.sees(H.position, pp, 400, -1.5)) seen = true;
    if (!seen) return;
    if (this.area.on) { this.area.on = false; this.say('spotted'); }
    this.unseenT = 0; this.lastSeen.copy(pp);
  }

  /** out of sight: the search area round where he was last seen; out of it long enough, and the stars clear */
  search(dt, stars) {
    const A = this.area, pp = this.game.player.position;
    if (stars === 0) { A.on = false; return; }
    if (!A.on && this.unseenT > LOST) {
      A.on = true; A.x = this.lastSeen.x; A.z = this.lastSeen.z; A.r = 60 + 25 * stars; A.outT = 0;
      for (const u of this.units) { u.routeT = 0; u.searchTo = null; }
      this.say('lost');
    }
    if (!A.on) return;
    if (Math.hypot(pp.x - A.x, pp.z - A.z) > A.r) A.outT += dt; else A.outT = Math.max(0, A.outT - dt * 2);
    if (A.outT > 4 + 2 * stars) {
      this.level = 0; A.on = false; this.bustT = 0;
      this.game.audio?.sfx?.('ui_back');
      this.game.ui.toast('You lost the police.');
      this.say('clear', true);
    }
  }

  /** Close in, in sight: aim and speed for the unit's tactic. He slows: box him in (in front, behind, then the sides).
   *  At speed, a car that draws alongside his rear lines up on the quarter and turns in (a PIT). Otherwise intercept. */
  tactics(u, dt) {
    const P = this.game.player, T = P.position, V = this._vel, F = this._fwd, sp = V.length();
    const rx = -F.z, rz = F.x, vp = u.v.position;
    const along = (vp.x - T.x) * F.x + (vp.z - T.z) * F.z, lat = (vp.x - T.x) * rx + (vp.z - T.z) * rz;
    u.hold = false;
    if (sp < 4) {
      // the slot: this unit's place among the ones chasing (bikes stand off a little)
      let k = 0; for (const o of this.units) { if (o === u) break; if (o.mode === 'chase') k++; }
      const [fa, fl] = BOX[k % 4], back = u.kind === 'bike' ? 1.5 : 0;
      u.aim.set(T.x + F.x * (fa + Math.sign(fa) * back) + rx * fl, 0, T.z + F.z * (fa + Math.sign(fa) * back) + rz * fl);
      u.aimV = clamp(u.aim.distanceTo(vp) * 0.9, 0, 12); u.hold = true;
      if (u.tactic !== 'box') { u.tactic = 'box'; if (k === 0 && P.vehicle) this.say('box'); }
      return;
    }
    if (u.tactic === 'box') u.tactic = null;
    if (u.tacticT > 0) u.tacticT -= dt;
    if (u.kind === 'car' && !u.tactic && u.tacticT <= 0 && P.vehicle && along > -12 && along < 1 && Math.abs(lat) < 5 && Math.abs(u.v.speed - sp) < 7) { u.tactic = 'pit'; u.side = Math.sign(lat) || 1; u.tacticT = 4; }
    if (u.tactic === 'pit' || u.tactic === 'turn') {
      const s = u.side;
      if (u.tactic === 'pit') {
        // line up beside his rear wheel...
        u.aim.set(T.x - F.x * 1.4 + rx * s * 1.9 + V.x * 0.35, 0, T.z - F.z * 1.4 + rz * s * 1.9 + V.z * 0.35); u.aimV = sp + 1.5;
        if (Math.abs(along + 1.4) < 1.6 && Math.abs(lat - s * 1.9) < 1.3) { u.tactic = 'turn'; u.tacticT = 0.9; this.say('pit'); }
        else if (u.tacticT <= 0 || along < -18) { u.tactic = null; u.tacticT = 3; }
      } else {
        // ...and turn into it
        u.aim.set(T.x - F.x * 1.2 - rx * s * 0.6 + V.x * 0.25, 0, T.z - F.z * 1.2 - rz * s * 0.6 + V.z * 0.25); u.aimV = sp + 4;
        if (u.tacticT <= 0) { u.tactic = null; u.tacticT = 3; }
      }
      return;
    }
    // intercept (a bike keeps on his tail instead of ramming)
    const lead = Math.min(1.2, u.dist / 30);
    if (u.kind === 'bike') { u.aim.set(T.x - F.x * 7 + V.x * lead, 0, T.z - F.z * 7 + V.z * lead); u.aimV = sp + 3 + Math.max(0, u.dist - 9) * 0.3; }
    else { u.aim.set(T.x + V.x * lead, 0, T.z + V.z * lead); u.aimV = 60; }
  }

  /** plan the unit's lane route: to him (a little ahead of where he is going), to a point of the search area, or (no
   *  stars) anywhere away */
  route(u) {
    const g = this.game, v = u.v, T = g.player.position, A = this.area;
    u.routeT = rnd(1.6, 2.4);
    _f.set(0, 0, -1).applyQuaternion(v.quaternion);
    let tx, tz;
    if (u.mode === 'leave') { const r = g.roadnet.randomRoute(v.position.x, v.position.z, 600, 5); if (r) u.drv.setRoute(r); u.routeT = 1e9; return; }
    if (A.on) {
      // combing it: a fresh point of the area once at the last one (the route there stands till then)
      const S = u.searchTo;
      if (S && !u.drv.done && Math.hypot(v.position.x - S.x, v.position.z - S.z) > 20) return;
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * A.r;
      (u.searchTo ||= new THREE.Vector3()).set(A.x + Math.cos(a) * r, 0, A.z + Math.sin(a) * r);
      tx = u.searchTo.x; tz = u.searchTo.z;
    } else { const lead = Math.min(2, u.dist / 40); tx = T.x + this._vel.x * lead; tz = T.z + this._vel.z * lead; }
    const pts = this.plan(v.position.x, v.position.z, _f.x, _f.z, tx, A.on ? 0 : T.y, tz);
    if (pts) u.drv.setRoute(pts);
    else { u.routeT = 0.5; u.searchTo = null; } // (no road reaches there: another point, soon)
  }

  /** the lane nearest (x, z) running along (fx, fz) (within 60° of it): { lane, s } (reused), or null */
  laneAt(x, z, fx, fz, r = 25) {
    let best = null, bs = 0, bd = Infinity;
    for (const l of this.game.roadnet.lanesNear(x, z, r, this._near)) {
      const P = l.path;
      for (let i = 0; i < P.n - 1; i++) {
        const ax = P.x(i), az = P.z(i), dx = P.x(i + 1) - ax, dz = P.z(i + 1) - az, L = Math.hypot(dx, dz) || 1, dot = (dx * fx + dz * fz) / L;
        if (dot < 0.5) continue;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / (L * L), 0, 1), e = Math.hypot(ax + dx * t - x, az + dz * t - z) + (1 - dot) * 6;
        if (e < bd && e < r) { bd = e; best = l; bs = P.arc(i) + L * t; }
      }
    }
    if (!best) return null;
    const o = this._at || (this._at = { lane: null, s: 0 }); o.lane = best; o.s = bs;
    return o;
  }

  /** the lanes a car could end up on by (tx, ty, tz): within 40 m, at about that height (not a flyover above it, nor the
   *  road under it), with some way in: lane -> arc length of its point nearest the target (a map, reused) */
  goals(tx, ty, tz) {
    const net = this.game.roadnet, out = this._goals || (this._goals = new Map());
    out.clear();
    for (const l of net.lanesNear(tx, tz, 40, this._nearG || (this._nearG = []))) {
      if (!net.nodes[l.from].inc.length) continue;
      const P = l.path;
      let bd = 1600, bs = -1;
      for (let i = 0; i < P.n - 1; i++) {
        const ax = P.x(i), az = P.z(i), dx = P.x(i + 1) - ax, dz = P.z(i + 1) - az, L2 = dx * dx + dz * dz || 1, t = clamp(((tx - ax) * dx + (tz - az) * dz) / L2, 0, 1);
        if (Math.abs(P.y(i) + (P.y(i + 1) - P.y(i)) * t - ty) > 4) continue;
        const ex = ax + dx * t - tx, ez = az + dz * t - tz, d2 = ex * ex + ez * ez;
        if (d2 < bd) { bd = d2; bs = P.arc(i) + Math.sqrt(L2) * t; }
      }
      if (bs >= 0) out.set(l, bs);
    }
    return out;
  }

  /** A* over the lane graph from (x, z) heading (fx, fz) to the nearest lane it can reach by (tx, ty, tz): the polyline
   *  [[x, z], ...] along lanes and junction connectors (so it turns where the traffic does), ending by the target; null
   *  if none */
  plan(x, z, fx, fz, tx, ty, tz) {
    const a = this.laneAt(x, z, fx, fz);
    if (!a) return null;
    const startLane = a.lane, startS = a.s, goals = this.goals(tx, ty, tz);
    if (!goals.size) return null;
    // (the search state is kept between plans and cleared: a plan a frame would otherwise churn maps of ~1000 lanes)
    const A = this._astar ||= { gS: new Map(), via: new Map(), prev: new Map(), closed: new Set(), hf: [], hl: [], chain: [] }, gS = A.gS, via = A.via, prev = A.prev, closed = A.closed, hf = A.hf, hl = A.hl;
    gS.clear(); via.clear(); prev.clear(); closed.clear(); hf.length = 0; hl.length = 0;
    const end = l => { const P = l.path, k = P.n - 1; return Math.hypot(P.x(k) - tx, P.z(k) - tz); };
    const push = (l, f) => { let i = hf.length; hf.push(f); hl.push(l); while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hf[i] = hf[p]; hl[i] = hl[p]; i = p; } hf[i] = f; hl[i] = l; };
    const pop = () => {
      const top = hl[0], lf = hf.pop(), ll = hl.pop(), n = hf.length;
      if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && hf[c + 1] < hf[c]) c++; if (hf[c] >= lf) break; hf[i] = hf[c]; hl[i] = hl[c]; i = c; } hf[i] = lf; hl[i] = ll; }
      return top;
    };
    gS.set(startLane, -startS); push(startLane, end(startLane));
    let found = null;
    for (let it = 0; hf.length && it < 4000; it++) {
      const cur = pop();
      if (closed.has(cur)) continue;
      closed.add(cur);
      if (goals.has(cur) && (cur !== startLane || goals.get(cur) >= startS)) { found = cur; break; }
      const gc = gS.get(cur) + cur.path.length;
      for (const x of cur.next) {
        if (closed.has(x.lane) || Math.abs(x.turn) > 2.6) continue;
        const g2 = gc + x.path.length;
        if (g2 < (gS.get(x.lane) ?? Infinity)) { gS.set(x.lane, g2); via.set(x.lane, x); prev.set(x.lane, cur); push(x.lane, g2 + end(x.lane)); }
      }
    }
    if (!found) return null;
    // the polyline: this lane from here, each connector, each lane to its junction, the last one as far as the target
    // (the connector into each lane on the way, back from the goal)
    const chain = A.chain; chain.length = 0;
    for (let l = found; l !== startLane; l = prev.get(l)) chain.push(via.get(l));
    const pts = [[x, z]], add = (P, s0, s1) => { for (let i = 0; i < P.n; i++) { const s = P.arc(i); if (s > s0 && s < s1) pts.push([P.x(i), P.z(i)]); } };
    let lane = startLane, from = startS + 2;
    for (let k = chain.length - 1; k >= 0; k--) { const x = chain[k]; add(lane.path, from, lane.s1); add(x.path, -1, 1e9); lane = x.lane; from = lane.s0; }
    const gs = goals.get(found);
    add(lane.path, from, gs);
    lane.path.sample(gs, _p);
    pts.push([_p.x, _p.z]);
    return pts.length > 1 ? pts : null;
  }

  // ---------------------------------------------------------------- roadblocks
  /** At 3+ stars, every ~24 s: two or three patrol cars parked across his road 180-280 m ahead (out of view), officers
   *  beside them; traffic queues behind. Gone once he is well past it, the stars drop, or it has stood a while. */
  updateRoadblocks(dt, stars) {
    const g = this.game, pp = g.player.position;
    for (let i = this.roadblocks.length - 1; i >= 0; i--) {
      const rb = this.roadblocks[i];
      rb.t += dt;
      const d = Math.hypot(rb.x - pp.x, rb.z - pp.z), passed = (pp.x - rb.x) * rb.fx + (pp.z - rb.z) * rb.fz > 60;
      if ((passed || stars < 3 || rb.t > 90 || d > 420) && (d > 150 || !g.traffic.seen(_p.set(rb.x, 0, rb.z)))) { this.dropRoadblock(rb); this.roadblocks.splice(i, 1); continue; }
      for (const o of rb.obs) g.traffic.obstacles?.push(o);
    }
    if (stars < 3 || this.area.on || (this.blockT -= dt) > 0) return;
    this.blockT = 6; // (no road fit: try again shortly)
    const v = g.player.vehicle;
    if (!v || v.isBoat || v.isAircraft || v.speed < 8 || this.roadblocks.length >= (stars >= 5 ? 2 : 1)) return;
    if (this.roadblock(v)) this.blockT = ROADBLOCK_EVERY;
  }

  roadblock(v) {
    const g = this.game, net = g.roadnet, T = g.traffic;
    _f.copy(this._vel).normalize();
    const at = this.laneAt(v.position.x, v.position.z, _f.x, _f.z, 12);
    if (!at) return false;
    // his road ahead: on along the straightest way at each junction, 180-280 m (on the ground: officers at the kerb)
    let lane = at.lane, s = at.s, run = 0;
    for (let k = 0; k < 12; k++) {
      const left = lane.s1 - s;
      if (run + left > 180 && lane.cls <= 5 && !lane.edge.y && lane.s1 - lane.s0 > 30) { s = Math.max(lane.s0 + 10, Math.min(lane.s1 - 15, s + Math.max(0, 180 - run))); break; }
      run += left;
      let nx = null; for (const x of lane.next) if (!nx || Math.abs(x.turn) < Math.abs(nx.turn)) nx = x;
      if (!nx || run > 280) return false;
      lane = nx.lane; s = lane.s0;
    }
    if (lane.s1 - s < 10) return false;
    const p = lane.path.sample(s, _p, _f);
    if (T.seen(p) && Math.hypot(p.x - v.position.x, p.z - v.position.z) < 170) return false;
    // across every lane of the carriageway, angled nose to nose; cars on the spot are let go (out of view)
    const lanes = net.nodes[lane.from].out.filter(o => o.edge === lane.edge);
    for (const c of [...T.cars]) if (c.state === 'drive' && Math.hypot(c.pos.x - p.x, c.pos.z - p.z) < 14) T.despawn(c);
    const rb = { x: p.x, z: p.z, fx: _f.x, fz: _f.z, t: 0, cars: [], obs: [], cops: [] };
    lanes.slice(0, 3).forEach((l, k) => {
      const q = l.path.sample(Math.min(l.s1 - 2, s), new THREE.Vector3(), _a), yaw = Math.atan2(-_a.x, -_a.z) + (k % 2 ? 1.15 : -1.15);
      const car = new Vehicle(g, 'police', { position: q, yaw });
      car.sirenOn = true; car.driver = 'ai'; car.locked = true;
      car.setDriverControls({ throttle: 0, brake: 1, steer: 0, handbrake: true }, 0.016);
      g.vehicles.push(car); rb.cars.push(car); rb.obs.push({ x: q.x, z: q.z, r: 2.2 });
    });
    // two officers at the kerb (the left: lane 0's side), facing the oncoming traffic
    const kerb = lanes.reduce((m, l) => (l.idx < m.idx ? l : m), lanes[0]);
    kerb.path.sample(s, _a, _b);
    for (const k of [-3, 3]) {
      const x = _a.x + _b.z * 2.6 + _b.x * k, z = _a.z - _b.x * 2.6 + _b.z * k;
      if (!g.peds.freeSpot(x, z)) continue;
      const cop = g.peds.addScripted('male', x, z, Math.atan2(_b.x, _b.z), k < 0 ? A.argue : A.idle);
      if (cop) rb.cops.push(dressOfficer(cop));
    }
    this.roadblocks.push(rb);
    this.say('roadblock', false, lane);
    return true;
  }

  dropRoadblock(rb) {
    const g = this.game;
    for (const car of rb.cars) { if (car.exploded) { car.driver = null; car.transient = true; continue; } const i = g.vehicles.indexOf(car); if (i >= 0) g.vehicles.splice(i, 1); car.dispose(); }
    for (const p of rb.cops) g.peds.remove(p);
  }

  // ---------------------------------------------------------------- Air Wing
  updateHeli(dt, stars) {
    const game = this.game, P = game.player.position;
    if (stars >= 3 && !this.heli) {
      const a = Math.random() * Math.PI * 2;
      this.heli = new PoliceHeli(game, _p.set(P.x + Math.cos(a) * 300, Math.max(0, P.y) + 80, P.z + Math.sin(a) * 300).clone());
    }
    if (!this.heli) return;
    const H = this.heli, A = this.area, tgt = A.on ? _a.set(A.x, 0, A.z) : P;
    H.update(dt, tgt);
    const night = game.U.night.value;
    this.spot.intensity = night > 0.2 ? 900 * night : 0;
    this.spot.position.copy(H.v.position); this.spot.position.y -= 1.5;
    this.spot.target.position.copy(tgt);
    H.v.model.setLights?.({ head: true, siren: true, spot: night > 0.2 });
    const sl = H.v.model.spotlight;
    if (sl) { sl.getWorldPosition(_b); sl.lookAt(_b.multiplyScalar(2).sub(tgt)); }
    if (stars < 2 || H.v.exploded) { H.dispose(); this.heli = null; this.spot.intensity = 0; }
  }

  // ---------------------------------------------------------------- chatter
  /** a line of SPF control's radio traffic, as a subtitle: not over someone talking, not too often */
  say(kind, urgent = false, lane = null) {
    const g = this.game, now = performance.now();
    if (g.ui._sub || g.cameraRig?.override || (!urgent && this.sayT > 0) || now - (this.said.get(kind) ?? -1e9) < 20000) return;
    this.said.set(kind, now); this.sayT = 7;
    const P = g.player.position, v = g.player.vehicle, F = this._fwd;
    const road = (lane || this.laneAt(P.x, P.z, F.x, F.z, 20)?.lane)?.edge.n || 'the main road';
    const dir = Math.abs(F.x) > Math.abs(F.z) ? (F.x > 0 ? 'eastbound' : 'westbound') : (F.z > 0 ? 'southbound' : 'northbound');
    const line = pick(CHATTER[kind]).replace(/\{(\w+)\}/g, (_, k) => k === 'road' ? road : k === 'dir' ? dir : k === 'veh' ? (v ? `${v.spec.name}` : 'suspect on foot') : k === 'd' ? (districtAt(P.x, P.z) || 'the city') : `TP ${20 + Math.floor(Math.random() * 60)}`);
    g.ui.subtitle(line, { speaker: 'SPF Control', color: '#8ec5ff', duration: 4200, source: 'radio' });
  }
}

// a Traffic Police officer at a roadblock: navy uniform, white cap, boots
function dressOfficer(p) {
  const L = p.look, C = L.colors;
  C.top = 0x1c2740; C.bottom = 0x1c2740; C.acc = 0xf2f2f2; C.shoes = 0x111111; C.hair = HAIR.black;
  L.acc = CROWD_ACC.cap; L.pattern = 0; L.sleeve = 1; L.pants = 1; L.tucked = true; L.fem = 0;
  p.umbrellaTh = 2;
  return p;
}
