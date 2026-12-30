import * as THREE from '../vendor/three.module.js';

// The room the shelf hangs in: what the cans reflect, the sun through the window and the leaves outside it,
// the plastered wall, the oak shelves, and the light table a roll is opened on.

export const SUN_DIR = new THREE.Vector3(-0.55, 0.45, 0.7).normalize();
export const WALL_Z = -3.45, PLANK_D = 4.35, PLANK_T = 0.92;

const NOISE = /* glsl */`
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float value(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * value(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= 0.5; } return s; }
`;

// draws a fragment shader into a texture, once
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
quad.frustumCulled = false;
const flat = new THREE.Scene().add(quad), flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
function drawTo(renderer, target, material) {
  const old = renderer.getRenderTarget();
  quad.material = material;
  renderer.setRenderTarget(target);
  renderer.render(flat, flatCam);
  renderer.setRenderTarget(old);
}
// half floats: a relief kept in 8 bits lights up as contour lines
function bake(renderer, w, h, frag, wrap) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, wrapS: wrap[0], wrapT: wrap[1], depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  rt.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const m = new THREE.ShaderMaterial({ vertexShader: FULL, fragmentShader: frag, depthTest: false, depthWrite: false });
  drawTo(renderer, rt, m);
  m.dispose();
  return rt.texture;
}

// ---------------------------------------------------------------- reflections
// A dim room with one tall window: six panes behind glazing bars, on the sun's side. On a cylinder it turns
// into the narrow upright highlight a real can carries; the dark round the camera keeps the blacks black.
export function roomEnvironment(renderer) {
  const s = new THREE.Scene();
  const lit = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide });
  const at = (geo, mat, az, el, d) => {          // azimuth from the camera towards +x, elevation, distance
    const m = new THREE.Mesh(geo, mat), c = Math.cos(el);
    m.position.set(Math.sin(az) * c * d, Math.sin(el) * d, Math.cos(az) * c * d);
    m.lookAt(0, 0, 0);
    s.add(m);
    return m;
  };
  const shell = new THREE.Mesh(new THREE.SphereGeometry(30, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main() { vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    // the wall behind is warm and lit, the ceiling pale, the floor oak, and the side the camera is on dark
    fragmentShader: `varying vec3 vP; void main() {
      vec3 c = mix(vec3(0.20, 0.17, 0.14), vec3(1.05, 0.93, 0.78), smoothstep(0.35, -0.75, vP.z));
      c = mix(c, vec3(0.95, 0.9, 0.82), smoothstep(0.35, 0.95, vP.y) * 0.8);
      c = mix(c, vec3(0.42, 0.29, 0.17), smoothstep(-0.12, -0.6, vP.y) * 0.85);
      gl_FragColor = vec4(c, 1.0); }`,
  }));
  s.add(shell);
  const pane = lit(17, 15.4, 13.2), W = 1.62, H = 2.5, gap = 0.26;
  const win = new THREE.Group();
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, H), pane);
    m.position.set((i - 0.5) * (W + gap), (j - 1) * (H + gap), 0);
    win.add(m);
  }
  const az = Math.atan2(SUN_DIR.x, SUN_DIR.z);
  win.position.set(Math.sin(az) * 10, 3.1, Math.cos(az) * 10);
  win.lookAt(0, 1.2, 0);
  s.add(win);
  at(new THREE.PlaneGeometry(3.4, 12), lit(1.9, 1.72, 1.45), 1.35, 0.1, 11);   // the far wall, bounced light
  at(new THREE.PlaneGeometry(1.1, 9), lit(2.6, 2.4, 2.1), -1.42, 0.12, 11);    // a door ajar
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0, 0.1, 100, { size: 512 });
  pm.dispose();
  return rt.texture;
}

