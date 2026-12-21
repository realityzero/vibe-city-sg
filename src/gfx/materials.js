// Procedural PBR materials for the city: facades (with interior mapping), roofs, roads, footways, ground.
import * as THREE from 'three';
import { U } from './globals.js';
import { NOISE, AA, MAGNIFY, TENANCY } from './shaderlib.js';
import { getSignAtlas, SIGN_ROWS, FOOD_FIRST, FOOD_COUNT, BLOCK_GLYPHS, SIGN_GLSL, SIGN_TRADE } from './signAtlas.js';
import { makeInteriorAtlas, INTERIOR } from './interiorAtlas.js';
import { HF, HF_GLSL } from './heightfield.js';
import { RECEIVER_SHADOW_VERTEX } from './shadowfilter.js';

export const LIT = { office: { value: 0.0 }, resi: { value: 0.0 } };
// planar reflection of the bay, reused (approximately) for wet roads — set by Water
// planar reflection shared by water and wet roads; road = 1 when it was rendered about the street plane (no water on
// screen) so roads project their real height into it, 0 when it mirrors about the water level
export const REFL = { tex: { value: null }, mat: { value: null }, on: { value: 0 }, road: { value: 0 } };

// IBL control: neutralise the blue sky irradiance (fake bounce light) and scale reflections separately
export const IBL_CHUNK = /* glsl */`
#include <lights_fragment_maps>
iblIrradiance = mix(vec3(dot(iblIrradiance, vec3(0.3333))), iblIrradiance, 0.45) * uIblDiffuse;
radiance *= uIblSpec * uIblSpecMat;
`;
// City height field lighting (see heightfield.js): far-field sun shadow beyond the shadow map's box scales the sun,
// street-canyon sky visibility scales sky/ambient light. Works from view-space data, so any patched material gets it.
const HF_EVAL = /* glsl */`
  float hfSun = 1.0, hfSky = 1.0;
  if (uHFOn > 0.5) {
    vec3 hfP = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
    vec3 hfN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    float farW = max(smoothstep(uHFShadowR * 0.7, uHFShadowR * 0.95, length(hfP.xz - uHFShadowC.xz)), hfMapOut());
    if (farW > 0.0) hfSun = mix(1.0, hfSunVis(hfP, hfN, uHFSun), farW);
    // canyon occlusion fades out with distance (haze hides it; saves 18 taps on the far city)
    float hfD = length(hfP - cameraPosition);
    if (hfD < 900.0) hfSky = mix(hfSkyVis(hfP, hfN), 1.0, smoothstep(600.0, 900.0, hfD));
  }
`;
const HF_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= hfSun;');
const HF_APPLY = /* glsl */`
  { float sk = mix(0.42, 1.0, hfSky); irradiance *= sk; iblIrradiance *= sk; radiance *= mix(0.7, 1.0, hfSky); }
`;
// every live patch's uniforms: their textures can be sent to the GPU before any program is compiled (game.js
// uploadTextures; held weakly, a disposed material's go with it)
const PATCHED = new Set();
export const patchedUniforms = () => [...PATCHED].flatMap(r => { const u = r.deref(); if (!u) PATCHED.delete(r); return u ? Object.values(u) : []; });
// receiver: a surface that casts no sun shadow takes it without the normal offset (shadowfilter.js)
function patch(mat, { uniforms = {}, vertexHead = '', vertexBody = '', fragHead = '', fragAfterMetal = '', fragAfterNormal = '', fragAfterIbl = '', fragAfterEmissive = '', key, specMul = 1, hf = true, receiver = false }) {
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, { uIblDiffuse: U.iblDiffuse, uIblSpec: U.iblSpec, uIblSpecMat: { value: specMul } });
    if (hf) Object.assign(shader.uniforms, { uHF: HF.tex, uHFRect: HF.rect, uHFOn: HF.on, uHFShadowC: HF.shadowCenter, uHFShadowR: HF.shadowR, uHFSun: U.sunDir });
    const head = 'uniform float uIblDiffuse; uniform float uIblSpec; uniform float uIblSpecMat;\n' + (hf ? HF_GLSL + 'uniform vec3 uHFSun;\n' : '') + fragHead;
    shader.vertexShader = vertexHead + '\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertexBody);
    if (receiver) shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', RECEIVER_SHADOW_VERTEX);
    shader.fragmentShader = head + '\n' + shader.fragmentShader
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + fragAfterMetal)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + (hf ? HF_EVAL : '') + fragAfterNormal)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + fragAfterEmissive)
      .replace('#include <lights_fragment_begin>', hf ? HF_LIGHTS : '#include <lights_fragment_begin>')
      .replace('#include <lights_fragment_maps>', IBL_CHUNK + fragAfterIbl + (hf ? HF_APPLY : ''));
    mat.userData.shader = shader;
  };
  mat.customProgramCacheKey = () => key + (hf ? '-hf1' : '');
  PATCHED.add(new WeakRef(uniforms));
  return mat;
}

/** A second material drawing exactly like a patched one (same patch and uniform holders, so the same programs), for
 * plain meshes next to a BatchedMesh on it: one material drawn batched and plain switches program at every draw that
 * changes between them, and three re-derives the program's parameters each time (megabytes of garbage a second). */
export function twinMaterial(mat) {
  const t = mat.clone();
  t.onBeforeCompile = mat.onBeforeCompile; t.customProgramCacheKey = mat.customProgramCacheKey;
  return t;
}

/** The same for the shadow pass: three draws every caster without a depth material of its own with one shared
 * MeshDepthMaterial, which switched program at every change between batched, instanced, skinned and plain casters.
 * Each variant but the plain one gets a depth material of its own (same programs); casters whose material needs a
 * depth variant of its own (alpha-tested maps, displacement, clipping: three clones one per material) keep three's. */
const DEPTH_TWINS = new Map();
export function depthTwin(o) {
  const m = o.material;
  if (o.customDepthMaterial || !(o.isBatchedMesh || o.isInstancedMesh || o.isSkinnedMesh) || !m || Array.isArray(m)) return;
  if (m.alphaTest > 0 || m.alphaToCoverage || (m.displacementMap && m.displacementScale !== 0) || m.clippingPlanes?.length) return;
  // (the parts of the depth program's key that change with the object)
  const key = `${!!o.isBatchedMesh}${!!o._colorsTexture}${!!o.isInstancedMesh}${!!o.instanceColor}${!!o.morphTexture}${!!o.isSkinnedMesh}`;
  let t = DEPTH_TWINS.get(key);
  if (!t) DEPTH_TWINS.set(key, t = new THREE.MeshDepthMaterial());
  o.customDepthMaterial = t;
}

const COMMON_U = () => ({ uTime: U.time, uNight: U.night, uWet: U.wet, uRain: U.rain, uOfficeLit: LIT.office, uResiLit: LIT.resi, uDetailDist: U.detailDist });
// (prepended to a fragHead: its procedural detail is filtered for the displayed pixel, shaderlib.js AA)
const PIXEL_FOOT_HEAD = 'uniform float uPixelFoot;\n#define PIXEL_FOOT uPixelFoot\n';
const COMMON_HEAD = /* glsl */`
uniform float uTime; uniform float uNight; uniform float uWet; uniform float uRain; uniform float uOfficeLit; uniform float uResiLit; uniform float uDetailDist;
varying vec3 vWPos; varying vec3 vWN;
${NOISE}
${AA}
`;
const COMMON_VHEAD = /* glsl */`varying vec3 vWPos; varying vec3 vWN;`;
const COMMON_VBODY = /* glsl */`vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);`;

// ------------------------------------------------------------------ facades
// shophouse terraces: a long shophouse wall is a row of ~5.5 m units (the five-foot-way piers, signboards and window
// bays follow the same grid), each painted its own pastel. The pastels run warm and cool in turn and a terrace steps
// through them one unit at a time (from its own start, either way), so no two neighbours ever share a colour — drawn
// independently, a quarter of them once kept the building's colour, and three of the Southbridge Hotel's five units
// came out the same teal: one long monolith
const SHOP_UNITS = /* glsl */`
      vec3 shopPastel(float i) {
        i = mod(i, 12.0);
        if (i < 0.5) return vec3(0.930, 0.558, 0.347);   // peach
        if (i < 1.5) return vec3(0.392, 0.687, 0.485);   // mint
        if (i < 2.5) return vec3(0.905, 0.468, 0.539);   // pink
        if (i < 3.5) return vec3(0.397, 0.672, 0.784);   // light blue
        if (i < 4.5) return vec3(0.922, 0.768, 0.356);   // cream yellow
        if (i < 5.5) return vec3(0.462, 0.745, 0.651);   // teal
        if (i < 6.5) return vec3(0.863, 0.440, 0.356);   // salmon
        if (i < 7.5) return vec3(0.584, 0.468, 0.776);   // lavender
        if (i < 8.5) return vec3(0.947, 0.665, 0.386);   // light peach
        if (i < 9.5) return vec3(0.342, 0.558, 0.807);   // sky blue
        if (i < 10.5) return vec3(0.807, 0.392, 0.202);  // terracotta
        return vec3(0.658, 0.745, 0.328);                // lime
      }`;
// the void decks' shops (facade shader, deckShop): their trades as interior families (interiorAtlas.js) — provision
// shop, medical hall, minimart (the pharmacy's bright shelves), hair salon — and the boards that can hang over each: the
// sign atlas's boards of that trade, or -1 - k for board k of the interior atlas's BOARDS cell (0 the Singapore Pools
// outlet's, 1-2 minimarts', 3 a provision shop's)
const DECK_TRADES = [[0, [-4]], [8, []], [7, [-2, -3]], [9, []]].map(([fam, own]) => [fam, own.concat(fam === 7 ? [] : SIGN_TRADE.flatMap((t, i) => (t === fam ? [i] : [])))]);
const DECK_GLSL = (() => {
  const start = []; let o = 0;
  for (const [, b] of DECK_TRADES) { start.push(o); o += b.length; }
  return /* glsl */`
      const int DECK_FAM[4] = int[](${DECK_TRADES.map(d => d[0]).join(', ')});
      const int DECK_START[4] = int[](${start.join(', ')});
      const int DECK_N[4] = int[](${DECK_TRADES.map(d => d[1].length).join(', ')});
      const int DECK_SIGN[${o}] = int[](${DECK_TRADES.flatMap(d => d[1]).join(', ')});`;
})();
const SHOP_UNIT_SETUP = /* glsl */`
      bool terr = fStyle > 3.5 && fStyle < 4.5 && fFlag < 2.5 && wallLen > 8.0;
      float unitN = max(1.0, floor(wallLen / 5.5 + 0.5)), unitW = wallLen / unitN;
      float unitId = floor(vWall.x / unitW), unitU = vWall.x - unitId * unitW;
      float unitH = hash12(vec2(unitId * 3.1 + 0.7, fSeed * 47.0));
      if (terr) wallCol = shopPastel(floor(fSeed * 12.0) + unitId * (fract(fSeed * 7.3) < 0.5 ? 1.0 : -1.0));`;
// cheap variant for the half-res planar water reflection: wall colour, the window grid (filtered to its average where
// windows are sub-pixel) and lit windows at night; no interior mapping, weathering, signs, trims or normal tilt
const FACADE_REFLECTION_FRAG = /* glsl */`
      float fStyle = floor(vF1.x + 0.5);
      float fSeed = vF1.y; float fh = vF1.z; float fBase = vF1.w;
      float wallLen = vF2.x; float fTop = vF2.y;
      float fFlag = mod(floor(vF2.w / 16.0 + 0.01), 8.0);
      vec3 wallCol = diffuseColor.rgb;
${SHOP_UNIT_SETUP}
      vec3 albedo = wallCol;
      float fRough = 0.86, fMetal = 0.0;
      vec3 fEmis = vec3(0.0);
      if (fStyle < 11.5) {
        float colW = 0.0; vec2 lo = vec2(0.2, 0.3), hi = vec2(0.8, 0.8);
        if (fStyle < 0.5) { colW = 1.6; lo = vec2(0.03, 0.11); hi = vec2(0.97, 0.985); albedo = mix(albedo * 0.55, vec3(0.32), 0.35); fMetal = 0.6; fRough = 0.35; }
        else if (fStyle < 1.5) { colW = 2.8; lo = vec2(0.05, 0.30); hi = vec2(0.95, 0.88); }
        else if (fStyle < 2.5) { colW = 2.7; lo = vec2(0.14, 0.22); hi = vec2(0.86, 0.84); }
        else if (fStyle < 3.5) { colW = fFlag > 4.5 ? 0.0 : fTop > 45.0 ? 3.6 : 3.0; lo = vec2(0.22, 0.34); hi = vec2(0.78, 0.80); }
        else if (fStyle < 4.5) { colW = 2.5; lo = vec2(0.22, 0.14); hi = vec2(0.78, 0.84); }
        else if (fStyle < 5.5) { colW = 3.0; lo = vec2(0.18, 0.30); hi = vec2(0.82, 0.82); }
        else if (fStyle < 6.5) { colW = 3.4; lo = vec2(0.3, 0.18); hi = vec2(0.7, 0.82); }
        else if (fStyle < 7.5) { colW = 6.0; lo = vec2(0.07, 0.36); hi = vec2(0.93, 0.94); }
        else if (fStyle > 8.5 && fStyle < 9.5) { colW = 7.0; lo = vec2(0.3, 0.72); hi = vec2(0.7, 0.9); }
        else if (fStyle > 9.5 && fStyle < 10.5) { colW = 2.0; lo = vec2(0.03, 0.05); hi = vec2(0.97, 0.95); }
        if (colW > 0.0 && fh > 0.5) {
          float nCols = max(1.0, floor(wallLen / colW + 0.5)), cw = wallLen / nCols;
          vec2 cell = vec2(vWall.x / cw, (vWall.y - fBase) / fh), cid = floor(cell);
          float nFloors = max(1.0, floor((fTop - fBase) / fh + 0.01));
          vec2 fw = fwidth(cell);
          float win = mix(aaBox(cell, lo, hi), (hi.x - lo.x) * (hi.y - lo.y), smoothstep(0.2, 0.6, max(fw.x, fw.y)));
          win *= step(0.0, cell.y) * step(cell.y, nFloors - 0.02);
          bool resi = fStyle > 1.5 && fStyle < 4.5;
          float litFrac = resi ? uResiLit : uOfficeLit;
          litFrac = clamp(litFrac * (resi ? mix(0.7, 1.3, fract(fSeed * 23.7)) : mix(0.55, 1.5, fract(fSeed * 41.3))), 0.0, 1.0);
          float lit = resi ? mix(step(hash13(vec3(cid.yx + 17.0, fSeed * 31.0)), litFrac), litFrac, smoothstep(0.3, 1.0, max(fw.x, fw.y)))
                           : mix(tenantGlow(fw.y) * uNight, 1.0, tenantLit(cell.y, fw.y, fSeed, normalize(vWN.xz + 1e-4), litFrac));
          vec3 lampCol = resi ? vec3(1.0, 0.7, 0.42) : vec3(0.85, 0.9, 1.0);
          vec3 gAlb = fStyle < 0.5 ? mix(vec3(0.03), wallCol * 1.1, 0.75) : vec3(0.02, 0.025, 0.03);
          albedo = mix(albedo, gAlb, win);
          fMetal = mix(fMetal, fStyle < 0.5 ? 0.35 : 0.06, win); fRough = mix(fRough, 0.06, win);
          fEmis += (lampCol * lit * (resi ? 0.3 : 0.2) + 0.03 * (1.0 - uNight)) * win;
        }
      }
      fRough = mix(fRough, fRough * 0.5, uWet);
      diffuseColor.rgb = albedo;
      roughnessFactor = fRough;
      metalnessFactor = fMetal;
`;

// facade parameter records (8 floats each: aF1 then aF2, see the city builder's WALL_LAYOUT), 2 RGBA32F texels per
// record in rows of FACADE_REC_W texels; set by City once the builder is done
export const FACADE_REC = { value: null };
export const FACADE_REC_W = 2048;
const FACADE_VHEAD = /* glsl */`
      attribute vec2 aWall; attribute float aRec; uniform highp sampler2D uRec;
      varying vec2 vWall; varying vec4 vF1; varying vec4 vF2;`;
const FACADE_VBODY = /* glsl */`vWall = aWall;
      { int r = int(aRec + 0.5) * 2; ivec2 t = ivec2(r % ${FACADE_REC_W}, r / ${FACADE_REC_W}); vF1 = texelFetch(uRec, t, 0); vF2 = texelFetch(uRec, t + ivec2(1, 0), 0); }`;
