// GTA-style third person camera: mouse orbit, auto-follow behind vehicles, collision, speed FOV, shake, FOV kicks,
// cutscene override and the blend from a cutscene's last shot back to the follow view, thin-occluder cut (occluders.js).
import * as THREE from 'three';
import { WATER_LEVEL } from './constants.js';
import { Occluders } from './occluders.js';
import { FILTER } from '../physics/physics.js';

const _t = new THREE.Vector3(), _d = new THREE.Vector3(), _c = new THREE.Vector3(), _f = new THREE.Vector3(), _n = new THREE.Vector3(), _q = new THREE.Quaternion();
// frame-rate independent exponential smoothing factor (same feel at 60 Hz, 120 Hz and with dt jitter)
const ease = (k, dt) => 1 - Math.exp(-k * dt);
const MAX_ASPECT = 16 / 9; // phones: the horizontal field of view is capped at what this aspect would show
// The lens is a ball swept back along the boom from the subject: a ray alone misses a wall just beside it, and a wall
// met at a glancing angle let the near plane's corners through. CAM_R: how close the eased camera comes to a wall;
// HARD_R: how close it may get while still easing in; TRIM: room left between the near plane and a collider for what is
// drawn proud of it (cornices, sills, pilasters).
const CAM_R = 0.6, HARD_R = 0.35, TRIM = 0.15;
const NO_ROT = { x: 0, y: 0, z: 0, w: 1 }, DOWN = { x: 0, y: -1, z: 0 };
// a boom pinned short of this share of its length for PIN_T s swings round to whichever of these headings (rad off
// the view's) has the most room
const PINNED = 0.6, PIN_T = 0.4, SWING = [0.35, -0.35, 0.7, -0.7];
// a shot stepping back (frameShot) keeps NEAR m beyond where it stood (at most half way to its subject) clear of what
// stands more than TALL m off the ground: a roof or a wall, not a deck, a kerb or a car
const NEAR = 30, TALL = 6;

export class CameraRig {
  constructor(game, camera) {
    this.game = game;
    this.camera = camera;
    this.yaw = 0; this.pitch = -0.18;
    this.dist = 4.6;
    this.curDist = 4.6;
    this.target = new THREE.Vector3();
    this.pos = new THREE.Vector3(0, 10, 10);
    this.idle = 0;
    this.shakeAmt = 0;
    this.baseFov = 62;
    this.mode = 0; // vehicle view modes: 0 normal, 1 far, 2 close
    this.zoom = 1; // follow-distance multiplier: mouse wheel, pinch, V on foot
    this.override = null; // cutscenes: { position, lookAt, fov }, or { track(camera, dt) } for a shot that follows the action
    this.sensitivity = 1;
    this.invertY = false;
    this.lookBack = false;
    this.fovKick = 0; this.fovKickOut = 0; // degrees: a quick widen that springs back (near misses)
    this.blend = null; // { off, quat, t, dur }: a cutscene's last shot, handing over to the follow view
    this.occluders = new Occluders(game);
    // phone-sized screens: the chase view sits further back and higher, or the car fills half the screen. A wide phone
    // in landscape (19.5:9) also sees no more across than a 16:9 screen while playing: every FOV here is vertical, and
    // at 62 deg a 2.16:1 screen spans ~105 deg horizontally (~118 at speed) — small subjects, stretched edges.
    // camera.zoom narrows the FOV; camera.getEffectiveFOV() is the vertical FOV seen. Shots that frame a subject
    // (cutscenes, photo mode, test views: the override) narrow too, and step back to keep the subject framed (frameShot).
    this.stepBack = new THREE.Vector3(); // what frameShot moved the lens back by this frame
    const fit = () => {
      this.compact = Math.min(innerWidth, innerHeight) < 520;
      this.capZoom = this.compact ? Math.max(1, innerWidth / innerHeight / MAX_ASPECT) : 1;
      if (!this.override) camera.zoom = this.capZoom;
      camera.updateProjectionMatrix();
    };
    fit(); addEventListener('resize', fit);
  }

