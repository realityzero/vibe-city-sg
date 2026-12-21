// Durians: the king of fruits as something to throw. A few lie on the fruit displays nearest the player (a shop's wares
// set out on the five-foot-way, any time; the night market's stalls while it trades): walk up to one to take it (three
// at most, the count on the HUD's weapon), G (THROW on a phone) lobs it in an arc at whoever is in front. Someone it
// hits goes down, the people around run from the smell and the rest film it (#durianattack); a car it hits rocks on
// its springs and honks. Assault with a durian is a crime if the police see it, and Fine City has a rule for carrying
// one into an MRT station, onto a bus or into a taxi (the "no durians" signs). A thrown durian lies where it lands
// for a while (another pickup; one that missed is litter, 'litter' event). One instanced draw in the crowd props' program and a green stink cloud from the smoke
// pool: nothing new to compile, nothing allocated per frame.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { KINDS } from './streetpieces.js';
import { marketOpen } from './streetfurniture.js';
import { FILTER } from '../physics/physics.js';

const CARRY = 3;            // durians the player can hold
const SHOW = 3;             // displays near the player with one on them
const FLY = 4;              // thrown ones in the air or lying where they fell
const REACH = 1.4;          // m to take one
const LOOK_R = 30;          // m: displays considered
const RESTOCK = 90;         // s until a display has another
const SPEED = 15, GRAV = 9.8, R = 0.12; // m/s throw, m/s², m (the fruit's radius)
const AIM_R = 20, AIM_COS = 0.8;        // auto-aim: someone within 20 m and ~37° of where he faces
const SCARE_R = 7;          // m: people who run from the hit
const STINK_R = 5, STINK_T = 6;         // m and s a cloud keeps clearing people out
const LIE_T = 25;           // s a thrown durian lies where it fell
const COOL = 0.45;          // s between throws
const GOODS = KINDS.indexOf('goods'), PASAR = KINDS.indexOf('pasar');
// where the fruit sits on each display, in the piece's frame (x, centre height, z)
const SEAT = { [GOODS]: [1.05, 0.58 + R * 1.1, -0.05], [PASAR]: [-0.32, 0.93 + R * 1.1, 0.75] };
const HURT = ['Wah lau, durian?!', 'Aiyoh, my head!', 'Who throw durian one?!', 'Siao ah you!'];
const SMELL = ['Walao, the smell!', 'Aiyoh, my nose!', 'Durian in public? Siao liao!', 'Eee, so smelly!', 'Run, run, durian!'];
const HONK = ['Oi! My paint!', 'Durian on my bonnet?!', 'Walao, my car will smell for a week!'];
// the cloud: a sour yellow-green (on grass a green one was lost, on a phone's still it was any smoke), thicker where it
// burst (FX colours: emit copies them)
const STINK = [0.55, 0.68, 0.1], STINK_PALE = [0.78, 0.86, 0.34], BURST_A = 0.6;
const pick = a => a[Math.floor(Math.random() * a.length)];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), _v = new THREE.Vector3(), _c = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/** a durian: an icosphere whose every face is raised into a spike (green husk, brown tips), a little taller than wide,
 *  and a stub of stalk; vertex colours and flat normals, for the crowd props' material */
function durianGeometry() {
  const src = new THREE.IcosahedronGeometry(R, 1).attributes.position.array, faces = src.length / 9;
  const pos = new Float32Array(faces * 27), col = new Float32Array(faces * 27);
  const husk = new THREE.Color(0x5d6a1e), tip = new THREE.Color(0x8c6a2a);
  let o = 0;
  const put = (x, y, z, c) => { pos[o] = x; pos[o + 1] = y * 1.15; pos[o + 2] = z; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; o += 3; };
  for (let f = 0; f < faces; f++) {
    const a = f * 9;
    _v.set(src[a] + src[a + 3] + src[a + 6], src[a + 1] + src[a + 4] + src[a + 7], src[a + 2] + src[a + 5] + src[a + 8]).setLength(R * 1.42);
    for (let e = 0; e < 3; e++) {
      const i = a + e * 3, j = a + ((e + 1) % 3) * 3;
      put(src[i], src[i + 1], src[i + 2], husk); put(src[j], src[j + 1], src[j + 2], husk); put(_v.x, _v.y, _v.z, tip);
    }
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.BufferAttribute(pos, 3)); body.setAttribute('color', new THREE.BufferAttribute(col, 3));
  body.computeVertexNormals(); // (unshared vertices: flat facets)
  const stalk = new THREE.CylinderGeometry(0.012, 0.016, 0.06, 5).toNonIndexed();
  stalk.translate(0, R * 1.15 + 0.02, 0); stalk.deleteAttribute('uv');
  const c = new THREE.Color(0x4a3a1c), sc = new Float32Array(stalk.attributes.position.count * 3);
  for (let i = 0; i < sc.length; i += 3) { sc[i] = c.r; sc[i + 1] = c.g; sc[i + 2] = c.b; }
  stalk.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  return mergeGeometries([body, stalk]);
}