export function createFacadeMaterial({ reflection = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 });
  if (reflection) return patch(mat, {
    key: 'facade-refl-v4', specMul: 1.35, hf: false,
    uniforms: { ...COMMON_U(), uRec: FACADE_REC },
    vertexHead: COMMON_VHEAD + FACADE_VHEAD,
    vertexBody: COMMON_VBODY + FACADE_VBODY,
    fragHead: COMMON_HEAD + TENANCY + `varying vec2 vWall; varying vec4 vF1; varying vec4 vF2;` + SHOP_UNITS,
    fragAfterMetal: FACADE_REFLECTION_FRAG,
    fragAfterEmissive: `totalEmissiveRadiance += fEmis;`,
  });
  return patch(mat, {
    key: 'facade-v5', specMul: 1.35,
    uniforms: { ...COMMON_U(), uSigns: { value: getSignAtlas() }, uInterior: { value: makeInteriorAtlas() }, uSunDirF: U.sunDir, uRec: FACADE_REC,
      uLamp: STREET.lamp, uLampOrigin: STREET.lampOrigin, uLampSize: STREET.lampSize, uStreetGlow: STREET.glow, uPixelFoot: U.pixelFoot },
    vertexHead: COMMON_VHEAD + FACADE_VHEAD,
    vertexBody: COMMON_VBODY + FACADE_VBODY,
    // (window grids, signboards and block numbers filtered for the displayed pixel: shaderlib.js AA)
    fragHead: PIXEL_FOOT_HEAD + COMMON_HEAD + TENANCY + MAGNIFY + SHOP_UNITS + /* glsl */`
      varying vec2 vWall; varying vec4 vF1; varying vec4 vF2;
      uniform sampler2D uSigns; uniform sampler2D uInterior; uniform vec3 uSunDirF;
      uniform sampler2D uLamp; uniform vec2 uLampOrigin; uniform vec2 uLampSize; uniform float uStreetGlow;
      // local clock time from the sun vector (inverse of sky.js sunDirection: late-October declination, lat 1.29 N)
      float localHour() {
        const float sD = -0.19937, cD = 0.97992, sL = 0.022512, cL = 0.99975;
        float H = atan(-uSunDirF.x / cD, (uSunDirF.y - sD * sL) / (cD * cL));
        return mod(13.08 + H * 3.819719, 24.0);
      }
      // share of shops trading at this hour: shutters go up 07:00-09:30 (kopitiams and bakeries from ~06:00), most
      // trade until ~21:00, the late ones until ~23:00, nearly all shut overnight
      float shopOpenFrac(float hr, float early) {
        float o = smoothstep(6.4 - early, 9.4 - early * 1.6, hr) * (1.0 - smoothstep(20.3 + early * 0.9, 22.9 + early * 0.6, hr));
        return mix(0.025, 0.95, o);
      }
      // interior atlas (interiorAtlas.js): 13 back-wall scenes in 7 x 2 cells from the top left of the texture, the
      // signage in the last cell (SIGNS_UV: its bottom left)
      const float CELLS_X = ${INTERIOR.COLS}.0, CELL_U = 1.0 / CELLS_X, CELL_V = ${INTERIOR.CELL / INTERIOR.H};
      const vec2 SIGNS_UV = vec2(${INTERIOR.SIGNS % INTERIOR.COLS}.0 * CELL_U, 1.0 - ${Math.floor(INTERIOR.SIGNS / INTERIOR.COLS) + 1}.0 * CELL_V);
      vec3 interiorCell(float i, vec2 lc, vec2 gx, vec2 gy) {
        lc = clamp(lc, vec2(0.015), vec2(0.985));
        vec2 uv = vec2((mod(i, CELLS_X) + lc.x) * CELL_U, 1.0 - (floor(i / CELLS_X) + 1.0 - lc.y) * CELL_V);
        return textureMag(uInterior, uv, gx * vec2(CELL_U, CELL_V), gy * vec2(CELL_U, CELL_V)).rgb;
      }
      // a cell magnified past ~4 displayed pixels a texel (the nearest shopfronts) has no more detail to give (textureMag
      // only softens it), so its artwork gives way to the cell out of focus: its mean colour, graded from its lower
      // half's to its upper half's (mip 7 holds each cell as 2 x 2 texels). texPx: the artwork's texels per displayed
      // pixel. (Each read only where it shows: the artwork's is five taps up close.)
      vec3 interiorSoft(float i, vec2 lc, vec2 gx, vec2 gy, float texPx) {
        float k = smoothstep(0.1, 0.25, texPx);
        vec3 c = vec3(0.0);
        if (k < 1.0) c = textureLod(uInterior, vec2((mod(i, CELLS_X) + 0.5) * CELL_U, 1.0 - (floor(i / CELLS_X) + 1.0 - clamp(lc.y, 0.25, 0.75)) * CELL_V), 7.0).rgb;
        if (k > 0.0) c = mix(c, interiorCell(i, lc, gx, gy), k);
        return c;
      }
      ${SIGN_GLSL}
      ${DECK_GLSL}
      // the board over shop unit k of a wall (counted left to right seen from the street): the city builder deals each
      // shop wall a run through its district's pool (vF2.z, signAtlas.js signCode); a wall without one draws from all
      int shopSign(float code, float k, float seed, float wallId) {
        float c = floor(code + 0.5) - 1.0, pool = 0.0, base, stride = 7.0;
        if (c >= 0.0) { pool = mod(c, 8.0); base = mod(floor(c / 8.0), 64.0); stride = floor(c / 512.0); }
        else base = floor(hash12(vec2(wallId * 1.3 + 3.0, seed * 37.0)) * 60.0);
        int p = int(pool);
        return SIGN_POOL[POOL_START[p] + int(mod(base + k * stride, float(POOL_N[p])))];
      }
      // shops' hours: most trade ~08:00-21:00 (shopOpenFrac), bars from lunch to ~02:00
      float barOpenFrac(float hr) { return mix(0.03, 0.95, clamp(smoothstep(11.5, 13.0, hr) + 1.0 - smoothstep(1.2, 2.6, hr), 0.0, 1.0)); }
      vec3 hdbAccent(float i) {
        i = mod(i, 8.0);
        if (i < 0.5) return vec3(0.69, 0.10, 0.08);
        if (i < 1.5) return vec3(0.05, 0.25, 0.58);
        if (i < 2.5) return vec3(0.10, 0.48, 0.10);
        if (i < 3.5) return vec3(0.87, 0.42, 0.06);
        if (i < 4.5) return vec3(0.27, 0.15, 0.47);
        if (i < 5.5) return vec3(0.02, 0.45, 0.38);
        if (i < 6.5) return vec3(0.76, 0.20, 0.05);
        return vec3(0.59, 0.07, 0.20);
      }
      vec3 shutterCol(float h) {
        if (h < 0.25) return vec3(0.05, 0.22, 0.12);
        if (h < 0.5) return vec3(0.04, 0.13, 0.28);
        if (h < 0.75) return vec3(0.22, 0.10, 0.04);
        return vec3(0.55, 0.52, 0.45);
      }
      // one signboard from the atlas (4 boards a row, signAtlas.js) with trilinear-safe gradients
      const vec2 SIGN_GRID = vec2(4.0, ${SIGN_ROWS}.0);
      vec4 signBoard(float idx, vec2 bp, vec2 gx, vec2 gy) {
        vec2 o = vec2(mod(idx, 4.0), floor(idx / 4.0));
        return textureMag(uSigns, (o + vec2(bp.x, 1.0 - bp.y)) / SIGN_GRID, gx * PIXEL_FOOT / SIGN_GRID, gy * PIXEL_FOOT / SIGN_GRID);
      }
      // a backlit ad for a hawker dish (q: 0..1 across and up it, 1.3 x 2 m; dq its screen gradients): the stall's board
      // colour, the dish's photo and the board's name from its food cell in the atlas, the brand's strip along the foot
      vec3 adPoster(vec2 q, float h, vec2 dqx, vec2 dqy) {
        float dish = ${FOOD_FIRST}.0 + floor(h * ${FOOD_COUNT}.0);
        vec3 bg = textureLod(uSigns, (vec2(mod(dish, 4.0), floor(dish / 4.0)) + vec2(0.245, 0.5)) / SIGN_GRID, 0.0).rgb;
        vec3 c = bg * mix(0.8, 1.08, q.y);
        vec2 pq = (q - vec2(0.12, 0.38)) / vec2(0.76, 0.494), sp = vec2(0.2148 / 0.76, 0.86 / 0.494); // a 0.99 m square
        if (pq.x > 0.0 && pq.x < 1.0 && pq.y > 0.0 && pq.y < 1.0) c = signBoard(dish, vec2(0.0176 + pq.x * 0.2148, 0.07 + pq.y * 0.86), dqx * sp, dqy * sp).rgb;
        vec2 tq = (q - vec2(0.04, 0.13)) / vec2(0.92, 0.1875), st = vec2(0.735 / 0.92, 0.92 / 0.1875); // the name, 3.2:1
        if (tq.x > 0.0 && tq.x < 1.0 && tq.y > 0.0 && tq.y < 1.0) c = signBoard(dish, vec2(0.25 + tq.x * 0.735, 0.04 + tq.y * 0.92), dqx * st, dqy * st).rgb;
        c = mix(c, vec3(0.95), aaBand(q.y, 0.0, 0.09));
        c = mix(c, bg * 0.6, aaBand(q.y, 0.03, 0.06) * aaBand(q.x, 0.3, 0.7));
        return c;
      }`,
    fragAfterMetal: /* glsl */`
      float fStyle = floor(vF1.x + 0.5);
      float fSeed = vF1.y; float fh = vF1.z; float fBase = vF1.w;
      float wallLen = vF2.x; float fTop = vF2.y;
      float fAccent = mod(vF2.w, 16.0), fFlag = mod(floor(vF2.w / 16.0 + 0.01), 8.0);
      // building use (tools/building-uses.mjs): 0 unknown, 1 retail, 2 health, 3 edu, 4 civic, 5 religious, 6 resi, 7 office, 8 hotel, 9 industrial, 10 parking
      float fUse = mod(floor(vF2.w / 128.0 + 0.001), 32.0);
      // a long wall facing a street (city builder: + 4096): its ground floor is given shops if it has nothing else there
      bool fFront = vF2.w > 4095.5;
      // only shops (and unknowns) get shopfronts and signboards; a shophouse tagged residential, office or hotel still
      // trades downstairs (Chinatown's boutique hotels and offices let their five-foot-way frontage as shops and cafes)
      bool shopUse = fUse < 1.5 || (fStyle > 3.5 && fStyle < 4.5 && fUse > 5.5 && fUse < 8.5);
      float fy0 = vWall.y - fBase;
      vec3 wallCol = diffuseColor.rgb;
${SHOP_UNIT_SETUP}
      vec3 albedo = wallCol;
      float fRough = 0.86, fMetal = 0.0;
      vec3 fEmis = vec3(0.0);
      vec3 fNTilt = vec3(0.0);
      float fSpecOcc = 1.0, fAmbOcc = 1.0;   // covered five-foot-ways / void decks see little sky
      float camDist = length(vWPos - cameraPosition);
      float pxAng = length(dFdx(normalize(vWPos - cameraPosition))) * PIXEL_FOOT; // the displayed pixel's angle
      vec3 N = normalize(vWN);
      bool horiz = abs(N.y) > 0.7;
      float wallId = horiz ? 0.0 : floor(atan(N.z, N.x) * 2.0 + 10.0);
      bool special = fStyle > 11.5; // arcade soffit / columns / five-foot-way floor
      if (special || fFlag > 1.5 && fFlag < 3.5 || fFlag > 5.5 && fFlag < 6.5) { fSpecOcc = 0.2; fAmbOcc = fStyle > 12.5 && fStyle < 13.5 ? 0.8 : 0.55; }
      // shophouse fronts and their piers at night: the light of the shop in this unit (open by the shop clock) spills
      // out of the five-foot-way and up the wall (fragAfterEmissive) — warm bulbs, or a provision shop's cool tubes
      vec3 fSpill = vec3(0.0);
      if (uNight > 0.02 && shopUse && fFlag < 2.5 && (fStyle > 3.5 && fStyle < 4.5 || fStyle > 12.5 && fStyle < 13.5)) {
        vec2 uh = vec2(unitId * 2.9 + wallId, fSeed * 17.0);
        fSpill = (hash12(uh + 5.1) < 0.65 ? vec3(1.0, 0.72, 0.45) : vec3(0.78, 0.9, 1.0)) * step(hash12(uh), shopOpenFrac(localHour(), 0.0)) * 0.2;
      }

      if (!special) {
        // weathering: large scale tone, rain streaks, base dirt, tropical mould creeping up from the ground
        float big = vnoise(vWPos.xz * 0.013 + vWPos.y * 0.004 + fSeed * 7.0);
        float streak = vnoise(vec2(vWall.x * 0.9 + wallId * 13.0, vWall.y * 0.022 + fSeed * 10.0));
        float grime = smoothstep(0.5, 0.95, streak) * (fStyle < 0.5 ? 0.06 : 0.22);
        albedo *= (0.9 + big * 0.2) * (1.0 - grime);
        albedo *= mix(0.7, 1.0, smoothstep(-0.2, 1.4, vWall.y));
        float mould = (1.0 - smoothstep(0.0, 1.2 + 1.6 * vnoise(vec2(vWall.x * 0.6 + wallId * 7.0, fSeed * 5.0)), vWPos.y)) * step(0.5, fStyle);
        albedo = mix(albedo, albedo * vec3(0.6, 0.66, 0.55), mould * 0.55);
        albedo *= 1.0 - uWet * 0.28;
      } else if (fStyle < 12.5) {
        // ---- arcade / void-deck ceiling: plaster with lamps (warm bulbs for shophouses, tubes for HDB and hawker centres)
        // (void decks and hawker halls keep their tubes on all day; a hall's ceiling is a grid of them, u x v)
        bool hdbS = fFlag > 2.5, hall = fFlag > 5.5;
        float sp = hall ? 4.2 : hdbS ? 6.5 : 5.2;
        albedo = mix(wallCol, vec3(0.86, 0.85, 0.8), 0.6) * (0.85 + 0.15 * vnoise(vWall * 0.7));
        vec2 lq = vec2((fract(vWall.x / sp) - 0.5) * sp, hall ? (fract(vWall.y / 3.4) - 0.5) * 3.4 : vWall.y - (hdbS ? 1.05 : 0.95));
        float lampM = hdbS ? (1.0 - smoothstep(0.55, 0.62, abs(lq.x))) * (1.0 - smoothstep(0.035, 0.06, abs(lq.y)))
                           : 1.0 - smoothstep(0.09, 0.14, length(lq));
        vec3 lc = hdbS ? vec3(0.85, 0.95, 1.0) : vec3(1.0, 0.7, 0.38);
        fEmis += lc * lampM * ((hdbS ? 1.4 : 0.25) + uNight * 7.0);
        // (a hall's tubes are close together: less glow round each, or its whole ceiling burns white at night)
        fEmis += lc * albedo * exp(-dot(lq, lq) * 0.9) * (uNight * (hall ? 0.15 : 0.45) + (hdbS ? 0.08 : 0.0));
        if (hall) fEmis += albedo * lc * (0.1 + uNight * 0.02);   // (the light the floor and tables throw back up)
        fRough = 0.92;
      } else if (fStyle < 13.5) {
        // ---- columns: shophouse piers wear a Peranakan tile dado, HDB / hawker-centre pillars a painted base band
        bool hdbP = fFlag > 2.5;
        float y = vWall.y;
        albedo = wallCol * (0.9 + 0.12 * vnoise(vec2(vWall.x * 2.0, y * 1.5) + fSeed));
        if (!hdbP && y < 1.2) {
          vec2 tq = vec2(vWall.x, y + 0.02) / 0.15;
          vec2 tid = floor(tq), tf = fract(tq);
          float pal = hash12(vec2(fSeed * 3.0, 1.0));
          vec3 base = mix(vec3(0.62, 0.78, 0.72), vec3(0.86, 0.62, 0.58), step(0.5, pal));
          float r = length(tf - 0.5);
          float petal = smoothstep(0.36, 0.3, r) * (0.5 + 0.5 * cos(atan(tf.y - 0.5, tf.x - 0.5) * 4.0));
          vec3 tc = mix(vec3(0.93, 0.91, 0.85), base, smoothstep(0.5, 0.42, r) * 0.7);
          tc = mix(tc, mix(vec3(0.72, 0.18, 0.25), vec3(0.15, 0.38, 0.58), step(0.5, hash12(tid + pal * 9.0))), petal * 0.85);
          float grout = 1.0 - aaBand(tf.x, 0.04, 0.96) * aaBand(tf.y, 0.04, 0.96);
          albedo = mix(tc, vec3(0.6), grout * 0.6);
          if (y > 1.1) albedo = vec3(0.8, 0.78, 0.72);
          fRough = 0.32;
        } else if (hdbP && y < 1.05) albedo = mix(albedo, hdbAccent(fAccent) * 0.85, 0.9);
        albedo *= mix(0.65, 1.0, smoothstep(-0.2, 0.8, y));
      } else if (fStyle < 14.5) {
        // ---- five-foot-way / void-deck floor: patterned cement tiles, terrazzo for HDB
        vec2 tq = vWall / (fFlag > 2.5 ? 0.4 : 0.22); vec2 tid = floor(tq), tf = fract(tq);
        float chk = mod(tid.x + tid.y, 2.0);
        albedo = fFlag > 2.5 ? wallCol * (0.9 + 0.15 * hash12(tid)) : mix(wallCol, wallCol * vec3(0.55, 0.42, 0.36), chk);
        if (fFlag < 2.5) { float m = smoothstep(0.3, 0.22, length(tf - 0.5)); albedo = mix(albedo, vec3(0.75, 0.72, 0.62), m * 0.5); }
        float grout = 1.0 - aaBand(tf.x, 0.03, 0.97) * aaBand(tf.y, 0.03, 0.97);
        albedo = mix(albedo, albedo * 0.55, grout);
        albedo *= 0.8 + 0.3 * vnoise(vWall * 0.8 + fSeed * 9.0);
        fRough = mix(0.55, 0.2, uWet);
        // void decks and hawker halls: the tube lights overhead (the soffit's lamps light nothing on their own)
        if (fFlag > 2.5) fEmis += albedo * vec3(0.85, 0.95, 1.0) * (0.05 + uNight * 0.3);
      } else {
        // ---- hawker stall boards (signAtlas.js food pool): vF2.z = atlas cell, vF2.y = kind (0 a stall's lightbox over
        // its strip of photo menus, 1 the NEA grade sticker, 2 a board such as the tray return); u runs left to right
        float cellI = floor(vF2.z + 0.5), kind = floor(vF2.y + 0.5);
        vec2 q = vec2(vWall.x / wallLen, fy0 / fh), dqx = dFdx(q), dqy = dFdy(q);
        bool menu = kind < 0.5 && q.y < 0.42;
        vec3 sg;
        if (kind > 0.5 && kind < 1.5) sg = signBoard(cellI, vec2(q.x * 0.25, q.y), dqx * vec2(0.25, 1.0), dqy * vec2(0.25, 1.0)).rgb;
        else if (!menu) { vec2 sc = vec2(1.0, kind < 0.5 ? 1.0 / 0.58 : 1.0); sg = signBoard(cellI, vec2(q.x, (q.y - (kind < 0.5 ? 0.42 : 0.0)) * sc.y), dqx * sc, dqy * sc).rgb; }
        else {
          // photo menus: four dishes on a white panel (the stall's own dish twice, two from the rest of the pool)
          float slot = floor(q.x * 4.0);
          vec2 sq = vec2(fract(q.x * 4.0), q.y / 0.42);
          float dish = slot < 1.5 ? cellI : ${FOOD_FIRST}.0 + floor(hash12(vec2(slot * 7.1 + cellI, fSeed * 31.0)) * ${FOOD_COUNT}.0);
          vec2 pq = (sq - vec2(0.12, 0.3)) / vec2(0.76, 0.64);   // the photo, over its price tag
          sg = vec3(0.93, 0.92, 0.88);
          if (pq.x > 0.0 && pq.x < 1.0 && pq.y > 0.0 && pq.y < 1.0) {
            vec2 k = vec2(0.0176 + pq.x * 0.2148, 0.07 + pq.y * 0.86);
            sg = signBoard(dish, k, dqx * vec2(4.0 * 0.2148 / 0.76, 0.86 / (0.42 * 0.64)), dqy * vec2(4.0 * 0.2148 / 0.76, 0.86 / (0.42 * 0.64))).rgb;
          } else if (sq.y > 0.08 && sq.y < 0.24 && abs(sq.x - 0.5) < 0.3) sg = vec3(0.75, 0.1, 0.08) * (0.7 + 0.3 * aaPulse(sq.x * 9.0, 0.35));
          sg *= 1.0 - 0.35 * (1.0 - aaBand(sq.x, 0.03, 0.97));
        }
        // lit while the stall trades (hawkers open early: its seed against the share open, as world/scenes.js staffs it)
        bool open = fSeed < shopOpenFrac(localHour(), 1.0);
        albedo = sg; fRough = 0.3; fMetal = 0.0;
        if (kind < 0.5 && open) fEmis += sg * (menu ? 0.25 + uNight * 0.7 : 0.45 + uNight * 1.5);
        else if (kind > 1.5) fEmis += sg * (0.08 + uNight * 0.4);
      }

      bool shop = fStyle > 3.5 && fStyle < 4.5;
      bool hdb = fStyle > 2.5 && fStyle < 3.5;
      float glassType = fract(fSeed * 3.17);
      float colW = 0.0; vec2 wLo = vec2(0.2, 0.3), wHi = vec2(0.8, 0.8);
      if (special) { colW = 0.0; }
      else if (fStyle < 0.5) { colW = 1.4 + fSeed * 0.6; wLo = vec2(0.03, 0.11); wHi = vec2(0.97, 0.985);
        if (glassType > 0.45 && glassType < 0.72) { wLo = vec2(0.02, 0.38); wHi = vec2(0.98, 0.97); } }
      else if (fStyle < 1.5) { colW = 2.6 + fSeed * 0.8; wLo = vec2(0.05, 0.30); wHi = vec2(0.95, 0.88); }
      else if (fStyle < 2.5) { colW = 2.7; wLo = vec2(0.14, 0.22); wHi = vec2(0.86, 0.84); }
      // (HDB: wider bays on tall blocks — see the shelter columns below)
      else if (fStyle < 3.5) { colW = fFlag > 4.5 ? 0.0 : fTop > 45.0 ? 3.6 : 3.0; wLo = vec2(0.22, 0.34); wHi = vec2(0.78, 0.80); }
      else if (fStyle < 4.5) { colW = 2.5; wLo = vec2(0.22, 0.14); wHi = vec2(0.78, 0.84); }
      else if (fStyle < 5.5) { colW = 3.0; wLo = vec2(0.18, 0.30); wHi = vec2(0.82, 0.82); }
      else if (fStyle < 6.5) { colW = 3.4; wLo = vec2(0.3, 0.18); wHi = vec2(0.7, 0.82); }
      else if (fStyle < 7.5) { colW = 6.0; wLo = vec2(0.07, 0.36); wHi = vec2(0.93, 0.94); }
      else if (fStyle < 8.5) { colW = 0.0; }
      else if (fStyle < 9.5) { colW = 7.0; wLo = vec2(0.3, 0.72); wHi = vec2(0.7, 0.9); }
      else if (fStyle < 10.5) { colW = 2.0; wLo = vec2(0.03, 0.05); wHi = vec2(0.97, 0.95); }

      if (fStyle > 8.5 && fStyle < 9.5) albedo *= 0.88 + 0.12 * aaPulse(vWall.x * 3.0 + 0.5, 0.5); // corrugated cladding

      // plain rendered walls up close: storey-high panels jointed at the bays and floor lines, each a shade apart, the
      // render's mottling, and rain-splashed dirt along the foot. Faded out by 40 m, so the wall's far look is unchanged
      float nearW = 1.0 - smoothstep(16.0, 40.0, camDist);
      if (nearW > 0.0 && !special && !horiz && fStyle > 0.5 && fStyle < 8.5 && !(fStyle > 2.5 && fStyle < 4.5)) {
        vec2 pn = vec2(vWall.x / (colW > 0.0 ? wallLen / max(1.0, floor(wallLen / colW + 0.5)) : 3.0), fy0 / (fh > 0.5 ? fh : 3.2));
        float joint = max(aaPulse(pn.x, 0.025 / 3.0), aaPulse(pn.y, 0.03 / 3.2));
        float panelTone = hash12(floor(pn) + vec2(wallId * 7.0, fSeed * 31.0)) - 0.5;
        float mottle = vnoise(vWall * vec2(1.1, 1.6) + fSeed * 9.0) - 0.5;
        float splash = 1.0 - smoothstep(0.06, 0.3 + 0.3 * vnoise(vec2(vWall.x * 1.7 + wallId * 5.0, fSeed * 3.0)), vWall.y);
        albedo *= 1.0 + nearW * (0.06 * panelTone + 0.12 * mottle - 0.28 * joint - 0.14 * splash);
      }

      // ---- HDB end walls: a gable painted in blocks of the estate's colours (a pastel field, the corner pinstripes, the
      // floor slabs' joints) under a band of the block's accent along the top, carrying its number in fat signwriting:
      // OSM's addr:housenumber ("119B", vF2.z: signAtlas.js blockCode) where mapped — the number residents look for
      if (hdb && fFlag > 4.5 && fFlag < 5.5) {
        vec3 acc = hdbAccent(fAccent);
        float xs = wallLen - vWall.x, ex = min(vWall.x, xs), u01 = xs / wallLen;   // (left to right seen from outside)
        float above = step(fBase + fh, vWall.y);
        float dH = clamp(wallLen * 0.3, 3.2, 6.0), bandTop = fTop - 0.45, bandBot = bandTop - dH - 0.5;
        float sch = floor(fract(fSeed * 13.7) * 3.0);
        float f0 = sch < 0.5 ? 0.3 : sch < 1.5 ? -1.0 : 0.8, f1 = sch < 0.5 ? 0.7 : sch < 1.5 ? 0.38 : 2.0;
        float field = (aaBand(u01, f0, f1) + (sch > 1.5 ? aaBand(u01, -1.0, 0.2) : 0.0)) * above * (1.0 - aaStep(bandBot - 1.2, vWall.y));
        albedo = mix(albedo, mix(wallCol, acc * 1.1 + 0.1, 0.55), field);
        // a solid accent stripe down the field's inner edge, and the corner pinstripes
        float edgeM = min(min(abs(u01 - f0), abs(u01 - f1)), sch > 1.5 ? abs(u01 - 0.2) : 1.0) * wallLen;
        albedo = mix(albedo, acc, aaBand(edgeM, 0.0, 0.55) * field);
        albedo = mix(albedo, acc, aaBand(ex, 0.9, 1.25) * above * 0.85);
        float fq = fy0 / fh;
        albedo *= 1.0 - 0.07 * aaBand(fract(fq), 0.0, 0.025) * above * (1.0 - smoothstep(0.1, 0.4, fwidth(fq)));
        // the number band: most blocks white numerals on the accent, the rest the accent on a pale band
        bool paleBand = fract(fSeed * 29.3) < 0.3;
        float band = aaBand(vWall.y, bandBot, bandTop);
        vec3 bandCol = paleBand ? vec3(0.92, 0.91, 0.87) : acc * 0.9, inkCol = paleBand ? acc * 0.8 : vec3(0.95, 0.94, 0.9);
        albedo = mix(albedo, bandCol, band);
        albedo = mix(albedo, vec3(0.9, 0.9, 0.86), aaBand(vWall.y, bandTop, bandTop + 0.12) + aaBand(vWall.y, bandBot - 0.12, bandBot));
        float bn = floor(vF2.z + 0.5);
        if (bn < 0.5) bn = floor(1.0 + hash12(vec2(fSeed * 91.0, 3.0)) * 698.0);
        float num = mod(bn, 1000.0), letter = floor(bn / 1000.0);
        float nd = num < 9.5 ? 1.0 : (num < 99.5 ? 2.0 : 3.0), ng = nd + step(0.5, letter);
        float dW = dH * ${(2048 / BLOCK_GLYPHS.length / 128).toFixed(4)} * 0.86;   // (a glyph cell's aspect, set a little tighter)
        float lx = (xs - (wallLen - ng * dW) * 0.5) / dW, ly = (vWall.y - (bandBot + 0.25)) / dH;
        if (lx >= 0.0 && lx < ng && ly >= 0.0 && ly < 1.0) {
          float gi = floor(lx);
          float glyph = gi < nd - 0.5 ? mod(floor(num / pow(10.0, nd - 1.0 - gi) + 1e-3), 10.0) : 9.0 + letter;
          // the inner 90% of the glyph cell, faded out towards its edges (where far mips bleed in the boards of the rows
          // above and below: a dotted frame round the number); magnified, the mask's edge is cut at half coverage
          // (crisp, not a soft blur); minified, coverage as it is
          vec2 g = vec2(lx, -ly) * 0.9 / vec2(${BLOCK_GLYPHS.length}.0, SIGN_GRID.y);
          float a = textureGrad(uSigns, vec2((glyph + 0.05 + fract(lx) * 0.9) / ${BLOCK_GLYPHS.length}.0, (15.05 + (1.0 - ly) * 0.9) / SIGN_GRID.y), dFdx(g) * PIXEL_FOOT, dFdy(g) * PIXEL_FOOT).a;
          a *= smoothstep(0.02, 0.1, ly) * (1.0 - smoothstep(0.9, 0.98, ly)) * smoothstep(0.0, 0.04, fract(lx)) * (1.0 - smoothstep(0.96, 1.0, fract(lx)));
          float tpp = fwidth(lx) * ${(2048 / BLOCK_GLYPHS.length * 0.9).toFixed(1)};
          float w = clamp(fwidth(a), 0.02, 0.5);
          a = mix(smoothstep(0.5 - w, 0.5 + w, a), a, smoothstep(0.8, 1.6, tpp));
          albedo = mix(albedo, inkCol, a * band);
        }
      } else if (hdb && fFlag > 6.5) {
        // ---- rooftop crown (lift motor rooms, the water tank: city builder): the block's accent band round the top over
        // a white line, a louvred vent panel in each wall
        float yT = fTop - vWall.y;
        albedo = mix(albedo, hdbAccent(fAccent), aaBand(yT, -1.0, 0.55) * 0.9);
        albedo = mix(albedo, vec3(0.9, 0.9, 0.87), aaBand(yT, 0.55, 0.68));
        float lv = aaBand(abs(vWall.x - wallLen * 0.5), -1.0, min(1.1, wallLen * 0.2)) * aaBand(fy0, 0.9, 2.3);
        albedo = mix(albedo, albedo * (0.5 + 0.35 * aaPulse(vWall.y * 8.0, 0.5)), lv);
      }

      if (colW > 0.0 && fh > 0.5) {
        float nCols = max(1.0, floor(wallLen / colW + 0.5));
        float cw = wallLen / nCols;
        vec2 cell = vec2(vWall.x / cw, fy0 / fh);
        // terrace units: two or three window bays each (cell ids stay unique per unit)
        if (terr) { cw = unitW / (2.0 + step(0.6, hash12(vec2(unitId * 1.9, fSeed * 23.0)))); cell.x = unitId * 4.0 + unitU / cw; }
        vec2 cid = floor(cell);
        vec2 cf = fract(cell);
        float nFloors = max(1.0, floor((fTop - fBase) / fh + 0.01));
        bool ground = cid.y < 0.5 && fBase < 1.0;
        bool shopFront = shop && shopUse && fFlag > 0.5 && fFlag < 1.5;     // facade above the five-foot-way
        bool shopRecess = shop && shopUse && (fFlag > 1.5 && fFlag < 2.5 || fFlag > 5.5);   // shopfront behind the arcade (6: hawker stall)
        // glazed double-height lobby: offices, hotels, hospitals, condos, civic towers (and unknown towers over 60 m)
        bool lobby = ground && fStyle < 2.5 && fFlag < 0.5 && ((fUse > 1.5 && fUse < 8.5 && fUse != 3.0 && fUse != 5.0) || (fUse < 0.5 && fStyle < 1.5 && fTop >= 60.0));
        bool hdbCorr = hdb && fFlag > 3.5 && fFlag < 4.5;
        bool hdbVoid = hdb && fFlag > 2.5 && fFlag < 3.5;
        // shop units on the signboards' ~5.5 m grid (k counts left to right seen from the street): each is one shop —
        // its board (shopSign), the trade behind it (SIGN_TRADE: the interior), its hours; ~8% stand empty, shuttered
        bool shopWall = shopUse && fFlag < 5.5 && ((fStyle > 3.5 && fStyle < 5.5) || (fStyle > 0.5 && fStyle < 1.5 && fTop < 60.0));
        float shopBw = wallLen / max(1.0, floor(wallLen / 5.5 + 0.5)), shopUk = (wallLen - vWall.x) / shopBw, shopK = floor(shopUk);
        int shopSg = 0; bool unitVacant = false;
        if (shopWall) { shopSg = shopSign(vF2.z, shopK, fSeed, wallId); unitVacant = hash12(vec2(shopK * 5.1 + wallId, fSeed * 71.0)) < 0.08; }
        bool shopG = ground && shop && shopUse;
        float shopFam = shopWall ? float(SIGN_TRADE[shopSg]) : 0.0;
        if (fFlag > 5.5) { float famH = hash12(vec2(cid.x * 3.7 + wallId * 1.9, fSeed * 53.0)); shopFam = famH < 0.65 ? 1.0 : famH < 0.85 ? 5.0 : 0.0; }   // hawker stalls: food and drinks
        // street frontage: a long wall facing a street with nothing else at its foot (no lobby, no shops) gets a shop unit
        // in the middle of every ~12 m of it (its board over the door, its trade behind the glass, open by the shop clock,
        // the boards a run through the district's pool) and a backlit ad panel where two meet. frX: m from the module's middle
        bool front = ground && fFront && !lobby && !shopWall && !hdb && !shop;
        float frW = wallLen / max(1.0, floor(wallLen / 12.0 + 0.5)), frU = (wallLen - vWall.x) / frW, frX = (fract(frU) - 0.5) * frW;
        float frTop = min(3.1, fh - 0.8);
        bool frUnit = front && abs(frX) < 2.8;
        if (frUnit) { shopK = floor(frU); shopSg = shopSign(vF2.z, shopK, fSeed, wallId); shopFam = float(SIGN_TRADE[shopSg]); shopG = true; }
        // void-deck shops (city builder: on a void deck's back wall facing a street, vF2.z = 1 + the unit of its Singapore
        // Pools outlet + 16 x the row's turn through DECK_FAM): units on the ~5.5 m grid, each its trade behind a
        // shopfront under its board (deckSg: a sign atlas board, or -1 - k for the interior atlas's board k), lit while
        // it trades. So are a shop wall's units where it isn't a shophouse's (low-rise blocks, the foot of low offices:
        // their boards hung over the window grid of a dark ground floor). unitX: m from the unit's middle
        bool deckShop = ground && hdbVoid && vF2.z > 0.5, wallShop = ground && shopWall && !shop && !lobby;
        float unitX = (fract(shopUk) - 0.5) * shopBw, unitTop = deckShop ? fh - 0.75 : min(3.0, fh * 0.78);
        if (wallShop) shopG = true;
        int deckSg = 0;
        if (deckShop) {
          float code = floor(vF2.z + 0.5) - 1.0, turn = floor(code / 16.0);
          if (shopK == mod(code, 16.0)) { shopFam = 13.0; deckSg = -1; }
          else {
            int tr = int(mod(shopK + turn, 4.0));
            shopFam = float(DECK_FAM[tr]); deckSg = DECK_SIGN[DECK_START[tr] + int(mod(shopK * 3.0 + turn, float(DECK_N[tr])))];
          }
          shopG = true;
        }
        // air-conditioned behind glass: offices and banks, goldsmiths, bakeries, pharmacies, salons, bars
        bool shopOpen = false, glassFront = shopFam == 12.0 || shopFam == 4.0 || shopFam == 5.0 || shopFam == 7.0 || shopFam == 9.0 || shopFam == 10.0;
        if (shopG) {
          float hr = localHour(), early = shopFam == 1.0 || shopFam == 5.0 ? 1.0 : 0.0;
          shopOpen = !unitVacant && hash12(vec2(shopK * 2.3 + wallId * 7.0, fSeed * 13.0)) < (shopFam == 10.0 ? barOpenFrac(hr) : shopOpenFrac(hr, early));
        }
        bool healthLobby = false;
        vec2 lo = wLo, hi = wHi;
        if (ground) {
          if (lobby) { lo = vec2(0.015, 0.0); hi = vec2(0.985, 0.9); healthLobby = fUse > 1.5 && fUse < 2.5 && wallLen > 14.0; if (healthLobby) hi.y = 0.7; }
          else if (shopRecess) { lo = vec2(0.05, 0.0); hi = vec2(0.95, 0.76); }
          else if (hdb) { lo = vec2(0.1, 0.0); hi = vec2(0.9, 0.93); }
          else if (shop) { lo = vec2(0.07, 0.0); hi = vec2(0.93, 0.8); }
          else if (fStyle < 6.5) { lo = vec2(0.04, 0.02); hi = vec2(0.96, 0.9); }
        }
        if (shopFront && cid.y > 0.5 && cid.y < 1.5) lo.y = 0.4;   // first floor windows sit above the signboard
        if (hdbCorr) { lo = vec2(0.52, 0.5); hi = vec2(0.9, 0.84); }
        // condos: bays of balconies (floor-to-ceiling glazing behind a glass balustrade) between punched windows
        bool condo = fStyle > 1.5 && fStyle < 2.5 && !ground;
        bool balc = condo && fract(fSeed * 5.1) < 0.8 && mod(cid.x + floor(fract(fSeed * 3.3) * 4.0), 3.0 + step(0.5, fract(fSeed * 13.1))) < 1.0 + step(0.45, fract(fSeed * 7.7));
        if (balc) { lo = vec2(0.03, 0.07); hi = vec2(0.97, 0.97); }
        // the window grid filtered per axis: each fades to its own average where its period goes sub-pixel, so a curtain
        // wall's floor bands (glazing between spandrels) outlast its columns by the floor-to-column ratio, 2-3x further
        // (and floors a little later still: box-filtered bands hold up under the TAA's jitter)
        vec2 fw = vec2(fwidth(vWall.x) / cw, fwidth(cell.y));   // (cell.x jumps between terrace units)
        vec2 farA = smoothstep(vec2(0.2, 0.25), vec2(0.6, 0.75), fw);
        float far = max(farA.x, farA.y);
        float farLit = smoothstep(0.3, 1.1, max(fw.x, fw.y));
        vec2 winA = vec2(aaPulse(cell.x - lo.x, hi.x - lo.x), aaPulse(cell.y - lo.y, hi.y - lo.y));
        vec2 winF = mix(winA, hi - lo, farA);
        float win = winA.x * winA.y;
        if (cell.y > nFloors - 0.02 || cell.y < 0.0) win = 0.0;
        if (hdbVoid) win *= step(hash12(vec2(cid.x, fSeed * 13.0)), 0.42); // open passages through the void deck
        // the view ray in the wall's frame (along it, up) per metre into it: how far a recess or a projection slides across
        // the face seen at an angle (the relief the flat wall doesn't have)
        vec3 Tw = vec3(-N.z, 0.0, N.x), Vw = normalize(vWPos - cameraPosition);
        vec2 vPar = vec2(dot(Vw, Tw), Vw.y) / max(-dot(Vw, N), 0.3) * (1.0 - far);
        // a shophouse's street front (or a terrace's walls) wears its owners' ornament: arched windows, fanlights
        bool orn = shop && (terr || fFlag > 0.5 && fFlag < 1.5);
        // arched openings (civic windows, shophouse fronts that face no street)
        bool arched = (fStyle > 5.5 && fStyle < 6.5) || (ground && shop && !shopRecess) || (orn && !ground && unitH > 0.62 && cid.y < nFloors - 0.5);
        float archY = mix(lo.y, hi.y, 0.72), archR = (hi.x - lo.x) * 0.5 * cw;
        if (arched && cf.y > archY) win *= 1.0 - smoothstep(archR - 0.05, archR + 0.05, length(vec2((cf.x - 0.5) * cw, (cf.y - archY) * fh)));
        win = mix(win, winF.x * winF.y * step(cell.y, nFloors) * step(0.0, cell.y), far);
        if (frUnit) win = (1.0 - aaStep(2.5, abs(frX))) * aaBand(fy0, 0.1, frTop);   // (one shopfront under its board)
        if (deckShop || wallShop) win = (1.0 - aaStep(shopBw * 0.5 - 0.3, abs(unitX))) * aaBand(fy0, 0.12, unitTop);
        // refuge floors (the fire code's open storey in every 20 or so of a tower over 40 m): no glazing, louvres on a
        // curtain wall, open between the columns on the rest. One storey in rN filtered over its own period, so it holds
        // rN times further out than the window grid: a distant tower keeps a rhythm where its floors have gone to the mean
        if (fStyle < 2.5 && nFloors > 13.5) {
          float rN = 15.0 + floor(fract(fSeed * 7.31) * 6.0), rY = (cell.y - rN + 1.0) / rN;
          float refuge = aaPulse(rY, 1.0 / rN) * step(0.0, rY) * step(cell.y, nFloors - 2.0);
          vec3 rc = fStyle < 0.5 ? vec3(0.3, 0.31, 0.32) * (0.8 + 0.2 * aaPulse(fy0 * 6.0, 0.5)) : mix(albedo * 0.22, albedo, aaPulse(cell.x + 0.06, 0.12));
          albedo = mix(albedo, rc, refuge);
          win *= 1.0 - refuge;
        }

        float h = hash13(vec3(cid, fSeed * 97.0 + wallId));
        float h2 = hash13(vec3(cid.yx + 17.0, fSeed * 31.0 + wallId * 3.0));
        bool resi = fStyle > 1.5 && fStyle < 4.5;
        bool homes = resi || ground;   // lit window by window
        float litFrac = resi ? uResiLit : uOfficeLit;
        // occupancy differs per building: one tower still glowing at 23:00, its neighbour nearly dark
        litFrac = clamp(litFrac * (resi ? mix(0.7, 1.3, fract(fSeed * 23.7)) : mix(0.55, 1.5, fract(fSeed * 41.3))), 0.0, 1.0);
        if (ground) litFrac = max(litFrac, 0.6 * uNight);
        // Lit windows come in levels of detail, each the mean of the one below, so a far skyline reads as floors lit and
        // never as confetti. Offices light by the tenant (shaderlib.js TENANCY): whole floors, all round or one side of the
        // core, box-filtered to their block's share, then the building's, far off. Homes light by the flat: its 2-3 bays; a block of 6 floors
        // (its share about the building's); the building
        float blkLit = 0.0, tenant = 0.0, offShare = 0.0;
        bool lit = false;
        if (litFrac > 0.0) {   // (nothing lit by day: skipped)
          if (homes) {
            float blkY = cid.y - mod(cid.y, 6.0);
            blkLit = clamp(litFrac * mix(0.75, 1.25, hash22(vec2(blkY * 0.37, fSeed * 59.0)).x), 0.0, 1.0);
            // a flat's 2-3 bays light together, a room or two of it dark (not window-by-window confetti)
            lit = h2 < 0.85 && hash12(vec2(floor(cid.x / (2.0 + step(0.5, fract(fSeed * 31.0)))) * 5.3 + cid.y * 1.7, fSeed * 29.0 + wallId)) < blkLit * 1.18;
          } else {
            vec2 side = normalize(N.xz + 1e-4);
            tenant = tenantRun(cid.y, fSeed);
            offShare = tenantLit(cell.y, fw.y, fSeed, side, litFrac);
            // a lit floor's offices go dark two or three bays at a time (a meeting room, a corner office: ~13% of its
            // glass; window by window they were confetti); a dark floor keeps a stray desk lit, only after dusk (lit
            // against a sunlit tower they read as specks of noise)
            float room = hash12(vec2(floor((cid.x + floor(fSeed * 7.0)) / (2.0 + step(0.5, fract(fSeed * 19.0)))) * 2.3 + cid.y * 1.7, fSeed * 37.0 + wallId));
            lit = tenantFloor(cid.y, fSeed, side, litFrac) > 0.5 ? room > 0.13 : h2 < 0.04 * uNight;
          }
        }
        // where the bays go sub-pixel, each bay's own draw (its glass tint and gloss, its room, blinds, shutters, grille)
        // is speckle: the draws fade to the bays' mean as the window grid fades to its coverage. hc, h2c: the bay's choices
        float hc = h, h2c = h2;
        h = mix(h, 0.5, far); h2 = mix(h2, 0.5, far);

        // ---- non-window wall details per style
        if (fStyle < 0.5) {
          // curtain wall: frame + spandrel tinted metal; ribbon glazing has solid spandrel panels; some towers have fins
          albedo = mix(albedo * 0.55, vec3(0.32), 0.35);
          fMetal = 0.6; fRough = 0.35;
          if (glassType > 0.72) {
            float fin = aaPulse(cell.x, 0.13);
            albedo = mix(albedo, mix(vec3(0.62, 0.64, 0.66), wallCol * 1.3, 0.3), fin);
            fMetal = mix(fMetal, 0.85, fin); fRough = mix(fRough, 0.28, fin);
            win *= 1.0 - fin;
          }
        } else if (hdb) {
          vec3 acc = hdbAccent(fAccent);
          // two-tone repaint scheme: a pastel of the block's accent colour over one or two of every few bays, full height
          float per = 3.0 + floor(fract(fSeed * 11.0) * 3.0);
          // (fading to the scheme's share of bays where the bays go sub-pixel, like every other bay layer)
          float toneN = 1.0 + step(0.5, fract(fSeed * 29.0));
          float tone = mix(step(mod(cid.x + floor(fract(fSeed * 19.0) * per), per), toneN - 0.5), toneN / per, farA.x) * step(1.0, cell.y);
          vec3 pastel = mix(albedo, acc * 1.15 + 0.08, 0.4);
          if (ground) {
            // void deck back wall: tiled dado, and between the passages lift doors, banks of letterboxes, notice boards
            albedo = mix(albedo * 0.9, vec3(0.8, 0.8, 0.76), aaBand(vWall.y, -1.0, 1.15) * 0.8);
            float hk = hash12(vec2(cid.x * 3.1, fSeed)), lx = cf.x * cw, ly = vWall.y - fBase;
            float lift = aaBand(cf.x, 0.38, 0.62) * (1.0 - aaStep(0.72, cf.y)) * step(0.6, hk);
            albedo = mix(albedo, vec3(0.55, 0.57, 0.6) * (0.9 + 0.1 * aaPulse(cell.x / 0.12 + 0.5, 0.5)), lift);
            fMetal = mix(fMetal, 0.7, lift); fRough = mix(fRough, 0.3, lift);
            if (hk > 0.44 && hk < 0.6 && far < 0.9) {
              // letterboxes: a steel bank of small doors, each with its slot and a unit number tag
              vec2 lb = vec2((lx - cw * 0.18) / (cw * 0.64), (ly - 0.35) / 1.4);
              float bank = aaBand(lb.x, 0.0, 1.0) * aaBand(lb.y, 0.0, 1.0);
              vec2 dq = fract(lb * vec2(7.0, 9.0));
              float door = aaBand(dq.x, 0.06, 0.94) * aaBand(dq.y, 0.08, 0.92), slot = aaBand(dq.x, 0.25, 0.75) * aaBand(dq.y, 0.66, 0.74);
              vec3 lc = mix(vec3(0.3, 0.32, 0.34), vec3(0.62, 0.66, 0.7) * (0.9 + 0.1 * hash12(floor(lb * vec2(7.0, 9.0)) + fSeed)), door);
              lc = mix(lc, vec3(0.05), slot); lc = mix(lc, vec3(0.85, 0.2, 0.15), aaBand(dq.x, 0.1, 0.3) * aaBand(dq.y, 0.2, 0.32));
              albedo = mix(albedo, lc, bank * (1.0 - far)); fMetal = mix(fMetal, 0.55, bank); fRough = mix(fRough, 0.35, bank);
            } else if (hk > 0.32 && hk <= 0.44 && far < 0.9) {
              // notice board: a glazed case of town council notices and community posters
              vec2 nb = vec2((lx - cw * 0.22) / (cw * 0.56), (ly - 1.0) / 0.9);
              float board = aaBand(nb.x, 0.0, 1.0) * aaBand(nb.y, 0.0, 1.0), frame = board * (1.0 - aaBand(nb.x, 0.03, 0.97) * aaBand(nb.y, 0.05, 0.95));
              vec2 pc = floor(nb * vec2(5.0, 3.0)), pf = fract(nb * vec2(5.0, 3.0));
              float hp = hash12(pc + fSeed * 7.0), paper = aaBand(pf.x, 0.1, 0.9) * aaBand(pf.y, 0.08, 0.86) * step(0.25, hp);
              vec3 pcol = hp < 0.5 ? vec3(0.92, 0.9, 0.84) : hp < 0.7 ? vec3(0.95, 0.75, 0.3) : hp < 0.85 ? vec3(0.4, 0.65, 0.85) : vec3(0.85, 0.35, 0.3);
              pcol *= 1.0 - 0.3 * aaPulse(pf.y * 9.0, 0.3) * step(hp, 0.5);   // (lines of print)
              vec3 nbc = mix(vec3(0.2, 0.35, 0.28), pcol, paper);
              albedo = mix(albedo, mix(nbc, vec3(0.6, 0.62, 0.64), frame), board * (1.0 - far)); fRough = mix(fRough, 0.25, board);
            }
            // the deck's tube lights on its back wall
            if (hdbVoid) fEmis += albedo * vec3(0.85, 0.95, 1.0) * (0.05 + uNight * 0.3);
          } else if (hdbCorr) {
            // common corridor: parapet wall with an accent coping, dark corridor behind, doors and gates
            float par = 1.0 - aaStep(0.42, cf.y);
            float corr = (1.0 - par) * (1.0 - aaStep(0.97, cf.y));
            albedo = mix(albedo, pastel, tone * par);
            albedo = mix(albedo, acc, aaBand(cf.y, 0.37, 0.42) * 0.9);
            vec3 back = wallCol * 0.42;
            float door = aaBand(cf.x, 0.1, 0.36) * aaBand(cf.y, 0.42, 0.9);
            float gate = aaPulse(vWall.x * 9.0 + 0.5, 0.5) * door;
            back = mix(back, vec3(0.28, 0.17, 0.1), door);
            back = mix(back, vec3(0.12), gate * 0.6);
            vec3 cc = back * (0.6 + 0.4 * smoothstep(0.97, 0.6, cf.y));
            // the corridor's tube lights burn all night on every storey: up close a tube over each flat's door and its
            // light on the doors and the ceiling; far off, one fluorescent strip a storey (the corridor's share of the
            // pixel, box-filtered on the continuous storey coordinate: never moire, never gone). Only the tubes are
            // brighter than a lit room: the walls they light fall off from the ceiling (lit evenly at 1.2x their colour,
            // the corridors were neon bands). A block's tubes are cool fluorescent or warm LED, and each storey's a
            // little brighter or dimmer (a dead tube, an older one) up close, their mean where storeys are a few pixels
            vec3 tubeCol = fract(fSeed * 37.0) < 0.3 ? vec3(1.0, 0.88, 0.7) : vec3(0.85, 0.95, 1.0);
            float storeyK = mix(mix(0.6, 1.1, hash12(vec2(cid.y * 1.9 + wallId, fSeed * 23.0))), 0.85, far);
            vec2 lq = vec2((cf.x - 0.62) * cw, (cf.y - 0.93) * fh);
            float tube = (1.0 - smoothstep(0.25, 0.32, abs(lq.x))) * (1.0 - smoothstep(0.03, 0.05, abs(lq.y)));
            vec3 corrE = tube * (0.2 + uNight * 3.0) + back * (0.15 + 0.6 * smoothstep(0.5, 0.95, cf.y)) * uNight;
            if (far < 1.0 && corr > 0.0) {
              // up close the corridor is a recess 1.8 m deep: the view ray, over the parapet's 0.2 m coping, finds the
              // back wall (each flat's door, half of them behind a grilled gate, its shoe rack, its kitchen window), the
              // ceiling with a tube over each door, the floor, or the potted plants along the parapet
              float yl = cf.y * fh, yP = 0.42 * fh, yC = 0.97 * fh, t = 1.8;
              float yB = yl + vPar.y * t;
              if (yB > yC) t = (yC - yl) / vPar.y; else if (yB < 0.0) t = -yl / vPar.y;
              vec2 hp = vec2(vWall.x + vPar.x * t, yl + vPar.y * t), bq = vec2(fract(hp.x / cw), hp.y / fh);
              // (ao: in the corridor's shade, the deeper the darker: the sky it sees is a slot over the parapet)
              float bay = floor(hp.x / cw), hb = hash12(vec2(bay * 3.7 + wallId, fSeed * 41.0)), ao = 0.6 - 0.25 * t / 1.8;
              vec3 tc; vec3 te = vec3(0.0); float lt;   // (lt: the tubes' light on what the ray finds)
              if (t < 1.79 && yB > yC) {   // ceiling
                tc = vec3(0.62, 0.62, 0.6) * ao;
                float tl = (1.0 - smoothstep(0.25, 0.32, abs(bq.x - 0.62) * cw)) * (1.0 - smoothstep(0.04, 0.07, abs(t - 1.4)));
                tc = mix(tc, vec3(0.9), tl); te = vec3(tl * (0.2 + uNight * 3.0)); lt = 0.55;
              } else if (t < 1.79) { tc = vec3(0.4, 0.4, 0.38) * ao; lt = 0.4; }   // floor
              else {
                // back wall: painted pale; the door (timber, or a steel grilled gate before it), the rack, the window
                tc = mix(wallCol, vec3(0.86, 0.85, 0.8), 0.5) * ao;
                float dr = aaBand(bq.x, 0.1, 0.36) * (1.0 - aaStep(0.74, bq.y));
                vec3 dc = hb < 0.4 ? vec3(0.3, 0.18, 0.1) : hb < 0.7 ? vec3(0.55, 0.42, 0.3) : vec3(0.42, 0.18, 0.14);
                dc *= 1.0 - 0.25 * aaBand(bq.x, 0.225, 0.235);
                if (hb > 0.45) dc = mix(dc, vec3(0.1), aaPulse(hp.x * 9.0 + 0.5, 0.3) * 0.8);   // (the gate's bars)
                tc = mix(tc, dc * ao, dr);
                float wn = aaBand(bq.x, 0.52, 0.9) * aaBand(bq.y, 0.38, 0.72);
                tc = mix(tc, mix(vec3(0.03, 0.035, 0.04), vec3(0.35), aaPulse(hp.x * 7.0 + 0.5, 0.25) * 0.7), wn);
                te = (lit ? (hc > 0.5 ? vec3(0.8, 0.9, 1.0) : vec3(1.0, 0.72, 0.45)) : vec3(0.0)) * wn * uNight * 0.5;
                tc = mix(tc, vec3(0.2, 0.2, 0.22), aaBand(bq.x, 0.38, 0.5) * (1.0 - aaStep(0.18, bq.y)) * step(0.3, hb));
                lt = 0.15 + 0.55 * bq.y * bq.y;
              }
              te += tc * uNight * lt;
              // potted plants against the parapet, their leaves over its coping; the coping's top seen from above
              vec2 pp = vec2(vWall.x + vPar.x * 0.35, yl + vPar.y * 0.35);
              float ph = hash12(vec2(floor(pp.x / 0.9) * 1.7 + wallId, fSeed * 19.0));
              float leaf = step(0.55, ph) * (1.0 - aaStep(yP + 0.25 + 0.3 * ph * vnoise(pp * 6.0), pp.y));
              tc = mix(tc, vec3(0.08, 0.2, 0.05) * (0.7 + 0.6 * vnoise(pp * 9.0)), leaf); te *= 1.0 - leaf;
              float cope = 1.0 - aaStep(yP, yl + vPar.y * 0.2);
              tc = mix(tc, mix(acc, vec3(0.9), 0.4), cope); te *= 1.0 - cope;
              cc = mix(tc, cc, far); corrE = mix(te, corrE, far);
              fSpecOcc = mix(fSpecOcc, 0.25, corr * (1.0 - far)); fAmbOcc = mix(fAmbOcc, 0.6, corr * (1.0 - far));
            }
            albedo = mix(albedo, cc, corr);
            float strip = aaPulse(cell.y - 0.42, 0.55) * step(1.0, cell.y) * step(cell.y, nFloors);
            fEmis += tubeCol * storeyK * mix(corrE * corr, vec3(0.14 * uNight * strip), far);
            win *= far;   // (the kitchen windows: on the corridor's back wall up close)
          } else {
            // AC ledges / planter bands at every floor, stair core with breeze blocks
            albedo = mix(albedo, pastel, tone);
            float ledge = 1.0 - aaStep(0.09, cf.y);
            albedo = mix(albedo, albedo * 1.08, ledge);
            albedo *= 1.0 - 0.28 * aaBand(cf.y, 0.09, 0.16) * (1.0 - far);
            // (the core and shelter columns fade to their share of the pixel where the bays go sub-pixel: box-filtered on
            // the continuous bay coordinate, as the window grid is)
            float coreK = floor(nCols * (0.3 + 0.4 * fract(fSeed * 7.0))), coreOn = step(22.0, wallLen) * step(0.5, cell.y);
            float core = step(abs(cid.x - coreK), 0.5) * coreOn;
            float bw = max(fw.x, 1e-3), cx = cell.x - coreK;
            float coreM = mix(core, clamp((min(cx + 0.5 * bw, 1.0) - max(cx - 0.5 * bw, 0.0)) / bw, 0.0, 1.0) * coreOn, farA.x);
            // tall blocks: every third bay is the flats' windowless household-shelter column, in the block's pastel. 40
            // storeys of identical windows edge to edge read as Hong Kong's estates, not Toa Payoh's
            if (fTop > 45.0 && core < 0.5 && cell.y > 1.0) {
              float shel = mix(step(mod(cid.x + floor(fract(fSeed * 31.0) * 3.0), 3.0), 0.5), 1.0 / 3.0, farA.x);
              vec3 sAlb = mix(albedo, pastel, 0.75) * (1.0 - 0.12 * aaBand(cf.x, 0.0, 0.04) - 0.12 * aaBand(cf.x, 0.96, 1.0));   // (its reveals)
              albedo = mix(albedo, sAlb, shel);
              win *= 1.0 - shel;
            }
            if (coreM > 0.001) {
              // stair core: accent panel with a column of breeze-block vents
              vec2 bq = fract(vec2(cf.x * cw, cf.y * fh) / 0.3);
              float hole = aaBand(bq.x, 0.25, 0.75) * aaBand(bq.y, 0.25, 0.75) * aaBand(cf.x, 0.3, 0.7) * aaBand(cf.y, 0.25, 0.85) * (1.0 - far);
              albedo = mix(albedo, mix(mix(albedo, acc, 0.55), albedo * 0.25, hole * 0.8), coreM);
              win *= 1.0 - coreM;
            }
            if (cell.y > nFloors - 1.0) albedo = mix(albedo, acc, 0.85);
            // outdoor aircon condensers on the ledge under most windows (0.85 x 0.6 m, fan grille, drip stain)
            // (gone by the time a bay is ~3 px: at a pixel or two a unit is one random light or dark speck per bay, and
            // its share of the bay is a few percent)
            float acH = hash12(vec2(cid.x * 7.3 + wallId, cid.y * 3.1 + fSeed * 17.0)), acW = 1.0 - smoothstep(0.0, 0.45, far);
            if (acH < 0.6 && core < 0.5 && acW > 0.0 && cell.y < nFloors - 1.0) {
              vec2 am = vec2((cf.x - 0.3 - 0.25 * fract(acH * 7.0)) * cw, (cf.y - 0.1) * fh);
              if (am.x > 0.0 && am.x < 0.85 && am.y > 0.0 && am.y < 0.6) {
                float rr = length(am - vec2(0.32, 0.3));
                float fan = 1.0 - smoothstep(0.19, 0.22, rr);
                float grille = 0.55 + 0.45 * step(0.5, fract(rr * 28.0));
                vec3 unitC = vec3(0.8, 0.8, 0.77) * (0.92 + 0.1 * acH);
                unitC = mix(unitC, vec3(0.22) * grille, fan * 0.85);
                unitC *= 1.0 - 0.35 * aaBand(am.x, 0.66, 0.7);       // side vents
                albedo = mix(albedo, unitC, acW);
                fRough = mix(fRough, 0.5, acW);
              } else if (am.x > 0.05 && am.x < 0.8 && am.y < 0.0 && am.y > -0.9) {
                albedo *= 1.0 - 0.18 * (1.0 + am.y / 0.9) * acW;   // grime streak under the unit
              }
            }
          }
        } else if (shop) {
          // pilasters at the party walls, moulded cornice at every floor, ventilation grilles over the windows
          // (the pilasters stand proud of the wall from the first floor up to the eaves cornice: no floor's cornice, vent
          // or shadow line is drawn across them, and a party wall's pilaster is the terrace's plaster, not either unit's tint)
          float ex = terr ? min(unitU, unitW - unitU) : min(vWall.x, wallLen - vWall.x);
          // the pilaster's face, 0.12 m proud, slides across the wall seen at an angle; off its footing its side shows,
          // turned to the camera (and to the sun or away from it)
          float uF = vWall.x - vPar.x * 0.12, uU = uF - floor(uF / unitW) * unitW;
          float exF = terr ? min(uU, unitW - uU) : min(uF, wallLen - uF);
          float pilY = step(0.5, cell.y) * step(cell.y, nFloors - 0.18);
          float pilF = (1.0 - aaStep(0.38, exF)) * pilY, pilS = max((1.0 - aaStep(0.38, ex)) * pilY - pilF, 0.0);
          float pil = max(pilF, pilS);
          float pil2 = mod(cid.x, 2.0) < 0.5 && !shopFront && !terr ? (1.0 - aaStep(0.09, cf.x)) * pilY : 0.0;
          float solid = 1.0 - max(pil, pil2);
          vec3 trim = mix(vec3(0.9, 0.88, 0.82), wallCol * 1.15, 0.25);
          albedo = mix(albedo, vec3(0.9, 0.88, 0.82) * (1.0 - 0.12 * pilS), max(pil, pil2 * 0.75));
          fNTilt += (viewMatrix * vec4(-sign(vPar.x) * Tw - N, 0.0)).xyz * pilS;
          win *= solid;   // (the pilaster is solid: no shutter of the next bay through it)
          albedo *= 1.0 - 0.25 * aaBand(ex, 0.38, 0.46) * pilY * (1.0 - pil);   // its shadow on the wall
          // capitals: the pilaster steps out under each floor's cornice
          float capM = (1.0 - aaStep(0.52, exF)) * step(0.5, cell.y) * (1.0 - far);
          albedo = mix(albedo, trim * 1.05, aaBand(cf.y, 0.88, 0.95) * capM);
          albedo *= 1.0 - 0.3 * aaBand(cf.y, 0.86, 0.88) * capM;
          if (!ground) {
            float corn = (1.0 - aaStep(0.07, cf.y)) * solid;
            albedo = mix(albedo, trim, corn * 0.85);
            albedo *= 1.0 - 0.3 * aaBand(cf.y, 0.07, 0.11) * (1.0 - far) * solid;
            float vent = aaBand(cf.x, lo.x + 0.04, hi.x - 0.04) * aaBand(cf.y, hi.y + 0.03, hi.y + 0.1) * solid;
            if (orn && unitH > 0.3 && unitH <= 0.62) {
              // glazed fanlight over the shutters: dark glass in a painted frame, three glazing bars
              float bars = max(aaPulse((cf.x - lo.x) / (hi.x - lo.x) * 4.0, 0.12), 1.0 - aaBand(cf.y, hi.y + 0.045, hi.y + 0.085));
              albedo = mix(albedo, mix(vec3(0.04, 0.05, 0.055), trim, bars), vent * (1.0 - far));
              fRough = mix(fRough, 0.15, vent * (1.0 - bars) * (1.0 - far));
            } else albedo = mix(albedo, albedo * (0.55 + 0.45 * aaPulse(vWall.x * 12.0 + 0.5, 0.5)), vent * (1.0 - far));
          }
          float cornice = (cell.y > nFloors - 0.18) ? 1.0 : 0.0;
          albedo = mix(albedo, trim, cornice * 0.8);
          albedo *= 1.0 - 0.35 * aaBand(cell.y, nFloors - 0.2, nFloors - 0.17);
          // each unit's own crown under the eaves, as its owner had it done: a plain moulding, a dentil course, a frieze
          // of Peranakan tiles, or the cornice picked out in a deeper shade of the unit's colour
          if (terr && cornice > 0.5 && far < 0.9) {
            float ck = floor(hash12(vec2(unitId * 7.7 + 1.3, fSeed * 59.0)) * 4.0), ym = (cell.y - nFloors + 0.18) * fh;
            if (ck < 0.5) {
              float d = aaPulse(vWall.x / 0.22, 0.5) * aaBand(ym, 0.1, 0.26);
              albedo = mix(albedo, trim * 1.06, d);
              albedo *= 1.0 - 0.3 * aaBand(ym, 0.06, 0.1);
            } else if (ck < 1.5) {
              vec2 tq = vec2(vWall.x, ym - 0.18) / 0.16, tf = fract(tq);
              float inT = aaBand(ym, 0.18, 0.5);
              vec3 tc = mix(vec3(0.93, 0.91, 0.85), mix(vec3(0.15, 0.38, 0.58), vec3(0.72, 0.18, 0.25), step(0.5, hash12(floor(tq) + fSeed * 9.0))), 1.0 - smoothstep(0.26, 0.32, length(tf - 0.5)));
              tc = mix(tc, vec3(0.6), (1.0 - aaBand(tf.x, 0.05, 0.95) * aaBand(tf.y, 0.05, 0.95)) * 0.6);
              albedo = mix(albedo, tc, inT); fRough = mix(fRough, 0.35, inT);
            } else if (ck < 2.5) albedo = mix(albedo, wallCol * 0.72, aaBand(ym, 0.08, 0.55));
            albedo *= 1.0 - 0.25 * (1.0 - far) * aaBand(ym, 0.6, 0.64);   // (the moulding's drip line)
          }
          if (!ground) albedo *= 1.0 - 0.25 * aaBand(cf.y, hi.y, hi.y + 0.03) * solid;
        } else if (fStyle > 5.5 && fStyle < 6.5) {
          if (ground) albedo *= 0.88 + 0.12 * (1.0 - aaPulse(vWall.y * 1.6, 0.12));
          albedo *= 1.0 - 0.2 * aaBand(cf.y, 0.0, 0.04);
        } else if (fStyle > 6.5 && fStyle < 7.5) {
          albedo *= 1.0 - 0.15 * aaBand(cf.y, 0.0, 0.08);
        } else if (condo) {
          // exposed slab edges at every floor, a darker reveal under each slab
          albedo = mix(albedo, vec3(0.9, 0.89, 0.86), (1.0 - aaStep(0.07, cf.y)) * 0.8);
          albedo *= 1.0 - 0.22 * aaBand(cf.y, 0.07, 0.1) * (1.0 - far);
        } else {
          albedo *= 1.0 + 0.12 * aaBand(cf.y, lo.y - 0.05, lo.y);
        }

        // ---- window depth (a shophouse's upper floors): shutters and glass stand 0.2 m back in the wall. Seen at an angle
        // the panel slides across its opening (pSh: by how much) and the reveal shows, a jamb or (from the street) the
        // head, turned to the light like a face of its own
        vec2 pSh = vec2(0.0); float rev = 0.0; vec3 revN = N;
        if (shop && !ground && win > 0.001 && far < 1.0) {
          pSh = vPar * 0.2;
          vec2 fR = cf + pSh / vec2(cw, fh);
          vec2 inR = vec2(aaBand(fR.x, lo.x, hi.x), aaBand(fR.y, lo.y, hi.y));
          float aIn = arched && fR.y > archY ? 1.0 - smoothstep(archR - 0.05, archR + 0.05, length(vec2((fR.x - 0.5) * cw, (fR.y - archY) * fh))) : 1.0;
          rev = win * (1.0 - inR.x * inR.y * aIn);
          revN = normalize(N * 0.2 - sign(vPar.x) * Tw * (1.0 - inR.x) - sign(vPar.y) * vec3(0.0, 1.0 - inR.y * aIn, 0.0));
          win -= rev;
        }

        // ---- windows
        if (win > 0.001) {
          vec3 gAlb; float gMetal, gRough, transmit;
          if (fStyle < 0.5) {
            // real glazing, not chrome: clear low-E (dark, the floors behind visible), tinted reflective (the CBD's
            // blue-green, bronze and grey) and silver-coated towers; specular comes from Fresnel + the coating, not from
            // treating glass as metal. gSpec: how much of the sky each mirrors (at full reflectance the dark glass was
            // mostly mirrored sky, and the city's curtain walls read glossy blue by day, not their grey and green-grey)
            float gk = fract(fSeed * 13.7), gSpec = 0.8;
            if (gk < 0.22) { gAlb = vec3(0.018, 0.024, 0.028) * (0.9 + 0.2 * h); gMetal = 0.05; gRough = 0.035 + 0.04 * h; transmit = 1.0; gSpec = 0.75; }
            else if (gk < 0.7) { gAlb = mix(vec3(0.03), wallCol, 0.68) * (0.94 + 0.12 * h); gMetal = 0.12; gRough = 0.03 + 0.04 * h; transmit = 0.7; gSpec = 0.6; }
            else { gAlb = mix(vec3(0.04), wallCol * 1.1, 0.8) * (0.95 + 0.1 * h); gMetal = 0.58; gRough = 0.025 + 0.03 * h; transmit = 0.35; }
            // panels are never perfectly coplanar: a slight tilt per panel breaks reflections up (more = crumpled foil)
            vec3 Tw = vec3(-N.z, 0.0, N.x);
            vec2 tl = (vec2(hash12(cid + fSeed * 11.0), hash12(cid.yx + fSeed * 23.0)) - 0.5) * 0.012;
            fNTilt = (viewMatrix * vec4(Tw * tl.x + vec3(0.0, tl.y, 0.0), 0.0)).xyz * (1.0 - far);
            // far off, the panels' tilts and the mullions' shadow lines are sub-pixel and a curtain wall is one smooth sheet
            // of glass: it mirrors the sky a little more, so it still reads as glass, not as a grey slab. Nor do its
            // panels' tilts break up what it mirrors any more: patches of brighter and duller reflection (~25 m by 7
            // floors, big enough to outlast the far fade) stand in for them, and its upper floors mirror more sky than
            // its lower ones, which face the towers opposite
            float batch = smoothstep(0.25, 0.75, vnoise(vec2(vWall.x / 25.0 + wallId * 3.7, cell.y / 7.0 + fSeed * 11.0)));
            gAlb *= 0.8 + 0.4 * batch;
            fSpecOcc = mix(1.0, gSpec * (1.0 + 0.6 * far) * (0.7 + 0.6 * batch) * mix(0.75, 1.2, clamp(cell.y / nFloors, 0.0, 1.0)), win);
          } else if (fStyle > 9.5) {
            gAlb = vec3(0.05, 0.07, 0.08); gMetal = 0.3; gRough = 0.08; transmit = 0.8;
          } else {
            gAlb = vec3(0.02, 0.025, 0.03); gMetal = 0.08; gRough = 0.05 + 0.05 * h; transmit = 1.0;
          }
          if (lobby || frUnit) {
            // clear low-iron glazing in slim mullions every 1.6 m
            gAlb = vec3(0.015, 0.02, 0.022); gMetal = 0.1; gRough = 0.03; transmit = 1.0;
            win *= 1.0 - aaPulse(vWall.x / 1.6 + 0.03, 0.06);
          }
          // ---- interior (lit room, interior mapping when close)
          // (an office floor is one open plan under one ceiling grid: its windows differ far less than a home's rooms)
          float hv = resi ? h : 0.4 + 0.2 * h;
          vec3 roomBase = mix(vec3(0.55, 0.5, 0.42), vec3(0.75, 0.75, 0.78), hv);
          if (resi) roomBase = mix(vec3(0.62, 0.5, 0.38), vec3(0.7, 0.66, 0.6), h);
          vec3 lampCol = vec3(1.0);
          float lampI = 0.0;
          if (litFrac > 0.0) {   // (no room lamps by day)
            // colour temperature: one per office building, cool 4000-5000K LED, warm 3000K in hotels and the odd older
            // tower (a warm tenant's floors in a cool tower read as beige stripes), each tenant's floors a shade brighter
            // or dimmer; HDB homes half cool fluorescent. Where windows (homes) blur together, the building's mix
            float warmF = hash12(vec2(tenant * 3.1, fSeed * 13.0 + 5.0));
            vec3 offCol = fUse == 8.0 || fract(fSeed * 3.3) < 0.08 ? vec3(1.0, 0.8, 0.56) : vec3(0.8, 0.89, 1.0);
            lampCol = resi ? (hdb && hc > 0.5 ? vec3(0.8, 0.9, 1.0) : mix(vec3(1.0, 0.62, 0.32), vec3(1.0, 0.8, 0.55), h))
                           : offCol * mix(0.9, 1.08, warmF);
            vec3 lampAvg = resi ? mix(vec3(1.0, 0.71, 0.44), vec3(0.8, 0.9, 1.0), hdb ? 0.5 : 0.0) : offCol;
            // the share lit, level by level. Homes: the window up close; the block's once a flat's storey is under ~1.5 px;
            // the building's where blocks are. Offices: the window; its floor's tenancy where bays go sub-pixel (each
            // tenant's shade until its floors do)
            float homeLod = smoothstep(0.25, 0.75, max(fw.y, fw.x / 2.5));
            float share = homes ? mix(blkLit, litFrac, smoothstep(3.0, 5.0, fw.y)) : offShare;
            // (an office's dark rooms and stray lit desks merge into its floors' mean from ~7 px a bay: a few pixels
            // wide they were specks of noise over the far towers)
            float deskLod = smoothstep(0.15, 0.4, max(fw.x, fw.y));
            float litAmt = homes ? mix(lit ? 1.0 : 0.0, share, homeLod) : mix(tenantGlow(fw.y) * uNight, 1.0, mix(lit ? 1.0 : 0.0, mix(0.04 * uNight, 0.87, share), deskLod));
            lampCol = mix(lampCol, lampAvg, homes ? homeLod : smoothstep(0.6, 2.0, fw.y));
            lampI = litAmt * (resi ? 1.2 : 0.72) * mix(0.75 + 0.5 * hv, 0.55, farLit);
          }
          float dayI = 0.07 * (1.0 - uNight);
          // open shops are lit day and night
          // lobbies are lit day and night: cool white for offices/hospitals, warm for hotels and condos
          if (lobby) { lampI = 0.42 + 0.18 * h; lampCol = fUse > 7.5 || fUse == 6.0 ? vec3(1.0, 0.8, 0.58) : vec3(0.92, 0.95, 1.0); roomBase = mix(vec3(0.74, 0.71, 0.66), vec3(0.5, 0.47, 0.44), h2); }
          // trading shops are lit day and night: fluorescent provision shops/kopitiams, warm goldsmiths and bakeries
          // shophouse ground floors that aren't shops (homes, offices, hotels) and civic halls keep a lit front room day
          // and night: unlit, their arched glazing in the shade read as a row of black holes. Both turn down after dark,
          // when the exposure opens up 2-4x: at daytime strength the arches blew out to flat white. (Shops are half as
          // bright again by day: seen from the sunlit street, a trading shop read as a black shutter)
          if (ground && ((shop && !shopUse) || (fStyle > 5.5 && fStyle < 6.5))) { lampI = (0.58 + 0.2 * h) * mix(1.0, 0.5, uNight); lampCol = vec3(1.0, 0.82, 0.6); }
          // an MRT station's glazed entrance hall: the escalators' hall lit cool white day and night
          if (fStyle > 9.5 && fStyle < 10.5) { lampI = (0.55 + 0.2 * h) * mix(1.4, 0.5, uNight); lampCol = vec3(0.9, 0.96, 1.0); roomBase = vec3(0.68, 0.7, 0.72); }
          if (shopG) { lampI = shopOpen ? (0.62 + 0.25 * h) * mix(1.5, 0.42, uNight) : 0.0; lampCol = shopFam == 10.0 ? vec3(1.0, 0.62, 0.34) : shopFam == 4.0 || shopFam == 5.0 || shopFam == 8.0 ? vec3(1.0, 0.8, 0.58) : mix(vec3(0.86, 0.95, 1.0), vec3(1.0, 0.9, 0.76), step(0.7, h2)); roomBase = mix(vec3(0.55, 0.38, 0.22), vec3(0.42, 0.45, 0.4), h2); }
          vec3 interior;
          if (camDist < uDetailDist && far < 0.5 && !(ground && hdb && !deckShop)) {
            vec3 T = vec3(-N.z, 0.0, N.x);
            vec3 V = normalize(vWPos - cameraPosition);
            vec3 d = vec3(dot(V, T), V.y, -dot(V, N));
            d.z = max(d.z, 0.03);
            float roomW = cw, roomH = fh, roomD = cw * (0.9 + hc * 0.9);
            vec3 p = vec3(cf.x * roomW, cf.y * roomH, 0.0);
            // a lobby is one deep open hall behind the mullions, not a row of cells; a frontage unit one shop behind its front
            if (lobby) { roomW = 14.0; roomD = 16.0; p.x = mod(vWall.x + fSeed * 7.0, roomW); }
            if (frUnit) { roomW = 5.0; roomH = frTop - 0.1; roomD = 5.5; p = vec3(2.5 - frX, fy0 - 0.1, 0.0); }
            if (deckShop || wallShop) { roomW = shopBw - 0.6; roomH = unitTop - 0.12; roomD = 5.0; p = vec3(roomW * 0.5 - unitX, fy0 - 0.12, 0.0); }
            float tx = d.x > 0.0 ? (roomW - p.x) / max(d.x, 1e-4) : -p.x / min(d.x, -1e-4);
            float ty = d.y > 0.0 ? (roomH - p.y) / max(d.y, 1e-4) : -p.y / min(d.y, -1e-4);
            float tz = roomD / d.z;
            float t = min(min(tx, ty), tz);
            vec3 hp = p + d * t;
            vec3 c; float lm = 1.0;
            if (t == tz) {
              c = roomBase * 0.9;
              c *= mix(0.45, 1.0, smoothstep(0.22, 0.32, hp.y / roomH));
              vec2 bw = vec2(hp.x / roomW, hp.y / roomH);
              // analytic texel footprint (no derivatives inside this branch): ~1 mrad per pixel at the back wall
              float pxw = (camDist + t) * 0.0011, texPx = (camDist + t) * pxAng * ${INTERIOR.CELL}.0 / roomW;
              vec2 bgx = vec2(pxw / roomW, 0.0), bgy = vec2(0.0, pxw / roomH);
              // (room x runs right-to-left seen from outside, like the signboards: mirror the artwork back)
              if (shopG) c = interiorSoft(shopFam, vec2(1.0 - bw.x, bw.y), bgx, bgy, texPx) * 0.85; // the shop's own goods, counter, menus
              else if (lobby) {
                // hospital halls alternate registration counters and the pharmacy; offices show their reception
                float hall = hash12(vec2(floor((vWall.x + fSeed * 7.0) / roomW), fSeed * 19.0));
                float li = fUse > 1.5 && fUse < 2.5 ? (hall < 0.6 ? 3.0 : 7.0) : 2.0, ly = min(bw.y * 1.25, 1.0);
                c = interiorSoft(li, vec2(1.0 - bw.x, ly), bgx, bgy * 1.25, texPx) * 0.9;
              }
              else if (hc > 0.6 && abs(bw.x - 0.5) < 0.18 && abs(bw.y - 0.55) < 0.1) c = resi ? vec3(0.2, 0.3, 0.5) : vec3(0.1);
            } else if (t == ty) {
              // floors: timber in homes, grey cement tiles in shops (dark timber read as a black hole seen from above)
              if (d.y < 0.0) { c = shopG ? vec3(0.5, 0.48, 0.44) : resi ? vec3(0.32, 0.2, 0.12) : vec3(0.25, 0.25, 0.27); lm = shopG ? 1.0 : 0.8; }
              else { c = vec3(0.85); lm = 1.6;
                float panel = aaBox(vec2(hp.x / 1.2, hp.z / 1.2), vec2(0.2), vec2(0.8));
                if (!resi) lm += 1.5 * panel; else if (shopRecess) lm += 0.6 * panel; }
            } else {
              c = roomBase * 0.75;
              if (shopG) { // the back wall's shelving continues down the party walls
                float k = clamp(hp.z / roomD, 0.0, 1.0) * 0.18, pxs = (camDist + t) * 0.0011;
                c = interiorSoft(shopFam, vec2(d.x < 0.0 ? 0.98 - k : 0.02 + k, hp.y / roomH), vec2(pxs / roomD, 0.0), vec2(0.0, pxs / roomH),
                                 (camDist + t) * pxAng * 0.18 * ${INTERIOR.CELL}.0 / roomD) * 0.62;
              }
            }
            c *= mix(1.0, 0.55, clamp(hp.z / roomD, 0.0, 1.0));
            interior = c * (lampCol * lampI * lm * 0.45 + dayI);
          } else {
            // ceiling lighting: rooms read brighter towards the top of the glazing
            float grad = resi ? 1.0 : mix(mix(0.45, 1.3, smoothstep(lo.y, hi.y, cf.y)), 0.875, farA.y);
            interior = roomBase * 0.7 * (lampCol * lampI * 0.55 * grad + dayI);
          }
          // blinds / curtains
          float wy = (cf.y - lo.y) / max(hi.y - lo.y, 0.01);
          float blind = 1.0 - hv * (resi ? 0.9 : 0.35);  // offices: roller blinds only part-way down
          float blindM = mix(step(blind, wy), resi ? 0.45 : 0.175, farA.y);   // (floors sub-pixel: the mean drop)
          if (blindM > 0.0 && !shopG && !lobby) {
            vec3 bc = resi ? mix(vec3(0.7, 0.55, 0.4), vec3(0.85, 0.82, 0.75), h2) : vec3(0.42, 0.42, 0.4);
            bc *= 0.85 + 0.15 * aaPulse(fy0 * 12.0 + 0.5, 0.5);
            interior = mix(interior, bc * (lampCol * lampI * 0.35 + dayI * 1.5), blindM);
          }
          // TV flicker
          if (resi && lit && hc > 0.93 && !shopG) interior += vec3(0.15, 0.25, 0.6) * (0.6 + 0.4 * sin(uTime * 13.0 + hc * 40.0)) * 0.8 * (1.0 - far);
          float wx = (cf.x + pSh.x / cw - lo.x) / max(hi.x - lo.x, 0.01);
          if (shop && !ground && (hc < 0.75 || far > 0.0)) {
            // louvred timber shutters: closed, or folded back to the jambs; over them an arched window's glazed fanlight,
            // its bars fanning out from a hub at the springing
            vec3 sc = shutterCol(fract(fSeed * 7.0 + (terr ? unitH * 3.7 : fAccent * 0.13)));
            sc *= 0.62 + 0.38 * (1.0 - aaPulse((fy0 + pSh.y) * 9.0, 0.42));
            sc *= 1.0 - 0.3 * aaBand(wx, 0.48, 0.52);
            float shut = mix(hc < 0.45 ? 1.0 : hc < 0.75 ? 1.0 - aaBand(wx, 0.22, 0.78) : 0.0, 0.58, far);   // (far: the mean)
            float fan = 0.0, bars = 0.0;
            if (arched) {
              vec2 fq = vec2((cf.x - 0.5) * cw + pSh.x, (cf.y - archY) * fh + pSh.y);
              fan = aaStep(0.0, fq.y) * (1.0 - far);
              bars = max(max(aaPulse(atan(fq.y, fq.x) * 1.91 + 0.07, 0.14), 1.0 - aaStep(0.06, fq.y)), 1.0 - aaStep(0.14, length(fq)));
              shut *= 1.0 - fan;
            }
            albedo = mix(albedo, sc, win * shut); fRough = mix(fRough, 0.6, win * shut);
            fEmis += sc * lampCol * (lit ? 0.1 : 0.0) * win * shut;
            if (shut < 1.0) {
              albedo = mix(albedo, gAlb, win * (1.0 - shut));
              fEmis += interior * win * (1.0 - shut) * (1.0 - fan * bars);
            }
            albedo = mix(albedo, vec3(0.9, 0.88, 0.82), win * fan * bars); fRough = mix(fRough, 0.15, win * fan * (1.0 - bars));
          } else if (shopG && !shopOpen) {
            // roller shutter pulled down: weathered galvanised slats (half-metallic and fairly rough, or the shade of
            // the five-foot-way mirrors the dark street into them and the arches read as empty holes)
            vec3 rs = vec3(0.42, 0.43, 0.44) * (0.75 + 0.25 * aaPulse(fy0 * 14.0 + 0.5, 0.5));
            albedo = mix(albedo, rs, win); fMetal = mix(fMetal, 0.25, win); fRough = mix(fRough, 0.58, win);
          } else if (ground && hdb && !deckShop) {
            // a passage through the void deck: the deck runs on under the block (terrazzo, a row of tubes overhead,
            // pale walls), with daylight (or the lamp-lit night) at the far side
            vec3 T = vec3(-N.z, 0.0, N.x), Vd = normalize(vWPos - cameraPosition);
            vec3 d = vec3(dot(Vd, T), Vd.y, -dot(Vd, N)); d.z = max(d.z, 0.05);
            float rw = (hi.x - lo.x) * cw, rh = hi.y * fh, rd = 9.0;
            vec3 pp = vec3((cf.x - lo.x) * cw, cf.y * fh, 0.0);
            float tx = d.x > 0.0 ? (rw - pp.x) / max(d.x, 1e-4) : -pp.x / min(d.x, -1e-4);
            float ty = d.y > 0.0 ? (rh - pp.y) / max(d.y, 1e-4) : -pp.y / min(d.y, -1e-4);
            float tz = rd / d.z, tt = min(min(tx, ty), tz);
            vec3 hp = pp + d * tt, c;
            if (tt == tz) c = mix(vec3(0.36, 0.48, 0.3), vec3(0.72, 0.8, 0.88), smoothstep(0.25, 0.75, hp.y / rh)) * mix(1.6, 0.25, uNight);
            else if (tt == ty && d.y > 0.0) c = vec3(0.62) + vec3(2.0, 2.3, 2.5) * (1.0 - smoothstep(0.04, 0.09, abs(hp.x - rw * 0.5) / rw)) * (1.0 - smoothstep(0.3, 0.45, abs(fract(hp.z / 3.2) - 0.5) * 3.2));
            else if (tt == ty) c = vec3(0.5, 0.49, 0.46) * (0.9 + 0.1 * step(0.5, fract((hp.x + hp.z) / 0.8)));
            else c = vec3(0.66, 0.65, 0.6) * mix(1.0, 0.8, step(hp.y, 1.1));
            c *= mix(1.0, 0.65, hp.z / rd) * (0.35 + uNight * 0.25);
            c = mix(c, vec3(0.3) * (0.35 + uNight * 0.25), far);
            albedo = mix(albedo, vec3(0.03), win);
            fEmis += c * win;
          } else if (fStyle > 6.5 && fStyle < 7.5) {
            albedo = mix(albedo, vec3(0.05), win);
            fEmis += vec3(0.85, 0.95, 1.0) * uNight * 1.2 * aaBand(cf.y, 0.86, 0.9) * win;
          } else {
            float F = pow(1.0 - clamp(abs(dot(N, normalize(cameraPosition - vWPos))), 0.0, 1.0), 5.0);
            // open shopfronts (kopitiams, provision and hardware shops) have no glass: nothing to reflect
            bool openFront = shopG && shopOpen && !glassFront;
            if (openFront) { F = 0.0; gAlb = vec3(0.0); gMetal = 0.0; gRough = 1.0; transmit = 1.0; }
            // window reveal: the frame casts a soft shadow along the head and jambs (fake depth)
            float wTop = (hi.y - cf.y) * fh, wSide = min(cf.x - lo.x, hi.x - cf.x) * cw;
            float reveal = fStyle < 0.5 ? 0.0 : ((1.0 - smoothstep(0.0, 0.4, wTop)) * 0.6 + (1.0 - smoothstep(0.0, 0.16, wSide)) * 0.35) * (1.0 - far);
            // HDB: grey aluminium frames with a mullion, some with security grilles
            if (hdb && !ground) {
              float frame = (1.0 - aaBand(wx, 0.04, 0.96)) + aaBand(wx, 0.48, 0.52) + (1.0 - aaBand(wy, 0.05, 0.95));
              float grille = mix(step(0.7, h2c) * aaPulse(vWall.x * 6.0 + 0.5, 0.5), 0.15, far) * 0.8;
              albedo = mix(albedo, vec3(0.6, 0.62, 0.63), clamp(frame, 0.0, 1.0) * win * (1.0 - far));
              reveal = max(reveal, grille);
            }
            albedo = mix(albedo, gAlb * (1.0 - reveal), win);
            fMetal = mix(fMetal, gMetal, win);
            fRough = mix(fRough, gRough, win);
            fEmis += interior * transmit * (1.0 - F) * win * (1.0 - reveal * 0.7);
            if (shopG && shopOpen) fEmis += lampCol * uNight * 0.05 * win;
          }
        }
        // (the reveal: the wall's plaster as a face of its own, in the recess's shade)
        if (rev > 0.0) {
          albedo *= 1.0 - 0.12 * rev; fRough = mix(fRough, 0.9, rev); fMetal = mix(fMetal, 0.0, rev);
          fNTilt += (viewMatrix * vec4(revN - N, 0.0)).xyz * rev;
          fAmbOcc = mix(fAmbOcc, 0.7, rev);
        }
        // ---- balconies: shade under the slab above, tinted glass balustrade with a slim top rail in front of the glazing
        if (balc && cell.y < nFloors - 0.02) {
          float bw = 1.0 - far;
          albedo *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.45, (1.0 - cf.y) * fh)) * win * bw;
          float rail = aaBand(cf.y, 0.07, 0.38) * aaBand(cf.x, 0.02, 0.98);
          float topRail = aaBand(cf.y, 0.36, 0.385) * aaBand(cf.x, 0.02, 0.98);
          albedo = mix(albedo, mix(albedo, vec3(0.3, 0.42, 0.44), 0.55), rail * bw);
          albedo = mix(albedo, vec3(0.72, 0.73, 0.72), topRail * bw);
          fMetal = mix(fMetal, 0.35, rail * bw); fRough = mix(fRough, 0.12, rail * bw);
          fEmis *= 1.0 - 0.45 * rail;
        }
        // ---- lobby entrance: a pair of sliding doors in the middle bay (frames, centre meeting stile, transom)
        if (lobby && fy0 < 2.75 && far < 0.9) {
          float dx = abs((wallLen - vWall.x) - wallLen * 0.5);
          float fr = max(aaBand(dx, 1.6, 1.74), 1.0 - aaStep(0.035, dx)) * step(dx, 1.74);
          fr = max(fr, aaBand(fy0, 2.5, 2.62) * step(dx, 1.74));
          fr = max(fr, aaBand(fy0, 0.95, 1.0) * aaBand(dx, 0.12, 0.42) * 0.8);   // push bars
          albedo = mix(albedo, vec3(0.16, 0.17, 0.18), fr); fMetal = mix(fMetal, 0.6, fr); fRough = mix(fRough, 0.35, fr);
          fEmis *= 1.0 - fr;
        }
        // ---- hospital fascia over the lobby glazing: backlit name letters and the red block plaque beside them
        if (healthLobby && ground && cf.y > 0.7) {
          float u = wallLen - vWall.x;                                           // left to right seen from outside
          float sh = clamp(fh * 0.2, 0.75, 1.5), sw = sh * 4.0, x0 = (wallLen - sw) * 0.5 - sh;
          float yb = fh * 0.76, pxs = camDist * 0.0011;
          vec2 sp = vec2((u - x0) / sw, (fy0 - yb) / sh);
          if (sp.x > 0.0 && sp.x < 1.0 && sp.y > 0.0 && sp.y < 1.0) {
            float m = dot(textureGrad(uInterior, SIGNS_UV + vec2(sp.x * CELL_U, (1.0 + sp.y) * CELL_V * 0.5), vec2(pxs / sw * CELL_U, 0.0), vec2(0.0, pxs / sh * CELL_V * 0.5)).rgb, vec3(0.333));
            m = smoothstep(0.25, 0.75, m);
            albedo = mix(albedo, vec3(0.93), m); fMetal = mix(fMetal, 0.0, m); fRough = mix(fRough, 0.4, m);
            fEmis += vec3(0.95, 1.0, 1.0) * m * (0.03 + uNight * 2.4);
          }
          float blk = floor(vF2.z + 0.5);
          if (blk > 0.5 && blk < 8.5) {
            float ph = sh * 0.9, pw = ph * 2.0, px0 = x0 + sw + 0.6;
            vec2 pp = vec2((u - px0) / pw, (fy0 - yb - (sh - ph) * 0.5) / ph);
            if (pp.x > 0.0 && pp.x < 1.0 && pp.y > 0.0 && pp.y < 1.0) {
              float k = blk - 1.0;
              vec2 puv = SIGNS_UV + vec2((mod(k, 4.0) + clamp(pp.x, 0.03, 0.97)) * CELL_U * 0.25, (1.0 - floor(k / 4.0) + clamp(pp.y, 0.04, 0.96)) * CELL_V * 0.25);
              vec3 pc = textureMag(uInterior, puv, vec2(pxs / pw * CELL_U * 0.25, 0.0), vec2(0.0, pxs / ph * CELL_V * 0.25)).rgb;
              albedo = pc; fMetal = 0.0; fRough = 0.45;
              fEmis += pc * (0.02 + uNight * 0.9);
            }
          }
        }
        // ---- shop signboards: each unit's own board over the five-foot-way, and the same shop's name over its door
        // (on a recessed shopfront, or a street wall with no five-foot-way); an empty unit has neither
        float lightbox = shopWall ? hash12(vec2(shopK * 1.7 + 3.0, fSeed * 91.0 + wallId)) : 1.0;
        if (shopFront && cid.y > 0.5 && cid.y < 1.5 && cf.y < 0.37) {
          vec2 bc = vec2(shopUk, fy0 / fh - 1.0);
          vec2 bp = vec2((fract(bc.x) - 0.07) / 0.86, (bc.y - 0.06) / 0.27);
          if (!unitVacant && bp.x > 0.0 && bp.x < 1.0 && bp.y > 0.0 && bp.y < 1.0) {
            vec2 gx = dFdx(bc) / vec2(0.86, 0.27), gy = dFdy(bc) / vec2(0.86, 0.27);
            vec3 sg = signBoard(float(shopSg), bp, gx, gy).rgb;
            albedo = sg * (1.0 - 0.25 * aaBand(bp.y, 0.0, 0.08));
            fRough = 0.5; fMetal = 0.0;
            fEmis += sg * (lightbox < 0.45 ? 0.04 + uNight * 0.9 : uNight * 0.12);
          }
          // shadow line under the board onto the fascia
          albedo *= 1.0 - 0.3 * aaBand(bc.y, 0.0, 0.05);
        }
        // (a front wall that comes down to the street — Clarke Quay's godowns — has its board right above the door)
        float y0b = shopRecess ? 0.79 : 0.82;
        if (ground && shopWall && !lobby && !unitVacant && !(fFlag > 0.5 && fFlag < 1.5) && cf.y > y0b - 0.02 && cf.y < 0.99
            && (fStyle > 1.5 || hash12(vec2(shopK * 1.3, fSeed * 17.0)) < 0.45)) {
          // a 4:1 board over the unit's shopfront: centred, but nudged inwards on a recessed wall's end units (where an
          // outline at an angle to the street starts the shopfront a metre or two into the unit above)
          float bh = (0.985 - y0b) * fh, bwid = min(shopBw * 0.86, bh * 4.0), nUnits = wallLen / shopBw;
          float bx = shopRecess && nUnits > 1.5 ? (shopK < 0.5 ? 0.62 : shopK > nUnits - 1.5 ? 0.38 : 0.5) : 0.5;
          vec2 g = vec2(shopUk * shopBw / bwid, cell.y / (0.985 - y0b));
          vec2 bp = vec2((fract(shopUk) - bx) * shopBw / bwid + 0.5, (cf.y - y0b) / (0.985 - y0b));
          float panel = aaBand(bp.x, 0.0, 1.0) * aaBand(bp.y, 0.0, 1.0);
          if (panel > 0.0) {
            vec3 sg = signBoard(float(shopSg), clamp(bp, 0.0, 1.0), dFdx(g), dFdy(g)).rgb;
            albedo = mix(albedo, sg, panel);
            fEmis += sg * panel * (0.05 + uNight * (lightbox < 0.4 ? 1.0 : 0.25));
            fRough = mix(fRough, 0.45, panel); fMetal = mix(fMetal, 0.0, panel);
          }
        }
        // a frontage unit's board over its shopfront, and the ad panel (a backlit poster in a steel frame) beside it
        if (frUnit && fy0 > frTop) {
          float bh = min(fh - frTop - 0.12, 1.0), bwid = min(5.0, bh * 4.0);
          vec2 g = vec2(frX / bwid, fy0 / bh), bp = vec2(frX / bwid + 0.5, (fy0 - frTop - 0.06) / bh);
          float panel = aaBand(bp.x, 0.0, 1.0) * aaBand(bp.y, 0.0, 1.0);
          if (panel > 0.0) {
            vec3 sg = signBoard(float(shopSg), clamp(bp, 0.0, 1.0), dFdx(g), dFdy(g)).rgb;
            albedo = mix(albedo, sg, panel); fRough = mix(fRough, 0.45, panel); fMetal = mix(fMetal, 0.0, panel);
            fEmis += sg * panel * (0.05 + uNight * 0.9);
          }
        }
        // a void-deck shop's board on the fascia over its shopfront (the fascia in the block's colour either side)
        if (deckShop && fy0 > unitTop) {
          float bh = min(fh - unitTop - 0.1, 0.62), bwid = bh * 4.0;
          vec2 g = vec2(unitX / bwid, fy0 / bh), bp = vec2(unitX / bwid + 0.5, (fy0 - unitTop - 0.04) / bh);
          albedo = mix(albedo, hdbAccent(fAccent) * 0.85 + 0.04, aaBand(fy0, unitTop, fh - 0.02));
          float panel = aaBand(bp.x, 0.0, 1.0) * aaBand(bp.y, 0.0, 1.0);
          if (panel > 0.0) {
            vec2 gx = dFdx(g) * PIXEL_FOOT, gy = dFdy(g) * PIXEL_FOOT, cb = clamp(bp, 0.0, 1.0);
            float k = float(-1 - deckSg);
            vec3 sg = deckSg >= 0 ? signBoard(float(deckSg), cb, dFdx(g), dFdy(g)).rgb
                                  : interiorCell(${INTERIOR.BOARDS}.0, vec2(cb.x, (3.0 - k + cb.y) * 0.25), gx, gy * 0.25);
            albedo = mix(albedo, sg, panel); fRough = mix(fRough, 0.45, panel); fMetal = mix(fMetal, 0.0, panel);
            fEmis += sg * panel * (0.05 + uNight * 0.9);
          }
        }
        if (front && frW > 9.6) {
          vec2 q = vec2((frX - frW * 0.5 + 1.95) / 1.3, (fy0 - 0.4) / 2.0), dqx = dFdx(q), dqy = dFdy(q);
          float fr = aaBand(q.x, -0.05, 1.05) * aaBand(q.y, -0.03, 1.03);
          if (fr > 0.0) {
            float poster = aaBand(q.x, 0.0, 1.0) * aaBand(q.y, 0.0, 1.0);
            vec3 ad = adPoster(q, hash12(vec2(floor(frU) * 7.3 + wallId, fSeed * 29.0)), dqx, dqy);
            albedo = mix(albedo, mix(vec3(0.16, 0.17, 0.18), ad * 0.7, poster), fr);
            fMetal = mix(fMetal, mix(0.6, 0.0, poster), fr); fRough = mix(fRough, mix(0.4, 0.15, poster), fr);
            fEmis = mix(fEmis, ad * poster * (0.32 + uNight * 0.9), fr);
          }
        }
        // feature lighting at night: most tall towers wash their crown with floodlights from its foot (a skyline is read
        // by its lit crowns more than by its floors), in warm or cool white or now and then a brand colour (brightest
        // low down and fading up it, the frame lit more than the glass: a lit crown, not a flat white cap); a few
        // others run coloured LED bands along the slabs
        float fk = fract(fSeed * 5.3), crownY = (fTop - vWall.y) / (fh * 2.5);
        if (fStyle < 1.5 && fTop > 120.0 && crownY < 1.0 && fk > (fTop > 180.0 ? 0.15 : 0.3) && fk < 0.87) {   // (most of the tallest)
          float k = fract(fSeed * 9.1);
          vec3 wash = k < 0.5 ? vec3(1.0, 0.78, 0.52) : k < 0.85 ? vec3(0.55, 0.75, 1.0) : k < 0.93 ? vec3(0.3, 0.9, 0.82) : vec3(1.0, 0.42, 0.68);
          fEmis += wash * smoothstep(1.0, 0.85, crownY) * (0.1 + 0.9 * crownY * crownY) * (1.0 - 0.6 * win) * uNight * 0.24;
        }
        if (fStyle < 1.5 && fTop > 110.0 && fk > 0.88 && cell.y > nFloors * 0.7) {
          float k = floor(fract(fSeed * 17.0) * 5.0);
          vec3 led = k < 1.0 ? vec3(0.1, 0.75, 1.0) : k < 2.0 ? vec3(1.0, 0.18, 0.65) : k < 3.0 ? vec3(1.0, 0.7, 0.25) : k < 4.0 ? vec3(0.25, 1.0, 0.5) : vec3(0.55, 0.3, 1.0);
          if (fract(fSeed * 29.0) > 0.6) led = 0.5 + 0.5 * cos(6.2832 * (uTime * 0.04 + cell.y * 0.015 + vec3(0.0, 0.33, 0.67)));
          float band = aaBand(cf.y, 0.0, 0.045) * step(0.5, mod(cid.y + floor(fSeed * 4.0), 2.0));
          fEmis += led * band * uNight * 1.0;
        }
      }
      // aviation obstruction lights. A 0.8 x 1.2 m lamp is soon smaller than a pixel: from there its radiance scales
      // with the share of the pixel it really covers, so a phone's 4x larger pixels don't bloom it into a red blob
      vec2 avPx = fwidth(vWall.xy);
      if (fTop > 110.0 && vWall.y > fTop - 1.2 && vWall.x < 0.8 && !special) fEmis += vec3(1.0, 0.05, 0.02) * uNight * 12.0 * step(0.5, fract(uTime * 0.5 + fSeed)) * clamp(0.96 / max(avPx.x * avPx.y, 1e-4), 0.12, 1.0);
      fRough = mix(fRough, fRough * 0.5, uWet);
      diffuseColor.rgb = albedo;
      roughnessFactor = fRough;
      metalnessFactor = fMetal;
    `,
    fragAfterNormal: `normal = normalize(normal + fNTilt);`,
    // at night the walls above the street see only the dim violet sky glow: the street-level ambient lit whole facades
    // evenly, a dimmed daytime rather than a night street
    fragAfterIbl: `radiance *= fSpecOcc; iblIrradiance *= fAmbOcc;
      { vec3 nUp = mix(vec3(1.0), vec3(0.32, 0.32, 0.45), uNight * smoothstep(3.0, 12.0, vWPos.y)); irradiance *= nUp; iblIrradiance *= nUp; }`,
    // the street lights the walls from below and the light dies away up them within a storey (~exp(-(y - 3) / 2.2);
    // slower, a two-storey shophouse was lit evenly to the eaves): the lamps' pools from the same baked lamp map as
    // the ground (sampled a little out in the street; the cut-off LED heads throw little sideways) — a lamp-lit
    // street's walls read as lit, a back lane's as dim, not both as black — and on shophouse fronts the shop light
    // (fSpill)
    fragAfterEmissive: `totalEmissiveRadiance += fEmis;
      if (uNight > 0.02 && vWPos.y < 14.0 && !horiz) {
        vec2 lu = (vWPos.xz + N.xz * 2.0 - uLampOrigin) / uLampSize;
        float le = texture2D(uLamp, lu).r * step(abs(lu.x - 0.5), 0.5) * step(abs(lu.y - 0.5), 0.5); le = le * le * 4.0; le = le / (1.0 + 0.45 * le);
        totalEmissiveRadiance += diffuseColor.rgb * (vec3(1.0, 0.92, 0.8) * le * 0.24 + fSpill) * exp(-max(vWPos.y - 3.0, 0.0) * 0.45) * uNight * uStreetGlow;
      }`,
  });
}