// ---------------------------------------------------------------- the sun and the leaves
// One far spotlight throws the soft shadows and, through its `map`, the window's glazing bars and the leaves
// outside. The leaves are three painted layers, each out of focus by its distance; composing them into the
// map on the GPU lets the wind move them.
let seed = 20240527;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function leaves(blur, list, S = 1024) {
  const layer = document.createElement('canvas'), g = layer.getContext('2d');
  layer.width = layer.height = S;
  g.fillStyle = g.strokeStyle = '#000';
  g.lineCap = 'round';
  const leaf = (x, y, len, a) => {
    const wid = len * (0.19 + rnd() * 0.12), bend = (rnd() - 0.5) * len * 0.22;
    g.save(); g.translate(x, y); g.rotate(a);
    g.beginPath(); g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.18, -wid * 1.1, len * 0.62, -wid + bend, len, bend);
    g.bezierCurveTo(len * 0.6, wid * 0.8 + bend, len * 0.2, wid * 1.05, 0, 0);
    g.fill(); g.restore();
  };
  const branch = (x0, y0, cx, cy, x1, y1, len, twig = 0) => {
    g.lineWidth = len * 0.055;
    g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
    const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / (len * 0.36));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * y0 + 2 * u * t * cy + t * t * y1;
      const a = Math.atan2(2 * u * (cy - y0) + 2 * t * (y1 - cy), 2 * u * (cx - x0) + 2 * t * (x1 - cx));
      const side = i % 2 ? 1 : -1, l = len * (0.7 + rnd() * 0.55) * (1 - t * 0.35);
      if (twig && i % 3 === 1 && t < 0.85) {
        const ta = a + side * (0.55 + rnd() * 0.4), tl = len * (2.2 + rnd() * 1.4);
        branch(x, y, x + Math.cos(ta) * tl * 0.5, y + Math.sin(ta) * tl * 0.5 + len * 0.3, x + Math.cos(ta) * tl, y + Math.sin(ta) * tl + len * 0.8, len * 0.8);
      }
      leaf(x, y, l, a + side * (0.55 + rnd() * 0.55));
      if (rnd() > 0.5) leaf(x, y, l * 0.8, a - side * (0.5 + rnd() * 0.5));
    }
    leaf(x1, y1, len * 0.8, Math.atan2(y1 - cy, x1 - cx));
  };
  for (const b of list) branch(...b);
  const c = document.createElement('canvas'), o = c.getContext('2d');
  c.width = c.height = S;
  o.filter = `blur(${blur}px)`;
  o.drawImage(layer, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}

