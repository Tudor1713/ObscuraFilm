// The enlarger's picture, drawn with WebGL2: a photo or the current frame of a video in the roll's film,
// with the develop done per pixel. Developer spreads as a pool from where you touched: its edge wanders,
// bends the picture and catches the light, and behind it the dyes come up layer by layer (glsl.js). The film
// is SpektraLab's print of the photo once the darkroom has made it; until then, and for a playing video, it
// is the film's LUT with the film's grain (measured from SpektraLab) laid on, a new grain every video frame.
// `amount` is how strongly the film is laid over the picture; `view` is the part of the picture shown.
import { LUT_N } from './sims.js';
import { COLOR } from './glsl.js';

const N = LUT_N.toFixed(1);
const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D uSrc;
uniform sampler3D uLut;
uniform sampler2D uPrint;
uniform sampler2D uNoise;
uniform vec2 uSize;
uniform vec4 uView;
uniform vec2 uC;
uniform float uR, uFeather, uWet, uFrom, uTo, uPrintOn, uAmt, uMono, uRaw;
uniform vec3 uGrain;
uniform vec2 uGrainShape, uSeed;
uniform vec2 uSourceSize, uHaloRadii;
uniform vec3 uHaloNear, uHaloFar;
in vec2 vUv;
out vec4 o;
${COLOR}
vec2 at;     // where in the picture this pixel is
vec3 exposure(vec2 uv, float lod) { return decodeSRGB(textureLod(uSrc, uv, lod).rgb); }
// Two broad, mip-filtered kernels scatter exposure before the film LUT. This is a real-time
// approximation; still photographs are replaced by the engine's actual print below.
vec3 scatter(float radius) {
  float px = max(uSourceSize.x, uSourceSize.y) * radius;
  vec2 d = vec2(px) / uSourceSize;
  float lod = max(0.0, log2(max(1.0, px * .65)));
  vec3 b = exposure(at, lod) * 4.0;
  b += 2.0 * (exposure(at+vec2(d.x,0),lod)+exposure(at-vec2(d.x,0),lod)+exposure(at+vec2(0,d.y),lod)+exposure(at-vec2(0,d.y),lod));
  b += exposure(at+d,lod)+exposure(at-d,lod)+exposure(at+vec2(d.x,-d.y),lod)+exposure(at+vec2(-d.x,d.y),lod);
  return b / 16.0;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float value(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return value(p) * .54 + value(p * 2.1 + 7.3) * .29 + value(p * 4.3 + 19.1) * .17; }
void main() {
  vec2 px = vUv * uSize, away = px - uC;
  float unit = uFeather * 1.7, wander = 0.0, rim = 0.0;
  vec2 dir = normalize(away + 1e-4);
  if (uWet > 0.0) wander = (fbm(px / unit * 1.5 + uC * .013) - .5) * unit * .95;
  float d = length(away) + wander;
  float m = 1.0 - smoothstep(uR - uFeather, uR, d);
  if (uWet > 0.0) { float e = (d - uR + uFeather * .1) / (uFeather * .1); rim = exp(-e * e) * uWet; }
  at = uView.xy + (vUv - .5 - dir * rim * uFeather * .045 / uSize) * uView.zw;

  vec3 s = texture(uSrc, at).rgb;
  vec3 graded = s;
  if (uPrintOn < 1.0 && any(greaterThan(uHaloNear+uHaloFar,vec3(0.0)))) {
    vec3 e = decodeSRGB(s) * (vec3(1.0)-uHaloNear-uHaloFar);
    e += uHaloNear * scatter(uHaloRadii.x) + uHaloFar * scatter(uHaloRadii.y);
    graded = encodeSRGB(e);
  }
  vec3 film = texture(uLut, clamp(graded, 0.0, 1.0) * (${N} - 1.0) / ${N} + 0.5 / ${N}).rgb;
  // grain: unit gaussian noise per pixel, three layers partly shared (one for black and white film),
  // scaled by how grainy the film is at this output level
  vec4 n = (texture(uNoise, (gl_FragCoord.xy + uSeed) / 256.0) - 0.5) * 8.0;
  vec3 g = uMono > 0.5 ? vec3(n.a) : n.rgb * 0.866 + n.a * 0.5;
  vec3 q = (film - uGrainShape.x) / uGrainShape.y;
  film = clamp(film + g * uGrain * exp(-q * q), 0.0, 1.0);
  film = mix(film, texture(uPrint, at).rgb, uPrintOn);
  film = mix(uMono > 0.5 ? silver(s) : s, film, uAmt);      // as in film.js: black and white stays so

  vec3 c = develop(silver(s), film, mix(uFrom, uTo, m));
  c = mix(c, s, uRaw);
  float lit = dot(dir, vec2(-.6, -.8));
  c += rim * (max(lit, 0.0) * .2 - max(-lit, 0.0) * .1 + .03);
  o = vec4(c, 1.0);
}`;

// 256 x 256 of independent unit gaussians, four to a texel, stored as 0.5 + n / 8
function noise() {
  const d = new Uint8Array(256 * 256 * 4);
  let seed = 0x2545f491;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) + 0.5) / 4294967296;
  for (let i = 0; i < d.length; i += 2) {
    const r = Math.sqrt(-2 * Math.log(rnd())), t = 2 * Math.PI * rnd();
    d[i] = Math.max(0, Math.min(255, Math.round((0.5 + r * Math.cos(t) / 8) * 255)));
    d[i + 1] = Math.max(0, Math.min(255, Math.round((0.5 + r * Math.sin(t) / 8) * 255)));
  }
  return d;
}

const UNIFORMS = ['uSrc', 'uLut', 'uPrint', 'uNoise', 'uSize', 'uView', 'uC', 'uR', 'uFeather', 'uWet', 'uFrom', 'uTo', 'uPrintOn', 'uAmt', 'uMono', 'uRaw',
  'uGrain', 'uGrainShape', 'uSeed', 'uSourceSize', 'uHaloRadii', 'uHaloNear', 'uHaloFar'];

export class Grader {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = this.prog = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, 'aPos');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(UNIFORMS.map(n => [n, gl.getUniformLocation(p, n)]));
    gl.uniform1i(this.u.uSrc, 0);
    gl.uniform1i(this.u.uLut, 1);
    gl.uniform1i(this.u.uPrint, 2);
    gl.uniform1i(this.u.uNoise, 3);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const tex2d = (unit, filter, wrap) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter === gl.LINEAR ? gl.LINEAR_MIPMAP_LINEAR : filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      if (aniso && filter === gl.LINEAR) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      return t;
    };
    this.src = tex2d(0, gl.LINEAR, gl.CLAMP_TO_EDGE);
    this.print = tex2d(2, gl.LINEAR, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.noise = tex2d(3, gl.NEAREST, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise());
    this.lut = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_3D, k, v);
    // develop state: `from` ahead of the developer, `to` behind it (0 = silver only, 1 = the film's colour);
    // `wet` is how much of the pool's edge still shows
    this.dev = { from: 0, to: 0, x: 0, y: 0, r: 0, wet: 0 };
    this.view = { x: 0.5, y: 0.5, w: 1, h: 1 };
    this.el = null;
    this.printOn = 0;     // how far SpektraLab's print has faded in over the LUT
    this.amount = 1;
    this.raw = 0;         // 1 = the picture as it came, for comparison
    this.grain = null;
    this.halation = null;
    this.seed = [0, 0];
  }

  // how wide the developer's edge is, in canvas pixels
  get feather() { return Math.min(this.canvas.width, this.canvas.height) * 0.34; }

  setLut(data) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, LUT_N, LUT_N, LUT_N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  // { amp: [r, g, b], mu, w, mono } from sims.js, or null for none
  setGrain(g) { this.grain = g; }

  setHalation(h) { this.halation = h; }

  // the print of the photo now showing, or null while there is none
  setPrint(im) {
    this.printOn = 0;
    if (!im) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.print);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  // a decoded <img> or a playing <video>; a video is re-read on every draw
  setSource(el) {
    this.el = el;
    this.seed = [Math.random() * 256, Math.random() * 256];
    this.upload();
  }

  upload() {
    const gl = this.gl, el = this.el;
    if (!el || (el.tagName === 'VIDEO' && el.readyState < 2)) return false;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
    gl.generateMipmap(gl.TEXTURE_2D);
    return true;
  }

  size(w, h) {
    const c = this.canvas;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  draw() {
    const gl = this.gl, c = this.canvas, d = this.dev, v = this.view, g = this.grain, h = this.halation;
    if (this.el?.tagName === 'VIDEO' && this.upload()) this.seed = [Math.random() * 256, Math.random() * 256];
    gl.viewport(0, 0, c.width, c.height);
    gl.uniform2f(this.u.uSize, c.width, c.height);
    gl.uniform4f(this.u.uView, v.x, v.y, v.w, v.h);
    gl.uniform2f(this.u.uC, d.x, d.y);
    gl.uniform1f(this.u.uR, d.r);
    gl.uniform1f(this.u.uFeather, this.feather);
    gl.uniform1f(this.u.uWet, d.wet);
    gl.uniform1f(this.u.uFrom, d.from);
    gl.uniform1f(this.u.uTo, d.to);
    gl.uniform1f(this.u.uPrintOn, this.printOn);
    gl.uniform1f(this.u.uAmt, this.amount);
    gl.uniform1f(this.u.uRaw, this.raw);
    gl.uniform3fv(this.u.uGrain, g ? g.amp : [0, 0, 0]);
    gl.uniform2f(this.u.uGrainShape, g ? g.mu : 0.5, g ? g.w : 1);
    gl.uniform1f(this.u.uMono, g?.mono ? 1 : 0);
    gl.uniform2f(this.u.uSeed, this.seed[0], this.seed[1]);
    gl.uniform2f(this.u.uSourceSize, this.el?.videoWidth || this.el?.naturalWidth || this.el?.width || 1, this.el?.videoHeight || this.el?.naturalHeight || this.el?.height || 1);
    gl.uniform3fv(this.u.uHaloNear, h?.near || [0,0,0]);
    gl.uniform3fv(this.u.uHaloFar, h?.far || [0,0,0]);
    gl.uniform2fv(this.u.uHaloRadii, h?.radii || [0,0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
