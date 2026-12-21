// What a WebGL allocation really costs in Safari's GPU process (ANGLE on Metal): allocates buffers and textures of
// given shapes in a blank page, draws with each, and reads how much the GPU process's IOAccelerator memory grew,
// against the bytes the GL calls asked for. Tells which resource shapes carry hidden overhead.
//   node tests/mobile/wkalloc.mjs [--engine webkit] [--free (is freed memory given back; programs)] [--ioff (index ranges from unaligned offsets)] [--canvas (textures from 2D canvases)] [--draws (uniform storage of many draws in one command buffer)] [--sizes (vertex buffers of 17 KB to 3 MB: the allocator's size classes)]
import { launch, pagePids, footprint } from './lib.mjs';
const engine = process.argv.includes('--engine') ? process.argv[process.argv.indexOf('--engine') + 1] : 'webkit';
const h = await launch(engine);
await h.page.goto('about:blank');
await h.page.setContent('<canvas id=c width=64 height=64></canvas>');
const pids = await pagePids(h);
await h.page.evaluate(() => {
  const gl = window.gl = document.getElementById('c').getContext('webgl2', { antialias: false, depth: false });
  const vs = `#version 300 es
in vec4 p; void main() { gl_Position = vec4(p.xyz * 0.0, 1.0); gl_PointSize = 1.0; }`;
  const fs = `#version 300 es
precision mediump float; uniform sampler2D t; out vec4 o; void main() { o = texture(t, vec2(0.5)); }`;
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); gl.useProgram(pr);
  window.keep = [];
  const sync = () => { const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  window.cases = {
    // `n` animation frames of `k` draws each (a game running on after a big frame)
    frames: (n, k) => new Promise(done => { let f = 0; const step = () => { gl.useProgram(window.uprog || pr); for (let i = 0; i < k; i++) { if (window.ubuf) { ubuf[0] = i; gl.uniform4fv(uloc, ubuf); } gl.drawArrays(gl.POINTS, 0, 1); } gl.useProgram(pr); if (++f < n) requestAnimationFrame(step); else { sync(); done(0); } }; requestAnimationFrame(step); }),
    // nothing: a reading a few seconds later (is what the last case grew given back on its own?)
    idle: () => 0,
    // delete everything allocated so far: does the GPU process give the memory back?
    free: () => { for (const x of keep) { if (x instanceof WebGLBuffer) gl.deleteBuffer(x); else if (x instanceof WebGLTexture) gl.deleteTexture(x); else if (x instanceof WebGLFramebuffer) gl.deleteFramebuffer(x); else if (x instanceof WebGLRenderbuffer) gl.deleteRenderbuffer(x); } keep.length = 0; gl.bindFramebuffer(gl.FRAMEBUFFER, null); sync(); return 0; },
    // one w x h texture drawn into as a framebuffer attachment: colour RGBA8 or depth (24-bit) or a depth renderbuffer
    att: (w, h, what) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); let x, bytes = w * h * 4;
      if (what === 'drb') { x = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, x); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, x); }
      else { x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, 1, what === 'depth' ? gl.DEPTH_COMPONENT24 : gl.RGBA8, w, h); gl.framebufferTexture2D(gl.FRAMEBUFFER, what === 'depth' ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0); }
      if (what !== 'color') gl.drawBuffers([gl.NONE]);
      gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, 1); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, 64, 64); sync(); keep.push(x, f); return bytes; },
    // a w x h render target (RGBA8 + 32-bit depth texture), cleared and drawn into once
    rt: (w, h) => { const c = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, c); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); const d = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, d); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, w, h); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0); gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, 1); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, 64, 64); sync(); keep.push(c, d, f); return w * h * 8; },
    // n distinct programs (a long fragment shader each, like a lit material), each drawn once
    progs: n => { for (let i = 0; i < n; i++) { let body = ''; for (let k = 0; k < 60; k++) body += `v = sin(v * ${(1.1 + k * 0.01 + i * 0.001).toFixed(4)} + vec4(${k}.0)) + texture(t, v.xy).zyxw;\n`; const f = `#version 300 es
precision highp float; uniform sampler2D t; out vec4 o; void main() { vec4 v = vec4(gl_FragCoord.xy, 0.0, 1.0);\n${body} o = v; }`; const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); gl.useProgram(p); gl.drawArrays(gl.POINTS, 0, 1); keep.push(p); } gl.useProgram(pr); sync(); return 0; },
    // n vertex buffers of `bytes` each (STATIC_DRAW), each drawn once
    vbufs: (n, bytes) => { for (let i = 0; i < n; i++) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(bytes), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.POINTS, 0, 1); keep.push(b); } sync(); return n * bytes; },
    // n index buffers (uint32) drawn with drawElements over all their indices
    ibufs: (n, bytes) => { const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(4 * 1024), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); for (let i = 0; i < n; i++) { const b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); const ix = new Uint32Array(bytes / 4); for (let k = 0; k < ix.length; k++) ix[k] = k & 1023; gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW); gl.drawElements(gl.TRIANGLES, ix.length - ix.length % 3, gl.UNSIGNED_INT, 0); keep.push(b); } sync(); return n * bytes; },
    // one uint16 index buffer of `bytes`, drawn n times in ranges of `count` indices from offsets 2 bytes off a 4-byte
    // boundary (each a different range), then once more over the same ranges
    ioff: (bytes, n, count, aligned) => { const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(4 * 1024), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); const b = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); const ix = new Uint16Array(bytes / 2); for (let k = 0; k < ix.length; k++) ix[k] = k & 1023; gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW); const step = Math.floor((ix.length - count) / n) & ~1; for (let r = 0; r < 2; r++) for (let i = 0; i < n; i++) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, (i * step + (aligned ? 0 : 1)) * 2); keep.push(b); sync(); return bytes; },
    // n textures uploaded from w x h 2D canvases (painted in the page's memory, willReadFrequently) the way three.js does
    // it: texStorage2D with a full mip chain, texSubImage2D from the canvas, generateMipmap
    canvas: (n, w, h, flipY, fmt) => { let s = 0; for (let i = 0; i < n; i++) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = `rgb(${i * 13 % 255},90,40)`; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillText('x' + i, 10, 10); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); const lv = Math.floor(Math.log2(Math.max(w, h))) + 1; gl.texStorage2D(gl.TEXTURE_2D, lv, fmt === 'rgba8' ? gl.RGBA8 : gl.SRGB8_ALPHA8, w, h); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.drawArrays(gl.POINTS, 0, 1); keep.push(t); c.width = c.height = 0; for (let k = 0; k < lv; k++) s += Math.max(1, w >> k) * Math.max(1, h >> k) * 4; } gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); sync(); return s; },
    // n draws in one go, each with its own values in a uniform array of `vec4s` (a lit material's uniforms are a few KB),
    // with a flush every `every` draws (0: none): does ANGLE's per-command-buffer uniform storage stay grown?
    draws: (n, vec4s, every) => { if (!window.uprog) { const f = `#version 300 es
precision highp float; uniform vec4 u[${vec4s}]; out vec4 o; void main() { vec4 s = vec4(0.0); for (int i = 0; i < ${vec4s}; i++) s += u[i]; o = s; }`; const p = window.uprog = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); window.uloc = gl.getUniformLocation(p, 'u'); window.ubuf = new Float32Array(vec4s * 4); } gl.useProgram(uprog); for (let i = 0; i < n; i++) { ubuf[0] = i; gl.uniform4fv(uloc, ubuf); gl.drawArrays(gl.POINTS, 0, 1); if (every && i % every === every - 1) gl.flush(); } gl.useProgram(pr); sync(); return 0; },
    // a texture of w x h, `levels` mip levels (texStorage2D), format, sampled once
    tex: (w, h, levels, fmt, gen) => { const F = { rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 4], srgb: [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, 4], r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE, 1], rg8: [gl.RG8, gl.RG, gl.UNSIGNED_BYTE, 2], r16f: [gl.R16F, gl.RED, gl.HALF_FLOAT, 2] }[fmt]; const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, F[0], w, h); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, F[1], F[2], new Uint8Array(w * h * F[3])); if (gen) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.drawArrays(gl.POINTS, 0, 1); sync(); keep.push(t); let s = 0; for (let i = 0; i < levels; i++) s += Math.max(1, w >> i) * Math.max(1, h >> i) * F[3]; return s; },
  };
});
const accel = async () => { await new Promise(r => setTimeout(r, 600)); const f = await footprint(pids.gpu); return f?.cats.accel || 0; };
const SIZES = process.argv.includes('--sizes');
 const FREE = process.argv.includes('--free');
