// Shared GLSL snippets.
export const NOISE = /* glsl */`
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm3(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float fbm5(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

// Antialiasing helpers (x continuous, never a fract(): its derivative jumps at the wrap)
// aaPulse: share of the pixel footprint covered by the stripes [k, k + w) of period 1 along x, box-filtered — crisp up
// close, their average where they get thinner than a pixel, so slats, louvres, mullions and grilles never alias into
// moiré. aaBox: the window [lo, hi] of every unit cell in cell space p, filtered the same way along each axis.
// PIXEL_FOOT: the footprint in rendered pixels; a shader that defines it as U.pixelFoot filters for the displayed pixel
// (under temporal upscaling a fraction of a rendered one: the upscaler gathers the jittered samples into it).
export const AA = /* glsl */`
#ifndef PIXEL_FOOT
#define PIXEL_FOOT 1.0
#endif
float aaPulse(float x, float w) {
  float f = max(fwidth(x) * PIXEL_FOOT, 1e-4);
  vec2 e = vec2(x - 0.5 * f, x + 0.5 * f);
  vec2 I = floor(e) * w + min(fract(e), w);
  return (I.y - I.x) / f;
}
float aaBox(vec2 cellP, vec2 lo, vec2 hi) { return aaPulse(cellP.x - lo.x, max(hi.x - lo.x, 0.0)) * aaPulse(cellP.y - lo.y, max(hi.y - lo.y, 0.0)); }
float aaStep(float edge, float x) { float w = max(fwidth(x) * PIXEL_FOOT, 1e-4) * 0.75; return smoothstep(edge - w, edge + w, x); }
// (a band thinner than a rendered pixel keeps that pixel's filter: smoothstep edges overstate a sub-pixel band, and the
// LED strips and frame lines were set bright enough with it)
float aaBand(float x, float lo, float hi) {
  float f = max(fwidth(x), 1e-4), w = f * mix(1.0, PIXEL_FOOT, smoothstep(f, 2.0 * f, hi - lo)) * 0.75;
  return smoothstep(lo - w, lo + w, x) * (1.0 - smoothstep(hi - w, hi + w, x));
}
// share of the pixel's footprint across a line |x| < hw: crisp up close, faint (not wider) once it is sub-pixel
float aaLine(float x, float hw) { float w = max(fwidth(x) * PIXEL_FOOT, 1e-4) * 0.5; return clamp((min(hw, x + w) - max(-hw, x - w)) / (2.0 * w), 0.0, 1.0); }
`;

// A texture magnified past a couple of displayed pixels a texel (a shopfront's interior, a sign at arm's length):
// bilinear filtering prints the texel grid on it, every edge a staircase of soft texel-sized ramps. textureMag
// reconstructs it Catmull-Rom instead (crisp, the steps' ramps gone), clamped to the range of its taps (its negative
// lobes otherwise ring round every hard edge: a dark rim round a sign's white letters), and further in a cubic
// B-spline, which rounds off the steps the artwork itself has (a letter's diagonal, a few texels wide) at the price of
// some softness. A smoothstep on the texel fraction, the one-tap alternative, sharpens the steps into squares. Five
// bilinear taps (the cross; the corner weights, a few percent, dropped) along each axis: bilinear below 2 pixels a
// texel, Catmull-Rom from 3, the B-spline from 6. Only where both axes are magnified, so from the full-size image
// (textureLod 0: five textureGrads with anisotropy doubled the phone profile's frame on a street of shopfronts); less
// magnified, one plain tap. gx, gy: uv's footprint (in uv a displayed pixel), which picks the mip as in textureGrad.
export const MAGNIFY = /* glsl */`
vec4 textureMag(sampler2D t, vec2 uv, vec2 gx, vec2 gy) {
  vec2 size = vec2(textureSize(t, 0)), q = max(abs(gx), abs(gy)) * size; // texels a pixel
  vec2 m = 1.0 - smoothstep(0.33, 0.5, q), b = 1.0 - smoothstep(0.17, 0.33, q);
  if (max(q.x, q.y) >= 0.5) return textureGrad(t, uv, gx, gy);
  vec2 p = uv * size - 0.5, i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = mix(f2 - 0.5 * (f + f3), (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, b) * m, w3 = mix(0.5 * (f3 - f2), f3 / 6.0, b) * m;
  vec2 w2 = mix(f, mix(0.5 * f + 2.0 * f2 - 1.5 * f3, (1.0 + 3.0 * (f + f2 - f3)) / 6.0, b), m), w12 = 1.0 - w0 - w3;
  vec2 t0 = (i - 0.5) / size, t12 = (i + 0.5 + w2 / w12) / size, t3 = (i + 2.5) / size;
  vec4 c = textureLod(t, t12, 0.0), l = textureLod(t, vec2(t0.x, t12.y), 0.0), r = textureLod(t, vec2(t3.x, t12.y), 0.0);
  vec4 d = textureLod(t, vec2(t12.x, t0.y), 0.0), u = textureLod(t, vec2(t12.x, t3.y), 0.0);
  vec4 s = (c * w12.x * w12.y + (l * w0.x + r * w3.x) * w12.y + (d * w0.y + u * w3.y) * w12.x) / (w12.y + w12.x * (1.0 - w12.y));
  return clamp(s, min(min(c, l), min(min(r, d), u)), max(max(c, l), max(max(r, d), u)));
}
`;

// Office towers at night, lit by the tenant (the city's facades, its cheap reflection, the landmark towers; needs NOISE):
// a firm takes a run of 4-13 floors and lights all of it, all round the tower, or (a third of the lit runs) one side of
// its core; the other runs are dark but for a faint glow (tenantGlow). Runs are about P floors long (P the building's,
// 6-9), each boundary shifted by up to P/2 - 2 floors: no tenancy under 4 floors, no two alike (runs of 2-4 floors, lit
// or dark at random, read as a barcode). Every three runs make a block whose share lit varies a little about the
// building's (litFrac), and its runs are lit at the block's share. A floor is lit the same on every
// bay of a wall, so a tower reads in whole floor bands, never as confetti; tenantLit box-filters the floors over the
// pixel's footprint w (in floors) about floor coordinate y, so bands a pixel or two high don't crawl under the TAA's
// jitter, then gives way to the block's share (their mean) once runs are finer than that, and the building's only
// once the blocks are too: a far tower keeps its lighter and darker blocks rather than one flat glow.
export const TENANCY = /* glsl */`
float tenantEdge(float j, float P, float seed) { float A = floor(P * 0.5) - 2.0; return j * P + floor(hash12(vec2(j * 1.37 + 0.5, seed * 13.7)) * (2.0 * A + 1.0)) - A; }
float tenantRun(float fl, float seed) {
  float P = 6.0 + floor(fract(seed * 17.3) * 4.0), j = floor(fl / P);
  return j - step(fl, tenantEdge(j, P, seed) - 0.5) + step(tenantEdge(j + 1.0, P, seed) - 0.5, fl);
}
float tenantBlock(float run, float seed, float litFrac) { return clamp(litFrac * mix(0.7, 1.3, hash12(vec2(floor(run / 3.0) * 2.71 + 1.3, seed * 43.0))), 0.0, 1.0); }
float tenantFloor(float fl, float seed, vec2 side, float litFrac) {
  float run = tenantRun(fl, seed), b = tenantBlock(run, seed, litFrac);
  vec2 h = hash22(vec2(run * 1.71 + 3.0, seed * 57.0));
  return h.x < b * 0.8 ? 1.0 : h.x < b * 1.2 ? step(0.0, dot(side, vec2(h.y - 0.5, fract(h.y * 13.7) - 0.5))) : 0.0;
}
float tenantLit(float y, float w, float seed, vec2 side, float litFrac) {
  if (w < 0.3) return tenantFloor(floor(y), seed, side, litFrac);
  float s = 0.0;
  if (w < 6.0) for (int i = 0; i < 4; i++) s += tenantFloor(floor(y + w * (float(i) - 1.5) * 0.25), seed, side, litFrac);
  float blk = tenantBlock(tenantRun(floor(y), seed), seed, litFrac);
  return mix(mix(s * 0.25, blk, smoothstep(3.0, 6.0, w)), litFrac, smoothstep(16.0, 32.0, w));
}
// a dark floor's light, as a share of a lit one's: its corridors, lift lobby, exit signs and the cleaners' lights stay
// on all night (dark glass read as black holes in the tower). It grows as floors near a pixel (w floors per pixel):
// bands a pixel or three high, lit against near black, read as hard zebra stripes (a phone's skyline across the bay);
// against a fifth of the light, as busier and quieter floors
float tenantGlow(float w) { return mix(0.12, 0.2, smoothstep(0.12, 0.5, w)); }
`;