  shake(a) { this.shakeAmt = Math.min(1.5, this.shakeAmt + a); }
  kick(deg) { this.fovKick = Math.min(10, this.fovKick + deg); }

  /** Ease from where a cutscene left the camera into the follow view over `dur` seconds. The shot is held relative
   * to the subject (it keeps up with a moving car) while the follow camera takes over underneath. */
  blendFrom(dur = 1.4) {
    const cam = this.camera, p = this.game.player, v = p.vehicle;
    // the follow camera starts out settled: behind a car (or on the shot's side of Tommy), at its resting distance
    const at = v ? v.position : p.position;
    this.yaw = v ? v.yaw() : Math.atan2(cam.position.x - at.x, cam.position.z - at.z);
    this.pitch = v ? (this.compact ? -0.19 : -0.14) : -0.18;
    this.target.copy(at).y += this.follow(v);
    this.curDist = this.followDist;
    this.idle = 2;
    this.blend = { off: cam.position.clone().sub(this.target), quat: cam.quaternion.clone(), fov: cam.fov, t: 0, dur };
  }

  /** Phones: a shot sees no wider across than play does (capZoom) and keeps its subject framed. The lens narrows by z
   * and steps back along its view axis by d * (z - 1), d the subject's depth (the point looked at; for a tracking shot,
   * the player or their vehicle): what stands at that depth keeps its size and the edges stop stretching. A wall or the
   * ground behind the lens, or a roof the step would bring into view, shortens the step and the narrowing with it. A
   * shot with no subject ahead keeps its width. */
  frameShot(o, snap, dt) {
    const cam = this.camera, P = this.game.physics;
    let z = 1, d = 0;
    if (this.capZoom > 1) {
      cam.getWorldDirection(_f);
      d = o.lookAt ? cam.position.distanceTo(this._look) : _d.subVectors((this.game.player.vehicle || this.game.player).position, cam.position).dot(_f);
      if (d > 0.5) {
        let back = d * (this.capZoom - 1), floor = WATER_LEVEL;
        if (P) {
          const ball = this.ball || (this.ball = new P.R.Ball(CAM_R));
          ball.radius = Math.max(0.05, Math.min(CAM_R, this.clearance(cam.position) - 0.05));
          const hit = P.world.castShape(cam.position, NO_ROT, _n.copy(_f).negate(), ball, 0, back, false, undefined, FILTER.cameraBoom, undefined, this.game.player.vehicle?.body);
          if (hit) back = hit.time_of_impact;
          const below = P.raycast(cam.position, DOWN, 500, FILTER.cameraBoom);
          if (below) floor = Math.max(floor, below.point.y);
        }
        // a shot looking up steps back downhill: no nearer the floor (ground, deck, roof, the bay) than 1.5 m
        if (_f.y > 0) back = Math.min(back, Math.max(0, (cam.position.y - floor - 1.5) / _f.y));
        // (the ground: under the lens, or the subject's, whichever is lower; a deck or a roof the lens stood over isn't)
        const ground = Math.min(floor, (this.game.player.vehicle || this.game.player).position.y);
        for (let tries = 3; back > 0.5 && P && this.inForeground(_f, back, 1 + back / d, ground, Math.min(NEAR, d * 0.5));) back = --tries ? back * 0.5 : 0;
        z = 1 + back / d;
      } else d = 0;
    }
    // wider at once (a wall closing in behind a tracking shot), narrower over a moment
    if (!snap && z > cam.zoom) z = cam.zoom + (z - cam.zoom) * ease(3, dt);
    if (cam.zoom !== z) { cam.zoom = z; cam.updateProjectionMatrix(); }
    if (d) cam.position.add(this.stepBack.copy(_f).multiplyScalar(-d * (z - 1))); else this.stepBack.set(0, 0, 0);
  }

