// The bystander's clip: when the street films the player ('views' from Hype), now and then — always for a creator's
// set piece in Go Viral — the clip pops up as a vertical phone video (ui/spice.js makeClipCard) showing the moment
// from where one of them stood. One still per clip, rendered on the frame after the event (a beat later for a durian or
// someone knocked down: on the ground, in the cloud): the scene through a phone-shaped camera at the filmer's eye into a
// small half-float target (180x320, ~1/4 of the phone's own frame), graded (their exposure, ACES, sRGB, a phone
// camera's punch) into an 8-bit one, and read back without a stall (readRenderTargetPixelsAsync: a pixel-pack buffer
// and a fence) into the card's canvas. The card animates the still in CSS (push-in, handheld sway, comments rising):
// nothing runs per frame.
// Whose phone: the creator's (at eye height, held up, a step aside) when it is theirs, else (and after it) the crowd's
// (those filming, then anyone about), each with nobody, no tree trunk and nothing solid in the physics world between
// it and the player (in a crowd, where every line passes someone, one over their shoulders) — and what happened, when
// that was off to his side (a durian's victim, a wreck): the phone frames both, from his side. Signboards, shutters
// and stall fascias have no collider, so the still itself is checked too: the grade pass reads the depth under a few
// points on the player (or his car) and on what happened (smoke writes none: the live puffs between the phone and a
// point on him are added up on the CPU), and a still that hides them, or came out black or one flat colour, is shot
// again from the next phone; after TRIES there's no card (the views still count). Everything is made at load and the
// grade program compiled then; the scene pass uses the programs the main render already has (a render target bound:
// linear output, no tone mapping — the same keys as the composer's).
import * as THREE from 'three';
import { U } from '../gfx/globals.js';
import { districtAt } from '../ui/districts.js';
import { makeClipCard } from '../ui/spice.js';
import { clearLine } from '../core/visibility.js';

const W = 180, H = 320;        // px of the still (9:16)
const COOL = 30;               // s between two crowd clips getting a card (a creator's always does)
const CHANCE = 0.55;           // of a crowd clip getting one
const MIN_VIEWS = 8000;        // smaller clips don't make the feed
const DARK = 0.06, FLAT = 0.04; // a still darker than this (mean luminance), or flatter (spread / mean), is no clip
const TRIES = 3;               // phones a clip's still is shot from before it is given up
const BEAT = { durian: 0.7, hit: 0.5 }; // s after the event its still is caught (the fall, the cloud blooming)
const OFF = new Set(['durian', 'hit', 'crash', 'explosion']); // clips of something that happened off him (at e.pos)
const OFF_R = [2, 25];         // m from him that is framed with him (nearer: he covers it; further: it's its own clip)
const HAZE = { durian: 2.8 };   // m round what happened that its cloud will hang at the beat (choosing phones before it blooms)
const THICK = 0.5;             // how much of the light the smoke between a phone and a point of him may take before he's lost in it
// a puff's opacity q of its radius out from its middle: fx.js's soft texture (1 at the middle, 0.6, 0.18, 0 at the edge)
const SOFT = q => q < 0.35 ? 1 - q / 0.35 * 0.4 : q < 0.7 ? 0.6 - (q - 0.35) / 0.35 * 0.42 : 0.18 * (1 - q) / 0.3;
const ZOOM = [10, 46], WIDE = 54; // a phone's vertical field of view (deg): zoomed onto one subject, out to fit two (no further: he'd be a speck)
const TALL = 0.16;             // of the frame's height he stands, on foot, at the least (framed with what happened from too far: a speck)
// the points the still is checked at, as [up, along, across] in m (a person: shins to head; a car: its middle, ends
// and roof, in its own length / height units), how much nearer than one the subject's own surface may be, and how
// many must show
const ON_FOOT = { at: [[0.35, 0, 0], [0.9, 0, 0], [1.25, 0, 0], [1.6, 0, 0], [1.1, 0, 0.25]], slack: 0.35, need: 3 }; // (a head over someone's shoulder isn't him)
const IN_CAR = { at: [[0.55, 0, 0], [0.55, 0.35, 0], [0.55, -0.35, 0], [0.9, 0, 0], [0.3, 0, 0]], slack: 1.6, need: 2 };
const AT_EVENT = { at: [[0.3, 0, 0], [0.8, 0, 0], [1.3, 0, 0]], slack: 0.8, need: 1 };
const PROBES = 8;              // ON_FOOT / IN_CAR's five and AT_EVENT's three
const _to = new THREE.Vector3(), _d = new THREE.Vector3(), _cp = new THREE.Vector3(), _aim = new THREE.Vector3(), _ev = new THREE.Vector3(), _pv = new THREE.Vector3();