const KEEP = process.argv.includes('--retain');
const IOFF = process.argv.includes('--ioff'), CANVAS = process.argv.includes('--canvas');
const DRAWS = process.argv.includes('--draws');
const CASES = DRAWS ? [['draws', 20000, 256, 0], ['idle'], ['draws', 20000, 256, 250], ['idle'], ['frames', 300, 400], ['draws', 20000, 256, 0], ['frames', 300, 400], ['frames', 300, 400], ['frames', 600, 400], ['idle']] : CANVAS ? [['canvas', 16, 1024, 1024, false, 'srgb'], ['canvas', 16, 1024, 1024, true, 'srgb'], ['canvas', 4, 2048, 2048, false, 'rgba8'], ['tex', 2048, 2048, 12, 'srgb', true]] : IOFF ? [['ioff', 8 << 20, 400, 6000, true], ['ioff', 8 << 20, 400, 6000, false], ['ioff', 8 << 20, 400, 6000, false]] : KEEP ? [['tex', 4096, 4096, 1, 'rgba8'], ['free'], ['vbufs', 4, 16 << 20], ['free'], ['att', 4096, 4096, 'color'], ['free'], ['att', 4096, 4096, 'color'], ['free'], ['att', 4096, 4096, 'depth'], ['free'], ['att', 4096, 4096, 'drb'], ['free'], ['tex', 4096, 4096, 1, 'rgba8'], ['free'], ['purge']] : FREE ? [['tex', 4096, 4096, 1, 'rgba8'], ['vbufs', 4, 16 << 20], ['free'], ['rt', 2884, 2041], ['free'], ['progs', 50], ['progs', 50]] : SIZES ? [17, 24, 32, 33, 48, 64, 65, 100, 128, 129, 192, 256, 257, 384, 512, 513, 768, 1024, 1025, 1536, 2049, 3072].map(k => ['vbufs', Math.max(4, Math.round(16384 / k)), k * 1024]) : [
  ['vbufs', 2000, 1024], ['vbufs', 2000, 4096], ['vbufs', 1000, 12288], ['vbufs', 1000, 20480], ['vbufs', 300, 65536], ['vbufs', 100, 262144], ['vbufs', 4, 16 << 20],
  ['ibufs', 1000, 4096], ['ibufs', 200, 65536], ['ibufs', 2, 16 << 20],
  ['tex', 2048, 2048, 1, 'rgba8'], ['tex', 2048, 2048, 12, 'rgba8', true], ['tex', 2048, 2048, 12, 'srgb', true], ['tex', 3005, 2101, 12, 'rgba8', true], ['tex', 3005, 2101, 12, 'rg8', true], ['tex', 2884, 2041, 1, 'r16f'], ['tex', 512, 512, 10, 'srgb', true],
];
let a0 = await accel();
console.log(`${engine}: GPU process IOAccelerator at start ${a0.toFixed(1)} MB`);
for (const c of CASES) {
  if (c[0] === 'purge') { const { webkitPurge } = await import('./lib.mjs'); await webkitPurge(3000); const a2 = await accel(); console.log(`low-memory signal                IOAccelerator ${(a2 - a0).toFixed(2)} MB`); a0 = a2; continue; }
  const asked = await h.page.evaluate(([k, ...a]) => cases[k](...a), c);
  const a1 = await accel();
  const later = c[0] === 'free' || c[0] === 'idle';
  if (later) await new Promise(r => setTimeout(r, 4000));
  const a2 = later ? await accel() : a1, mal = (await footprint(pids.gpu))?.mb;
  console.log(`${c.join(' ').padEnd(30)} asked ${(asked / 1048576).toFixed(2).padStart(7)} MB · IOAccelerator ${a2 - a0 >= 0 ? '+' : ''}${(a2 - a0).toFixed(2).padStart(7)} MB` + (asked ? ` (x${((a2 - a0) / (asked / 1048576)).toFixed(2)})` : '') + ` · GPU process ${mal?.toFixed(0)} MB`);
  if (later) { a0 = a2; continue; }
  a0 = a1;
}
await h.browser.close();