  /** Stepped back by `back` along the view axis `fwd` and narrowed by `z`, does the lens see anything standing TALL m
   * off the ground (at height `ground`) within `near` m of where the shot put it, or nearer (a roof below, a tower
   * beside: new foreground)? Rays out along the frustum's edges, corners and axis, as far as that depth. */
  inForeground(fwd, back, z, ground, near) {
    const cam = this.camera, P = this.game.physics, ray = this.ray || (this.ray = new P.R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }));
    const tanV = Math.tan(cam.fov * Math.PI / 360) / z, tanH = tanV * cam.aspect;
    _c.copy(cam.position).addScaledVector(fwd, -back);
    _d.set(1, 0, 0).applyQuaternion(cam.quaternion); _n.set(0, 1, 0).applyQuaternion(cam.quaternion);
    ray.origin.x = _c.x; ray.origin.y = _c.y; ray.origin.z = _c.z;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      _t.copy(fwd).addScaledVector(_d, i * tanH).addScaledVector(_n, j * tanV); // (unnormalised: time of impact counts depth)
      ray.dir.x = _t.x; ray.dir.y = _t.y; ray.dir.z = _t.z;
      const hit = P.world.castRay(ray, back + near, true, undefined, FILTER.cameraBoom, undefined, this.game.player.vehicle?.body);
      if (hit && _c.y + _t.y * hit.timeOfImpact > ground + TALL) return true;
    }
    return false;
  }

  // depth precision: push the near plane out whenever the camera isn't hugging geometry
  setNear(n) { n = Math.max(0.05, Math.floor(n * 20) / 20); if (Math.abs(this.camera.near - n) > 0.01) { this.camera.near = n; this.camera.updateProjectionMatrix(); } }

  update(dt, input) {
    const cam = this.camera;
    if (this.override) {
      const o = this.override, snap = o.snap;
      cam.position.sub(this.stepBack); // (the shot moves on from its own pose)
      // (run here, after the world has moved this frame: a tracking shot stays locked to the interpolated car)
      if (o.track) o.track(cam, dt);
      if (o.position) cam.position.lerp(o.position, snap ? 1 : Math.min(1, dt * (o.lerp ?? 3)));
      if (o.lookAt) { this._look = this._look || o.lookAt.clone(); this._look.lerp(o.lookAt, snap ? 1 : Math.min(1, dt * (o.lerp ?? 3))); cam.lookAt(this._look); }
      if (o.fov && Math.abs(cam.fov - o.fov) > 0.1) { cam.fov += (o.fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix(); }
      o.snap = false;
      this.frameShot(o, snap, dt);
      this.setNear(cam.position.y > 25 ? 2.0 : 0.3);
      this.pos.copy(cam.position);
      this.fovKick = this.fovKickOut = 0;
      this.hideSubject(false);
      this.occluders.clear();
      this.game.traffic?.lens(dt, cam.position, null);
      return;
    }
    this._look = null;
    this.stepBack.set(0, 0, 0);
    // back in play: settle on the capped view as the hand-over from a shot runs
    if (cam.zoom !== this.capZoom) {
      cam.zoom = Math.abs(this.capZoom - cam.zoom) < 0.002 ? this.capZoom : cam.zoom + (this.capZoom - cam.zoom) * ease(2.5, dt);
      cam.updateProjectionMatrix();
    }
    const p = this.game.player;
    const veh = p.vehicle;
    const m = input.mouse;
    const sens = 0.0024 * this.sensitivity;
    if (Math.abs(m.dx) + Math.abs(m.dy) > 0) this.idle = 0; else this.idle += dt;
    this.yaw -= m.dx * sens;
    this.pitch -= m.dy * sens * (this.invertY ? -1 : 1);
    const gp = input.gamepad();
    if (gp) { const rx = gp.axes[2] || 0, ry = gp.axes[3] || 0; if (Math.abs(rx) > 0.15) { this.yaw -= rx * dt * 2.6; this.idle = 0; } if (Math.abs(ry) > 0.15) { this.pitch -= ry * dt * 1.8; this.idle = 0; } }
    if (input.hit('KeyV')) { if (veh) this.mode = (this.mode + 1) % 3; else this.zoom = this.zoom < 0.9 ? 1 : this.zoom < 1.3 ? 1.6 : 0.7; }
    if (m.wheel) this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(m.wheel * 0.1), 0.6, 2);
    this.lookBack = input.down('KeyC') && !!veh;

    const height = this.follow(veh), dist = this.followDist;
    if (veh) {
      _t.copy(veh.position); _t.y += height;
      // auto align behind the car
      const vyaw = veh.yaw();
      const sp = veh.speed;
      if (this.idle > 1.0 && sp > 2.5) {
        const moveYaw = veh.forwardSpeed < -1 ? vyaw + Math.PI : vyaw;
        let dy = moveYaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        this.yaw += dy * ease(1.2 + sp * 0.06, dt);
        this.pitch += ((this.compact ? -0.19 : -0.14) - this.pitch) * ease(1.5, dt);
      }
      this.easeFov(this.baseFov + Math.min(14, Math.max(0, sp - 10) * 0.3) + (this.fovBoost ? 9 : 0), dt);
    } else {
      _t.copy(p.position); _t.y += height;
      if (p.swimming) _t.y = Math.max(_t.y, WATER_LEVEL + 1.0); // ride the surface, not the swimmer's sunken feet
      if (this.idle > 2.5 && p.speed > 2) {
        let dy = p.facing - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        this.yaw += dy * ease(0.8, dt);
      }
      this.easeFov(this.baseFov, dt);
    }
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.25, 0.6);
    // follow the (interpolated) body: horizontally tight, vertically softer so suspension bounce, kerbs and the bike's
    // pitching don't shake the whole view
    const a = ease(veh ? 14 : 18, dt), ay = ease(veh ? 6 : 18, dt);
    this.target.x += (_t.x - this.target.x) * a; this.target.z += (_t.z - this.target.z) * a; this.target.y += (_t.y - this.target.y) * ay;
    if (this.target.distanceTo(_t) > 8) this.target.copy(_t);
    const yaw = this.yaw + (this.lookBack ? Math.PI : 0);
    // camera offset direction (camera sits behind target): forward of camera = (-sin yaw, -cos yaw)
    _d.set(Math.sin(yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), Math.cos(yaw) * Math.cos(this.pitch));
    // collision with the city, the landmarks, the sight blockers (roofs, five-foot-way ceilings) and the vehicles one can
    // take; not trees and poles, which occluders.js cuts away instead, nor traffic, hidden where it is in the way
    // (Traffic.lens: as a collider, a car parked behind pressed the lens into the player's back, one queued behind the
    // player's car cramped the view down over it). The ball starts no bigger than the room round the subject (hard by a
    // wall it would start stuck in it and collapse the boom).
    const P = this.game.physics;
    let reach = dist, r = 0;
    if (P) {
      const ball = this.ball || (this.ball = new P.R.Ball(CAM_R));
      r = ball.radius = Math.max(0.05, Math.min(CAM_R, this.clearance(this.target) - 0.05));
      const hit = P.world.castShape(this.target, NO_ROT, _d, ball, 0, dist, false, undefined, FILTER.cameraBoom, undefined, veh?.body);
      if (hit) reach = hit.time_of_impact;
      this.swingRound(dt, !veh && p.speed < 1.5 && this.idle > 1 && !this.blend, ball, reach, dist);
    }
    // pull in fast but not in one frame (a pillar sweeping into the boom shouldn't jolt the view), ease back out; never
    // nearer a wall than HARD_R, even mid-ease
    this.curDist += (reach - this.curDist) * ease(reach < this.curDist ? (reach < 1.6 ? 60 : 28) : 3, dt);
    this.curDist = Math.min(this.curDist, reach + Math.max(0, r - HARD_R));
    this.hideSubject(!veh && this.curDist < (this.subjectHidden ? 0.7 : 0.5));
    _c.copy(this.target).addScaledVector(_d, this.curDist);
    if (_c.y < this.target.y - 2 && _c.y < 0.4) _c.y = 0.4;
    if (p.swimming && !veh && _c.y < WATER_LEVEL + 0.5) _c.y = WATER_LEVEL + 0.5;
    cam.position.copy(_c);
    // shake
    // a few Hz and a few cm: an impact thump, not a vibrating view
    if (this.shakeAmt > 0.001) {
      const t = (this.shakeT = (this.shakeT || 0) + dt) * Math.PI * 2;
      cam.position.x += (Math.sin(t * 3.1) + 0.5 * Math.sin(t * 7.3)) * this.shakeAmt * 0.05;
      cam.position.y += (Math.sin(t * 4.3) + 0.5 * Math.sin(t * 9.1)) * this.shakeAmt * 0.035;
      this.shakeAmt *= Math.exp(-dt * 5);
    }
    _c.set(this.target.x, this.target.y + (veh ? 0.2 : 0.15), this.target.z);
    // (pulled in close, by a wall at the subject's back, the point looked at runs on ahead along the boom: the view keeps
    // its heading instead of tipping up at the top of the head)
    cam.lookAt(_t.copy(_c).addScaledVector(_d, -Math.max(0, 2 - this.curDist)));
    // handing over from a cutscene: from its last shot (carried along with the subject) into this view
    const b = this.blend;
    if (b) {
      b.t += dt;
      const k = Math.min(1, b.t / b.dur), e = k * k * k * (k * (k * 6 - 15) + 10); // smootherstep
      _q.copy(cam.quaternion);
      cam.position.lerpVectors(_t.copy(this.target).add(b.off), cam.position, e);
      cam.quaternion.slerpQuaternions(b.quat, _q, e);
      if (b.fov) { cam.fov = b.fov; cam.updateProjectionMatrix(); b.fov = 0; } // (the FOV eases on from the shot's)
      if (k >= 1) this.blend = null;
    }
    this.pos.copy(cam.position);
    // thin occluders (trunks, poles) between the lens and the player: cut away (occluders.js)
    cam.getWorldDirection(_f);
    const sub = veh ? veh.spec : null;
    if (this.blend) this.occluders.clear();
    const occl = this.blend ? 0 : this.occluders.update(dt, cam.position, _f, _c, (veh || p).position.y,
      sub ? sub.width * 0.5 + 0.25 : 0.45, sub ? sub.length * 0.5 + 0.5 : 0.6, veh ? 3 : 2.2);
    this.setNear(this.nearRoom(cam, Math.max(occl, veh ? THREE.MathUtils.clamp(this.curDist * 0.18, 0.4, 1.8) : THREE.MathUtils.clamp(this.curDist * 0.14, 0.25, 0.7))));
    // traffic at the lens or right in front of it, between it and the subject: hidden (Traffic.lens)
    this.game.traffic?.lens(dt, cam.position, this.blend ? null : (veh || p).position);
  }

  /** A boom pinned short (a wall, a pillar, a stall at the player's back) while nobody steers the view swings round, as
   * GTA's does: headings either side are tried with the same ball, one a frame, and the view eases to the one with the
   * most room. Only when `free`: on foot, standing or strolling (walking, the view follows his heading), hands off. */
  swingRound(dt, free, ball, reach, dist) {
    const s = this.swing || (this.swing = { t: 0, k: 0, room: new Float32Array(SWING.length), to: 0, left: NaN });
    if (this.yaw !== s.left) s.to = 0; // (turned by hand, or by a teleport, since the last step)
    s.left = NaN;
    if (!free) { s.t = 0; s.k = 0; s.to = 0; return; }
    if (s.to) {
      const step = s.to * ease(2.5, dt);
      this.yaw += step; s.to -= step;
      if (Math.abs(s.to) < 0.005) s.to = 0; else s.left = this.yaw;
      return;
    }
    s.t = reach < dist * PINNED ? s.t + dt : 0;
    if (s.t < PIN_T) { s.k = 0; return; }
    const y = this.yaw + SWING[s.k], cp = Math.cos(this.pitch);
    _n.set(Math.sin(y) * cp, -Math.sin(this.pitch), Math.cos(y) * cp);
    const hit = this.game.physics.world.castShape(this.target, NO_ROT, _n, ball, 0, dist, false, undefined, FILTER.cameraBoom);
    s.room[s.k] = hit ? hit.time_of_impact : dist;
    if (++s.k < SWING.length) return;
    // (the nearer headings first: a wider one only for clearly more room)
    let best = -1;
    for (let i = 0; i < SWING.length; i++) if (s.room[i] > (best < 0 ? Math.max(reach * 1.5, dist * 0.75) : s.room[best] + 0.3)) best = i;
    s.k = 0; s.t = 0;
    if (best >= 0) { s.to = SWING[best]; s.left = this.yaw; }
  }

  /** A lens pulled in to the subject's head (a wall at their back, a low ceiling) would see the inside of it: the player
   * steps out of view meanwhile. On foot only: in a vehicle, the vehicle decides who shows. */
  hideSubject(hide) {
    if (hide === !!this.subjectHidden) return;
    this.subjectHidden = hide;
    const p = this.game.player;
    if (!p.vehicle) p.root.visible = !hide;
  }

  /** distance from p to the nearest collider the camera keeps clear of (0 inside one) */
  clearance(p) {
    const q = this.game.physics.world.projectPoint(p, true, undefined, FILTER.sightRay);
    return !q ? Infinity : q.isInside ? 0 : Math.hypot(q.point.x - p.x, q.point.y - p.y, q.point.z - p.z);
  }

  /** The farthest near plane, up to `want`, that stays clear of geometry, less TRIM. The plane at distance n reaches
   * n * tanD from its centre: it fits in the free ball round the lens if n * sqrt(1 + tanD^2) does, or else (a lens
   * hugging a wall it looks away from) in the free ball round the plane's own centre. */
  nearRoom(cam, want) {
    if (!this.game.physics) return want;
    const tanV = Math.tan(cam.getEffectiveFOV() * Math.PI / 360), tanD = tanV * Math.sqrt(1 + cam.aspect * cam.aspect);
    const room = (this.clearance(cam.position) - TRIM) / Math.sqrt(1 + tanD * tanD);
    if (room >= want) return want;
    cam.getWorldDirection(_n).multiplyScalar(want).add(cam.position);
    return this.clearance(_n) - TRIM >= want * tanD ? want : room;
  }

  /** follow-view framing for the current vehicle (or on foot): returns the look height above it, sets followDist */
  follow(veh) {
    if (!veh) { this.followDist = this.dist * this.zoom; return 1.55; }
    const s = veh.spec, sz = Math.max(s.length, s.height * 2.2);
    let dist = [sz * 1.25 + 2.5, sz * 1.8 + 4, sz * 0.9 + 1.5][this.mode] * this.zoom;
    let height = s.height * 0.75 + 0.6 + (veh.isBoat ? 1.6 : 0) + (veh.isAircraft ? 1.0 : 0);
    if (this.compact && !veh.isAircraft) { dist *= 1.18; height += 0.45; }
    this.followDist = dist;
    return height;
  }

  // FOV towards `target` (frame-rate independent), plus the decaying kick on top
  easeFov(target, dt) {
    const cam = this.camera, base = cam.fov - this.fovKickOut;
    this.fovKick *= Math.exp(-dt * 3.5);
    if (this.fovKick < 0.02) this.fovKick = 0;
    const fov = base + (target - base) * ease(2, dt) + this.fovKick;
    this.fovKickOut = this.fovKick;
    if (Math.abs(cam.fov - fov) > 0.02) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }

  /** world-space forward on the ground plane (for camera-relative movement) */
  groundForward(out = new THREE.Vector3()) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
}
