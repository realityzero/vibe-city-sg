// The Merlion (8.6 m): lion head with a curly mane on a scaled fish body rising from sculpted waves,
// spouting a water jet into Marina Bay. Plus the Merlion cub behind it.
import { THREE, U, Bucket, canvasTexture, rng, lerp, smooth, circlePoly, frameFromAngle } from './common.js';
import { WATER_LEVEL } from '../../core/constants.js';

// the head, mane, fins and waves: cement-fondu skin, faintly mottled
function stoneTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const R = rng(13);
    ctx.fillStyle = '#ece8df'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) { const g = 205 + Math.floor(R() * 45); ctx.fillStyle = `rgba(${g},${g - 4},${g - 10},0.5)`; ctx.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 3); }
  });
}

/**
 * The statues' stone, floodlit at night by lamps on the deck in front of them (lamps: Vector4s, world position and
 * strength): each surface lit by how squarely it faces them, falling off with distance — chest, face and jaw bright,
 * the crown of the mane and the back in shadow — rather than glowing evenly all over.
 */
function floodlit(map, lamps, { base = 0xffffff, rough = 0.62 } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: base, map, roughness: rough, emissive: 0xffe2bc, emissiveMap: map });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.night; sh.uniforms.uLamps = { value: lamps };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFlP, vFlN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlP = (modelMatrix * vec4(transformed, 1.0)).xyz; vFlN = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight; uniform vec4 uLamps[${lamps.length}]; varying vec3 vFlP, vFlN;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec3 n = normalize(vFlN); float k = 0.02;
  for (int i = 0; i < ${lamps.length}; i++) { vec3 d = uLamps[i].xyz - vFlP; float r = length(d); k += uLamps[i].w * max(dot(n, d / r), 0.0) / (1.0 + r * r * 0.03); }
  totalEmissiveRadiance *= uNight * k;
}`);
  };
  mat.customProgramCacheKey = () => 'lmflood' + lamps.length;
  return mat;
}

function scaleTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#e9e5dc'; ctx.fillRect(0, 0, w, h);
    const rows = 8, cols = 8, rw = w / cols, rh = h / rows;
    for (let r = -1; r <= rows; r++) for (let c = -1; c <= cols; c++) {
      const x = c * rw + (r % 2 ? rw / 2 : 0), y = r * rh;
      const g = ctx.createRadialGradient(x + rw / 2, y + rh * 0.2, 2, x + rw / 2, y + rh * 0.3, rw * 0.75);
      g.addColorStop(0, '#f1eee7'); g.addColorStop(0.75, '#ddd8cd'); g.addColorStop(1, '#b9b2a4');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x + rw / 2, y + rh * 0.35, rw * 0.56, rh * 0.85, 0, 0, Math.PI); ctx.fill();
      ctx.strokeStyle = 'rgba(120,110,95,0.55)'; ctx.lineWidth = 2; ctx.stroke();
    }
  });
}

/** Builds a merlion in local space (facing +x, base at y=0). Returns {bucket, mouth: Vector3, height} */
function merlionGeometry(B, mats, seed = 1) {
  const R = rng(seed);
  const { body, stone, dark, base } = mats;
  // --- wave base
  const wave = new THREE.CylinderGeometry(2.6, 3.2, 1.6, 28, 4);
  const wp = wave.attributes.position;
  for (let i = 0; i < wp.count; i++) {
    const x = wp.getX(i), y = wp.getY(i), z = wp.getZ(i); const a = Math.atan2(z, x);
    const k = 1 + 0.12 * Math.sin(a * 5 + y * 2) + 0.06 * Math.sin(a * 13);
    wp.setXYZ(i, x * k, y + (y > 0.7 ? 0.25 * Math.sin(a * 6) : 0), z * k);
  }
  wave.computeVertexNormals(); wave.translate(0, 0.8, 0);
  B.add(stone, wave);
  // --- fish body: tube along a spine from the waves up to the neck
  const spine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.4, 1.0, 0), new THREE.Vector3(-0.2, 2.6, 0), new THREE.Vector3(0.05, 4.2, 0), new THREE.Vector3(0.2, 5.4, 0), new THREE.Vector3(0.25, 6.1, 0),
  ]);
  const rad = t => lerp(1.55, 1.05, smooth(t)) * (1 + 0.08 * Math.sin(t * Math.PI));
  const bodyGeo = varTube(spine, rad, 40, 24);
  B.add(body, bodyGeo);
  // tail: rises behind and curls with a fin
  const tail = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.9, 1.3, 0), new THREE.Vector3(-2.0, 1.7, 0.2), new THREE.Vector3(-2.8, 2.6, 0.1), new THREE.Vector3(-3.0, 3.8, -0.1), new THREE.Vector3(-2.6, 4.6, 0),
  ]);
  B.add(body, varTube(tail, t => lerp(0.95, 0.28, t), 30, 16));
  // tail fin
  const fin = new THREE.Shape(); fin.moveTo(0, 0); fin.quadraticCurveTo(0.9, 0.6, 1.4, 1.5); fin.quadraticCurveTo(0.5, 1.1, 0, 0.9); fin.quadraticCurveTo(-0.5, 1.1, -1.4, 1.5); fin.quadraticCurveTo(-0.9, 0.6, 0, 0);
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.18, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 10 });
  finGeo.translate(0, 0, -0.09); finGeo.rotateY(Math.PI / 2); finGeo.rotateZ(0.35); finGeo.translate(-2.55, 4.5, 0);
  B.add(stone, finGeo);
  // pectoral fins (side)
  for (const s of [-1, 1]) {
    const pf = new THREE.Shape(); pf.moveTo(0, 0); pf.quadraticCurveTo(0.8, -0.4, 1.4, -1.3); pf.quadraticCurveTo(0.4, -1.0, 0, -0.6);
    const g = new THREE.ExtrudeGeometry(pf, { depth: 0.12, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 1 });
    g.rotateX(Math.PI / 2 * s * 0.7); g.translate(0.5, 3.9, s * 1.15);
    B.add(stone, g);
  }
  // --- head
  const H = new THREE.Vector3(0.55, 7.2, 0);
  const skull = new THREE.SphereGeometry(1.2, 28, 20); skull.scale(1.05, 1.0, 0.95); skull.translate(H.x - 0.1, H.y + 0.15, H.z);
  B.add(stone, skull);
  const muzzle = new THREE.SphereGeometry(0.85, 24, 16); muzzle.scale(1.05, 0.78, 1.05); muzzle.translate(H.x + 0.95, H.y - 0.2, 0);
  B.add(stone, muzzle);
  const nose = new THREE.SphereGeometry(0.3, 16, 12); nose.scale(0.9, 0.65, 1.25); nose.translate(H.x + 1.7, H.y + 0.02, 0);
  B.add(stone, nose);
  // brow ridges
  for (const s of [-1, 1]) {
    const br = new THREE.SphereGeometry(0.42, 16, 10); br.scale(1.2, 0.5, 0.9); br.translate(H.x + 0.85, H.y + 0.5, s * 0.42); B.add(stone, br);
    const eye = new THREE.SphereGeometry(0.13, 12, 8); eye.scale(0.6, 0.8, 1); eye.translate(H.x + 1.2, H.y + 0.26, s * 0.44); B.add(dark, eye);
    
  }
  // open mouth: dark cavity + lower jaw
  const cav = new THREE.SphereGeometry(0.4, 16, 10); cav.scale(1.0, 0.5, 1.1); cav.translate(H.x + 1.5, H.y - 0.62, 0); B.add(dark, cav);
  const jaw = new THREE.SphereGeometry(0.62, 18, 12); jaw.scale(1.15, 0.45, 0.95); jaw.translate(H.x + 1.0, H.y - 0.98, 0); B.add(stone, jaw);
  // --- mane: overlapping flame-like locks in rows framing the face, sweeping back and down over the shoulders
  const lock = new THREE.SphereGeometry(1, 10, 8); lock.scale(0.3, 0.8, 0.19); lock.translate(0, 0.6, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const center = new THREE.Vector3(H.x - 0.2, H.y + 0.05, 0);
  for (let row = 0; row < 4; row++) {
    const ringR = 0.98 + row * 0.15;            // distance from head centre
    const back = -0.2 - row * 0.3;             // rows step backwards
    const count = 15 + row * 3;
    for (let i = 0; i < count; i++) {
      // angle around the face (in the y-z plane), skipping the chin
      const a = -Math.PI * 0.62 + (i / (count - 1)) * Math.PI * 1.24 + (row % 2) * 0.08;
      const dy = Math.cos(a), dz = Math.sin(a);
      const d = new THREE.Vector3(-0.35 - row * 0.2, dy, dz).normalize();
      const p = center.clone().add(new THREE.Vector3(back, dy * ringR, dz * ringR));
      const g = lock.clone();
      // lock points outward from the face and is swept back
      const dir = new THREE.Vector3(-1.0 - row * 0.25, dy * 0.85, dz * 0.85).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
      const twist = new THREE.Quaternion().setFromAxisAngle(dir, (R() - 0.5) * 0.6 + a * 0.3);
      q.premultiply(twist);
      const sc = (0.75 + R() * 0.3) * (1 + row * 0.1);
      g.applyMatrix4(new THREE.Matrix4().compose(p, q, new THREE.Vector3(sc, sc * (1 + (dy < -0.2 ? 0.5 : 0)), sc)));
      B.add(stone, g);
    }
  }
  // mane cape down the back of the neck
  for (let i = 0; i < 22; i++) {
    const a = Math.PI * 0.5 + (i / 21 - 0.5) * Math.PI * 1.1;
    const p = new THREE.Vector3(Math.cos(a) * 1.2 - 0.25, 6.0 + (i % 3) * 0.3, Math.sin(a) * 1.2);
    const g = lock.clone();
    const q = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(Math.cos(a) * 0.7, -1, Math.sin(a) * 0.7).normalize());
    g.applyMatrix4(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1.25, 1.5, 1.25)));
    B.add(stone, g);
  }
  return { mouth: new THREE.Vector3(H.x + 1.75, H.y - 0.62, 0), height: 8.6 };
}

/** Tube with variable radius r(t). */
function varTube(curve, rad, segs, radial) {
  const frames = curve.computeFrenetFrames(segs, false);
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; const P = curve.getPointAt(t); const N = frames.normals[i], Bn = frames.binormals[i]; const r = rad(t);
    for (let j = 0; j <= radial; j++) {
      const v = j / radial * Math.PI * 2; const c = Math.cos(v), s = Math.sin(v);
      const n = new THREE.Vector3().addScaledVector(N, c).addScaledVector(Bn, s);
      pos.push(P.x + n.x * r, P.y + n.y * r, P.z + n.z * r); nor.push(n.x, n.y, n.z); uv.push(j / radial * 3, t * 4);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * The statues' water jets, all of them one ribbon mesh and one Points. The stream is a ribbon along the arc turned to
 * face the camera (never under ~1.5 px wide, fainter by as much as it was widened): a clear glassy rope at the mouth,
 * bright at its edges, turning white and aerated as it falls, with glints running down it. Where it lands, a churned
 * patch of foam on the water (a flat quad in the same mesh) and a burst of spray: the Points are droplets thrown up
 * from the landing point and a drifting mist, plus a few drops shed along the arc. Lit like the scene (sky by day, the
 * deck's floodlights at night): never a beam. jets: [{ mouth, v0 (world space), count, size, water }]
 */
function waterJets(jets) {
  const total = jets.reduce((n, j) => n + j.count, 0);
  const seeds = new Float32Array(total * 4), launch = new Float32Array(total * 4), vel = new Float32Array(total * 4), drop = new Float32Array(total * 2);
  const R = rng(3), arcs = [];
  const pos = [], tang = [], rib = [], idx = [];
  let i = 0;
  for (const { mouth, v0, count, size, water } of jets) {
    const tLand = (v0.y + Math.sqrt(v0.y * v0.y + 2 * 9.81 * (mouth.y - water))) / 9.81;
    for (let k = 0; k < count; k++, i++) {
      seeds.set([R(), R() * 2 - 1, R() * 2 - 1, R()], i * 4);
      launch.set([mouth.x, mouth.y, mouth.z, size], i * 4);
      vel.set([v0.x, v0.y, v0.z, tLand], i * 4);
      drop.set([0.06 * size / 0.55, water], i * 2);
    }
    // the stream: SEG sections along the arc, two vertices each (rib: along 0..1, side -1 / 1, width in metres)
    const SEG = 36, b0 = pos.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG, tt = t * tLand, p = [mouth.x + v0.x * tt, mouth.y + v0.y * tt - 4.905 * tt * tt, mouth.z + v0.z * tt];
      const d = new THREE.Vector3(v0.x, v0.y - 9.81 * tt, v0.z).normalize(), w = lerp(0.16, 0.5, Math.pow(t, 1.4)) * size / 0.55;
      for (const side of [-1, 1]) { pos.push(...p); tang.push(d.x, d.y, d.z); rib.push(t, side, w); }
      if (k < SEG) { const a = b0 + k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      arcs.push(new THREE.Vector3(...p));
    }
    // the foam where it lands (rib.x 2: a flat patch, rib.yz its local -1..1)
    const end = arcs[arcs.length - 1], fr = 1.7 * size / 0.55, b1 = pos.length / 3;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(end.x + u * fr, water + 0.03, end.z + v * fr); tang.push(0, 1, 0); rib.push(2, u, v); }
    idx.push(b1, b1 + 2, b1 + 1, b1, b1 + 3, b1 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(total * 3), 3));
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 4));
  g.setAttribute('launch', new THREE.Float32BufferAttribute(launch, 4));
  g.setAttribute('vel', new THREE.Float32BufferAttribute(vel, 4));
  g.setAttribute('drop', new THREE.Float32BufferAttribute(drop, 2));
  // (positions come from the shader: bound the arcs and their splashes for culling)
  g.boundingSphere = new THREE.Sphere().setFromPoints(arcs); g.boundingSphere.radius += 4;
  // what lights the water: the sky by day, the deck's warm floodlights at night (dim, and less of it out over the bay)
  const LIGHT = /* glsl */`vec3 jetLight(float along) { return mix(vec3(0.86, 0.93, 1.0), vec3(0.17, 0.14, 0.11) * (1.0 - 0.55 * along), uNight); }`;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: U.time, uNight: U.night, uPxH: { value: 1000 } },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 seed, launch, vel; attribute vec2 drop; uniform float uTime, uPxH;
      varying float vA, vGlint, vAlong;
      void main() {
        float tLand = vel.w, water = drop.y;
        vec3 land = launch.xyz + vel.xyz * tLand + vec3(0.0, -4.905, 0.0) * tLand * tLand;
        vec3 p; float size;
        vGlint = step(0.9, fract(seed.w * 17.0 + uTime * (0.6 + seed.x)));
        if (seed.w < 0.3) {
          // a drop shed along the arc, drifting off it a little
          float t = fract(uTime / tLand * 0.8 + seed.x) * tLand;
          p = launch.xyz + (vel.xyz + vec3(seed.y, seed.z * 0.5, seed.y * seed.z) * drop.x * 4.0) * t + vec3(0.0, -4.905, 0.0) * t * t;
          size = launch.w * 0.18; vA = 0.5 * (1.0 - smoothstep(0.85, 1.0, t / tLand)); vAlong = t / tLand;
        } else {
          // the burst where it lands: droplets thrown up and out (back the way the stream came, mostly), and mist
          bool mist = seed.w > 0.8;
          float life = mist ? 1.6 : 0.85, t = fract(uTime / life + seed.x) * life;
          vec3 back = -normalize(vec3(vel.x, 0.0, vel.z));
          vec3 v = vec3(seed.y * 1.6 + back.x * 0.9, 1.6 + 2.2 * fract(seed.w * 7.3), seed.z * 1.6 + back.z * 0.9) * (launch.w / 0.55);
          if (mist) v *= vec3(0.6, 0.35, 0.6);
          p = land + v * t + vec3(0.0, mist ? -0.6 : -4.905, 0.0) * t * t;
          p.y = max(p.y, water + 0.02);
          size = launch.w * (mist ? 0.9 + 1.6 * t : 0.16);
          vA = (mist ? 0.16 : 0.55) * (1.0 - t / life); vAlong = 1.0;
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        // never under 1.5 px: a drop smaller than a pixel gives up alpha in proportion (no sparkle on a phone)
        float px = size * projectionMatrix[1][1] * 0.5 * uPxH / -mv.z;
        gl_PointSize = max(1.5, px); vA *= min(1.0, px / 1.5);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <logdepthbuf_pars_fragment>
      varying float vA, vGlint, vAlong; uniform float uNight;
      ${LIGHT}
      void main() {
        #include <logdepthbuf_fragment>
        vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
        if (d > 0.25) discard;
        float a = (1.0 - d * 4.0) * vA * (1.0 + vGlint);
        gl_FragColor = vec4(jetLight(vAlong) * (1.05 + 1.4 * vGlint), a);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  const ribbon = new THREE.BufferGeometry();
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ribbon.setAttribute('tang', new THREE.Float32BufferAttribute(tang, 3));
  ribbon.setAttribute('rib', new THREE.Float32BufferAttribute(rib, 3));
  ribbon.setIndex(idx);
  ribbon.computeBoundingSphere();
  const streamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: U.time, uNight: U.night, uPxH: { value: 1000 } },
    vertexShader: /* glsl */`#include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 tang, rib; uniform float uPxH;
      varying vec3 vRib; varying float vCover;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vRib = rib; vCover = 1.0;
        if (rib.x < 1.5) {
          // across the stream, square to the view: at least 1.5 px wide, the coverage it really has kept in alpha
          vec3 across = normalize(cross((modelViewMatrix * vec4(tang, 0.0)).xyz, mv.xyz));
          float px = 2.0 * -mv.z / (projectionMatrix[1][1] * uPxH), w = max(rib.z, 1.5 * px);
          vCover = rib.z / w;
          mv.xyz += across * rib.y * w * 0.5;
        }
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`#include <logdepthbuf_pars_fragment>
      varying vec3 vRib; varying float vCover; uniform float uTime, uNight;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
      ${LIGHT}
      void main(){
        #include <logdepthbuf_fragment>
        if (vRib.x > 1.5) {
          // the foam: a churned ring round where the stream hits, flickering
          vec2 q = vRib.yz; float r = length(q);
          float n = h(floor(q * 7.0) + floor(uTime * 9.0) * vec2(0.37, 0.71));
          float a = smoothstep(1.0, 0.45, r) * (0.18 + 0.4 * n) * (0.6 + 0.4 * smoothstep(0.0, 0.5, r));
          gl_FragColor = vec4(jetLight(1.0) * 1.1, a);
          return;
        }
        float t = vRib.x, s = vRib.y, edge = smoothstep(0.45, 1.0, abs(s));
        // aerated streaks racing down it (more the further it falls) and glints, soft value noise long along the
        // stream; where its cells are under a pixel they give way to their average (no shimmer)
        float cells = t * 70.0 - uTime * 22.0, sub = smoothstep(0.4, 1.0, fwidth(t * 70.0));
        float streak = mix(smoothstep(0.58 - 0.3 * t, 0.95, noise(vec2(s * 2.0 + 3.0, cells))), 0.2 + 0.2 * t, sub);
        float glint = smoothstep(0.9, 0.98, noise(vec2(s * 5.0 + 9.0, cells * 1.7 + 31.0))) * (1.0 - sub);
        float a = (0.1 + 0.45 * edge + 0.4 * streak * (0.35 + t)) * (1.0 - 0.4 * smoothstep(0.92, 1.0, t)) + 0.6 * glint;
        gl_FragColor = vec4(jetLight(t) * (1.0 + 0.5 * edge + 0.5 * streak + 1.6 * glint), min(a, 1.0) * vCover);
      }`,
  });
  const stream = new THREE.Mesh(ribbon, streamMat);
  // the render target being drawn (main or reflection) sets the pixel size
  const size = new THREE.Vector2(), pxH = r => { const rt = r.getRenderTarget(); return rt ? rt.height : r.getDrawingBufferSize(size).y; };
  pts.onBeforeRender = r => { mat.uniforms.uPxH.value = pxH(r); };
  stream.onBeforeRender = r => { streamMat.uniforms.uPxH.value = pxH(r); };
  const grp = new THREE.Group(); grp.add(pts, stream);
  return grp;
}