// ------------------------------------------------------------------ roofs
export function createRoofMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0 });
  return patch(mat, {
    key: 'roof-v3',
    uniforms: COMMON_U(),
    vertexHead: COMMON_VHEAD + `attribute vec4 aRoof; varying vec4 vRoof;`,
    vertexBody: COMMON_VBODY + `vRoof = aRoof;`,
    fragHead: COMMON_HEAD + `varying vec4 vRoof;`,
    fragAfterMetal: /* glsl */`
      vec3 albedo = diffuseColor.rgb;
      float n = fbm3(vWPos.xz * 0.25);
      float rgh = 0.9, mtl = 0.0;
      vec3 rEmis = vec3(0.0);
      float rs = floor(vRoof.x + 0.5);
      if (rs > 19.5) {
        // rooftop features laid as decal quads by the city builder; uv in vRoof.zw (0..1 across the quad)
        vec2 uv = vRoof.zw, q = uv - 0.5;
        if (rs < 20.5) {
          // helipad: dark deck, white touchdown ring, yellow H, perimeter lights
          float r = length(q);
          albedo = vec3(0.09, 0.095, 0.1) * (0.85 + 0.3 * n);
          albedo = mix(albedo, vec3(0.85), aaBand(r, 0.33, 0.37));
          float H = (aaBand(q.x, -0.17, -0.11) + aaBand(q.x, 0.11, 0.17)) * aaBand(q.y, -0.2, 0.2) + aaBand(q.x, -0.11, 0.11) * aaBand(q.y, -0.03, 0.03);
          albedo = mix(albedo, vec3(0.95, 0.75, 0.1), clamp(H, 0.0, 1.0));
          float edge = max(abs(q.x), abs(q.y));
          albedo = mix(albedo, vec3(0.9, 0.9, 0.85), aaBand(edge, 0.46, 0.48) * step(0.5, fract((q.x + q.y) * 12.0)));
          float lamp = (1.0 - smoothstep(0.008, 0.016, abs(edge - 0.49))) * step(0.85, fract(atan(q.y, q.x) * 3.82));
          rEmis += vec3(0.3, 1.0, 0.4) * lamp * (0.2 + uNight * 6.0);
          rgh = 0.75;
        } else if (rs < 21.5) {
          // rooftop pool: tiled edge, turquoise water with moving caustics, underwater lights at night
          float edge = max(abs(q.x) * 2.0, abs(q.y) * 2.0);
          float c1 = vnoise(vWPos.xz * 1.3 + uTime * 0.35), c2 = vnoise(vWPos.zx * 1.7 - uTime * 0.28);
          float caus = pow(1.0 - abs(c1 - c2), 6.0);
          vec3 water = mix(vec3(0.02, 0.32, 0.42), vec3(0.1, 0.6, 0.7), caus * 0.6);
          albedo = mix(water, vec3(0.86, 0.85, 0.8), smoothstep(0.9, 0.93, edge));
          rgh = mix(0.04, 0.6, smoothstep(0.9, 0.93, edge)); mtl = 0.0;
          rEmis += vec3(0.1, 0.55, 0.65) * (1.0 - smoothstep(0.9, 0.93, edge)) * uNight * (0.6 + caus * 0.8);
        } else if (rs < 22.5) {
          // roof garden: lawn, shrub clumps and paved paths
          float g = fbm3(vWPos.xz * 0.6);
          albedo = mix(vec3(0.07, 0.16, 0.04), vec3(0.16, 0.28, 0.07), g);
          float shrub = smoothstep(0.62, 0.7, vnoise(vWPos.xz * 0.45));
          albedo = mix(albedo, vec3(0.04, 0.1, 0.03), shrub);
          float path = aaBand(q.x, -0.04, 0.04) + aaBand(q.y, -0.04, 0.04);
          albedo = mix(albedo, vec3(0.6, 0.57, 0.5), clamp(path, 0.0, 1.0));
          rgh = 0.95;
        } else if (rs < 23.5) {
          // photovoltaic array: tilted rows of dark blue cells in silver frames, maintenance gaps
          vec2 cell = vec2(q.x * 14.0, q.y * 6.0);
          vec2 cf = fract(cell);
          float gap = aaBand(cf.y, 0.08, 0.92) * aaBand(cf.x, 0.02, 0.98);
          vec2 sub = fract(vec2(cell.x * 6.0, cell.y * 10.0));
          float grid = aaBand(sub.x, 0.05, 0.95) * aaBand(sub.y, 0.05, 0.95);
          vec3 pv = mix(vec3(0.55, 0.57, 0.6), vec3(0.02, 0.04, 0.1) * (0.8 + 0.4 * hash12(floor(cell))), grid);
          albedo = mix(albedo * 0.8, pv, gap);
          rgh = mix(rgh, 0.18, gap * grid); mtl = gap * 0.4;
        } else {
          // a cooling tower's fan deck: its casing (the vertex colour), the fan's dark well under a pale shroud ring, six
          // blades turning over it (their mean, a grey haze, once they're too fine to follow)
          float r = length(q) * 2.0;
          float blades = aaPulse(atan(q.y, q.x) * 0.955 + uTime * 1.5, 0.22);
          vec3 well = mix(vec3(0.02, 0.022, 0.025), vec3(0.14, 0.145, 0.15), max(blades, 1.0 - aaStep(0.16, r)));
          albedo *= 0.9 + 0.2 * n;
          albedo = mix(albedo, well, 1.0 - aaStep(0.78, r));
          albedo = mix(albedo, vec3(0.72, 0.74, 0.74), aaBand(r, 0.78, 0.88));
          rgh = 0.6;
        }
      } else if (vRoof.z > 1.5) {
        // a terrace's plastered firewall, streaked with grime
        albedo *= 0.88 + 0.2 * n - 0.15 * smoothstep(0.6, 0.85, vnoise(vec2(dot(vWPos.xz, vec2(0.7)) * 0.8, vWPos.y * 2.0)));
        rgh = 0.85;
      } else if (vRoof.z > 0.5) {
        // half-round clay tiles in rows running down the slope (u across it, ~22 cm a row) and overlapping courses
        // (sl down it, ~29 cm); each tile its own shade. Where rows or courses shrink below a pixel they fade to their
        // average, so a distant roof is an even clay colour instead of moire
        float hl = length(vWN.xz);
        vec2 hd = hl > 0.05 ? vec2(-vWN.z, vWN.x) / hl : vec2(1.0, 0.0);
        float u = dot(vWPos.xz, hd) * 4.6, sl = vWPos.y / max(hl, 0.25) * 3.4;
        float fu = 1.0 - smoothstep(0.3, 0.7, fwidth(u)), fs = 1.0 - smoothstep(0.3, 0.7, fwidth(sl));
        float barrel = 0.7 + 0.345 * sqrt(sin(fract(u) * 3.14159));
        float course = 0.8 + 0.2 * smoothstep(0.0, 0.22, fract(sl));
        albedo *= mix(1.0, barrel, fu) * mix(0.98, course, fs) * mix(1.0, 0.88 + 0.24 * hash12(floor(vec2(u, sl))), min(fu, fs));
        // moss / soot on old clay tiles
        albedo = mix(albedo, albedo * vec3(0.45, 0.5, 0.42), smoothstep(0.55, 0.85, vnoise(vWPos.xz * 0.3)) * 0.6);
        rgh = 0.7;
      } else {
        // flat concrete slab: screed tiles, ponding stains, darker drains and patching
        albedo *= 0.75 + 0.45 * n;
        albedo *= 1.0 - 0.25 * smoothstep(0.6, 0.8, vnoise(vWPos.xz * 0.08));
        vec2 tq = fract(vWPos.xz / 1.2);
        albedo *= 1.0 - 0.12 * (1.0 - aaBand(tq.x, 0.03, 0.97) * aaBand(tq.y, 0.03, 0.97));
        float pond = smoothstep(0.55, 0.75, fbm3(vWPos.xz * 0.05 + 3.0));
        albedo = mix(albedo, albedo * vec3(0.55, 0.57, 0.5), pond * 0.6);
      }
      albedo *= 1.0 - uWet * 0.3;
      diffuseColor.rgb = albedo;
      roughnessFactor = mix(rgh, 0.25, uWet);
      metalnessFactor = mtl;
    `,
    fragAfterEmissive: `totalEmissiveRadiance += rEmis;`,
  });
}