export class Sun {
  constructor(renderer, scene) {
    this.renderer = renderer;
    // the wall sees roughly x 100..800 and y 150..800 of the map (measured with a projected grid)
    this.mat = new THREE.ShaderMaterial({
      vertexShader: FULL, depthTest: false, depthWrite: false,
      uniforms: {
        uFar: { value: leaves(17, [[-20, 330, 170, 250, 400, 380, 82, 1], [520, 1040, 600, 860, 760, 800, 84, 1], [-20, 880, 120, 800, 300, 800, 90, 1]]) },
        uMid: { value: leaves(7, [[-20, 250, 180, 150, 420, 260, 66, 1], [180, 1040, 250, 860, 430, 770, 66, 1], [-20, 560, 90, 540, 200, 610, 62]]) },
        uNear: { value: leaves(2.6, [[60, 130, 190, 130, 330, 250, 44, 1], [640, 1000, 690, 850, 800, 780, 42, 1]]) },
        uT: { value: 0 }, uWind: { value: 1 },
      },
      fragmentShader: /* glsl */`
        varying vec2 vUv; uniform sampler2D uFar, uMid, uNear; uniform float uT, uWind;
        float layer(sampler2D m, float a, vec2 o, vec2 pivot) {
          vec2 p = vUv - pivot; float c = cos(a), s = sin(a);
          return texture2D(m, vec2(c * p.x - s * p.y, s * p.x + c * p.y) + pivot + o).a;
        }
        // a glazing bar: soft, because the window is a few metres from the shelf
        float bar(float x, float at, float w, float soft) { return 1.0 - smoothstep(w - soft, w + soft, abs(x - at)); }
        void main() {
          float t = uT, w = uWind;
          float far = layer(uFar, sin(t * 0.41) * 0.010 * w, vec2(sin(t * 0.33), cos(t * 0.27)) * 0.006 * w, vec2(0.0, 0.9));
          float mid = layer(uMid, sin(t * 0.63 + 1.3) * 0.016 * w, vec2(sin(t * 0.52 + 2.0), cos(t * 0.44)) * 0.006 * w, vec2(0.0, 0.8));
          float near = layer(uNear, sin(t * 0.87 + 0.4) * 0.024 * w, vec2(sin(t * 0.71), cos(t * 0.6 + 1.0)) * 0.005 * w, vec2(0.05, 0.9));
          float l = (1.0 - far * 0.50) * (1.0 - mid * 0.60) * (1.0 - near * 0.48);
          l *= 1.0 - 0.34 * bar(vUv.x, 0.438, 0.012, 0.012);
          l *= 1.0 - 0.34 * bar(vUv.y, 0.545, 0.011, 0.011);
          vec3 c = mix(vec3(0.93, 0.965, 1.0), vec3(1.0), l) * l;        // shade is a touch cooler than sun
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.rt = new THREE.WebGLRenderTarget(1024, 1024, { type: THREE.HalfFloatType, depthBuffer: false });
    const l = this.light = new THREE.SpotLight(0xffead0, 1, 0, 0.21, 0.35, 0);
    l.map = this.rt.texture;
    l.castShadow = true;
    l.shadow.mapSize.set(4096, 4096);
    l.shadow.camera.near = 60;
    l.shadow.camera.far = 180;
    l.shadow.radius = 5.7;       // a 12-texel box: three periods of the film's 4x4 dither, which then cancels out
    l.shadow.blurSamples = 20;
    l.shadow.bias = -0.0016;
    l.shadow.normalBias = 0.02;
    scene.add(l, l.target);
    this.t = 4; this.wind = 0;
    this.draw();
  }
  draw() {
    this.mat.uniforms.uT.value = this.t;
    drawTo(this.renderer, this.rt, this.mat);
  }
  aim(target) {
    this.light.target.position.copy(target);
    this.light.position.copy(target).addScaledVector(SUN_DIR, 115);
  }
  // the breeze: it gets up when you are about and dies away; true while the leaves still move
  step(dt, gust) {
    this.wind += (gust - this.wind) * (1 - Math.exp(-dt * (gust > this.wind ? 0.9 : 0.6)));
    if (this.wind < 0.012) { this.wind = 0; return false; }
    this.t += dt * this.wind;
    this.draw();
    return true;
  }
}

// ---------------------------------------------------------------- wall and shelves
// Lime plaster, floated by hand: r fine sand, g slow mottling, b broad trowel arcs, a relief. One tile,
// mirrored, read at two scales so it never repeats in view
const PLASTER = /* glsl */`
varying vec2 vUv;
${NOISE}
void main() {
  vec2 p = vUv * 24.0;
  float sand = value(p * 42.0) * 0.6 + value(p * 21.0 + 5.0) * 0.4;
  float mott = fbm(p * 0.32 + 11.0);
  vec2 q = p + (vec2(value(p * 0.22), value(p * 0.22 + 9.0)) - 0.5) * 9.0;
  float trowel = value(vec2(q.x * 0.34 + q.y * 0.22, q.y * 0.85 - q.x * 0.2)) * 0.62 + value(vec2(q.x * 0.8 - q.y * 0.4, q.y * 1.9 + q.x * 0.5) + 4.0) * 0.38;
  float relief = trowel * 0.55 + fbm(p * 0.9) * 0.4 + sand * 0.018;
  gl_FragColor = vec4(sand, mott, trowel, relief);
}`;

export function makeWall(renderer, env) {
  const plaster = bake(renderer, 2048, 2048, PLASTER, [THREE.MirroredRepeatWrapping, THREE.MirroredRepeatWrapping]);
  const mat = new THREE.MeshStandardMaterial({ color: 0xefe9df, roughness: 0.97, envMap: env, envMapIntensity: 0.4 });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uPlaster = { value: plaster };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = position.xy;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vWall; uniform sampler2D uPlaster;')
      .replace('#include <map_fragment>', `
        vec2 wp = vWall / 24.0 + vec2(0.21, 0.37);
        vec4 pl = texture2D(uPlaster, wp) - 0.5;
        float slow = texture2D(uPlaster, wp * 0.21 + 0.4).g - 0.5;
        diffuseColor.rgb *= 1.0 + pl.r * 0.035 + pl.b * 0.07 + pl.g * 0.05 + slow * 0.1;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.012, 1.0, 0.976), clamp(0.5 - pl.b - slow, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', `
        float h0 = texture2D(uPlaster, wp).a, e = 0.0022;
        vec2 dh = vec2(texture2D(uPlaster, wp + vec2(e, 0.0)).a, texture2D(uPlaster, wp + vec2(0.0, e)).a) - h0;
        normal = normalize(normal + vec3(-dh, 0.0) * 1.35);`);
  };
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(400, 260), mat);
  wall.position.z = WALL_Z;
  wall.receiveShadow = true;
  wall.renderOrder = -50;
  return wall;
}

// Solid oak, glued up from staves about 1.1 cm wide: growth rings, open pores, the odd ray fleck.
// u runs 40 units along the shelf, v 6.4 units round its section (top, nosing, front)
export const OAK_L = 40, OAK_V = 6.4;
const OAK = /* glsl */`
varying vec2 vUv;
${NOISE}
void main() {
  vec2 p = vUv * vec2(${OAK_L.toFixed(1)}, ${OAK_V.toFixed(1)});
  float w = 1.16, row = floor(p.y / w), joint = abs(fract(p.y / w) - 0.5) * w * 2.0;
  float id = row * 7.0 + 1.0;
  float r1 = hash(vec2(id, 1.7)), r2 = hash(vec2(id, 9.1)), r3 = hash(vec2(id, 4.4));
  vec2 q = vec2(p.x + r1 * 50.0, p.y + r2 * 8.0);
  // rings: mostly straight, on some staves opening into a cathedral
  float cx = q.x * 0.06 + (r3 - 0.5) * 2.0, cy = (fract(p.y / w) - 0.5) * w - (r1 - 0.5) * 0.7;
  float arch = sqrt(cy * cy * 9.0 + cx * cx * 0.5) * step(0.52, r3) + (cy * 2.4 + q.x * (r2 - 0.5) * 0.05) * step(r3, 0.52);
  float ring = arch * (3.2 + r2 * 1.8) + fbm(vec2(q.x * 0.10, q.y * 1.3)) * 1.5 + fbm(vec2(q.x * 0.6, q.y * 5.0)) * 0.22;
  float f = fract(ring), late = smoothstep(0.42, 0.93, f) * (1.0 - smoothstep(0.93, 1.0, f));
  float early = 1.0 - smoothstep(0.0, 0.34, f);
  float fibre = value(vec2(q.x * 2.2, q.y * 95.0)) * 0.6 + value(vec2(q.x * 5.0, q.y * 190.0)) * 0.4;
  float pore = smoothstep(0.73, 0.86, value(vec2(q.x * 5.5, q.y * 62.0))) * (0.22 + early * 0.78);
  float fleck = smoothstep(0.80, 0.9, value(vec2(q.x * 1.3 + q.y * 2.0, q.y * 9.0))) * smoothstep(0.45, 0.6, r1);
  vec3 c = mix(vec3(0.905, 0.775, 0.605), vec3(0.80, 0.645, 0.455), late * 0.62);
  c *= 0.955 + fibre * 0.075;
  c = mix(c, vec3(0.60, 0.445, 0.285), pore * 0.42);
  c = mix(c, vec3(0.95, 0.85, 0.70), fleck * 0.24);
  c *= mix(vec3(0.945, 0.93, 0.905), vec3(1.03, 1.025, 1.02), r2);
  c *= 1.0 - 0.16 * smoothstep(0.022, 0.0, w - joint);
  gl_FragColor = vec4(pow(c, vec3(2.2)), 0.42 + pore * 0.3 + late * 0.06);
}`;

// a shelf w long: its section has eased front edges, so the light rolls over them
function plankGeometry(w, v0) {
  const D = PLANK_D, T = PLANK_T, r = 0.075, pts = [];      // [z, y, nz, ny]
  pts.push([0, 0, 0, 1], [D * 0.5, 0, 0, 1]);
  for (let i = 0; i <= 5; i++) { const a = i / 5 * Math.PI / 2; pts.push([D - r + Math.sin(a) * r, -r + Math.cos(a) * r, Math.sin(a), Math.cos(a)]); }
  for (let i = 0; i <= 5; i++) { const a = i / 5 * Math.PI / 2; pts.push([D - r + Math.cos(a) * r, -T + r - Math.sin(a) * r, Math.cos(a), -Math.sin(a)]); }
  pts.push([0, -T, 0, -1]);
  const pos = [], nor = [], uv = [], idx = [];
  let v = v0;
  pts.forEach((p, i) => {
    if (i) v += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) / OAK_V;
    for (const s of [-1, 1]) { pos.push(s * w / 2, p[1], p[0]); nor.push(0, p[3], p[2]); uv.push((s * w / 2) / OAK_L + 0.5, v); }
    if (i) { const a = i * 2; idx.push(a - 2, a, a - 1, a - 1, a, a + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

let oakMat;
export function makePlank(renderer, env, w, row) {
  oakMat ||= new THREE.MeshPhysicalMaterial({
    map: bake(renderer, 4096, 1024, OAK, [THREE.MirroredRepeatWrapping, THREE.RepeatWrapping]),
    roughness: 0.56, clearcoat: 0.16, clearcoatRoughness: 0.42, envMap: env, envMapIntensity: 0.4,
  });
  const board = new THREE.Mesh(plankGeometry(w, row * 0.37), oakMat);
  board.castShadow = board.receiveShadow = true;
  return board;
}
export const houseMaterials = () => oakMat ? [oakMat] : [];

// contact darkening where a shelf meets the wall, above and below it
export function aoMaterial() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
  for (let i = 0; i <= 12; i++) gr.addColorStop(i / 12, `rgba(26,14,4,${(0.62 * (1 - i / 12) ** 2.4).toFixed(4)})`);
  g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
  return new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(c), depthWrite: false, transparent: false, opacity: 0.62,
    blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

// ---------------------------------------------------------------- the light table
const OVER = { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, transparent: false };

// Opening a roll turns the house lights down: the veil lays a picture of the shelf over the shelf, thrown
// out of focus and dimmed, so the room stays there behind the light table.
export class Dusk {
  constructor(scene) {
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 4 });
    const m = this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { uShot: { value: this.rt.texture }, uRes: { value: new THREE.Vector2(1, 1) }, uAlpha: { value: 0 }, uBlur: { value: 0 }, uDim: { value: 1 }, uGlow: { value: 0 } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D uShot; uniform vec2 uRes; uniform float uAlpha, uBlur, uDim, uGlow;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          vec2 uv = gl_FragCoord.xy / uRes;
          float R = uBlur * uRes.y, lod = max(0.0, log2(max(1.0, R * 0.34)) - 1.0), n = 0.0;
          vec3 c = vec3(0.0);
          for (int i = 0; i < 22; i++) {                 // a round, even disc of confusion
            float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 22.0);
            vec3 s = textureLod(uShot, uv + vec2(cos(a), sin(a)) * r * R / uRes, lod).rgb;
            float w = 1.0 + dot(s, vec3(0.6)); c += s * w; n += w;
          }
          c /= n;
          float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(mix(vec3(y), c, 0.72) * vec3(1.0, 0.865, 0.79), c, uDim) * uDim;
          vec2 q = (uv - vec2(0.44, 0.52)) * vec2(1.0, 1.25);
          c *= mix(1.0 - dot(q, q) * 1.1, 1.0, uDim);
          c += vec3(1.0, 0.88, 0.74) * uGlow * 0.017 * exp(-pow(abs(uv.y - 0.5) * 3.1, 1.6)) * (1.0 - 0.5 * uv.x);   // the table lights the room a little
          gl_FragColor = vec4(c, uAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 160.0;
        }`,
      depthTest: false, depthWrite: false, ...OVER,
    }));
    m.frustumCulled = false;
    m.renderOrder = 5;
    m.visible = false;
    m.onAfterRender = r => r.clearDepth();       // the opened can and its film draw above everything shelved
    scene.add(m);
  }
  get u() { return this.mesh.material.uniforms; }
  resize(size) {
    this.u.uRes.value.copy(size);
    this.rt.setSize(Math.max(2, Math.round(size.x / 2)), Math.max(2, Math.round(size.y / 2)));
  }
  // photograph the shelf as it stands (the caller hides what should not be in the picture)
  shoot(renderer, scene, camera) {
    const vis = this.mesh.visible;
    this.mesh.visible = false;
    renderer.setRenderTarget(this.rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.mesh.visible = vis;
  }
}

