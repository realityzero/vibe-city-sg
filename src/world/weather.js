// Tropical weather: afternoon thunderstorms, GPU rain streaks around the camera, lightning + thunder. The 4 pm storm:
// most afternoons between 15:30 and 16:30 (in free roam) the sky opens in seconds rather than a minute, pours for a
// minute or so and clears as fast — event 'downpour', which sends people running for the five-foot ways and floods a
// kerb (world/streetlife.js).
import * as THREE from 'three';
import { U } from '../gfx/globals.js';

export class Weather {
  constructor(game) {
    this.game = game;
    this.rain = 0;
    this.target = 0;
    this.forced = null;
    this.nextChange = 90;
    this.flash = 0;
    this.thunderT = 0;
    this.burst = -99;         // s of downpour left (counts on below 0: the quick clearing after it)
    this.burstDone = false;   // this afternoon's has been (or was skipped)
    // rain streaks: instanced quads, positions wrapped in a box around the camera in the vertex shader. The last
    // SHEETS instances (aOff.w < 0) are the downpour's far curtains instead: grey veils on a ring 30-70 m out that
    // hide the far city behind falling rain (same program and draw call as the streaks). They stop low: over the
    // grey sky they barely show, and every metre of them up there is fill the phone pays for
    const N = 16000, SHEETS = 12;
    const base = new THREE.PlaneGeometry(1, 0.7);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.attributes.position = base.attributes.position; g.attributes.uv = base.attributes.uv;
    const offs = new Float32Array((N + SHEETS) * 4);
    for (let i = 0; i < N; i++) { offs[i * 4] = Math.random(); offs[i * 4 + 1] = Math.random(); offs[i * 4 + 2] = Math.random(); offs[i * 4 + 3] = 0.7 + Math.random() * 0.6; }
    for (let i = 0; i < SHEETS; i++) { const o = (N + i) * 4; offs[o] = (i + Math.random() * 0.5) / SHEETS; offs[o + 1] = Math.random(); offs[o + 2] = Math.random(); offs[o + 3] = -1; }
    g.setAttribute('aOff', new THREE.InstancedBufferAttribute(offs, 4));
    g.instanceCount = N + SHEETS;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      // blended as usual, and the rain's coverage taken out of the frame's alpha: the phone's TAA (gfx/taa.js) takes
      // it as reactive (no motion vectors describe falling rain, which a still view's history averaged away)
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uTime: U.time, uCam: { value: new THREE.Vector3() }, uRain: { value: 0 }, uWind: { value: new THREE.Vector2(1.5, 0.6) }, uNight: U.night, uFlash: { value: 0 }, uPx: { value: 0.003 }, uHaze: U.fogColor },
      vertexShader: /* glsl */`
        attribute vec4 aOff; uniform float uTime; uniform vec3 uCam; uniform float uRain; uniform vec2 uWind; uniform float uPx;
        varying float vA; varying vec2 vUv; varying float vSheet;
        void main() {
          vUv = uv;
          vSheet = step(aOff.w, 0.0);
          if (vSheet > 0.5) {
            // a curtain facing the camera, slowly drifting round it with the wind
            float ang = aOff.x * 6.2832 + uTime * 0.01 * (aOff.z - 0.5);
            vec3 c = uCam + vec3(sin(ang), 0.0, cos(ang)) * (32.0 + aOff.y * 38.0);
            vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(vec3(uCam.x - c.x, 0.0, uCam.z - c.z))));
            vec3 wp = c + right * position.x * (30.0 + aOff.z * 20.0) + vec3(0.0, uv.y * 40.0 - 15.0, 0.0);
            vA = uRain * uRain;
            gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
            return;
          }
          vec3 box = vec3(44.0, 30.0, 44.0);
          float fall = 15.0 * aOff.w;
          vec3 p = vec3(aOff.x, aOff.y, aOff.z) * box;
          p.y -= uTime * fall; p.xz += uWind * uTime * 0.6;
          p = mod(p - (uCam - box * 0.5), box) + (uCam - box * 0.5);
          // billboard around Y, stretched along fall direction
          vec3 toCam = normalize(vec3(uCam.x - p.x, 0.0, uCam.z - p.z));
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
          vec3 dir = normalize(vec3(uWind.x * 0.04, -1.0, uWind.y * 0.04));
          // at least ~1.5 px wide wherever it is (a real 8 mm streak is a sub-pixel shimmer at the phone's resolution)
          float d = distance(p, uCam);
          vec3 wp = p + right * position.x * max(0.008, uPx * d) + dir * -position.y * (0.6 + aOff.w * 0.5);
          vA = step(aOff.x * 0.999, uRain) * (1.0 - smoothstep(12.0, 22.0, d)) * smoothstep(1.5, 4.0, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform float uNight; uniform float uFlash; uniform float uTime; uniform vec3 uHaze; varying float vA; varying vec2 vUv; varying float vSheet;
        void main() {
          if (vSheet > 0.5) {
            // denser and sparser bands of rain sliding down the veil, fading out at its sides, up into the cloud and down
            // past eye level (vUv.y 0.375 is the camera's height): where the street cut the card off, it has gone
            float x = vUv.x * 9.0, y = vUv.y * 2.0 + uTime * 0.9;
            float band = 0.55 + 0.25 * sin(x * 2.3 + sin(y * 1.7 + x)) + 0.2 * sin(x * 7.1 - y * 3.0);
            float side = sin(vUv.x * 3.1416);
            float a = vA * band * side * side * smoothstep(0.3, 0.55, vUv.y) * smoothstep(1.0, 0.4, vUv.y) * 0.3;
            gl_FragColor = vec4(uHaze * 1.15 + uFlash * 0.5, a);
            return;
          }
          float a = vA * (1.0 - abs(vUv.x - 0.5) * 2.0) * smoothstep(0.0, 0.4, vUv.y) * 0.35;
          vec3 c = mix(vec3(0.75, 0.8, 0.85), vec3(0.35, 0.4, 0.5), uNight) + uFlash;
          gl_FragColor = vec4(c, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    game.scene.add(this.mesh);
  }

  force(v) { this.forced = v; this.rain = v; this.target = v; }

  /** the sky opens now, for `seconds` */
  downpour(seconds = 50 + Math.random() * 30) {
    this.burst = seconds; this.target = 1; this.nextChange = seconds + 150 + Math.random() * 200;
    this.lightningStrike(240); // (it opens with a crack)
    this.game.events.emit('downpour');
  }

  update(dt) {
    const game = this.game;
    const hour = game.sky.time;
    if (hour < 12) this.burstDone = false;
    if (!this.burstDone && hour >= 15.5 && hour < 16.5 && this.forced == null && !game.missions?.weatherLocked && !game.missions?.active && this.rain < 0.1) {
      this.burstDone = true;
      if (Math.random() < 0.7) this.downpour();
    }
    if (this.burst > -12) { this.burst -= dt; if (this.burst <= 0 && this.target > 0 && this.forced == null) this.target = 0; }
    if (this.forced == null && !game.missions?.weatherLocked && this.burst <= -12) {
      this.nextChange -= dt;
      if (this.nextChange <= 0) {
        // Singapore: afternoon/evening thunderstorms are common
        const p = hour > 13 && hour < 19 ? 0.4 : 0.15;
        this.target = Math.random() < p ? 0.5 + Math.random() * 0.5 : 0;
        this.nextChange = this.target > 0 ? 60 + Math.random() * 90 : 150 + Math.random() * 200;
      }
    } else if (this.forced != null) this.target = this.forced;
    if (game.missions?.weatherLocked) this.target = game.missions.weatherTarget ?? 0;
    this.rain += (this.target - this.rain) * Math.min(1, dt * (this.burst > -12 ? 0.45 : 0.08));
    if (Math.abs(this.target - this.rain) < 0.002) this.rain = this.target;
    this.mat.uniforms.uRain.value = this.rain;
    this.mat.uniforms.uCam.value.copy(game.camera.position);
    // 1.5 px at the render height per metre of distance, at any field of view
    const H = game.R?.height || innerHeight;
    this.mat.uniforms.uPx.value = Math.max(1.5, H / 450) * 2 * Math.tan(game.camera.getEffectiveFOV() * Math.PI / 360) / H;
    this.mesh.visible = this.rain > 0.02;
    // lightning: a strike is 2-4 return strokes ~60-120 ms apart; thunder arrives at 343 m/s from 0.4-6 km away
    if (this.rain > 0.6 && !this.strike && Math.random() < dt * 0.1 * (this.rain - 0.5)) this.lightningStrike(400 + Math.random() * 5600);
    let f = 0;
    if (this.strike) {
      const S = this.strike; S.t += dt;
      for (const t0 of S.times) { const a = S.t - t0; if (a >= 0) f = Math.max(f, Math.exp(-a * 22) * (a < 0.03 ? 1 : 0.85)); }
      f += Math.exp(-S.t * 6) * 0.25; // afterglow in the clouds
      f *= Math.min(1, 2500 / S.dist + 0.25);
      if (S.t > S.times[S.times.length - 1] + 0.8) this.strike = null;
    }
    this.flash = f;
    this.mat.uniforms.uFlash.value = f;
    game.sky.setLightning(f, this.strike);
  }

  lightningStrike(dist) {
    const strokes = 2 + Math.floor(Math.random() * 3);
    this.strike = { t: 0, times: Array.from({ length: strokes }, (_, i) => i * (0.06 + Math.random() * 0.07)), az: Math.random() * Math.PI * 2, seed: Math.random() * 100, dist };
    setTimeout(() => this.game.audio?.sfx?.('thunder', { volume: Math.min(1, 0.35 + 1800 / dist) }), dist / 343 * 1000);
  }
}
