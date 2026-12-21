// Fireworks over Marina Bay. Shells climb from the barges on the bay trailing sparks and break into stars that streak
// out, slow in the air and droop: peonies, chrysanthemums with long tails, gold willows that hang and fall, rings
// round a core (in a near-vertical plane, so they read as rings rather than one flat halo), palms of a few heavy comets.
// CPU-simulated; every star is one instanced streak — a camera-facing quad from where it is back along its motion,
// never under ~1.5 px wide (a thinner star keeps its light as coverage: no sparkle on a phone) — all in one draw.
import * as THREE from 'three';

const PALETTE = [0xff3fa4, 0x39f0ff, 0xffd23f, 0x7dff6a, 0xff6a3d, 0xc8a2ff, 0xffffff, 0xff2a3a];
const GOLD = new THREE.Color(1, 0.62, 0.22), EMBER = new THREE.Color(1.6, 0.9, 0.45);
const G = 9.8, STAR_W = 0.45, MIN_PX = 1.5, INTENSITY = 6;
const TYPES = ['peony', 'chrysanthemum', 'chrysanthemum', 'willow', 'ring', 'palm'];
const pick = () => new THREE.Color(PALETTE[Math.floor(Math.random() * PALETTE.length)]);
const _c = new THREE.Color(), _at = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _n = new THREE.Vector3();

const VS = /* glsl */`
  attribute vec3 iPos, iVel; attribute vec4 iCol; // colour (linear, times intensity), seconds of motion the tail shows
  uniform float uPxH;
  varying float vAlong, vAcross; varying vec3 vCol;
  void main() {
    vec3 h = (viewMatrix * vec4(iPos, 1.0)).xyz, t = (viewMatrix * vec4(iPos - iVel * iCol.w, 1.0)).xyz;
    vec3 d = t - h; float len = length(d); d = len > 1e-4 ? d / len : vec3(0.0, -1.0, 0.0);
    float px = 2.0 * -h.z / (projectionMatrix[1][1] * uPxH); // metres per pixel at the star
    float w = max(${STAR_W.toFixed(2)}, ${MIN_PX.toFixed(1)} * px);
    // the streak from half a width before the star to half a width past the end of its tail
    vec3 p = mix(h - d * w * 0.5, t + d * w * 0.5, position.x) + normalize(cross(d, h)) * position.y * w * 0.5;
    vAlong = position.x; vAcross = position.y; vCol = iCol.rgb * ${STAR_W.toFixed(2)} / w;
    gl_Position = projectionMatrix * vec4(p, 1.0);
  }`;
const FS = /* glsl */`
  varying float vAlong, vAcross; varying vec3 vCol;
  void main() {
    // bright at the star, fading (and warming) down its tail, soft across. Interpolated, the streak's coordinates land
    // a hair outside their range at its edges: pow of a negative is NaN, and one NaN pixel, spread by the bloom's
    // blur, blacked out half the frame
    float along = clamp(vAlong, 0.0, 1.0), k = pow(1.0 - along, 1.6) * max(1.0 - vAcross * vAcross, 0.0);
    gl_FragColor = vec4(mix(vCol, vCol * vec3(1.0, 0.7, 0.45), along) * k, 1.0);
  }`;