// who posts it, and what the comments say (Singlish; the last pool is any clip's)
const HANDLES = ['@kopi.kakis', '@ahma.drives', '@sgroads.kakis', '@shiok.sia', '@hdb.uncle', '@lepak.lah', '@chope.queen', '@makan.mafia', '@jiak.png', '@steady.bom'];
const COMMENTS = {
  nearmiss: ['walao so close!!', 'almost kena sia', 'my heart pain watching this', 'TP where are you', 'one more inch only'],
  drift: ['Tokyo drift? Tanjong drift!', 'tyres sibei pain', 'drift king of the CBD', 'liddat also can ah'],
  supercar: ['COE how much ah', 'confirm rich kid', 'can sit inside or not', 'photo first!!', 'this one need 2 COEs'],
  crash: ['aiyoh the insurance', 'walao eh', 'his car pengsan already', 'NCD gone liao'],
  stunt: ['wah can fly one!', 'send it!!', 'LTA: cars cannot fly', 'physics say no, he say yes'],
  explosion: ['siao liao', 'run first, film later', 'this one confirm on the news'],
  splash: ['my shoes!!', 'kena splash', 'walao my office pants', 'whole kerb become river'],
  hit: ['wah lau eh', 'call police lah', 'confirm kena saman'],
  durian: ['the smell reach my office already', 'king of fruits, king of crimes', 'Musang King or Musang Kena?', 'can smell through the screen sia', 'this one need NEA'],
  any: ['walao', 'confirm kena saman', 'this one sure go viral', 'steady lah bro', 'only in SG', 'who is this guy', 'first!', 'ownself film ownself', 'shiok sia', 'sibei power'],
};
const pick = a => a[Math.floor(Math.random() * a.length)];