function graniteTexture() {
  const t = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(41), n = 4, sz = w / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = 200 + Math.floor(r() * 22), tint = Math.floor(r() * 8);
      ctx.fillStyle = `rgb(${v},${v - 3 - tint},${v - 10 - tint})`; ctx.fillRect(x * sz, y * sz, sz, sz);
      for (let k = 0; k < 90; k++) { const g = 150 + Math.floor(r() * 90); ctx.fillStyle = `rgba(${g},${g - 6},${g - 12},0.35)`; ctx.fillRect(x * sz + r() * sz, y * sz + r() * sz, 1.5, 1.5); }
    }
    ctx.strokeStyle = 'rgba(96,90,82,0.85)'; ctx.lineWidth = 2;
    for (let i = 0; i <= n; i++) { ctx.beginPath(); ctx.moveTo(i * sz, 0); ctx.lineTo(i * sz, h); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, i * sz); ctx.lineTo(w, i * sz); ctx.stroke(); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Merlion Park is an open granite promontory (the statue at its tip, the viewing pier in front), not a lawn: paving
// over the land of the site, with the grove kept back on the Fullerton side (the clearing below keeps trees off it).
const PLAZA = { x: 604, z: 18, r: 40, west: 571 };
const onPlaza = (x, z) => x >= PLAZA.west && (x - PLAZA.x) ** 2 + (z - PLAZA.z) ** 2 < PLAZA.r * PLAZA.r;
function plazaGeometry(isWater) {
  const pos = [], uv = [], idx = [], y = 0.07, cell = 0.5, tile = 2.4;
  const quad = (x0, x1, z0, z1) => {
    const b = pos.length / 3;
    pos.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    uv.push(x0 / tile, z0 / tile, x1 / tile, z0 / tile, x1 / tile, z1 / tile, x0 / tile, z1 / tile);
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  for (let z = PLAZA.z - PLAZA.r; z < PLAZA.z + PLAZA.r; z += cell) {
    let run = null; // runs of paved cells along x become one quad
    for (let x = PLAZA.west; x <= PLAZA.x + PLAZA.r; x += cell) {
      // the paving meets the granite coping the ground draws along the waterline (0.75 m wide), over its quay wall
      const cx = x + cell / 2, cz = z + cell / 2, e = 0.75;
      const paved = x < PLAZA.x + PLAZA.r && onPlaza(cx, cz) && !isWater(cx, cz) && !isWater(cx + e, cz) && !isWater(cx - e, cz) && !isWater(cx, cz + e) && !isWater(cx, cz - e);
      if (paved && run === null) run = x;
      else if (!paved && run !== null) { quad(run, x, z, z + cell); run = null; }
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** the back of the park, by One Fullerton: rain trees in raised granite beds every 12 m, a bench facing the statue
 * between each two and a bin (street furniture the city builder sets out: [kind, x, z, yaw, h]) */
function parkFurniture(isWater) {
  const out = [], dry = (x, z, r) => [0, 1, 2, 3, 4, 5, 6, 7].every(k => !isWater(x + Math.cos(k * Math.PI / 4) * r, z + Math.sin(k * Math.PI / 4) * r));
  const x = PLAZA.west + 8;
  for (let z = PLAZA.z; z <= PLAZA.z + 24; z += 12) {
    if (onPlaza(x, z) && dry(x, z, 4)) out.push(['treeBed', x, z, 0, ((z * 0.37) % 1 + 1) % 1]);
    if (onPlaza(x + 2.4, z + 6) && dry(x + 2.4, z + 6, 2)) out.push(['bench', x + 2.4, z + 6, Math.PI / 2, 0], ['bin', x + 2.4, z + 7.4, 0, 0.2]);
  }
  return out;
}

export function buildMerlion(city, quality, renderer, env = {}) {
  const statues = [
    // the hero statue a touch over life size (8.6 m -> ~10.8 m): read from across the bay against the CBD behind it
    { x: 612.5, z: 22.5, yaw: -0.12, scale: 1.25, name: 'Merlion', id: 'merlion', water: WATER_LEVEL, hero: true },
    { x: 590, z: 22.4, yaw: -0.05, scale: 0.26, name: 'Merlion Cub', id: 'merlion_cub', water: 0.6 },
  ];
  const frameOf = s => frameFromAngle(s.x, s.z, s.yaw, s.hero ? 0.02 : 0.6).multiply(new THREE.Matrix4().makeScale(s.scale, s.scale, s.scale));
  // floodlights set in the deck in front of each statue (local: +x is where it faces), aimed up at it
  const lamps = [];
  for (const s of statues) {
    const F = frameOf(s), at = (x, y, z, w) => { const p = new THREE.Vector3(x, y, z).applyMatrix4(F); lamps.push(new THREE.Vector4(p.x, p.y, p.z, w)); };
    if (s.hero) { at(3.9, 0.2, -2.4, 0.32); at(4.2, 0.2, 0, 0.3); at(3.9, 0.2, 2.4, 0.32); at(-3.4, 0.2, 0, 0.08); }
    else at(4.2, 0.2, 0, 0.1);
  }
  const body = floodlit(scaleTexture(), lamps);
  const stone = floodlit(stoneTexture(), lamps, { base: 0xe6e1d6, rough: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2c2a27, roughness: 0.9 });
  const plinth = new THREE.MeshStandardMaterial({ color: 0xb8b0a2, roughness: 0.85 });
  const group = new THREE.Group(); group.name = 'Merlion';
  const pois = [], colliders = [];
  const B = new Bucket(), jets = []; // both statues: one draw per material, one for their jets
  for (const s of statues) {
    const S = new Bucket();
    const { mouth } = merlionGeometry(S, { body, stone, dark, base: plinth }, 7);
    // platform the statue stands on (main merlion: semicircular viewing deck at the water's edge)
    if (s.hero) {
      const deck = new THREE.CylinderGeometry(4.2, 4.4, 1.8, 32); deck.translate(0, -0.9 + 0.02, 0); S.add(plinth, deck);
    } else {
      const ped = new THREE.CylinderGeometry(2.6, 2.8, 2.2, 20); ped.translate(0, -1.1, 0); S.add(plinth, ped);
      const basin = new THREE.TorusGeometry(5.5, 0.35, 6, 32); basin.rotateX(Math.PI / 2); basin.translate(6, -2.4, 0); S.add(plinth, basin);
    }
    const F = frameOf(s);
    B.addBucket(S, F);
    // jet in world space
    const dir = new THREE.Vector3(Math.cos(s.yaw), 0, -Math.sin(s.yaw));
    jets.push({
      mouth: mouth.clone().applyMatrix4(F), v0: dir.multiplyScalar(7.2 * Math.sqrt(s.scale)).add(new THREE.Vector3(0, 1.6 * Math.sqrt(s.scale), 0)),
      count: s.hero ? 280 : 70, size: s.hero ? 0.55 : 0.35, water: s.hero ? WATER_LEVEL : 0.1,
    });
    pois.push({ id: s.id, name: s.name, x: s.x, y: 0, z: s.z });
    colliders.push({ type: 'cylinder', center: [s.x, 4.3 * s.scale, s.z], radius: 2.5 * s.scale, halfHeight: 4.3 * s.scale });
  }
  for (const m of B.build({ name: 'merlion' })) group.add(m);
  group.add(waterJets(jets));
  const plaza = env.isWater && plazaGeometry(env.isWater);
  if (plaza) {
    const m = new THREE.Mesh(plaza, new THREE.MeshStandardMaterial({ map: graniteTexture(), roughness: 0.78, metalness: 0 }));
    m.name = 'merlion_plaza'; m.receiveShadow = true; group.add(m);
  }
  // (the park's own trees, in their beds, are the only ones left standing on it)
  const furniture = env.isWater ? parkFurniture(env.isWater) : [], beds = furniture.filter(f => f[0] === 'treeBed');
  return {
    group, colliders, pois,
    clearings: [{ x: PLAZA.x, z: PLAZA.z, r: PLAZA.r, inside: (x, z) => x >= PLAZA.west - 2 && !beds.some(b => Math.hypot(b[1] - x, b[2] - z) < 0.5) }],
    exclusions: [circlePoly(612.5, 22.5, 5, 12)],
    reflective: group.children.filter(c => c.isMesh),
    furniture,
  };
}