// ------------------------------------------------------------------ roads & footways
// Street lookup texture, filled by StreetDetail at load: R = near a traffic signal (crossing style),
// B = yellow-box junction. A 1x1 black placeholder keeps the program identical before/after it is set.
const _black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); _black.needsUpdate = true;
// lamp: street-light map baked by Props (ground illuminance from every street lamp, sqrt-encoded over 0..4);
// glow: overall strength of that light at night (runtime tunable)
// wear: city wear map baked by StreetDetail (R = grime: soil round tree bases; G = foot polish: shop fronts, crossing
// kerbs, bus stops). pave: small tiling microstructure for paving seen up close (R albedo, G height, B roughness).
export const STREET = { sig: { value: _black }, sigOrigin: { value: new THREE.Vector2(0, 0) }, sigSize: { value: new THREE.Vector2(1, 1) },
  lamp: { value: _black }, lampOrigin: { value: new THREE.Vector2(0, 0) }, lampSize: { value: new THREE.Vector2(1, 1) }, glow: { value: 1 },
  wear: { value: _black }, wearOrigin: { value: new THREE.Vector2(0, 0) }, wearSize: { value: new THREE.Vector2(1, 1) }, pave: { value: null } };
const STREET_U = () => ({ uSig: STREET.sig, uSigOrigin: STREET.sigOrigin, uSigSize: STREET.sigSize, uLamp: STREET.lamp, uLampOrigin: STREET.lampOrigin, uLampSize: STREET.lampSize, uStreetGlow: STREET.glow,
  uWear: STREET.wear, uWearOrigin: STREET.wearOrigin, uWearSize: STREET.wearSize, uPave: STREET.pave.value ? STREET.pave : (STREET.pave.value = paveDetail(), STREET.pave) });