export class Fireworks {
  /** big: fewer shells (3 in 5 of those launched), each breaking ~1.6x as wide (the phone's Low preset: at its
   * resolution a burst across the bay was a small blob of streaks a pixel and a half wide) */
  constructor(scene, max = 9000, { big = false } = {}) {
    this.scene = scene; this.max = max; this.n = 0;
    this.spread = big ? 1.6 : 1; this.rate = big ? 0.6 : 1; this.due = 0;
    // per star (live ones packed at the front): position, velocity, colour, colour + tail seconds as drawn, life left,
    // life, drag, share of gravity, crackle; a shell also carries its burst type and two colours
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.base = new Float32Array(max * 3); this.col = new Float32Array(max * 4);
    this.life = new Float32Array(max); this.life0 = new Float32Array(max); this.drag = new Float32Array(max); this.grav = new Float32Array(max);
    this.glitter = new Uint8Array(max); this.shell = new Int8Array(max); this.shellCol = new Float32Array(max * 6);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const inst = k => new THREE.InstancedBufferAttribute(new Float32Array(max * k), k).setUsage(THREE.DynamicDrawUsage);
    this.attrs = [inst(3), inst(3), inst(4)];
    ['iPos', 'iVel', 'iCol'].forEach((k, i) => g.setAttribute(k, this.attrs[i]));
    g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uPxH: { value: 1000 } }, vertexShader: VS, fragmentShader: FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.points = new THREE.Mesh(g, this.mat);
    this.points.name = 'fireworks'; this.points.frustumCulled = false; this.points.visible = false;
    // the render target being drawn sets the pixel size
    const size = new THREE.Vector2();
    this.points.onBeforeRender = r => { const rt = r.getRenderTarget(); this.mat.uniforms.uPxH.value = rt ? rt.height : r.getDrawingBufferSize(size).y; };
    scene.add(this.points);
  }

  _add(x, y, z, vx, vy, vz, c, life, drag, grav, tail) {
    if (this.n >= this.max) return -1;
    const k = this.n++;
    this.pos.set([x, y, z], k * 3); this.vel.set([vx, vy, vz], k * 3); this.base.set([c.r, c.g, c.b], k * 3); this.col[k * 4 + 3] = tail;
    this.life[k] = this.life0[k] = life; this.drag[k] = drag; this.grav[k] = grav; this.shell[k] = -1; this.glitter[k] = 0;
    return k;
  }

  /** a shell from a barge on the water under `at`, climbing to break there into a burst of a random type (false: this
   * one isn't fired, the big preset's thinner cadence or no room) */
  launch(at) {
    if ((this.due += this.rate) < 1) return false;
    this.due -= 1;
    const gs = G * 3.2, vy = Math.sqrt(2 * gs * Math.max(20, at.y - 3));
    const k = this._add(at.x, 3, at.z, 0, vy, 0, EMBER, vy / gs, 0, 3.2, 0.12);
    if (k < 0) return false;
    this.shell[k] = Math.floor(Math.random() * TYPES.length);
    const a = pick(), b = pick();
    this.shellCol.set([a.r, a.g, a.b, b.r, b.g, b.b], k * 6);
    return true;
  }

  /** stars bursting at `center` (about `count`; the type sets its own share) */
  burst(center, count = 260, type = TYPES[Math.floor(Math.random() * TYPES.length)], A = pick(), B = pick()) {
    const n = Math.min(count, 220), speed = (18 + Math.random() * 10) * this.spread, { x: cx, y: cy, z: cz } = center;
    const star = (dx, dy, dz, s, c, life, drag, grav, tail) => this._add(cx, cy, cz, dx * s, dy * s, dz * s, _c.copy(c).multiplyScalar(INTENSITY), life, drag, grav, tail);
    const sphere = (m, s, f) => { for (let i = 0; i < m; i++) { const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u); f(r * Math.cos(a), u, r * Math.sin(a), s * (0.92 + Math.random() * 0.16), i); } };
    if (type === 'peony') sphere(n, speed, (x, y, z, s, i) => star(x, y, z, s, i % 2 ? A : B, 2.1 + Math.random() * 0.6, 1.7, 0.35, 0.07));
    else if (type === 'chrysanthemum') sphere(n, speed * 1.1, (x, y, z, s, i) => { const k = star(x, y, z, s, i % 3 ? A : GOLD, 2.3 + Math.random() * 0.6, 1.5, 0.35, 0.28); if (k >= 0 && Math.random() < 0.3) this.glitter[k] = 1; });
    else if (type === 'willow') sphere(Math.round(n * 0.75), speed * 0.85, (x, y, z, s) => star(x, y, z, s, GOLD, 3.6 + Math.random() * 1.2, 2.6, 0.55, 0.55));
    else if (type === 'palm') {
      for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, e = 0.35 + Math.random() * 0.5; star(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e), speed * 1.25, GOLD, 2.8, 1.1, 0.6, 0.45); }
      sphere(Math.round(n * 0.25), speed * 0.5, (x, y, z, s) => star(x, y, z, s, A, 1.6, 1.8, 0.35, 0.06));
    } else {
      // ring: in a near-vertical plane (seen across the bay as a ring, not a flat halo) round a core of the other colour
      _n.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).normalize();
      _u.set(0, 1, 0).cross(_n).normalize(); _v.crossVectors(_n, _u);
      const m = Math.round(n * 0.6);
      for (let i = 0; i < m; i++) { const a = i / m * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); star(_u.x * c + _v.x * s, _u.y * c + _v.y * s, _u.z * c + _v.z * s, speed * (0.97 + Math.random() * 0.06), A, 2.2 + Math.random() * 0.3, 1.6, 0.3, 0.12); }
      sphere(Math.round(n * 0.3), speed * 0.45, (x, y, z, s) => star(x, y, z, s, B, 1.8, 1.8, 0.35, 0.06));
    }
  }

  update(dt) {
    for (let i = 0; i < this.n;) {
      const o = i * 3;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // a shell at its apex breaks into its stars (appended at the end); the last star takes this slot
        if (this.shell[i] >= 0) {
          const s = this.shellCol, c = i * 6;
          this.burst(_at.set(this.pos[o], this.pos[o + 1], this.pos[o + 2]), 180, TYPES[this.shell[i]], new THREE.Color(s[c], s[c + 1], s[c + 2]), new THREE.Color(s[c + 3], s[c + 4], s[c + 5]));
        }
        this._move(--this.n, i);
        continue;
      }
      const d = Math.exp(-dt * this.drag[i]);
      this.vel[o] *= d; this.vel[o + 1] = this.vel[o + 1] * d - G * this.grav[i] * dt; this.vel[o + 2] *= d;
      this.pos[o] += this.vel[o] * dt; this.pos[o + 1] += this.vel[o + 1] * dt; this.pos[o + 2] += this.vel[o + 2] * dt;
      // fading out at the end; glittering stars crackle as they burn out
      let f = Math.min(1, this.life[i] / Math.min(1.2, this.life0[i] * 0.5));
      if (this.glitter[i] && this.life[i] < 1.2) f *= Math.random() < 0.45 ? 1.8 : 0.1;
      this.col[i * 4] = this.base[o] * f; this.col[i * 4 + 1] = this.base[o + 1] * f; this.col[i * 4 + 2] = this.base[o + 2] * f;
      i++;
    }
    // idle between shows: no draw, no uploads
    const live = this.n;
    this.points.visible = live > 0;
    this.points.geometry.instanceCount = live;
    if (!live) return;
    [this.pos, this.vel, this.col].forEach((src, k) => {
      const a = this.attrs[k];
      a.array.set(src.subarray(0, live * a.itemSize)); a.clearUpdateRanges(); a.addUpdateRange(0, live * a.itemSize); a.needsUpdate = true;
    });
  }

  /** move star `from` into slot `to` */
  _move(from, to) {
    if (from === to) return;
    for (const [a, s] of [[this.pos, 3], [this.vel, 3], [this.base, 3], [this.col, 4], [this.shellCol, 6]]) a.copyWithin(to * s, from * s, from * s + s);
    for (const a of [this.life, this.life0, this.drag, this.grav, this.glitter, this.shell]) a[to] = a[from];
  }

  dispose() { this.scene.remove(this.points); this.points.geometry.dispose(); this.mat.dispose(); }
}