export class BystanderClips {
  constructor(game) {
    this.game = game;
    this.cam = new THREE.PerspectiveCamera(46, W / H, 0.25, 900);
    this.scene = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W, H) });
    this.out = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
    // probes: per point, where it falls in the still (uv), how far down the lens it is, and how much nearer the
    // subject's own surface may be; the pass writes whether nothing nearer covers it into its pixel of the top row's alpha
    this.probes = Array.from({ length: PROBES }, () => new THREE.Vector4(-1, -1, 0, 0));
    this.fogged = new Uint8Array(PROBES); // (per probe: smoke over it, which writes no depth for the pass to see)
    this.grade = new THREE.ShaderMaterial({
      uniforms: { tScene: { value: this.scene.texture }, tDepth: { value: this.scene.depthTexture }, tExposure: { value: null }, uExposure: { value: 1 }, uAuto: { value: 0 },
        uProbe: { value: this.probes }, uNF: { value: new THREE.Vector2(this.cam.near, this.cam.far) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tScene; uniform sampler2D tDepth; uniform sampler2D tExposure; uniform float uExposure; uniform float uAuto;
        uniform vec4 uProbe[${PROBES}]; uniform vec2 uNF; varying vec2 vUv;
        vec3 fit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
        float seen() {
          if (gl_FragCoord.y > 1.0 || gl_FragCoord.x > ${PROBES}.0) return 1.0;
          vec4 p = uProbe[int(gl_FragCoord.x)];
          float z = texture2D(tDepth, p.xy).r * 2.0 - 1.0, d = 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x));
          return d > p.z - p.w ? 1.0 : 0.0;
        }
        void main() {
          vec3 c = texture2D(tScene, vec2(vUv.x, 1.0 - vUv.y)).rgb;   // (rows top-down: the readback fills an ImageData)
          float e = 0.85 * uExposure * (uAuto > 0.5 ? clamp(texture2D(tExposure, vec2(0.5)).r, 0.5, 3.0) : 1.0);
          c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c * e / 0.6);
          c = clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * fit(c), 0.0, 1.0);
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = clamp(mix(vec3(l), c, 1.18), 0.0, 1.0); c = mix(c, c * c * (3.0 - 2.0 * c), 0.35); // a phone camera's punch
          c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
          vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.55;                         // and its lens falloff
          gl_FragColor = vec4(c, seen());
        }`,
      depthTest: false, depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.grade);
    quad.frustumCulled = false;
    this.quad = new THREE.Scene().add(quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.px = new Uint8Array(W * H * 4);
    this.img = new ImageData(new Uint8ClampedArray(this.px.buffer), W, H);
    this.card = makeClipCard(game.ui, W, H);
    this.ctx2d = this.card.canvas.getContext('2d');
    this.job = null; this.busy = false; this.coolT = 0;
    this.hid = []; // beacons hidden for the still
    this.cost = 0; // ms of main-thread time the last still took (tests/scratch/clipcost.mjs)
    this.still = null; // the last still's { mean, spread } of luminance, and its subject's points shown (tests/scratch/hudpile.mjs)
    // the targets and the grade's program now, not when the first clip comes
    const R = game.R.renderer, prev = R.getRenderTarget();
    R.initRenderTarget(this.scene);
    R.setRenderTarget(this.out); R.render(this.quad, this.quadCam); R.setRenderTarget(prev);
    game.events.on('views', e => this.onClip(e));
  }

  /** a clip is out: queue a still of it if it makes the feed, from the phones that can see it */
  onClip(e) {
    const g = this.game, now = performance.now() / 1000;
    if (this.job || this.busy || g.state !== 'play' || !g.ui.hud.visible || g.cameraRig.override) return;
    // (a crowd's clip only in free roam or a job about being filmed: a story mission's screen is busy enough)
    if (!e.by && (now < this.coolT || e.views < MIN_VIEWS || Math.random() > CHANCE || (g.missions.active && !g.missions.active.mission.filmable))) return;
    const P = g.player.position, p = e.pos || P, off = e.pos && OFF.has(e.kind) ? Math.hypot(p.x - P.x, p.z - P.z) : 0;
    const job = { at: off > OFF_R[0] && off < OFF_R[1] ? new THREE.Vector3(p.x, p.y, p.z) : null, t: now + (BEAT[e.kind] || 0), haze: HAZE[e.kind] || 0 };
    job.eyes = this.eyes(e.by, job);
    if (!job.eyes.length) return;
    this.coolT = now + COOL;
    const pool = [...(e.comments || COMMENTS[e.kind] || COMMENTS.crash)], any = [...COMMENTS.any], comments = [];
    for (let i = 0; i < 3; i++) { const from = i === 1 || !pool.length ? any : pool; comments.push(from.splice(Math.floor(Math.random() * from.length), 1)[0]); }
    this.job = Object.assign(job, { handle: e.handle || pick(HANDLES), tag: e.tag, feed: e.feed, where: districtAt(p.x, p.z) || 'Singapore', views: e.views, comments,
      likes: Math.round(e.views * (0.04 + Math.random() * 0.05)), roll: (Math.random() - 0.5) * 0.14 });
  }

  /** what the phone aims at: the car's middle, or his chest */
  aim(out = _aim) { const P = this.game.player, v = P.vehicle; return v ? out.copy(v.position).setY(v.position.y + 0.7) : out.copy(P.position).setY(P.position.y + 1); }

  /** the eye of someone filming (a crowd person, or a set piece's { pos, hs }) */
  eyeOf(p, out = new THREE.Vector3()) { return out.set(p.pos.x, p.pos.y + 1.47 * (p.hs || 1), p.pos.z); }

  /** up to TRIES phones with a clear view, best first: the creator's (`by`: at eye height, held up overhead, a step
   *  aside), then the crowd's: those filming, then anyone else about who isn't running from it, nearest the distance
   *  a phone films from (~15 m; ~11 m with something that happened beside him, and the more in line with the two the
   *  better, from his side: the less it zooms out to keep both in a narrow frame) */
  eyes(by, job) {
    const g = this.game, P = g.player.position, out = [], crowded = [];
    // (one whose line passes someone goes on a list: in a crowd, a phone over their shoulders may see him all the
    // same, and the still's probes tell)
    const tryEye = (eye, p) => { if (this.sees(eye, p, job)) out.push(eye.clone()); else if (crowded.length < TRIES * 4) crowded.push([eye.clone(), p]); };
    if (by) {
      const eye = this.eyeOf(by);
      _d.set(P.z - eye.z, 0, eye.x - P.x).normalize(); // (sideways to the line of sight)
      for (const [up, side] of [[0, 0], [0.5, 0], [0, 0.9], [0, -0.9], [0.5, 1.6], [0.5, -1.6]]) {
        _cp.copy(eye).addScaledVector(_d, side); _cp.y += up;
        tryEye(_cp, by); if (out.length === 2) break;
      }
    }
    const want = job.at ? 11 : 15, far = job.at ? 26 : 35, crowd = [];
    for (const p of g.peds.peds) {
      if (p === by || p.script || p.state === 'knocked' || p.state === 'flee' || p.state === 'dive') continue;
      const d = Math.hypot(p.pos.x - P.x, p.pos.z - P.z);
      if (d < 6 || d > far) continue;
      const eye = this.eyeOf(p), fov = this.frame(eye, job, _to);
      // (from his side of it, him in front: from the far side what happened stands in front of him, a durian's
      // cloud over him)
      const behind = job.at && Math.hypot(p.pos.x - job.at.x, p.pos.z - job.at.z) < d ? 10 : 0;
      if (fov) crowd.push([Math.abs(d - want) * 1.5 + (job.at ? fov * 0.5 : 0) + (p.state === 'film' ? 0 : 6) + behind, p, eye]);
    }
    crowd.sort((a, b) => a[0] - b[0]);
    for (const [, p, eye] of crowd) { if (out.length >= TRIES) break; tryEye(eye, p); }
    for (const [eye, p] of crowded) { if (out.length >= TRIES) break; if (this.sees(eye, p, job, false)) out.push(eye); }
    return out;
  }

  /** a phone at `eye` sees him, and what happened (job.at), past people (unless `people` is false), trunks and the
   *  solid city, both in its frame, and him not through what happened's cloud */
  sees(eye, self, job, people = true) {
    const aim = this.aim();
    if (!this.unblocked(eye, self, aim, people) || !clearLine(this.game, eye, aim)) return false;
    if (!job.at) return true;
    if (job.haze && this.hazed(eye, aim, job)) return false;
    _ev.copy(job.at).setY(job.at.y + 0.8);
    return this.unblocked(eye, self, _ev, people) && clearLine(this.game, eye, _ev) && !!this.frame(eye, job, _to);
  }

  /** where the phone points from `eye` (into `out`) and its field of view: on him, zoomed so he fills about a third of
   *  the frame's height on foot, his car most of its width (phones zoom; a car 40 m off would be a speck), or on him
   *  and what happened, out as far as it takes to fit both across the narrow frame; 0 if they don't fit, or he'd be a
   *  speck in it (on foot under TALL of its height) */
  frame(eye, job, out) {
    const aim = this.aim(), dist = Math.hypot(aim.x - eye.x, aim.z - eye.z) || 1, reach = this.game.player.vehicle ? 6 : 3;
    const zoom = THREE.MathUtils.clamp(2 * Math.atan(reach / dist) * THREE.MathUtils.RAD2DEG, ZOOM[0], ZOOM[1]);
    if (!job.at) { out.copy(aim); return zoom; }
    _ev.copy(job.at).setY(job.at.y + 0.6);
    out.addVectors(aim, _ev).multiplyScalar(0.5);
    // half the angle between the two seen from the eye, plus a person's width each side, as a vertical field of view
    const a = Math.atan2(aim.z - eye.z, aim.x - eye.x), b = Math.atan2(_ev.z - eye.z, _ev.x - eye.x);
    const half = Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) / 2 + Math.atan(1.2 / dist);
    const fov = Math.max(zoom, 2 * Math.atan(Math.tan(half) / (W / H)) * THREE.MathUtils.RAD2DEG);
    if (!this.game.player.vehicle && 1.8 / (2 * dist * Math.tan(fov / 2 * THREE.MathUtils.DEG2RAD)) < TALL) return 0;
    return fov <= WIDE ? fov : 0;
  }

  /** the cloud over what happened (a ball job.haze m round it, a metre up) hangs between a phone at `eye` and `to` */
  hazed(eye, to, job) {
    const a = job.at, dx = to.x - eye.x, dy = to.y - eye.y, dz = to.z - eye.z, ay = a.y + 1;
    const t = ((a.x - eye.x) * dx + (ay - eye.y) * dy + (a.z - eye.z) * dz) / (dx * dx + dy * dy + dz * dz || 1);
    if (t <= 0 || t >= 1) return false;
    const px = eye.x + dx * t - a.x, py = eye.y + dy * t - ay, pz = eye.z + dz * t - a.z;
    return px * px + py * py + pz * pz < job.haze * job.haze;
  }

  /** nobody (but the filmer) and no tree trunk between a phone at `eye` and `to`: people block each other's shots, and
   *  street trees (not in the physics world away from the player) block a lot of them */
  unblocked(eye, self, to, people = true) {
    const g = this.game, dx = to.x - eye.x, dz = to.z - eye.z, dy = to.y - 0.2 - eye.y, L2 = dx * dx + dz * dz || 1;
    for (let t = 0.08, step = 1.2 / Math.sqrt(L2); t < 0.85; t += step) if (g.treeColliders?.trunkNear(eye.x + dx * t, eye.z + dz * t, 0.5)) return false;
    if (!people) return true;
    for (const p of g.peds.peds) {
      if (p === self) continue;
      const t = ((p.pos.x - eye.x) * dx + (p.pos.z - eye.z) * dz) / L2;
      if (t < 0.02 || t > 0.9) continue;
      const ex = eye.x + dx * t - p.pos.x, ez = eye.z + dz * t - p.pos.z;
      if (ex * ex + ez * ez < 0.36 && eye.y + dy * t < p.pos.y + 1.8 * (p.hs || 1)) return false;
    }
    return true;
  }

  /** the probes for this still: `spec`'s points on a subject at `pos` facing `yaw` (a car's points scaled by its
   *  length / height), from probe `k` on; their visible count is read back with the still. `smoke`: one lost in the
   *  smoke in the air between (a durian's cloud over him) doesn't count either */
  probe(k, spec, pos, yaw, len, ht, smoke = false) {
    const cam = this.cam, e = cam.matrixWorldInverse.elements, s = Math.sin(yaw), c = Math.cos(yaw);
    for (const [up, along, across] of spec.at) {
      const f = along * len;
      _pv.set(pos.x - s * f + c * across, pos.y + up * ht, pos.z - c * f - s * across);
      this.fogged[k] = smoke && this.smoke(cam.position, _pv) > THICK ? 1 : 0;
      const z = -(e[2] * _pv.x + e[6] * _pv.y + e[10] * _pv.z + e[14]); // (down the lens)
      _pv.project(cam);
      const inside = z > cam.near && Math.abs(_pv.x) < 0.97 && Math.abs(_pv.y) < 0.97;
      this.probes[k++].set(inside ? _pv.x * 0.5 + 0.5 : -1, inside ? _pv.y * 0.5 + 0.5 : -1, z, spec.slack);
    }
    return k;
  }

  /** after the main render (Game.tick): the queued still (once its beat has come), graded and on its way back from the GPU */
  render() {
    const job = this.job; if (!job || performance.now() / 1000 < job.t) return;
    const g = this.game, R = g.R.renderer, cam = this.cam, t0 = performance.now(), eye = job.eyes.shift();
    const fov = this.frame(eye, job, _to);
    if (!fov) { if (!job.eyes.length) this.job = null; return; } // (he moved out of this one's frame: the next phone)
    this.job = null; this.busy = true;
    // the phone a hand's length in front of the face, aimed, held a little crooked
    _d.subVectors(_to, eye).setY(0).normalize();
    cam.position.copy(eye).addScaledVector(_d, 0.35);
    cam.fov = fov; cam.updateProjectionMatrix();
    cam.lookAt(_to); cam.rotateZ(job.roll); cam.layers.mask = g.camera.layers.mask;
    cam.updateMatrixWorld();
    // what it must show: him (or his car), and what happened
    const P = g.player, v = P.vehicle;
    let k = v ? this.probe(0, IN_CAR, v.position, v.yaw(), v.spec.length, v.spec.height, true) : this.probe(0, ON_FOOT, P.position, P.facing, 1, 1, true);
    if (job.at) k = this.probe(k, AT_EVENT, job.at, 0, 1, 1); // (what happened may sit in its own cloud: that's the shot)
    for (; k < PROBES; k++) this.probes[k].set(-1, -1, 0, 0);
    // the shadow map is this frame's; mission and activity beacons are HUD, not something a phone sees; and him
    // whatever the game's own camera does (pulled in to his head by a wall at his back it hides him from itself: a
    // phone across the street sees him, and its probes would see straight through where he was)
    const sm = R.shadowMap, auto = sm.autoUpdate, needs = sm.needsUpdate, prev = R.getRenderTarget();
    sm.autoUpdate = false; sm.needsUpdate = false;
    const hid = this.hid; hid.length = 0;
    const hide = o => { if (o?.visible) { o.visible = false; hid.push(o); } };
    for (const h of g.missions.markers) hide(h.m.group);
    hide(g.missions.giver?.m.group);
    for (const a of g.activities.list) hide(a.m.group);
    const him = !v && g.cameraRig.subjectHidden ? P.root : null;
    if (him) him.visible = true;
    _cp.copy(U.cameraPos.value); U.cameraPos.value.copy(cam.position);
    R.setRenderTarget(this.scene); R.clear(); R.render(g.scene, cam);
    U.cameraPos.value.copy(_cp);
    for (const o of hid) o.visible = true;
    if (him) him.visible = false;
    const u = this.grade.uniforms, ae = g.R.autoExposure;
    u.uExposure.value = R.toneMappingExposure; u.tExposure.value = ae?.texture ?? null; u.uAuto.value = ae ? 1 : 0;
    R.setRenderTarget(this.out); R.render(this.quad, this.quadCam);
    R.setRenderTarget(prev);
    sm.autoUpdate = auto; sm.needsUpdate = needs;
    this.cost = performance.now() - t0;
    const spec = v ? IN_CAR : ON_FOOT, n = spec.at.length;
    R.readRenderTargetPixelsAsync(this.out, 0, 0, W, H, this.px)
      .then(() => {
        const seen = this.seen(0, n), seenAt = job.at ? this.seen(n, n + AT_EVENT.at.length) : AT_EVENT.need;
        for (let i = 0; i < PROBES; i++) this.px[i * 4 + 3] = 255;
        if (!this.blank(seen) && seen >= spec.need && seenAt >= AT_EVENT.need) { this.ctx2d.putImageData(this.img, 0, 0); this.card(job); return; }
        // (a wall, a sign or a shutter in the way, or nothing to see: from the next phone, next frame)
        if (job.eyes.length) this.job = job;
      })
      .catch(e => console.warn('bystander clip', e))
      .finally(() => { this.busy = false; });
  }

  /** how many of probes a..b the still shows (in the frame, nothing nearer than the subject over them, no thick smoke) */
  seen(a, b) {
    let n = 0;
    for (let i = a; i < b; i++) if (this.probes[i].x >= 0 && this.px[i * 4 + 3] > 127 && !this.fogged[i]) n++;
    return n;
  }

  /** how much of the light from `to` the smoke in the air (exhaust, tyre smoke, a durian's cloud) takes on its way to a
   *  phone at `eye`, 0..1: each puff on the line by its opacity there (fx.js's soft disc, faded near the lens) */
  smoke(eye, to) {
    const dx = to.x - eye.x, dy = to.y - eye.y, dz = to.z - eye.z, L2 = dx * dx + dy * dy + dz * dz || 1;
    let clear = 1;
    for (const S of [this.game.fx?.smoke, this.game.fx?.tyre]) {
      if (!S?.live) continue;
      for (let i = 0, N = Math.min(S.n, S.max); i < N; i++) {
        const a0 = S.alpha[i], r = S.size[i] * 0.5; if (a0 < 0.02 || r <= 0) continue;
        const j = i * 3, px = S.pos[j] - eye.x, py = S.pos[j + 1] - eye.y, pz = S.pos[j + 2] - eye.z;
        const t = (px * dx + py * dy + pz * dz) / L2; if (t <= 0 || t >= 1) continue;
        const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t, q = Math.sqrt(ex * ex + ey * ey + ez * ez) / r;
        if (q >= 1) continue;
        const d = Math.sqrt(L2) * t, a = a0 * SOFT(q) * THREE.MathUtils.smoothstep(d, S.uniforms.uNear.value.x, S.uniforms.uNear.value.y);
        clear *= 1 - Math.min(1, a);
      }
    }
    return 1 - clear;
  }

  /** the still read back is near black, or one flat colour (8x8 samples over its middle three quarters, clear of the
   *  lens falloff); `seen`: its subject's points it shows, kept with its stats */
  blank(seen) {
    const px = this.px; let s = 0, s2 = 0;
    for (let k = 0; k < 64; k++) {
      const x = Math.floor(W * (0.125 + 0.75 * ((k & 7) + 0.5) / 8)), y = Math.floor(H * (0.125 + 0.75 * ((k >> 3) + 0.5) / 8)), i = (y * W + x) * 4;
      const l = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
      s += l; s2 += l * l;
    }
    const mean = s / 64, spread = Math.sqrt(Math.max(0, s2 / 64 - mean * mean));
    this.still = { mean, spread, seen };
    return mean < DARK || spread < FLAT * mean;
  }
}