// 256x256 tiling paving microstructure (cast concrete / granite): mottling, sand-blasted pits and grains, polish
function paveDetail() {
  const N = 256, px = new Uint8Array(N * N * 4);
  const h = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const vn = (x, y, p) => { // periodic value noise with period p cells
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const c = (a, b) => h(((a % p) + p) % p, ((b % p) + p) % p);
    return (c(xi, yi) * (1 - u) + c(xi + 1, yi) * u) * (1 - v) + (c(xi, yi + 1) * (1 - u) + c(xi + 1, yi + 1) * u) * v;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const m = vn(x / 32, y / 32, 8) * 0.5 + vn(x / 16, y / 16, 16) * 0.3 + vn(x / 4, y / 4, 64) * 0.2; // periods divide 256: seamless
    const grain = h(x + 0.37, y + 0.71), pit = grain > 0.965 ? 0 : 1, agg = grain < 0.06 ? 1 : 0;
    const i = (y * N + x) * 4;
    px[i] = Math.round(Math.min(1, Math.max(0, 0.5 + (m - 0.5) * 0.9 - (1 - pit) * 0.25 + agg * 0.18)) * 255);
    px[i + 1] = Math.round(Math.min(1, Math.max(0, 0.5 + (vn(x / 8, y / 8, 32) - 0.5) * 0.6 - (1 - pit) * 0.45 + agg * 0.2)) * 255);
    px[i + 2] = Math.round(Math.min(1, Math.max(0, 0.5 + (vn(x / 64, y / 64, 4) - 0.5) * 0.8 + agg * 0.25)) * 255);
    px[i + 3] = 255;
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// shared street-surface GLSL: procedural bump, joints, paver bonds
const STREET_GLSL = /* glsl */`
uniform sampler2D uSig; uniform vec2 uSigOrigin; uniform vec2 uSigSize; uniform float uStreetGlow;
uniform sampler2D uLamp; uniform vec2 uLampOrigin; uniform vec2 uLampSize;
uniform sampler2D uWear; uniform vec2 uWearOrigin; uniform vec2 uWearSize; uniform sampler2D uPave;
// street-lamp light on the ground at night: lux-like illuminance from the baked lamp map (1 = under a lamp head), a
// touch stronger far away where the pools blur into the lit street grid seen from the air
vec3 lampLight(vec2 wp, float camD) {
  vec2 lu = (wp - uLampOrigin) / uLampSize; // (none past the map's edge: clamped, its edge ran out in streaks)
  float e = texture2D(uLamp, lu).r * step(abs(lu.x - 0.5), 0.5) * step(abs(lu.y - 0.5), 0.5); e = e * e * 4.0;
  e = e / (1.0 + 0.45 * e); // overlapping pools (junctions, both kerbs) saturate instead of washing the asphalt out
  return vec3(1.0, 0.92, 0.8) * (e * 0.75 + 0.015) * mix(1.0, 1.6, smoothstep(250.0, 900.0, camD)) * uNight * uStreetGlow;
}
// perturb the view-space shading normal by a procedural height field h (metres) — Mikkelsen's surface-gradient bump
vec3 bumpNormal(vec3 n, float h, vec3 viewPos) {
  vec3 dpdx = dFdx(-viewPos), dpdy = dFdy(-viewPos);
  vec3 r1 = cross(dpdy, n), r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
// 1 while a pattern of 'freq' cells per metre spans several pixels, fading to 0 before it would alias. Measured mostly
// in displayed pixels (PIXEL_FOOT: the upscaler resolves finer than it renders), keeping a margin for the jitter in motion
float cellFade(vec2 p, float freq) { float px = max(fwidth(p.x), fwidth(p.y)) * freq * mix(1.0, PIXEL_FOOT, 0.7); return 1.0 - smoothstep(0.22, 0.55, px); }
// gradient (Perlin) noise, ~0.15..0.85 around 0.5: its iso-contours are round, so thresholding it gives pebble-like
// shapes, where thresholded value noise shows the square lattice
float gnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  float va = dot(hash22(i) * 2.0 - 1.0, f), vb = dot(hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0, f - vec2(1.0, 0.0));
  float vc = dot(hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0, f - vec2(0.0, 1.0)), vd = dot(hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0, f - vec2(1.0));
  return 0.5 + 0.7 * mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y);
}
// fine isotropic grain (paver grit, grass blades, granite crystals), 0..1 around 0.5: two gradient-noise octaves on
// rotated lattices with a contrast curve — no square texel steps up close, no grid lines in the bump derived from it.
// Fade it with cellFade(p, f * 1.8) (the finer octave runs at 1.73 f).
float speckle(vec2 p, float f) {
  float a = gnoise(mat2(0.8, -0.6, 0.6, 0.8) * p * f), b = gnoise(mat2(0.28, 0.96, -0.96, 0.28) * p * (f * 1.73) + 11.3);
  return smoothstep(0.25, 0.75, a * 0.62 + b * 0.38);
}
// asphalt aggregate at ~f stones per metre: sparse pale chippings and dark voids in the binder (0.5 = binder)
float stones(vec2 p, float f) {
  float a = gnoise(mat2(0.8, -0.6, 0.6, 0.8) * p * f), b = gnoise(mat2(0.28, 0.96, -0.96, 0.28) * p * (f * 1.37) + 11.3);
  return 0.5 + smoothstep(0.6, 0.7, a) * 0.5 - smoothstep(0.63, 0.73, b) * 0.3;
}
// 1 inside a joint of width j around a size-sized cell (f = local coords in [0,size))
float jointMask(vec2 f, vec2 size, float j) {
  vec2 d = min(f, size - f); float e = min(d.x, d.y);
  float aw = fwidth(e) * 0.8 + 1e-4;
  return 1.0 - smoothstep(j - aw, j + aw, e);
}
// paving bonds in a local frame p (metres): 0 red clay herringbone, 1 grey stretcher bond, 2 concrete slabs, 3 buff basketweave
void pavers(vec2 p, float style, out vec3 col, out float joint, out float pid) {
  vec2 lp = vec2(0.0), sz = vec2(2.0, 1.0), cid = vec2(0.0);
  if (style < 0.5) {
    vec2 q = p / 0.1;
    float fa = floor((q.x + q.y) * 0.5), fb = floor((q.x - q.y) * 0.25);
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      float a = fa + float(i), b = fb + float(j);
      vec2 r = q - vec2(a + 2.0 * b, a - 2.0 * b);
      if (r.x >= 0.0 && r.x < 2.0 && r.y >= 0.0 && r.y < 1.0) { lp = r; sz = vec2(2.0, 1.0); cid = vec2(a, b * 2.0); }
      vec2 rv = r - vec2(2.0, -1.0);
      if (rv.x >= 0.0 && rv.x < 1.0 && rv.y >= 0.0 && rv.y < 2.0) { lp = rv; sz = vec2(1.0, 2.0); cid = vec2(a, b * 2.0 + 1.0); }
    }
    joint = jointMask(lp, sz, 0.07);
    pid = hash12(cid);
    col = mix(vec3(0.24, 0.075, 0.045), vec3(0.33, 0.13, 0.08), pid) * (0.85 + 0.2 * hash12(cid + 7.3));
    float fd = cellFade(p, 10.0); col = mix(vec3(0.27, 0.098, 0.06), col, fd); joint = mix(0.2, joint, fd); pid = mix(0.5, pid, fd);
  } else if (style < 1.5) {
    vec2 q = p / vec2(0.2, 0.1); q.x += step(1.0, mod(floor(q.y), 2.0)) * 0.5;
    cid = floor(q); lp = fract(q) * vec2(2.0, 1.0);
    joint = jointMask(lp, vec2(2.0, 1.0), 0.07);
    pid = hash12(cid);
    col = mix(vec3(0.17, 0.165, 0.155), vec3(0.25, 0.24, 0.225), pid);
    float fd = cellFade(p, 10.0); col = mix(vec3(0.21, 0.2, 0.19), col, fd); joint = mix(0.2, joint, fd); pid = mix(0.5, pid, fd);
  } else if (style < 2.5) {
    vec2 q = p / 0.6; cid = floor(q); lp = fract(q) * 0.6;
    joint = jointMask(lp, vec2(0.6), 0.006);
    pid = hash12(cid);
    col = vec3(0.21, 0.205, 0.19) * (0.88 + 0.18 * pid);
    float fd = cellFade(p, 1.7); col = mix(vec3(0.2, 0.196, 0.182), col, fd); joint = mix(0.04, joint, fd);
  } else {
    vec2 q = p / 0.1; vec2 c = floor(q * 0.5); vec2 f = q - c * 2.0;
    bool hor = mod(c.x + c.y, 2.0) < 1.0;
    if (hor) { lp = vec2(f.x, fract(f.y)); sz = vec2(2.0, 1.0); cid = c * 2.0 + vec2(0.0, floor(f.y)); }
    else { lp = vec2(fract(f.x), f.y); sz = vec2(1.0, 2.0); cid = c * 2.0 + vec2(floor(f.x), 0.5); }
    joint = jointMask(lp, sz, 0.07);
    pid = hash12(cid);
    col = mix(vec3(0.27, 0.21, 0.14), vec3(0.34, 0.28, 0.19), pid);
    float fd = cellFade(p, 10.0); col = mix(vec3(0.3, 0.245, 0.165), col, fd); joint = mix(0.2, joint, fd); pid = mix(0.5, pid, fd);
  }
}
`;

export function createRoadMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  return patch(mat, {
    key: 'road-v10', receiver: true,
    uniforms: { ...COMMON_U(), ...STREET_U(), uRefl: REFL.tex, uReflMat: REFL.mat, uReflOn: REFL.on, uReflRoad: REFL.road, uPixelFoot: U.pixelFoot },
    vertexHead: COMMON_VHEAD + `attribute vec4 aRoad; attribute vec4 aLanes; attribute vec4 aJunc; varying vec4 vRoad; varying vec4 vLanes; varying vec4 vJunc; uniform mat4 uReflMat; uniform float uReflRoad; varying vec4 vRC;`,
    // street-plane capture (no water on screen): project the actual road point; water-level capture: the old trick
    vertexBody: COMMON_VBODY + `vRoad = aRoad; vLanes = aLanes; vJunc = aJunc; vRC = uReflMat * vec4(vWPos.x, mix(-1.4, vWPos.y, uReflRoad), vWPos.z, 1.0);`,
    fragHead: PIXEL_FOOT_HEAD + COMMON_HEAD + STREET_GLSL + `varying vec4 vRoad; varying vec4 vLanes; varying vec4 vJunc; uniform sampler2D uRefl; uniform float uReflOn; varying vec4 vRC;`,
    fragAfterEmissive: `
      normal = bumpNormal(normal, bh, vViewPosition);
      if (uNight > 0.02) {
        // pools of light under the real lamp positions (Props bakes the map). LTA's LED retrofit: cool white on
        // expressways/arterials, neutral-warm white elsewhere (no sodium orange)
        vec3 lampCol = vLanes.z < 2.5 && vRoad.w < 0.5 ? vec3(0.9, 0.97, 1.1) : vec3(1.0);
        totalEmissiveRadiance += diffuseColor.rgb * lampCol * lampLight(vWPos.xz, camD);
      }
      if (uReflOn > 0.5 && uWet > 0.05) {
        vec3 V = normalize(cameraPosition - vWPos);
        float F = 0.04 + 0.96 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
        float pud = puddle / uWet;
        vec2 ruv = vRC.xy / vRC.w + vec2(vnoise(vWPos.xz * 3.0) - 0.5, vnoise(vWPos.zx * 3.0) - 0.5) * 0.004 * (1.0 + uRain * 2.0);
        vec3 refl = texture2D(uRefl, ruv).rgb;
        // glossy wet asphalt stretches bright reflections (lamp heads, lit windows, tail lights) into short vertical
        // streaks: 3 jittered taps along v from a blurrier mip (puddles stay mirror-sharp)
        float sv = 0.035 * (0.7 + uRain * 0.6) * (1.0 - pud * 0.7), jit = hash12(gl_FragCoord.xy) - 0.5;
        vec3 smear = vec3(0.0);
        for (int i = 0; i < 3; i++) { float o = (float(i) - 1.0 + jit) / 3.0; smear += textureLod(uRefl, ruv + vec2(0.0, o * sv), 1.5).rgb * (1.0 - abs(o) * 1.1); }
        refl = mix(refl, smear * 0.42, 0.7 * (1.0 - pud));
        totalEmissiveRadiance += refl * F * uWet * mix(0.35, 0.95, pud) * (1.0 - metal * 0.5);
      }`,
    fragAfterMetal: /* glsl */`
      float s = vRoad.x, along = vRoad.y, w = vRoad.z, kind = vRoad.w;
      float hw = w * 0.5;
      vec2 wp = vWPos.xz;
      float camD = distance(cameraPosition, vWPos);
      float near = 1.0 - smoothstep(30.0, 120.0, camD);
      vec4 sigM = texture2D(uSig, (wp - uSigOrigin) / uSigSize);
      float n1 = fbm3(wp * 0.12), n2 = vnoise(mat2(0.8, -0.6, 0.6, 0.8) * wp * 2.7), n3 = vnoise(wp * 0.03);
      float bh = 0.0, rgh = 0.9, metal = 0.0, wm = 0.0, ym = 0.0, rm = 0.0, pudBias = 0.0;
      // ---- asphalt: fresh black vs sun-bleached grey stretches, aggregate grain, hairline cracks in old surface
      float age = smoothstep(0.32, 0.78, n3 + 0.12 * n1);
      vec3 albedo = mix(vec3(0.04, 0.04, 0.043), vec3(0.105, 0.1, 0.094), age * 0.85) * (0.84 + 0.24 * n1) * (0.95 + 0.1 * n2);
      float gf = cellFade(wp, 50.0), grain = gf > 0.0 ? stones(wp, 36.0) : 0.5;
      albedo *= 1.0 + (grain - 0.5) * 0.55 * gf;
      bh += (grain - 0.5) * 0.0012 * gf;
      if (kind < 0.5) {
        float lf = vLanes.x, lb = vLanes.y, cls = vLanes.z, ow = vLanes.w;
        float jOK = smoothstep(vJunc.z, vJunc.z + 0.4, vJunc.x) * smoothstep(vJunc.w, vJunc.w + 0.4, vJunc.y);
        float x = s + hw - 0.3;
        float laneF = x / 3.3, lanePos = fract(laneF), laneI = floor(laneF);
        float edge = hw - abs(s);
        float urban = step(cls, 6.5);
        // wheel tracks (polished, a touch darker) and the oily drip line down each lane centre
        float tracks = (aaBand(lanePos, 0.2, 0.36) + aaBand(lanePos, 0.64, 0.8)) * urban;
        // queues at the stop line: the drip line darkens and spreads, braking rubber darkens the wheel tracks
        float dStop = laneF < lf ? vJunc.y - vJunc.w : vJunc.x - vJunc.z;
        float queue = (1.0 - smoothstep(4.0, 45.0, dStop)) * step(0.0, dStop) * jOK * urban;
        float oil = aaBand(lanePos, 0.43 - queue * 0.08, 0.57 + queue * 0.08) * smoothstep(0.35 - queue * 0.3, 0.8, vnoise(vec2(along * 0.25, laneI * 3.1))) * urban;
        albedo *= 1.0 - (0.1 + 0.1 * queue) * tracks - (0.22 + 0.2 * queue) * oil;
        rgh -= 0.14 * tracks;
        // cambered carriageway: rain runs to the gutter and sits in the wheel ruts
        pudBias = (1.0 - smoothstep(0.25, 0.9 + 0.6 * n1, edge)) * 0.9 + tracks * 0.25;
        // kerbside grime in the gutter
        albedo *= 1.0 - 0.3 * (1.0 - smoothstep(0.05, 0.55, edge)) * (0.6 + 0.4 * n2);
        // distress, mostly in old surfaces: tar-sealed longitudinal joints beside the lane lines (dark, glossy,
        // intermittent), the odd sealed transverse crack, and hairline crazing in the gutter
        float far2 = 1.0 - smoothstep(70.0, 160.0, camD);
        float bd = abs(fract(laneF + 0.5) - 0.5) * 3.3;
        float jw = bd - 0.16 - (vnoise(vec2(along * 0.18, laneI)) - 0.5) * 0.1;
        float seal = aaLine(jw, 0.024) * step(0.58, vnoise(vec2(along * 0.035, laneI + 7.0))) * smoothstep(0.25, 0.6, age);
        float tcell = floor(along / 9.0), htc = hash12(vec2(tcell, w + laneI * 0.1));
        float ta = along - tcell * 9.0 - 4.5 - (vnoise(vec2(s * 0.9, tcell)) - 0.5) * 0.7;
        float trans = aaLine(ta, 0.017) * step(0.8, htc) * step(abs(s + (fract(htc * 7.3) - 0.5) * hw), hw * 0.45) * smoothstep(0.35, 0.7, age);
        float hc = abs(vnoise(wp * 1.6) - 0.5);
        float hair = (1.0 - smoothstep(0.0, fwidth(hc) * 1.3, hc)) * (1.0 - smoothstep(0.5, 1.4, edge)) * smoothstep(0.5, 0.8, vnoise(wp * 0.12 + 3.0)) * smoothstep(0.3, 0.7, age);
        // (bitumen a shade under the darkest asphalt and barely glossier: a black, glossy line took the sky's blue at a
        // glance down the road — a blue squiggle painted on the expressway)
        float sealed = max(seal, trans) * far2;
        albedo = mix(albedo, vec3(0.028, 0.028, 0.03), sealed * 0.85);
        rgh -= sealed * 0.08; bh += sealed * 0.0015;
        albedo *= 1.0 - 0.45 * hair * far2;
        // lane-wide reinstatement patches: fresh black asphalt, or an older patch a shade off the road round it (its
        // grain kept), cut a little out of true and edged with a glossy band of tar sealant
        float pc = floor(along / 27.0), la = along - pc * 27.0;
        float hp = hash12(vec2(pc, laneI + w * 3.17));
        if (hp > 0.8) {
          float a0 = 1.5 + fract(hp * 31.7) * 9.0, a1 = a0 + 2.5 + fract(hp * 17.3) * 13.0;
          float l0 = fract(hp * 5.1) * 0.25, l1 = 0.7 + fract(hp * 9.7) * 0.32;
          float pa = la + (vnoise(vec2(lanePos * 7.0, pc)) - 0.5) * 0.12, pl = lanePos + (vnoise(vec2(along * 0.9, laneI + 3.0)) - 0.5) * 0.03;
          float inP = aaBand(pa, a0, a1) * aaBand(pl, l0, l1);
          float seam = inP * (1.0 - aaBand(pa, a0 + 0.06, a1 - 0.06) * aaBand(pl, l0 + 0.018, l1 - 0.018));
          vec3 pcol = fract(hp * 3.3) > 0.45 ? vec3(0.03, 0.03, 0.033) * (0.9 + 0.2 * n2) : albedo * vec3(0.84, 0.85, 0.88);
          albedo = mix(albedo, pcol, inP * 0.92);
          albedo = mix(albedo, vec3(0.022), seam * 0.75); rgh -= seam * 0.1;
          bh += inP * 0.003;
        }
        // long utility-trench reinstatement
        float tc = floor(along / 140.0); float ht = hash12(vec2(tc, w * 1.37 + 11.0));
        if (ht > 0.72) {
          float off = -hw + 1.0 + fract(ht * 7.7) * max(0.0, w - 2.0);
          float a0 = fract(ht * 3.1) * 60.0, a1 = a0 + 25.0 + fract(ht * 9.9) * 55.0;
          float inT = aaBand(s, off - 0.45, off + 0.45) * aaBand(along - tc * 140.0, a0, a1);
          albedo = mix(albedo, vec3(0.03, 0.03, 0.033) * (0.9 + 0.2 * n2), inT * 0.9);
          bh += inT * 0.002;
        }
        // manhole / service covers: round cast iron, some square telecom lids
        float mc = floor(along / 41.0); float hm = hash12(vec2(mc + 3.0, laneI * 1.7 + w));
        if (hm > 0.5 && urban > 0.5) {
          float cA = 5.0 + fract(hm * 23.1) * 31.0, cS = 0.28 + fract(hm * 7.7) * 0.44;
          vec2 d = vec2((lanePos - cS) * 3.3, along - mc * 41.0 - cA);
          bool sq = fract(hm * 11.3) > 0.8;
          float r = sq ? max(abs(d.x), abs(d.y)) : length(d);
          float rad = sq ? 0.3 : 0.32;
          float disc = 1.0 - aaStep(rad, r);
          float ring = aaBand(r, rad - 0.035, rad + 0.03);
          float pat = sq ? aaBand(fract(d.x * 6.0), 0.1, 0.5) : step(0.5, fract((d.x + d.y) * 8.0)) * step(0.5, fract((d.x - d.y) * 8.0));
          vec3 iron = vec3(0.075, 0.07, 0.066) * (0.75 + 0.35 * pat * near) * (0.8 + 0.4 * n2);
          albedo = mix(albedo, iron, disc);
          albedo = mix(albedo, vec3(0.025), ring * 0.7);
          metal = max(metal, disc * 0.55); rgh = mix(rgh, 0.5, disc);
          bh += disc * pat * 0.003 * near - ring * 0.006;
        }
        // gully gratings along the kerb
        float gc = floor(along / 18.0), lg = along - gc * 18.0;
        float hg = hash12(vec2(gc, w + 5.0 + step(0.0, s)));
        float grate = aaBand(lg, 7.0, 7.9) * aaBand(edge, 0.12, 0.58) * step(0.25, hg) * jOK * urban;
        float slot = aaBand(fract((lg - 7.0) * 10.0), 0.3, 0.75);
        albedo = mix(albedo, mix(vec3(0.06, 0.058, 0.055), vec3(0.006), slot * near), grate);
        metal = max(metal, grate * 0.45); rgh = mix(rgh, 0.55, grate);
        bh -= grate * slot * 0.012 * near;
        // silt and tar run-off streak along the gutter into each grating
        float runoff = smoothstep(3.0, 7.0, lg) * (1.0 - smoothstep(7.9, 8.5, lg)) * (1.0 - smoothstep(0.05, 0.75, edge)) * step(0.25, hg) * jOK * urban;
        albedo *= 1.0 - 0.3 * runoff * (0.6 + 0.6 * n2);
        if (cls < 6.5) {
          float e = hw - 0.32;
          ym = aaBand(abs(s), e - 0.06, e + 0.06);
          if (cls < 3.5) ym = max(ym, aaBand(abs(s), e - 0.27, e - 0.15));
          ym *= jOK;
          float tot = lf + lb;
          float nearest = floor(laneF + 0.5);
          float dl = abs(laneF - nearest) * 3.3;
          float isSep = step(0.5, nearest) * step(nearest, tot - 0.5);
          bool isDiv = ow < 0.5 && abs(nearest - lf) < 0.1;
          float dash = 1.0 - aaStep(0.33, fract(along / 9.0));
          float line = 1.0 - aaStep(0.075, dl);
          if (isDiv) {
            if (cls < 4.5) line = (1.0 - aaStep(0.06, abs(dl - 0.14)));
            else line *= dash;
          } else line *= dash;
          wm = line * isSep * jOK;
          float fwd = 1.0 - aaStep(lf * 3.3, x);
          float stopA = aaBand(vJunc.y, vJunc.w + 0.2, vJunc.w + 0.65) * fwd * step(vJunc.w, 60.0);
          float stopB = aaBand(vJunc.x, vJunc.z + 0.2, vJunc.z + 0.65) * (1.0 - fwd) * step(vJunc.z, 60.0);
          wm = max(wm, max(stopA, stopB) * step(abs(s), hw - 0.4));
          // lane arrows 3-9 m before the stop line; the kerb lane of a multi-lane approach gets straight+left
          bool fw = fwd > 0.5;
          float dA = fw ? vJunc.y - vJunc.w : vJunc.x - vJunc.z;
          float nl = fw ? lf : lb;
          float li = fw ? laneI : (tot - 1.0 - laneI);
          if (dA > 3.0 && dA < 9.5 && nl >= 1.0 && cls < 5.5 && (fw ? vJunc.w : vJunc.z) < 60.0) {
            float u = (lanePos - 0.5) * 3.3 * (fw ? 1.0 : -1.0); // + = away from the kerb
            float v = dA - 3.2;                                   // 0 at the arrow tip
            float arrow = aaBand(u, -0.09, 0.09) * aaBand(v, 1.4, 5.6);
            arrow = max(arrow, aaStep(0.0, v) * (1.0 - aaStep(1.5, v)) * (1.0 - aaStep(v * 0.32, abs(u))));
            if (li < 0.5 && nl >= 2.0) {
              float hu = -u - 0.85;
              arrow = max(arrow, aaBand(v, 2.2, 2.52) * aaBand(u, -0.9, 0.09));
              arrow = max(arrow, aaStep(0.0, hu) * (1.0 - aaStep(0.5, hu)) * (1.0 - aaStep((0.5 - hu) * 0.9, abs(v - 2.36))));
            }
            wm = max(wm, arrow * step(lanePos, 0.97) * step(0.03, lanePos));
          }
          // bus lane (lookup G = bus lane, A/G > 0.5 = full-day): its boundary with the next lane is a continuous yellow (red for
          // full-day lanes) line instead of the white dashes, broken for the last 40 m so cars can weave in to turn left
          if (sigM.g > 0.3 && (fw ? lf : lb) >= 3.0) {
            float bF = fw ? 1.0 : tot - 1.0, dB = abs(laneF - bF) * 3.3;
            float solid = step(40.0, dA);
            float bl = (1.0 - aaStep(0.1, dB)) * mix(1.0 - aaStep(0.5, fract(along / 3.0)), 1.0, solid) * jOK;
            wm *= 1.0 - (1.0 - aaStep(0.3, dB));
            if (sigM.a > sigM.g * 0.5) rm = max(rm, bl); else ym = max(ym, bl);
          }
          // yellow box junction: criss-cross hatch inside the junction mouth of selected signalised junctions
          if (sigM.b > 0.5 && jOK < 0.99) {
            float inJ = 1.0 - jOK;
            float h1 = aaBand(fract((wp.x + wp.y) / 2.4), 0.0, 0.06), h2 = aaBand(fract((wp.x - wp.y) / 2.4), 0.0, 0.06);
            float border = aaBand(edge, 0.25, 0.4);
            ym = max(ym, max(max(h1, h2), border) * inJ * step(0.5, edge));
          }
        } else if (cls < 7.5) {
          // estate and service roads: a precast kerb along each edge (where the ground's verge meets the road), its
          // face's shadow on the asphalt, a yellow no-parking line inside it, and every so often, clear of the
          // junctions, a road hump painted in black and yellow stripes
          float kerb = (1.0 - aaStep(0.15, edge)) * jOK;
          albedo = mix(albedo, vec3(0.34, 0.33, 0.31) * (0.85 + 0.3 * n2), kerb);
          albedo *= 1.0 - 0.5 * aaBand(edge, 0.15, 0.21) * jOK;
          bh += kerb * 0.01; rgh = mix(rgh, 0.8, kerb);
          ym = aaBand(edge, 0.36, 0.44) * jOK;
          float hc = floor(along / 48.0), hh = hash12(vec2(hc, w * 2.3 + 1.0));
          float ha = along - hc * 48.0 - 14.0 - fract(hh * 7.1) * 20.0;
          if (hh > 0.45 && abs(ha) < 0.8 && min(vJunc.x - vJunc.z, vJunc.y - vJunc.w) > 12.0) {
            float hump = aaBand(ha, -0.7, 0.7) * step(0.15, edge);
            float yel = aaPulse((s * 0.8 + ha) / 0.6, 0.5);
            albedo = mix(albedo, mix(vec3(0.015), vec3(0.6, 0.43, 0.03), yel) * (0.75 + 0.35 * vnoise(wp * 2.3)), hump * 0.9);
            bh += cos(clamp(ha / 0.7, -1.0, 1.0) * 1.5708) * 0.035 * step(0.15, edge);
            rgh = mix(rgh, 0.55, hump);
          }
        }
      } else if (kind > 3.5) {
        // junction disc: plain asphalt (+ yellow box hatch)
        if (sigM.b > 0.5) ym = max(aaBand(fract((wp.x + wp.y) / 2.4), 0.0, 0.06), aaBand(fract((wp.x - wp.y) / 2.4), 0.0, 0.06));
      } else if (kind > 1.5 && kind < 2.5) {
        if (sigM.r > 0.5) {
          // signalised crossing (SG style): two dashed transverse lines along the crossing edges
          wm = aaBand(abs(s), hw - 0.45, hw - 0.12) * (1.0 - aaStep(0.55, fract(along / 0.9)));
        } else {
          wm = (1.0 - aaStep(0.5, fract(along / 1.1))) * (1.0 - aaStep(hw - 0.15, abs(s)));  // zebra
        }
      } else {
        // footways: paving bonds aligned with the path, style changes by neighbourhood
        float region = hash12(floor(wp / 140.0) + 0.5);
        float style = region < 0.42 ? 0.0 : region < 0.72 ? 1.0 : region < 0.88 ? 3.0 : 2.0;
        vec3 pc; float jt, pid;
        pavers(vec2(along, s + hw), style, pc, jt, pid);
        float fnear = cellFade(wp, 72.0);
        pc *= 1.0 + (fnear > 0.0 ? speckle(wp, 40.0) - 0.5 : 0.0) * 0.25 * fnear; // surface grit
        float stain = smoothstep(0.6, 0.72, fbm3(wp * 0.4 + 3.7));
        pc *= 1.0 - 0.28 * stain;
        pc = mix(pc, pc * 1.12 + 0.01, (1.0 - smoothstep(0.0, hw * 0.8, abs(s))) * 0.35); // worn walking line
        albedo = mix(pc, pc * 0.35 + vec3(0.012, 0.011, 0.009), jt);
        bh += (pid - 0.5) * 0.0015 * cellFade(wp, 10.0) - jt * 0.004;
        rgh = 0.78 - 0.08 * pid;
        if (kind > 2.5) { float st = fract(along / 0.3); albedo *= 0.72 + 0.28 * step(0.12, st); bh += step(0.5, st) * 0.02; }
      }
      float wear = 0.55 + 0.45 * smoothstep(0.25, 0.7, vnoise(wp * 1.3));
      albedo = mix(albedo, vec3(0.62, 0.62, 0.6), wm * wear);
      albedo = mix(albedo, vec3(0.62, 0.42, 0.04), ym * wear);
      albedo = mix(albedo, vec3(0.42, 0.05, 0.04), rm * wear);
      float paint = max(max(wm, ym), rm) * wear;
      rgh = mix(rgh, 0.5, paint);
      bh += paint * 0.0025;
      // rain: darker, glossier, puddles along the gutters and in the ruts (which also flatten the bump), rain rings
      float puddle = 0.0;
      if (uWet > 0.01) {
        puddle = smoothstep(0.6, 0.68, fbm3(wp * 0.11) + pudBias * 0.32 - (kind > 2.5 ? 0.06 : 0.0)) * uWet;
        albedo *= mix(1.0, 0.6, uWet);
        albedo = mix(albedo, albedo * 0.4, puddle);
        rgh = mix(rgh, 0.18, uWet);
        rgh = mix(rgh, 0.02, puddle);
        bh *= 1.0 - puddle;
        if (puddle > 0.02 && uRain > 0.05 && near > 0.0) {
          // one drop ring per 0.6 m cell, restarting at a random phase
          vec2 rc = floor(wp * 1.6), rf = fract(wp * 1.6) - 0.5 - (hash22(rc) - 0.5) * 0.5;
          float ph = fract(uTime * 0.9 + hash12(rc + 3.1)), rr = length(rf) / 1.6;
          bh += (1.0 - smoothstep(0.0, 0.014, abs(rr - ph * 0.3))) * (1.0 - ph) * 0.003 * uRain * puddle * near;
        }
      }
      diffuseColor.rgb = albedo;
      roughnessFactor = clamp(rgh, 0.02, 1.0);
      metalnessFactor = metal;
    `,
  });
}

// ------------------------------------------------------------------ structures (bridges, seawalls, canopies)
// Thin near detail (HDB laundry: the city builder's thinQuadGeo) has in place of a normal the way to the point it
// collapses to, halved (shorter than a unit normal); it is shaded by its face. Its size is reckoned by the washing's
// (0.6 m) in pixels: a 6 cm pole is held a pixel wide while the washing on it shows (thinned to its true width, it
// went under a pixel first and left shirts floating on the wall as coloured squares) and goes from ~4 px, a garment
// shrinks to its hook under ~3 px rather than alias into hatching across a far facade. Its colour fades first (vThinC:
// 0 at 3 px, 1 from 24 px), muted under ~16 px and grey under ~5 px: saturated reds, blues and purples a few pixels big
// read as coloured squares stuck on the wall, or dead pixels on the phone, not as washing.
// THIN_PXH: the height of the target being drawn, set as the near-detail meshes are drawn.
export const THIN_PXH = { value: 1000 };
const _dbSize = new THREE.Vector2();
export const trackThinPixels = r => { const rt = r.getRenderTarget(); THIN_PXH.value = rt ? rt.height : r.getDrawingBufferSize(_dbSize).y; };
const THIN_VBODY = /* glsl */`
  vThin = 0.0; vThinC = 1.0;
  if (length(objectNormal) < 0.95) {
    vec3 off = objectNormal * 2.0, anchor = transformed + off;
    float px = -(modelViewMatrix * vec4(anchor, 1.0)).z * 2.0 / (projectionMatrix[1][1] * uThinPxH), wash = 0.6 / px;
    float lo = length(off);   // (a pole: half its thickness; a garment: the way to its hook)
    transformed = anchor - off * (lo < 0.1 ? max(1.0, 0.5 * px / lo) * smoothstep(2.0, 4.0, wash) : smoothstep(1.2, 3.0, wash));
    vThinC = clamp((wash - 3.0) / 21.0, 0.0, 1.0);
    objectNormal = vec3(0.0, 1.0, 0.0); transformedNormal = normalMatrix * objectNormal; vNormal = normalize(transformedNormal);
    vThin = 1.0;
  }
`;
// A piece's vertex colour of 2n + albedo (n = 1, 2, ...) marks a face lit at night by its own lamps, n how strongly
// (packed by city.js cityColors as albedo in rgb and n in alpha):
// a night market stall's bulbs (n 7: a lamp, n over 4) and the canopy over them (4), its cloth and wares (1)
// (world/streetpieces.js). It glows albedo x n: no light objects, no program of its own. A lamp fades out as it
// shrinks under a pixel (it would flicker on and off under TAA's jitter) and leaves its light to the lit faces round it.
export function createStructMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 });
  return patch(mat, {
    key: 'struct-v2',
    uniforms: { ...COMMON_U(), uThinPxH: THIN_PXH },
    vertexHead: COMMON_VHEAD + 'varying float vThin; varying float vThinC; uniform float uThinPxH;', vertexBody: THIN_VBODY + COMMON_VBODY,
    fragHead: COMMON_HEAD + 'float selfLit; varying float vThin; varying float vThinC;',
    fragAfterNormal: /* glsl */`
      { vec3 faceN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); if (vThin > 0.5) normal = faceN; }
    `,
    fragAfterMetal: /* glsl */`
      #ifdef USE_COLOR_ALPHA
        selfLit = floor((1.0 - vColor.a) * 16.0 + 0.5);   // (city.js cityColors: k in alpha as 1 - k/16)
        diffuseColor.a = 1.0;
      #else
        selfLit = 0.0;
      #endif
      vec3 albedo = diffuseColor.rgb * (0.8 + 0.35 * fbm3(vWPos.xz * 0.3 + vWPos.y * 0.5));
      albedo = mix(vec3(dot(albedo, vec3(0.3, 0.59, 0.11))), albedo, 0.55 + 0.45 * smoothstep(0.1, 0.6, vThinC));
      albedo = mix(vec3(0.4, 0.39, 0.37), albedo, smoothstep(0.0, 0.12, vThinC));   // (washing too small to read: an HDB wall's grey)
      albedo *= mix(0.55, 1.0, smoothstep(-1.5, -0.6, vWPos.y));  // algae line at the waterline
      albedo *= 1.0 - uWet * 0.3;
      diffuseColor.rgb = albedo;
      roughnessFactor = mix(0.85, 0.4, uWet);
    `,
    fragAfterEmissive: /* glsl */`
      {
        float lampPx = 0.14 / max(length(fwidth(vWPos)), 1e-4);   // a 14 cm lamp's size in pixels
        float k = selfLit > 4.5 ? smoothstep(0.6, 1.6, lampPx) : 1.0;
        totalEmissiveRadiance += diffuseColor.rgb * selfLit * k * mix(0.08, 0.4, uNight);
      }
    `,
  });
}