// a slim light box: opal acrylic in a thin dark frame, its light spilling past the edges
export function makePanel() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { uSize: { value: new THREE.Vector2(1, 1) }, uBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uOn: { value: 0 } },
    vertexShader: 'uniform vec2 uSize; varying vec2 vP; void main() { vP = (uv - 0.5) * uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform vec2 uSize; uniform vec4 uBox; uniform float uOn; varying vec2 vP;
      float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec2 p = vP - uBox.xy;
        float d = box(p, uBox.zw, 0.09), aa = fwidth(d);
        float on = smoothstep(0.0, 1.0, uOn);
        // the tube warms up from its left end
        float run = smoothstep(0.0, 0.35, uOn * 1.35 - (p.x / uBox.z * 0.5 + 0.5) * 0.35);
        float inside = 1.0 - smoothstep(-aa, aa, d);
        float edge = smoothstep(0.0, 1.1, -d);
        vec3 opal = mix(vec3(0.965, 0.915, 0.835), vec3(1.0, 0.985, 0.952), edge);
        float bezel = (1.0 - smoothstep(-aa, aa, d - 0.05)) * smoothstep(-aa, aa, d);
        float lip = smoothstep(0.0, 0.02, d) * (1.0 - smoothstep(0.02, 0.05, d));
        vec3 frame = mix(vec3(0.085, 0.075, 0.066), vec3(0.34, 0.30, 0.25), lip * 0.7 + step(0.0, p.y) * 0.1);
        float out_ = max(d - 0.05, 0.0);
        float glow = (exp(-out_ * 1.5) * 0.22 + exp(-out_ * 0.42) * 0.11) * run;
        vec3 c = opal; float a = inside * run;
        c = mix(c, frame, bezel); a = mix(a, on, bezel);
        float g = glow * (1.0 - max(inside, bezel));
        c = mix(vec3(1.0, 0.84, 0.66), c, step(0.0001, max(inside, bezel)));
        a = max(a, g);
        gl_FragColor = vec4(c + (hash(gl_FragCoord.xy) - 0.5) / 200.0, a);
      }`,
    depthTest: false, depthWrite: false, ...OVER,
  }));
  m.renderOrder = 6;
  m.frustumCulled = false;
  m.visible = false;
  return m;
}