export class Durians {
  constructor(game) {
    this.game = game;
    this.carried = 0;
    this.taken = new Map();   // display piece -> time it can have another
    // displays showing one: piece index (-1: none), the fruit's position
    this.show = Array.from({ length: SHOW }, () => ({ i: -1, d: 0, p: new THREE.Vector3(), yaw: 0 }));
    this.thrown = Array.from({ length: FLY }, () => ({ on: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0), spin: 0, t: 0, hit: false }));
    this.stink = { p: new THREE.Vector3(), t: 0, puff: 0, scan: 0 };
    this.lookT = 0; this.throwT = 0; this.told = false;
    this.hits = 0;            // people and cars hit (tests/scratch/durian.mjs)
    this.ray = new game.physics.R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    const mesh = this.mesh = new THREE.InstancedMesh(durianGeometry(), game.peds.life.critters.mat, SHOW + 1 + FLY);
    mesh.name = 'durians'; mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    game.scene.add(mesh);
    addEventListener('keydown', e => { if (e.code === 'KeyG' && !e.repeat && !e.__cheatTyping && !e.__uiHandled && !game.paused) this.wantThrow = true; });
    game.events.on('enterVehicle', v => this.boarded(v));
  }

  update(dt) {
    const g = this.game, P = g.player, now = performance.now() / 1000;
    const foot = !P.vehicle && !P.swimming && P.state !== 'dead' && g.state === 'play';
    if ((this.lookT -= dt) <= 0) { this.lookT = 0.5; this.findDisplays(now); }
    // walk up to a durian to take it
    if (foot && this.carried < CARRY) {
      for (const s of this.show) if (s.i >= 0 && this.reach(s.p)) { this.taken.set(s.i, now + RESTOCK); s.i = -1; this.take(); this.lookT = 0; break; }
      for (const t of this.thrown) if (t.on === 2 && this.carried < CARRY && this.reach(t.p)) { t.on = 0; this.take(); }
    }
    this.throwT -= dt;
    if (this.wantThrow) { this.wantThrow = false; if (foot && this.carried > 0 && P.controlsEnabled && P.grounded && this.throwT <= 0) this.throw(); }
    for (const t of this.thrown) if (t.on === 1) this.fly(t, dt); else if (t.on === 2 && (t.t -= dt) <= 0) t.on = 0;
    if (this.stink.t > 0) this.updateStink(dt);
    this.draw(foot);
  }

  reach(p) { const P = this.game.player.position; return Math.abs(p.x - P.x) < REACH && Math.abs(p.z - P.z) < REACH && Math.abs(p.y - P.y - 0.6) < 1.2; }

  /** the nearest few fruit displays (not taken lately) within LOOK_R, from the street furniture's grid */
  findDisplays(now) {
    const SF = this.game.streetFurniture, F = SF?.F, P = this.game.player.position, S = this.show;
    if (!F) return;
    for (const s of S) { s.i = -1; s.d = LOOK_R * LOOK_R; }
    const market = marketOpen(this.game.sky.time), C = 64; // (StreetFurniture's grid cell, m)
    for (let gx = Math.floor((P.x - LOOK_R) / C); gx <= Math.floor((P.x + LOOK_R) / C); gx++)
      for (let gz = Math.floor((P.z - LOOK_R) / C); gz <= Math.floor((P.z + LOOK_R) / C); gz++) {
        const a = SF.grid.get(gx * 100003 + gz); if (!a) continue;
        for (const i of a) {
          const k = F[i * 6]; if (k !== GOODS && (k !== PASAR || !market)) continue;
          const d = (F[i * 6 + 1] - P.x) ** 2 + (F[i * 6 + 3] - P.z) ** 2;
          if (d >= S[SHOW - 1].d || (this.taken.get(i) ?? 0) > now) continue;
          let j = SHOW - 1; // (insert, nearest first)
          while (j > 0 && S[j - 1].d > d) { S[j].i = S[j - 1].i; S[j].d = S[j - 1].d; j--; }
          S[j].i = i; S[j].d = d;
        }
      }
    for (const s of S) {
      if (s.i < 0) continue;
      const o = s.i * 6, [sx, sy, sz] = SEAT[F[o]];
      s.yaw = F[o + 4];
      s.p.set(sx, sy, sz).applyAxisAngle(_up, s.yaw); s.p.x += F[o + 1]; s.p.y += F[o + 2]; s.p.z += F[o + 3];
    }
    if (this.taken.size > 64) for (const [i, t] of this.taken) if (t < now) this.taken.delete(i);
  }

  take() {
    const g = this.game;
    this.carried++;
    g.audio?.sfx?.('pickup', { volume: 0.7 });
    if (!this.told) {
      this.told = true;
      g.ui.hint('Picked up a <b>durian</b>. <b>G</b> throws it at whoever is in front. Not on the MRT.', 'Picked up a <b>durian</b>. Tap <b>THROW</b>. Not on the MRT.', 6000);
    }
  }

  throw() {
    const g = this.game, P = g.player, t = this.thrown.find(t => t.on === 0) || this.thrown.find(t => t.on === 2);
    if (!t) return;
    this.carried--; this.throwT = COOL;
    // whoever is most in front within AIM_R: the arc lands on their chest
    let fx = -Math.sin(P.facing), fz = -Math.cos(P.facing), best = null, bs = -1;
    for (const p of g.peds.peds) {
      if (p.state === 'knocked' || p.script) continue; // (not at a mission's cast)
      const dx = p.pos.x - P.position.x, dz = p.pos.z - P.position.z, d = Math.hypot(dx, dz);
      if (d < 1 || d > AIM_R) continue;
      const c = (dx * fx + dz * fz) / d, s = c - d / AIM_R * 0.3;
      if (c > AIM_COS && s > bs) { bs = s; best = p; }
    }
    t.p.set(P.position.x + fx * 0.35, P.position.y + 1.55, P.position.z + fz * 0.35);
    if (best) {
      _p.set(best.pos.x, best.pos.y + 1.2 * (best.hs || 1), best.pos.z).sub(t.p);
      const d = Math.hypot(_p.x, _p.z), T = Math.max(0.3, d / SPEED);
      t.v.set(_p.x / T, (_p.y + 0.5 * GRAV * T * T) / T, _p.z / T);
      P.facing = Math.atan2(-_p.x, -_p.z); fx = -Math.sin(P.facing); fz = -Math.cos(P.facing);
    } else t.v.set(fx * SPEED * 0.85, 4.5, fz * SPEED * 0.85);
    t.axis.set(fz, 0, -fx).normalize(); t.spin = -9; t.q.identity(); t.on = 1; t.t = 4; t.hit = false;
    P.throwSwing();
    g.audio?.sfx?.('jump', { position: P.position, volume: 0.35 });
  }

  fly(t, dt) {
    const g = this.game;
    _p.copy(t.p);
    t.v.y -= GRAV * dt;
    t.p.addScaledVector(t.v, dt);
    t.q.premultiply(_q.setFromAxisAngle(t.axis, t.spin * dt));
    if ((t.t -= dt) <= 0 || t.p.y < -20) { t.on = 0; return; }
    if (!t.hit && (this.hitPed(t, _p) || this.hitCar(t, _p))) return;
    // the world: the segment flown this frame against the ground, walls and parked bodies
    _v.subVectors(t.p, _p); const L = _v.length(); if (L < 1e-4) return;
    const r = this.ray; r.origin.x = _p.x; r.origin.y = _p.y; r.origin.z = _p.z; r.dir.x = _v.x / L; r.dir.y = _v.y / L; r.dir.z = _v.z / L;
    const hit = g.physics.world.castRay(r, L + R, true, undefined, FILTER.charRay); // (the ground, walls and the shore shelf)
    if (!hit) return;
    const k = Math.max(0, hit.timeOfImpact - R);
    t.p.set(_p.x + r.dir.x * k, _p.y + r.dir.y * k, _p.z + r.dir.z * k);
    if (r.dir.y > -0.5 && t.v.lengthSq() > 4) { t.v.set(-t.v.x * 0.25, Math.max(1, t.v.y * 0.2), -t.v.z * 0.25); return; } // (off a wall: drops)
    t.on = 2; t.t = LIE_T; t.p.y += 0.02;
    g.audio?.sfx?.('durian_thud', { position: t.p, volume: 0.8 });
    if (!t.hit) { this.splat(t.p, 0.5); g.events.emit('litter', { pos: t.p }); } // (one that missed is litter: Kena Stomp)
  }

  /** where the segment flown this frame (from a to t.p) passes closest to (x, z): into _c (a slow frame on a phone moves
   *  it further than a person is wide) */
  closest(a, t, x, z) {
    const dx = t.p.x - a.x, dz = t.p.z - a.z, L2 = dx * dx + dz * dz;
    const u = L2 > 1e-6 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / L2)) : 1;
    return _c.lerpVectors(a, t.p, u);
  }

  hitPed(t, a) {
    const g = this.game, peds = g.peds;
    for (const p of peds.peds) {
      if (p.state === 'knocked' || Math.abs(p.pos.x - t.p.x) > 3 || Math.abs(p.pos.z - t.p.z) > 3) continue;
      const c = this.closest(a, t, p.pos.x, p.pos.z), y = c.y - p.pos.y;
      if ((c.x - p.pos.x) ** 2 + (c.z - p.pos.z) ** 2 > 0.2 || y < 0.1 || y > 1.85 * (p.hs || 1)) continue;
      t.hit = true; this.hits++; t.p.copy(c);
      peds.detach(p); p.state = 'knocked'; p.knockT = 2.4; p.yaw = Math.atan2(t.v.x, t.v.z);
      t.v.set(-t.v.x * 0.12, 1.5, -t.v.z * 0.12);
      g.audio?.sfx?.('punch', { position: p.pos, volume: 0.9 });
      g.audio?.sfx?.('durian_thud', { position: p.pos, volume: 0.7 });
      g.bark('durian', p.pos, 0.5, { text: pick(HURT) });
      // the people around run from the smell (and shout about it); further off, the phones come out
      for (const q of peds.peds) {
        if (q === p || q.state === 'knocked' || q.pose || q.script || Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z) > SCARE_R) continue;
        peds.detach(q); peds.flee(q, p.pos, 5);
      }
      this.splat(p.pos, 1);
      g.juice.film(p.pos, 'durian');
      g.wanted?.crime(1, 'Assault with a durian', p.pos);
      g.events.emit('durianHit', { kind: 'ped', pos: p.pos });
      return true;
    }
    return false;
  }

  hitCar(t, a) {
    const g = this.game;
    for (const c of g.traffic.cars) {
      if (Math.abs(t.p.x - c.pos.x) > 6 || Math.abs(t.p.z - c.pos.z) > 6 || c.state === 'wreck') continue;
      const k = this.closest(a, t, c.pos.x, c.pos.z), dx = k.x - c.pos.x, dz = k.z - c.pos.z;
      if (k.y > c.pos.y + c.spec.height + R) continue;
      const s = Math.sin(c.yaw), co = Math.cos(c.yaw), along = -dx * s - dz * co, side = dx * co - dz * s;
      if (Math.abs(along) > c.len * 0.5 + R || Math.abs(side) > c.spec.width * 0.5 + R) continue;
      t.hit = true; this.hits++; t.p.copy(k);
      // a rock on its springs (traffic.js damps it out), a honk and a word from the driver
      c.rollV += (side > 0 ? -1 : 1) * 2.4; c.pitchV += (along > 0 ? 1 : -1) * 1.2;
      t.v.set(-t.v.x * 0.2, 2.5, -t.v.z * 0.2);
      g.audio?.sfx?.('durian_thud', { position: c.pos, volume: 0.8 });
      setTimeout(() => g.audio?.sfx?.('horn', { position: c.pos, volume: 0.8 }), 250);
      g.bark('durian', c.pos, 0.5, { text: pick(HONK) });
      this.splat(t.p, 0.6);
      if (c.type === 'police') g.wanted?.crime(1, 'Assault with a durian', c.pos);
      g.events.emit('durianHit', { kind: 'car', pos: c.pos });
      return true;
    }
    return false;
  }

  /** the smell: a green cloud where it burst (amount 0..1), clearing people out while it hangs there */
  splat(at, amount) {
    const S = this.stink, smoke = this.game.fx.smoke;
    S.p.set(at.x, at.y, at.z); S.t = STINK_T * amount; S.puff = 0; S.scan = 0.3;
    for (let i = 0; i < 6 + 12 * amount; i++) {
      _v.set((Math.random() - 0.5) * 2.4, 0.3 + Math.random() * 0.7, (Math.random() - 0.5) * 2.4);
      _p.set(at.x + (Math.random() - 0.5) * 0.8, at.y + 0.4 + Math.random() * 0.8, at.z + (Math.random() - 0.5) * 0.8);
      smoke.emit(_p, _v, Math.random() < 0.5 ? STINK : STINK_PALE, 2.5 + Math.random() * 1.5, 0.9 + Math.random() * 0.8, 1.4, BURST_A);
    }
  }

  updateStink(dt) {
    const S = this.stink, g = this.game, peds = g.peds;
    S.t -= dt;
    if ((S.puff -= dt) <= 0) {
      S.puff = 0.15;
      _v.set((Math.random() - 0.5) * 0.6, 0.4 + Math.random() * 0.4, (Math.random() - 0.5) * 0.6);
      _p.set(S.p.x + (Math.random() - 0.5) * 1.6, S.p.y + 0.3, S.p.z + (Math.random() - 0.5) * 1.6);
      g.fx.smoke.emit(_p, _v, STINK_PALE, 2.6, 1.1, 1.5, 0.3 * Math.min(1, S.t / 2));
    }
    if ((S.scan -= dt) > 0) return;
    S.scan = 0.3;
    for (const p of peds.peds) {
      if (p.state === 'knocked' || p.state === 'flee' || p.state === 'dive' || p.pose || p.script) continue;
      if (Math.abs(p.pos.x - S.p.x) > STINK_R || Math.abs(p.pos.z - S.p.z) > STINK_R) continue;
      peds.detach(p); peds.flee(p, S.p, 4);
      g.bark('durian', p.pos, 3, { text: pick(SMELL) });
    }
  }

  /** Fine City: no durians on public transport (a bus, a taxi) */
  boarded(v) {
    if (!this.carried) return;
    const bus = v.type === 'bus', taxi = /^taxi/.test(v.type || '');
    if (bus) this.confiscate('Durian on a bus', 500, `${v.spec.name} · durians are <b>not allowed</b> on public transport. Confiscated.`, 'Bus Captain');
    else if (taxi) this.confiscate('Durian in a taxi', 300, `${v.spec.name} · the uncle smelt it from the rank. <b>Cleaning fee</b>, durian confiscated.`, 'Taxi Uncle');
  }

  /** Fine City: the MRT entrance's sign means it (Ambient asks before the ride); true: stopped at the gantry */
  mrt(station) {
    if (!this.carried) return false;
    return this.confiscate('Durian in the MRT', 500, `${station} · the sign says <b>no durians</b>. It quotes no fine; the station manager quoted one.`, 'MRT Station Control');
  }

  confiscate(what, amount, detail, by) {
    const g = this.game;
    if (!g.fines.free()) return false; // (a story mission or a chase: not the time)
    const n = this.carried; this.carried = 0;
    g.fines.charge(what, amount * n, n > 1 ? `${detail} ×${n}` : detail, { by });
    return true;
  }

  /** the instances: a durian on each display near the player, one in his hand, the thrown ones */
  draw(foot) {
    const g = this.game, P = g.player, mesh = this.mesh;
    let n = 0;
    for (const s of this.show) if (s.i >= 0) mesh.setMatrixAt(n++, _m.compose(s.p, _q.setFromAxisAngle(_up, s.yaw), _s));
    if (foot && this.carried > 0) {
      // in the right hand, at the hip
      const fx = -Math.sin(P.facing), fz = -Math.cos(P.facing);
      _p.set(P.position.x + fx * 0.18 - fz * 0.3, P.position.y + 0.82, P.position.z + fz * 0.18 + fx * 0.3);
      mesh.setMatrixAt(n++, _m.compose(_p, _q.setFromAxisAngle(_up, P.facing), _s));
    }
    for (const t of this.thrown) if (t.on) mesh.setMatrixAt(n++, _m.compose(t.p, t.q, _s));
    if (n || mesh.count) { mesh.count = n; mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, n * 16); mesh.instanceMatrix.needsUpdate = true; }
  }
}