// ------------------------------------------------------------------ ground
// 256x256 tiling lawn microstructure for grass seen up close (cut cow grass from above): R blade light and shade, G
// blade height, B clump density, A clover and broadleaf weeds. Periodic throughout, so it tiles seamlessly.
let _grassTex = null;
function grassDetail() {
  const N = 256, lum = new Float32Array(N * N), hgt = new Float32Array(N * N), weed = new Float32Array(N * N), px = new Uint8Array(N * N * 4);
  let seed = 9071; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const h = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const vn = (x, y, p) => { // periodic value noise with period p cells
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const c = (a, b) => h(((a % p) + p) % p, ((b % p) + p) % p);
    return (c(xi, yi) * (1 - u) + c(xi + 1, yi) * u) * (1 - v) + (c(xi, yi + 1) * (1 - u) + c(xi + 1, yi + 1) * u) * v;
  };
  const wrap = v => ((Math.floor(v) % N) + N) % N;
  // blades: short strokes in every direction, lit towards the tip; the gaps between them are the shaded thatch below
  for (let k = 0; k < 7000; k++) {
    const x0 = rnd() * N, y0 = rnd() * N, a = rnd() * Math.PI * 2, len = 5 + rnd() * 10, shade = 0.5 + rnd() * 0.5;
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let t = 0; t <= len; t += 0.5) {
      const i = wrap(y0 + sa * t) * N + wrap(x0 + ca * t), f = t / len;
      lum[i] = Math.max(lum[i], shade * (0.65 + 0.35 * f)); hgt[i] = Math.max(hgt[i], 0.4 + 0.6 * f);
    }
  }
  // clover / broadleaf rosettes in a few loose colonies
  for (let k = 0; k < 26; k++) {
    const cx = rnd() * N, cy = rnd() * N, n = 3 + Math.floor(rnd() * 9);
    for (let q = 0; q < n; q++) {
      const lx = cx + (rnd() - 0.5) * 30, ly = cy + (rnd() - 0.5) * 30, r = 1.8 + rnd() * 2.6;
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.hypot(dx, dy) / r; if (d < 1) { const i = wrap(ly + dy) * N + wrap(lx + dx); weed[i] = Math.max(weed[i], 1 - d * d); } }
    }
  }
  let mean = 0; for (let i = 0; i < N * N; i++) mean += lum[i]; mean /= N * N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, o = i * 4;
    px[o] = Math.round(Math.min(1, Math.max(0, 0.5 + (lum[i] - mean) * 0.85)) * 255);
    px[o + 1] = Math.round(hgt[i] * 255);
    px[o + 2] = Math.round(Math.min(1, Math.max(0, 0.5 + (vn(x / 32, y / 32, 8) - 0.5) * 0.9 + (vn(x / 8, y / 8, 32) - 0.5) * 0.4)) * 255);
    px[o + 3] = Math.round(weed[i] * 255);
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  t.userData.releaseSource = true; t.name = 'grassDetail';
  return t;
}

// shore: the variant for ground cells that touch water (it discards water pixels so the bay shows through); the main
// land variant has no discard, so the GPU's early depth test skips it wherever roads, pavements or buildings cover it
export function createGroundMaterial(maskTex, meta, { shore = true, pad = 0 } = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.0 });
  const sizeW = meta.w * meta.res, sizeH = meta.h * meta.res;
  return patch(mat, {
    key: shore ? 'ground-v9-shore' : 'ground-v9', receiver: true,
    uniforms: { ...COMMON_U(), ...STREET_U(), uMask: { value: maskTex }, uMaskOrigin: { value: new THREE.Vector2(meta.xmin, meta.zmin) }, uMaskSize: { value: new THREE.Vector2(sizeW, sizeH) }, uGrass: { value: _grassTex || (_grassTex = grassDetail()) }, uPixelFoot: U.pixelFoot },
    vertexHead: COMMON_VHEAD, vertexBody: COMMON_VBODY,
    fragHead: PIXEL_FOOT_HEAD + COMMON_HEAD + STREET_GLSL + `uniform sampler2D uMask; uniform vec2 uMaskOrigin; uniform vec2 uMaskSize; uniform sampler2D uGrass;
// the slab runs 'pad' metres past the mapped area on every side; across that margin it thins into the haze, so from
// the air the world's edge melts into the sea's horizon instead of ending as a plateau (heightfog.js FOG_FLOOR)
const float SLAB_PAD = ${Math.max(pad, 1).toFixed(1)};
float gFogFloor = 0.0;
#define FOG_FLOOR gFogFloor
// The mask's R/G/B channels hold class codes (water R < 0.63; park 1.0, woods 0.71, pitch 0.39 in G; plaza 1.0,
// sidewalk 0.86, car park 0.78, building apron 0.59 in B) and A each texel's signed distance to the edge of its own
// class, +-GSMAX m over 0..1 (tools/ground-sdf.mjs, whose classOf() groundClass() mirrors): 0 water, 1 vegetation,
// 2 plaza, 3 sidewalk, 4 car park, 5 apron, 6 pitch, 7 bare ground
const float GSMAX = 3.0;
float groundClass(vec3 c) {
  if (c.r < 0.6255) return 0.0;
  if (c.g > 0.547) return 1.0;
  if (c.b > 0.4373) return c.b > 0.951 ? 2.0 : c.b > 0.8294 ? 3.0 : c.b > 0.7471 ? 4.0 : 5.0;
  return c.g > 0.194 ? 6.0 : 7.0;
}
// what a class covers the ground with: x vegetation (lawn, woods or pitch), y pitch turf, z paving
vec3 classCover(float c) { return vec3(c == 1.0 || c == 6.0 ? 1.0 : 0.0, c == 6.0 ? 1.0 : 0.0, c > 1.5 && c < 5.5 ? 1.0 : 0.0); }
// a paving class's code in the B channel (what the paving branch shades by)
float classB(float c) { return c < 2.5 ? 1.0 : c < 3.5 ? 0.86 : c < 4.5 ? 0.78 : 0.59; }
// share of the pixel footprint [x - w, x + w] inside [lo, hi]: crisp up close, a band's faint average once sub-pixel
float bandF(float x, float lo, float hi, float w) { return clamp((min(hi, x + w) - max(lo, x - w)) / (2.0 * w), 0.0, 1.0); }`,
    // (under a street lamp grass goes a dim warm olive, as the trees do: see LEAF_LAMP in vegetation.js. The lamp's
    // light is poor in the green daylight brings out of grass, and the blades shade each other where paving reflects it.
    // All the unpaved ground: verges and estate lawns are mostly bare-ground or apron texels drawn as grass, gv 0)
    fragAfterEmissive: `normal = bumpNormal(normal, bh, vViewPosition);
      if (uNight > 0.02) { float lawn = 1.0 - pavW; totalEmissiveRadiance += mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), 0.6 * lawn) * lampLight(wp, camD) * (1.0 - 0.4 * lawn); }`,
    fragAfterMetal: /* glsl */`
      float bh = 0.0;
      float camD = distance(cameraPosition, vWPos);
      float fnear = 1.0 - smoothstep(12.0, 60.0, camD);
      vec2 wp = vWPos.xz, dwx = dFdx(wp), dwy = dFdy(wp);
      vec2 beyond = max(uMaskOrigin - wp, wp - uMaskOrigin - uMaskSize);
      gFogFloor = smoothstep(0.0, SLAB_PAD, max(beyond.x, beyond.y));
      vec2 muv = (wp - uMaskOrigin) / uMaskSize;
      vec4 m = texture2D(uMask, muv);
      bool outside = muv.x < 0.0 || muv.y < 0.0 || muv.x > 1.0 || muv.y > 1.0;
      float g = outside ? 0.5 : m.g, b = outside ? 0.5 : m.b;
      float n1 = fbm3(wp * 0.07);
      float edgeN = (vnoise(wp * 0.9) - 0.5) * 0.12 + (vnoise(wp * 3.7) - 0.5) * 0.05;
      // What covers the ground (cv: x vegetation, y pitch turf, z paving; bc the paving's code). Far away, where a pixel
      // spans texels: the filtered, mip-mapped mask, its class borders soft and a little ragged. Nearer: the four
      // surrounding texels' classes and edge distances (see groundClass), which put a class edge where the map has it,
      // straight or curved, crisp to the pixel, and say how far this pixel is from it for the kerbs, edging courses and
      // quay coping drawn along it (edgeK: 1 a kerb seen from the paving, -1 from the verge, 2 a joint between two
      // pavings, 3 the water's edge; edgeD metres from the edge; edgeW the pixel's half-width across it). Read
      // everywhere, not only where the filtered mask varies across the pixel quad: the GPU's filter weights come in
      // steps, so such a test comes and goes in rings near every class border (a dot lattice over sidewalks and plazas)
      // (no pitch turf from the filtered mask: its mips put pitch-coloured squares round every lawn edge; pitches
      // come from the crisp classes up close, and far off a lawn and a pitch are both mown turf)
      vec3 cv = vec3(smoothstep(0.36, 0.42, g + edgeN), 0.0, b > 0.4 && g < 0.55 ? smoothstep(0.44, 0.5, b + edgeN) : 0.0);
      float bc = b, edgeK = 0.0, edgeD = 9.0, edgeW = 0.01;
      bool wet = !outside && m.r < 0.627;
      if (!outside) {
        ivec2 msz = textureSize(uMask, 0);
        vec2 tc = muv * vec2(msz) - 0.5;
        float crisp = 1.0 - smoothstep(0.8, 1.6, max(length(dwx), length(dwy)) * float(msz.x) / uMaskSize.x); // texels a pixel
        if (crisp > 0.0) {
          ivec2 t0 = clamp(ivec2(floor(tc)), ivec2(0), msz - 2);
          vec2 tf = clamp(tc - vec2(t0), 0.0, 1.0);
          vec4 q00 = texelFetch(uMask, t0, 0), q10 = texelFetch(uMask, t0 + ivec2(1, 0), 0), q01 = texelFetch(uMask, t0 + ivec2(0, 1), 0), q11 = texelFetch(uMask, t0 + ivec2(1, 1), 0);
          vec4 L = vec4(groundClass(q00.rgb), groundClass(q10.rgb), groundClass(q01.rgb), groundClass(q11.rgb));
          vec4 S = (vec4(q00.a, q10.a, q01.a, q11.a) - 0.5) * (2.0 * GSMAX);
          vec4 lw = vec4((1.0 - tf.x) * (1.0 - tf.y), tf.x * (1.0 - tf.y), (1.0 - tf.x) * tf.y, tf.x * tf.y);
          // per corner class: its texels' distances counted +, the others' - (between two classes a straight edge comes
          // back exactly); the best is the class here, the best of the rest the one across the nearest edge
          vec4 f = vec4(dot(lw, S * (2.0 * vec4(equal(L, L.xxxx)) - 1.0)), dot(lw, S * (2.0 * vec4(equal(L, L.yyyy)) - 1.0)),
                        dot(lw, S * (2.0 * vec4(equal(L, L.zzzz)) - 1.0)), dot(lw, S * (2.0 * vec4(equal(L, L.wwww)) - 1.0)));
          float cA = L.x, fA = f.x;
          if (f.y > fA) { cA = L.y; fA = f.y; }
          if (f.z > fA) { cA = L.z; fA = f.z; }
          if (f.w > fA) { cA = L.w; fA = f.w; }
          vec4 fo = mix(vec4(-1e3), f, vec4(notEqual(L, vec4(cA))));
          float fB = max(max(fo.x, fo.y), max(fo.z, fo.w));
          float cB = fB < -500.0 ? cA : fB == fo.x ? L.x : fB == fo.y ? L.y : fB == fo.z ? L.z : L.w;
          vec3 cc = classCover(cA);
          if (cB != cA) {
            // distance from the edge (half the gap between the two classes' fields) and the pixel's extent across it
            vec4 v = S * (vec4(equal(L, vec4(cA))) - vec4(equal(L, vec4(cB))));
            vec2 gd = vec2(mix(v.y - v.x, v.w - v.z, tf.y), mix(v.z - v.x, v.w - v.y, tf.x));
            gd /= max(length(gd), 1e-5);
            edgeW = max(0.5 * (abs(dot(dwx, gd)) + abs(dot(dwy, gd))), 1e-3);
            float d = 0.5 * (fA - fB);
            bool pavA = cA > 1.5 && cA < 5.5, pavB = cB > 1.5 && cB < 5.5;
            // lawn, pitch and bare earth meet along a ragged line
            if (!pavA && !pavB && cA != 0.0 && cB != 0.0) {
              float sh = (vnoise(wp * 0.9) - 0.5) * 0.9 + (vnoise(wp * 3.1) - 0.5) * 0.3;
              d += cA < cB ? sh : -sh;
              if (d < 0.0) { float t = cA; cA = cB; cB = t; d = -d; }
            }
            cc = mix(classCover(cB), classCover(cA), clamp(0.5 + d / (2.0 * edgeW), 0.5, 1.0));
            edgeD = d;
            edgeK = crisp < 0.5 ? 0.0 : cB == 0.0 ? 3.0 : pavA && pavB ? 2.0 : pavA ? 1.0 : pavB && cA != 0.0 ? -1.0 : 0.0;
          }
          cv = mix(cv, cc, crisp);
          bc = cA > 1.5 && cA < 5.5 ? classB(cA) : cB > 1.5 && cB < 5.5 ? classB(cB) : b;
          wet = crisp > 0.5 ? cA == 0.0 : wet;
        }
      }
      ${shore ? 'if (wet) discard;' : ''}
      float gv = cv.x, pavW = cv.z;
      vec3 col = vec3(0.17, 0.12, 0.08); float rgh = 0.95;
      // grass / dirt / pitches — skipped where paving covers the ground completely (most of the city floor)
      if (pavW < 0.999) {
        float n2 = vnoise(wp * 1.9), n3 = vnoise(wp * 0.21);
        // grass (Singapore: lush, cut cow grass) with dry patches
        vec3 grass = mix(vec3(0.06, 0.13, 0.022), vec3(0.1, 0.19, 0.035), n1) * (0.85 + 0.25 * n2);
        grass = mix(grass, vec3(0.16, 0.16, 0.07), smoothstep(0.62, 0.8, n3) * 0.5);
        // close up: blades, clumps and clover from the lawn texture at two scales and angles (no felt)
        float gnear = 1.0 - smoothstep(12.0, 42.0, camD);
        if (gnear > 0.0) {
          vec4 gt = texture2D(uGrass, wp * 1.1), gt2 = texture2D(uGrass, mat2(0.8, -0.6, 0.6, 0.8) * wp * 0.27 + 0.37);
          grass *= 1.0 + ((gt.r - 0.5) * 0.75 + (gt2.b - 0.5) * 0.45) * gnear;
          grass = mix(grass, vec3(0.045, 0.14, 0.035) * (0.75 + 0.6 * gt.r), max(gt.a, gt2.a * 0.8) * 0.65 * gnear);
          bh += (gt.g - 0.5) * 0.008 * gnear;
        }
        grass = mix(grass, grass * vec3(0.8, 1.15, 0.7), smoothstep(0.7, 0.8, vnoise(wp * 0.9 + 5.0)) * 0.5);
        // mowing stripes, 5 m bands (box-filtered: an even average once they're sub-pixel), a few percent either way:
        // always on a pitch (its turf a shade greener than the lawn round it, not a block of brighter tiles), on a lawn
        // where a slow noise says it was mown that way
        float stripe = aaPulse(wp.x * 0.1, 0.5);
        vec3 pitch = grass * vec3(1.02, 1.12, 0.98) * (0.94 + 0.12 * stripe);
        vec3 dirt = mix(vec3(0.17, 0.12, 0.08), vec3(0.12, 0.13, 0.06), n1);
        col = mix(dirt, grass, smoothstep(0.3, 0.6, n1 + 0.25));
        // (woods darker than lawn and a pitch's brighter turf fade across the filtered mask: switching per 2 m texel drew
        // squares wherever a stray pitch or woods texel sits in a lawn)
        vec3 lawn = grass * mix(0.75, 1.0, smoothstep(0.74, 0.97, g + edgeN * 1.5));
        lawn *= 1.0 + (stripe - 0.5) * 0.1 * smoothstep(0.56, 0.7, vnoise(wp * 0.011 + 17.0));
        col = mix(col, mix(lawn, pitch, cv.y / max(gv, 1e-3)), gv);
        // a verge along a kerb: a dark contact line, then patches of trodden earth for a hand's width
        // (the patches fade out by 40 m: their 2.7/m noise frays the edge into a saw-tooth once it's sub-pixel)
        if (edgeK < -0.5) col = mix(mix(col, vec3(0.1, 0.075, 0.05) * (0.8 + 0.4 * n1), bandF(edgeD, 0.0, 0.25, edgeW) * smoothstep(0.35, 0.75, vnoise(wp * 2.7)) * 0.5 * (1.0 - smoothstep(25.0, 40.0, camD))), vec3(0.02, 0.016, 0.012), bandF(edgeD, 0.0, 0.035, edgeW));
      }
      // paving channel
      if (pavW > 0.0) {
        vec3 pav;
        float stain = smoothstep(0.6, 0.74, fbm3(wp * 0.33 + 4.0));
        if (bc > 0.95) { // plaza granite: 600 mm tiles, speckled, occasional darker accent courses, thin grout
          float region = hash12(floor(wp / 60.0));
          vec2 tsz = region > 0.5 ? vec2(0.6) : vec2(0.6, 0.3);
          vec2 tp = wp / tsz, tid = floor(tp);
          float jt = jointMask(fract(tp) * tsz, tsz, 0.004);
          float hv = hash12(tid);
          vec3 light = region > 0.3 ? vec3(0.2, 0.192, 0.178) : vec3(0.215, 0.2, 0.17);
          pav = mix(light, vec3(0.11, 0.108, 0.105), step(0.88, hv) * step(0.45, region)) * (0.78 + 0.32 * hash12(tid + 3.0));
          // accent bands of dark granite every few courses
          pav = mix(pav, vec3(0.09, 0.088, 0.085), step(region, 0.25) * step(mod(tid.y, 7.0), 0.5));
          float sf = cellFade(wp, 108.0);
          pav *= 1.0 + (sf > 0.0 ? speckle(wp, 60.0) - 0.5 : 0.0) * 0.55 * sf;
          pav *= 1.0 - 0.32 * stain - 0.15 * smoothstep(0.4, 0.8, vnoise(wp * 0.06 + 2.0));
          pav = mix(pav, pav * 0.4, jt);
          bh += (hv - 0.5) * 0.001 - jt * 0.003;
          rgh = 0.6 - 0.12 * hv;
        } else if (bc > 0.83) { // sidewalk pavers: bond varies by neighbourhood
          float region = hash12(floor(wp / 140.0) + 0.5);
          float style = region < 0.42 ? 0.0 : region < 0.72 ? 1.0 : region < 0.88 ? 3.0 : 2.0;
          float jt, pid;
          pavers(wp, style, pav, jt, pid);
          float gf2 = cellFade(wp, 72.0);
          pav *= 1.0 + (gf2 > 0.0 ? speckle(wp, 40.0) - 0.5 : 0.0) * 0.25 * gf2;
          pav *= 1.0 - 0.28 * stain;
          pav = mix(pav, pav * 0.35 + vec3(0.012, 0.011, 0.009), jt);
          bh += (pid - 0.5) * 0.0015 * cellFade(wp, 10.0) - jt * 0.004;
          rgh = 0.78 - 0.08 * pid;
        } else if (bc > 0.75) { // car park asphalt with oil drips
          float cf = cellFade(wp, 50.0);
          pav = vec3(0.06, 0.06, 0.065) * (0.8 + 0.3 * n1) * (1.0 + (cf > 0.0 ? stones(wp, 36.0) - 0.5 : 0.0) * 0.55 * cf);
          pav *= 1.0 - 0.4 * smoothstep(0.66, 0.74, vnoise(wp * 0.7 + 9.0));
          rgh = 0.9;
        } else { // building apron: cast concrete slabs with saw-cut joints, water stains
          vec2 tp = wp / 1.5; float jt = jointMask(fract(tp) * 1.5, vec2(1.5), 0.005);
          pav = vec3(0.18, 0.176, 0.165) * (0.82 + 0.25 * n1) * (0.85 + 0.2 * hash12(floor(tp)));
          pav *= 1.0 - 0.35 * stain - 0.2 * smoothstep(0.45, 0.85, vnoise(wp * 0.08 + 7.0));
          pav = mix(pav, pav * 0.55, jt); bh -= jt * 0.003; rgh = 0.85;
        }
        // up close: material grain from a small tiling texture. Everywhere: the city wear map — soil and leaf litter
        // round tree bases, foot polish along shop fronts, at crossing kerbs and bus stops — and a few re-laid patches
        if (fnear > 0.0) { vec3 pd = texture2D(uPave, wp / 1.7).rgb; pav *= 1.0 + (pd.r - 0.5) * 0.32 * fnear; bh += (pd.g - 0.5) * 0.0014 * fnear; rgh += (pd.b - 0.5) * 0.16 * fnear; }
        vec2 wr = texture2D(uWear, (wp - uWearOrigin) / uWearSize).rg;
        float mott = 0.55 + 0.9 * vnoise(wp * 1.3);
        pav = mix(pav, vec3(0.045, 0.036, 0.026), clamp(wr.r * mott, 0.0, 1.0) * 0.72);
        pav = mix(pav, pav * 1.1 + 0.008, wr.g * 0.45); rgh -= wr.g * 0.22 * (0.6 + 0.4 * mott);
        float relaid = step(hash12(floor(wp / 3.0) + 91.7), 0.03);
        pav = mix(pav, pav * vec3(1.13, 1.11, 1.07) + 0.006, relaid * 0.8);
        col = mix(col, pav, pavW);
        bh *= pavW;
      }
      if (edgeK > 0.5) {
        if (edgeK < 1.5) { // precast concrete kerb on the paving side, a dark contact line at the grass
          float k = bandF(edgeD, 0.0, 0.15, edgeW);
          col = mix(col, vec3(0.36, 0.352, 0.33) * (0.85 + 0.3 * vnoise(wp * 5.0)), k);
          col = mix(col, vec3(0.02, 0.016, 0.012), bandF(edgeD, 0.0, 0.02, edgeW));
          bh += k * 0.012; rgh = mix(rgh, 0.8, k);
        } else if (edgeK < 2.5) { // a course of dark granite edging where one paving meets another
          float k = bandF(edgeD, 0.0, 0.07, edgeW);
          col = mix(col, vec3(0.1, 0.097, 0.092) * (0.85 + 0.3 * vnoise(wp * 7.0)), k); bh -= k * 0.002; rgh = mix(rgh, 0.6, k);
        } else { // the quay's pale granite coping (as at the Merlion), a dark arris on the water side
          float k = bandF(edgeD, 0.0, 0.75, edgeW);
          vec3 gr = vec3(0.4, 0.388, 0.36) * (0.86 + 0.22 * hash12(floor(wp * 0.9))) * (1.0 + (fnear > 0.0 ? speckle(wp, 40.0) - 0.5 : 0.0) * 0.4 * fnear);
          col = mix(col, gr, k);
          col = mix(col, col * 0.45, bandF(edgeD, 0.0, 0.025, edgeW) + bandF(edgeD, 0.75, 0.77, edgeW) * 0.6);
          bh += k * 0.01; rgh = mix(rgh, 0.62, k);
        }
      }
      float puddle = uWet > 0.01 ? smoothstep(0.6, 0.66, n1) * uWet * step(0.5, pavW) : 0.0;
      col *= mix(1.0, 0.65, uWet);
      col = mix(col, col * 0.5, puddle);
      rgh = mix(rgh, mix(0.35, 0.03, puddle), uWet * step(0.5, pavW));
      bh *= 1.0 - puddle;
      diffuseColor.rgb = col;
      roughnessFactor = rgh;
    `,
  });
}
