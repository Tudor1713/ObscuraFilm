import * as THREE from '../vendor/three.module.js';
import { STOCKS, EXPOSURES, KIND_LABEL, stockById, loadLabelFonts } from './stocks.js';
import { Canister, FILM_YC, MOUTH, EXIT_HEADING } from './canister.js';
import { Film, LEADER, PITCH, FILM_W, lutTexture } from './film.js';
import { Sun, Dusk, SUN_DIR, WALL_Z, PLANK_D, PLANK_T, roomEnvironment, makeWall, makePlank, makePanel, houseMaterials, aoMaterial } from './room.js';
import { SIMS, GROUPS, simOf, simById, lutData, gradePixels, grainOf, halationOf } from './sims.js';
import { Grader } from './grade.js';
import { printOf, dropPrints, forgetPrints } from './prints.js';
import * as store from './store.js';
import { Sound } from './sound.js';
import { Lightbox } from './lightbox.js';
import { Recorder } from './recorder.js';
import { prologue } from './prologue.js';

const $ = s => document.querySelector(s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);
const ease = {
  inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  out: t => 1 - (1 - t) ** 3,
  sine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  carry: t => 1 - (1 - t) ** 2.7 * (1 + 2.7 * t),    // something picked up: away at once, long in settling
};
// easings built from a speed curve: up to speed by `a`, an even run, slowing from `b`
function profile(a, b, pw) {
  const N = 200, acc = [0];
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    acc.push(acc[i - 1] + smooth(0, a, t) * (1 - smooth(b, 1, t)) ** pw);
  }
  return t => { const f = clamp(t, 0, 1) * N, i = Math.floor(f); return lerp(acc[i], acc[Math.min(N, i + 1)], f - i) / acc[N]; };
}
const glide = profile(0.2, 0.42, 1.25);   // a hand pulling film: a firm start, a long even draw, an unhurried stop
const reel = profile(0.1, 0.55, 1.7);     // cranking it back: takes up at once, winds evenly, eases as the leader arrives

const SLOT = 5.25, SHELF_GAP = 8.3, CAN_Z = -0.5;
const TAG_H = 28;    // css px of a tag card at scale 1
const PLANK_FRONT = WALL_Z + PLANK_D;
const STUB = { p: 4.2, curl: 2.05, curlLen: 3.1 };
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
// ---------------------------------------------------------------- renderer & stage
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e0d0c);
const ENV = roomEnvironment(renderer);
scene.environment = ENV;
const camera = new THREE.PerspectiveCamera(24, innerWidth / innerHeight, 1, 500);

const sun = new Sun(renderer, scene);
const sky = new THREE.HemisphereLight(0xf6f1ea, 0xcdb592, 0);
scene.add(sky);
// what the light table throws back on the can beside it; off until a roll is opened
const spill = [new THREE.DirectionalLight(0xfff0da, 0), new THREE.DirectionalLight(0xffe2bd, 0)];
spill[0].position.set(-1, 0.05, -0.22);
spill[1].position.set(0.9, 0.35, -0.75);
scene.add(...spill);
const wall = makeWall(renderer, ENV);
scene.add(wall);
const dusk = new Dusk(scene);
const panel = makePanel();
scene.add(panel);
const aoMat = aoMaterial();

// The light, as three dials: the day outside, the lamps of the light table, and how much the cans mirror
// of the room. day 1 / table 0 is the shelf; day low / table 1 is a roll on the table.
const light = { day: 1, table: 0, mirror: 1, bounce: 1 };
function setLight(o) {
  Object.assign(light, o);
  const { day, table, mirror, bounce } = light;
  sun.light.intensity = 2.55 * day;
  sky.intensity = 0.2 * day;
  scene.environmentIntensity = 0.5 * mirror;
  for (const m of [wall.material, ...houseMaterials()]) m.envMapIntensity = 0.42 * bounce;
  spill[0].intensity = 2.6 * table;
  spill[1].intensity = 0.7 * table;
}

// ---------------------------------------------------------------- state
let mode = 'boot';           // boot | shelf | opening | open | closing
let canisters = [];
let active = null, hover = null, hoverSeg = null;
const rolls = new Map(), photos = new Map();
const L = { cols: 0, rows: 0, bounds: null, planks: [] };
const still = { t: 99 };      // seconds since you last moved; the breeze and the controls go by it
const view = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
const par = { x: 0, y: 0, tx: 0, ty: 0 };
const stage = new THREE.Vector3();
const pull = { target: 0, min: 0, max: 0, start: 0, sigCenter: 0, visW: 16, drag: null, lastInput: -1, lastP: 0, tick: 0 };
const sound = new Sound();
let clock = 0;

// ---------------------------------------------------------------- tweens & loop
const tweens = new Set();
let hurry = 1;        // the prologue runs this many times faster once you want to get on
function tween(dur, fn, { delay = 0, ease: e = x => x } = {}) {
  return new Promise(res => { tweens.add({ t: -delay, dur, fn, e, res }); kick(); });
}
function stepTweens(dt) {
  for (const tw of [...tweens]) {
    tw.t += dt * hurry;
    if (tw.t < 0) continue;
    const k = Math.min(1, tw.t / tw.dur);
    tw.fn(tw.e(k), k);
    if (k >= 1) { tweens.delete(tw); tw.res(); }
  }
}

let running = false, frozen = false, lastT = 0, awake = 0;
function kick() {
  if (running || frozen) return;
  running = true;
  lastT = performance.now();
  requestAnimationFrame(loop);
}
function loop(t) {
  if (frozen || (document.hidden && !recorder.on)) { running = false; return; }
  const dt = clamp((t - lastT) / 1000, 0.0001, 0.05);
  lastT = t;
  let moving = false;
  try {
    moving = step(dt);
    render();
  } catch (e) {
    console.error(e);   // keep the loop alive; one bad frame must not freeze the shelf
  }
  awake = moving ? 0.35 : awake - dt;
  if (tweens.size || awake > 0) requestAnimationFrame(loop);
  else running = false;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });

let shadowsDirty = true;
function render() {
  if (shadowsDirty) { renderer.shadowMap.needsUpdate = true; shadowsDirty = false; }
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- layout
function layout(force = false) {
  const cols = innerWidth / innerHeight >= 1.42 ? 6 : 4;
  if (cols === L.cols && !force) return false;
  const rows = Math.ceil(canisters.length / cols);
  L.cols = cols; L.rows = rows;
  canisters.forEach((c, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    c.slot = new THREE.Vector3((col - (cols - 1) / 2) * SLOT, (rows - 1 - row) * SHELF_GAP, CAN_Z);
    c.order = col + row * 0.6;
    if (c !== active) c.root.position.copy(c.slot);
  });
  for (const p of L.planks) { scene.remove(p); p.geometry.dispose(); }
  L.planks = [];
  const w = 110;                               // past both sides of any window
  const ao = (pw, ph, x, y, z, rx, flip) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), aoMat);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, flip ? Math.PI : 0);
    m.renderOrder = 0.7;
    scene.add(m);
    L.planks.push(m);
  };
  for (let r = 0; r < rows; r++) {
    const y = r * SHELF_GAP;
    const m = makePlank(renderer, ENV, w, r);
    m.position.set(0, y, WALL_Z);
    scene.add(m);
    L.planks.push(m);
    ao(w, 1.5, 0, y + 0.003, WALL_Z + 0.75, -Math.PI / 2, false);   // on the shelf, against the wall
    ao(w, 1.3, 0, y + 0.65, WALL_Z + 0.004, 0, true);              // on the wall, just above the shelf
    ao(w, 2.4, 0, y - PLANK_T - 1.2, WALL_Z + 0.004, 0, false);    // on the wall, under the shelf
  }
  const top = (rows - 1) * SHELF_GAP;
  L.bounds = { x0: -cols * SLOT / 2 - 0.5, x1: cols * SLOT / 2 + 0.5, y0: -2.3, y1: top + 5.3 };
  sun.aim(tmp.set(0, top / 2 + 1, 0));
  // the light table sits on the sun's axis, so the opened can is lit cleanly by the same window
  stage.copy(sun.light.target.position).addScaledVector(SUN_DIR, 18);
  stage.y -= FILM_YC;
  shadowsDirty = true;
  return true;
}

function shelfView() {
  const b = L.bounds, H = innerHeight, aspect = innerWidth / H;
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const top = 132, bottom = 74, usable = Math.max(0.45, (H - top - bottom) / H);
  const halfH = (b.y1 - b.y0) / 2 / usable, halfW = (b.x1 - b.x0) / 2 / 0.93;
  const dist = Math.max(halfH / t, halfW / (t * aspect)) + 2;
  const perPx = 2 * dist * t / H;
  const cy = (b.y0 + b.y1) / 2 + (top - bottom) / 2 * perPx;
  const el = 0.13;
  const target = new THREE.Vector3(0, cy, CAN_Z);
  return { target, pos: target.clone().add(new THREE.Vector3(0, Math.sin(el) * dist, Math.cos(el) * dist)) };
}

// the strip a little under two fifths of the height, the can standing at the right
function openView() {
  const aspect = innerWidth / innerHeight;
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const visH = FILM_W / 0.372, dist = visH / 2 / t, visW = visH * aspect;
  const target = new THREE.Vector3(stage.x - visW * 0.352, stage.y + FILM_YC - 0.12, stage.z + 0.95);
  const el = 0.075;
  return { target, visW, visH, pos: target.clone().add(new THREE.Vector3(0, Math.sin(el) * dist, Math.cos(el) * dist)) };
}

// the box runs off the left edge and ends out of sight behind the can, whose far side stands against the dark
function placePanel(v) {
  const back = 2.6, k = 1.07, right = stage.x + 0.95, left = v.target.x - v.visW * 0.5 * k - 3;
  const w = right - left, h = FILM_W + 1.2, pad = 9;
  panel.position.set((left + right) / 2, stage.y + FILM_YC - 0.13, stage.z - back);
  panel.scale.set(w + pad * 2, h + pad * 2, 1);
  panel.material.uniforms.uSize.value.set(w + pad * 2, h + pad * 2);
  panel.material.uniforms.uBox.value.set(0, 0, w / 2, h / 2);
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  const s = renderer.getDrawingBufferSize(new THREE.Vector2());
  dusk.resize(s);
  if (!canisters.length) return;
  layout();
  if (mode === 'shelf' || mode === 'boot') Object.assign(view, shelfView());
  else if (mode === 'open') {
    shootShelf(true);
    const v = openView();
    view.pos.copy(v.pos); view.target.copy(v.target);
    placePanel(v);
    measure();
  }
  kick();
}
addEventListener('resize', resize);

// ---------------------------------------------------------------- per-frame
const tmp = new THREE.Vector3();
// a sprung value: o[key] heads for `to` and may run past it a little; true while it still moves
function spring(o, key, to, k, c, dt) {
  const V = o.vel ||= {}, x = o[key] || 0, v = V[key] || 0;
  if (Math.abs(to - x) < 1e-4 && Math.abs(v) < 1e-3) { o[key] = to; V[key] = 0; return false; }
  V[key] = v + ((to - x) * k - v * c) * dt;
  o[key] = x + V[key] * dt;
  return true;
}

let envTurn = 0;       // the prologue walks the window round the first can
function step(dt) {
  clock += dt;
  still.t += dt;
  let moving = false;
  if (tweens.size && mode !== 'open') shadowsDirty = true;
  stepTweens(dt);

  for (const c of canisters) {
    if (c !== active && !c.held) {
      let m = spring(c, 'lift', c.tLift ?? 0, 150, 16.5, dt);
      m = spring(c, 'out', c.tOut ?? 0, 120, 16, dt) || m;
      if (c.drag) {                            // in the hand: it follows the pointer, then spins on by itself
        c.spun = lerp(c.spun, (c.drag.to - c.turn) / dt, 0.3);
        c.turn = c.drag.to; m = true;
      } else if (c.spun && clock < c.spunTill) {
        c.turn += c.spun * dt; c.spun *= Math.exp(-dt * 2.2); m = true;
      } else {
        if (c.spun) { c.spun = 0; c.turn = Math.atan2(Math.sin(c.turn), Math.cos(c.turn)); rest(c); if (hover === c) { hover = null; setHover(c); } }
        m = spring(c, 'turn', c.tTurn ?? 0, 70, 12, dt) || m;
      }
      m = spring(c, 'tilt', 0, 120, 12, dt) || m;
      if (spring(c.film, 'p', c.tP ?? STUB.p, 60, 11, dt)) { c.spin -= (c.film.vel.p * dt) / 0.52; c.film.update(); m = true; }
      if (m) moving = shadowsDirty = true;
    }
    c.apply();
  }

  const px = par.x, py = par.y;
  const k = mode === 'shelf' ? 1 : mode === 'boot' || mode === 'closing' ? 0 : 0.25;
  par.x = damp(par.x, par.tx * k, 3.5, dt);
  par.y = damp(par.y, par.ty * k, 3.5, dt);
  if (Math.abs(par.x - px) + Math.abs(par.y - py) > 1e-5) moving = true;
  camera.position.copy(view.pos).add(tmp.set(par.x * 1.6, -par.y * 0.9, 0));
  camera.lookAt(tmp.set(par.x * 0.4, -par.y * 0.25, 0).add(view.target));
  scene.environmentRotation.y = par.x * 0.5 + envTurn;

  // the leaves outside stir while someone is about
  if (!CALM && light.day > 0.05 && sun.step(dt, still.t < 7 ? 1 : 0)) moving = true;

  if (active) {
    const L = active.film.lut, t = damp(L.t.value, lutTarget, 9, dt);
    if (Math.abs(t - L.t.value) > 1e-4) moving = true;
    L.t.value = Math.abs(t - lutTarget) < 1e-3 ? lutTarget : t;
  }
  const wantPreview = active && mode === 'open' && !lightbox.isOpen && hoverSeg?.kind === 'frame' && hoverSeg.photo?.video ? hoverSeg : null;
  if (wantPreview !== preview.seg) setPreview(wantPreview);
  if (preview.tex) {
    if (preview.printTex) {
      preview.grader.draw();
      preview.printTex.needsUpdate = true;
      preview.seg.uniforms.uPrint.value = preview.printTex;
      preview.seg.uniforms.uPrintOn.value = 1;
    }
    moving = true;
  }

  if (active) {
    const f = active.film;
    if (mode === 'open') {
      const P = pull;
      if (!P.drag && clock - P.lastInput > 0.14) P.target = damp(P.target, clamp(P.target, P.min, P.max), 7, dt);
      f.p = damp(f.p, P.target, P.drag ? 24 : 8.5, dt);
      // pulled past its end the film goes taut and leans the can over; let go and it rights itself
      const over = f.p - clamp(f.p, P.min, P.max);
      if (spring(active, 'tilt', clamp(over * 0.021, -0.05, 0.05) + clamp((f.p - P.lastP) / dt, -40, 40) * 0.0005, 210, 15, dt)) moving = true;
    }
    const dp = f.p - pull.lastP, v = dp / dt;
    pull.lastP = f.p;
    const fl = f.shape.flutter;
    f.shape.flutter = damp(fl, Math.min(0.055, Math.abs(v) * 0.0032), 5, dt);
    f.shape.phase += dt * (4 + Math.abs(v) * 0.45);
    active.spin -= dp / 0.52;
    sound.rustle(v);
    const tick = Math.floor((f.p - LEADER) / PITCH);
    if (tick !== pull.tick) { if (tick >= 0) sound.tick(0.7); pull.tick = tick; }
    if (Math.abs(dp) > 1e-5 || f.shape.flutter > 2e-4 || tweens.size) { f.update(); moving = true; }
    for (const s of f.segs) {
      const u = s.uniforms;
      const h = damp(u.uHover.value, s === hoverSeg ? 1 : 0, 10, dt);
      if (Math.abs(h - u.uHover.value) > 1e-4) moving = true;
      u.uHover.value = h;
      if (s.fadeIn) {
        u.uReady.value = damp(u.uReady.value, 1, 5, dt);
        moving = true;
        if (u.uReady.value > 0.999) { u.uReady.value = 1; s.fadeIn = false; }
      }
      if (s.printIn && s !== preview.seg) {
        u.uPrintOn.value = damp(u.uPrintOn.value, 1, 4, dt);
        moving = true;
        if (u.uPrintOn.value > 0.999) { u.uPrintOn.value = 1; s.printIn = false; }
      }
    }
    if (mode === 'open') updateCounter();
  }
  if (mode !== 'open') placeTags();
  return moving;
}

// Someone is about: the breeze gets up, the controls show. A few seconds without a move and the controls
// fade back, unless the pointer rests on one or something is being typed or chosen.
let idleTimer = 0;
function wake() {
  still.t = 0;
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (document.querySelector('.ui:hover, .ui :hover, .ui:focus-visible, .ui :focus-visible') || document.activeElement?.isContentEditable || simOpen || mode === 'boot') return wake();
    document.body.classList.add('idle');
  }, 2800);
}
for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) addEventListener(ev, wake, { passive: true, capture: true });

// ---------------------------------------------------------------- DOM: shelf tags
const proj = new THREE.Vector3();
function toScreen(v) {
  proj.copy(v).project(camera);
  return { x: (proj.x + 1) / 2 * innerWidth, y: (1 - proj.y) / 2 * innerHeight };
}
// each tag is a small archive card on the shelf's front edge, sized to that edge as the camera sees it
let tagScale = 0;
function placeTags() {
  if (!L.cols) return;
  const edge = toScreen(tmp.set(0, -PLANK_T, PLANK_FRONT)).y - toScreen(tmp.set(0, 0, PLANK_FRONT)).y;
  const k = clamp(edge * 0.72 / TAG_H, 0.7, 1.35);
  if (Math.abs(k - tagScale) > 0.004) { tagScale = k; $('#tags').style.setProperty('--k', k.toFixed(3)); }
  for (const c of canisters) {
    if (!c.tag) continue;
    const s = toScreen(tmp.set(c.slot.x, c.slot.y - PLANK_T / 2, PLANK_FRONT + 0.02));
    c.tag.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -50%)`;
  }
}

function buildTags() {
  const host = $('#tags');
  for (const c of canisters) {
    const el = document.createElement('div');
    el.className = 'tag';
    el.style.setProperty('--swatch', c.stock.accent);
    el.innerHTML = '<div class="card"><span class="name"></span><span class="count"></span></div>';
    host.appendChild(el);
    c.tag = el;
    const name = el.querySelector('.name');
    bindName(name, () => c.stock.id);
    el.addEventListener('pointerenter', () => { if (mode === 'shelf') setHover(c); });
    el.addEventListener('pointerleave', () => { if (mode === 'shelf' && hover === c) setHover(null); });
    // the tag opens its roll, but never as the tail end of renaming: not when the press began on the
    // name (a drag-select that ends beside it), not while a name was being edited (that click just
    // commits it), and not while text in the tag is still selected
    let press = null;
    el.addEventListener('pointerdown', e => { press = { inName: name.contains(e.target), editing: !!document.activeElement?.isContentEditable }; });
    el.addEventListener('click', e => {
      const p = press;
      press = null;
      if (mode !== 'shelf' || !p || p.inName || p.editing || name.contains(e.target)) return;
      const sel = getSelection();
      if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
      openRoll(c);
    });
  }
}

function bindName(el, idOf) {
  el.contentEditable = 'plaintext-only';
  el.spellcheck = false;
  el.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') { el.textContent = rolls.get(idOf())?.name || ''; el.blur(); }
  });
  el.addEventListener('blur', () => {
    getSelection()?.removeAllRanges();
    const id = idOf();
    if (id) rename(id, el.textContent);
  });
  // the first press on a name selects all of it, ready to type over; once editing, presses place the
  // caret and drag-select as usual
  el.addEventListener('mousedown', e => {
    e.stopPropagation();
    if (document.activeElement === el || e.button !== 0) return;
    e.preventDefault();
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  el.addEventListener('click', e => e.stopPropagation());
}

function rename(id, text) {
  const r = rolls.get(id);
  const name = text.replace(/\s+/g, ' ').trim().slice(0, 16) || stockById(id).name;
  if (name !== r.name) { r.name = name; store.put('rolls', r); }
  syncNames();
}

function syncNames() {
  for (const c of canisters) {
    const r = rolls.get(c.stock.id), n = c.tag.querySelector('.name');
    if (document.activeElement !== n) n.textContent = r.name;
    c.tag.querySelector('.count').innerHTML = `<b>${String(r.photoIds.length).padStart(2, '0')}</b>/${EXPOSURES}`;
  }
  if (active && document.activeElement !== $('#rollName')) $('#rollName').textContent = rolls.get(active.stock.id).name;
  let total = 0;
  for (const r of rolls.values()) total += r.photoIds.length;
  $('#meta').textContent = `${canisters.length} 卷 · ${total} 张`;
}

// ---------------------------------------------------------------- picking
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pick(x, y, objs) {
  ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(objs, false)[0] || null;
}
const canisterAt = (x, y) => pick(x, y, canisters.map(c => c.hit))?.object.userData.canister || null;

// a can under the pointer comes up and forward a little, turns its lip towards you and lets out some film
function setHover(c) {
  if (hover === c) return;
  const old = hover;
  hover = c;
  if (old) { old.tag.classList.remove('hot'); if (!old.drag && !old.spun) rest(old); }
  if (c) {
    c.tag.classList.add('hot');
    if (!c.drag && !c.spun) Object.assign(c, { tLift: 0.3, tOut: 0.55, tTurn: -0.34, tP: STUB.p + 0.7 });
    sound.brush();
  }
  canvas.className = c ? 'hand' : '';
  kick();
}
function rest(c) { Object.assign(c, { tLift: 0, tOut: 0, tTurn: 0, tP: STUB.p }); }

// turning a can in the hand: it leaves the shelf, draws its film in, and follows the pointer round
function grab(c, x) {
  Object.assign(c, { tLift: 0.55, tOut: 2.3, tP: 1.15, spun: 0, drag: { x, from: c.turn, to: c.turn } });
  canvas.className = 'grabbing';
  kick();
}
function letGo(c) {
  c.drag = null;
  c.spun = clamp(c.spun || 0, -14, 14) || 1e-3;
  c.spunTill = clock + 1.5;
  canvas.className = hover === c ? 'hand' : '';
  kick();
}

// hovering a video frame on the strip plays it right there, silently and in the strip's black and white
const preview = { seg: null, video: null, tex: null, printTex: null, grader: null };
function setPreview(seg) {
  if (preview.seg === seg) return;
  const old = preview.seg;
  if (old) {
    const poster = active?.film.texCache.get(old.photo.id)?.tex;
    if (poster && old.uniforms.uMap.value === preview.tex) old.uniforms.uMap.value = poster;
    const print = active?.film.prints.get(old.photo.id);
    old.uniforms.uPrintOn.value = print ? 1 : 0;
    if (print) old.uniforms.uPrint.value = print;
    preview.video.pause();
    preview.video.removeAttribute('src');
    preview.video.load();
    preview.tex?.dispose();
    preview.printTex?.dispose();
  }
  Object.assign(preview, { seg, video: null, tex: null, printTex: null });
  if (!seg) return;
  const v = document.createElement('video');
  v.muted = true; v.loop = true; v.playsInline = true;
  v.src = seg.photo.videoUrl;
  preview.video = v;
  v.addEventListener('playing', () => {
    if (preview.video !== v) return;
    const tex = new THREE.VideoTexture(v);
    tex.colorSpace = THREE.SRGBColorSpace;
    preview.tex = tex;
    seg.uniforms.uMap.value = tex;
    seg.uniforms.uPrintOn.value = 0;
    const sim = rollSim(active);
    lutData(sim.id).then(data => {
      if (preview.video !== v) return;
      const g = preview.grader ||= new Grader(document.createElement('canvas'));
      const k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
      g.size(Math.max(1, Math.round(v.videoWidth*k)), Math.max(1, Math.round(v.videoHeight*k)));
      g.setLut(data); g.setGrain(grainOf(sim.id)); g.setHalation(halationOf(sim.id));
      g.setPrint(null); g.setSource(v); g.amount = 1; g.dev.from = g.dev.to = 1; g.draw();
      const t = preview.printTex = new THREE.CanvasTexture(g.canvas);
      t.colorSpace = THREE.SRGBColorSpace;
      seg.uniforms.uPrint.value = t;
      seg.uniforms.uPrintOn.value = 1;
      kick();
    });
    kick();
  }, { once: true });
  v.play().catch(() => {});
}

function filmHover(x, y) {
  const f = active.film;
  const hit = pick(x, y, f.segs.map(s => s.mesh));
  const seg = hit?.object.userData.seg;
  hoverSeg = seg && (seg.kind === 'frame' || seg.kind === 'add') ? seg : null;
  const can = !hit && pick(x, y, [active.hit]);
  canvas.className = hoverSeg ? (hoverSeg.kind === 'add' ? 'hand' : 'zoom') : can ? 'hand' : hit ? 'grab' : '';
  kick();
}

// ---------------------------------------------------------------- open / close
// what the strip and the lightbox need of a stored photo or video
const frameItem = p => ({ id: p.id, ...store.photoUrls(p), w: p.w, h: p.h, color: !!p.color, video: p.kind === 'video', dur: p.dur || 0 });
function framesOf(id) {
  return rolls.get(id).photoIds.map(pid => photos.get(pid)).filter(Boolean).map(frameItem);
}

function buildFilm() {
  setPreview(null);
  const id = active.stock.id, items = framesOf(id);
  active.film.build(items, items.length < EXPOSURES);
  measure();
  printStrip();
}

function measure() {
  const v = openView(), f = active.film;
  const lipX = stage.x - MOUTH.x;           // the can stands turned round: its +x points to world -x
  const sigLeft = lipX - (v.target.x - v.visW / 2) + 0.2;
  pull.sigCenter = lipX - v.target.x + 0.2;
  pull.visW = v.visW;
  // frames are full or half length, so everything along the strip goes by position, not by count
  const fr = f.frames, span = fr.reduce((a, s) => a + s.len, 0);
  pull.span = span;
  pull.max = LEADER + span + 1.4;
  pull.start = pull.min = Math.min(pull.max, LEADER + sigLeft - 0.9);
  const ticks = $('#scrub .ticks');
  ticks.innerHTML = '';
  for (const u of [...fr.map(s => s.u0 - LEADER), span]) { const t = document.createElement('i'); t.style.left = (u / span * 100) + '%'; ticks.appendChild(t); }
}

function updateCounter() {
  const f = active.film, n = f.frameCount;
  const u = f.p - pull.sigCenter - LEADER;
  const i = f.frameAt(u);
  const cur = n ? String(Math.min(i + 1, n)).padStart(2, '0') : '00';
  const el = $('#cur');
  if (el.textContent !== cur) el.textContent = cur;
  $('#scrub .knob').style.left = clamp(u / (pull.span || 1), 0, 1) * 100 + '%';
}

function fillRollUI() {
  const s = active.stock, r = rolls.get(s.id);
  showSim();
  document.documentElement.style.setProperty('--accent', s.accent);
  $('#rollBrand').textContent = s.brand;
  $('#rollName').textContent = r.name;
  $('#rollStock').innerHTML = `<b>${s.title}</b><i></i>ISO ${s.iso}<i></i>${s.process}<i></i>${KIND_LABEL[s.kind]}<i></i><span id="room"></span>`;
  refreshRoom();
}

function refreshRoom() {
  if (!active) return;
  const n = rolls.get(active.stock.id).photoIds.length, left = EXPOSURES - n;
  $('#tot').textContent = String(n).padStart(2, '0');
  $('#room').textContent = `${n}/${EXPOSURES}`;
  $('#load').disabled = left <= 0;
}

// the picture of the shelf that stays behind the light table (room.js, Dusk), without the can that has
// left it. `fresh` takes it from the shelf's own viewpoint in daylight, whatever is going on now.
function shootShelf(fresh = false) {
  const was = { pos: camera.position.clone(), rot: camera.quaternion.clone(), light: { ...light }, panel: panel.visible };
  if (fresh) {
    const v = shelfView();
    camera.position.copy(v.pos); camera.lookAt(v.target);
    setLight({ day: 1, table: 0, mirror: 1, bounce: 1 });
  }
  if (active) active.root.visible = false;
  panel.visible = false;
  camera.updateMatrixWorld();
  renderer.shadowMap.needsUpdate = true;
  dusk.shoot(renderer, scene, camera);
  if (active) active.root.visible = true;
  panel.visible = was.panel;
  camera.position.copy(was.pos); camera.quaternion.copy(was.rot);
  setLight(was.light);
  shadowsDirty = true;
}
const DUSK = { day: 0.4, mirror: 0.86, dim: 0.082, blur: 0.034 };
// k 0..1: the house lights go down and the shelf slips out of focus
function setDusk(k) {
  const u = dusk.u;
  u.uBlur.value = DUSK.blur * smooth(0, 0.9, k);
  u.uDim.value = lerp(1, DUSK.dim, ease.sine(k));
  setLight({ day: lerp(1, DUSK.day, k), mirror: lerp(1, DUSK.mirror, k), bounce: 1 });
}
function setTable(k) {
  panel.material.uniforms.uOn.value = k;
  dusk.u.uGlow.value = k;
  setLight({ table: smooth(0.15, 1, k) });
}
// CSS and the window's own buttons follow the light in the room
function setNight(on) {
  document.body.classList.toggle('night', on);
  window.anhe?.titlebar(on);
}

async function openRoll(c) {
  if (mode !== 'shelf') return;
  mode = 'opening';
  sound.ensure();
  setHover(null);
  for (const o of canisters) { o.drag = null; o.spun = 0; }
  c.tag.classList.remove('hot');
  active = c;
  hoverSeg = null;
  canvas.className = '';
  shootShelf();
  document.body.classList.add('in-roll', 'carry');
  c.setStage(true);
  c.film.setOrder(20, 21);
  c.film.setCasts(false);
  applySim(c);
  buildFilm();
  fillRollUI();
  $('#roll').hidden = false;
  const v0 = { pos: view.pos.clone(), target: view.target.clone() }, v1 = openView();
  placePanel(v1);
  const a0 = dusk.u.uAlpha;
  a0.value = 0;
  setTable(0);
  dusk.mesh.visible = panel.visible = true;
  const from = c.root.position.clone(), to = stage.clone();
  const mid = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 2.2, 0));
  const turn0 = c.turn, lift0 = c.lift, out0 = c.out;
  const f = c.film, p00 = f.p;
  c.vel = {}; f.vel = {};
  pull.lastP = f.p;
  sound.lift();

  tween(1.15, e => setTable(e), { delay: 0.72, ease: ease.sine }).then(() => {});
  setTimeout(() => setNight(true), 260);
  await tween(1.25, (e, k) => {
    const a = (1 - e) * (1 - e), b = 2 * (1 - e) * e, d = e * e;
    c.root.position.set(from.x * a + mid.x * b + to.x * d, from.y * a + mid.y * b + to.y * d, from.z * a + mid.z * b + to.z * d);
    c.lift = lift0 * (1 - e);
    c.out = out0 * (1 - e);
    f.p = lerp(p00, STUB.p, smooth(0, 0.4, k));
    c.grounded = 1 - smooth(0, 0.1, k);
    c.turn = lerp(turn0, Math.PI, ease.sine(smooth(0, 0.92, k)));
    c.tilt = -Math.sin(Math.PI * e) * 0.07;
    view.pos.lerpVectors(v0.pos, v1.pos, e);
    view.target.lerpVectors(v0.target, v1.target, e);
    a0.value = smooth(0, 0.1, k);              // the picture takes the shelf's place before it can be seen to move
    setDusk(smooth(0.02, 0.7, k));
  }, { ease: ease.carry });
  sound.land();
  tween(0.5, e => { if (mode === 'opening') c.tilt = Math.sin(e * Math.PI * 2) * 0.012 * (1 - e); });

  measure();
  setTimeout(() => $('#roll').classList.add('on'), 560);
  // a short tug, then the long draw
  await tween(0.2, e => { f.p = lerp(STUB.p, STUB.p + 0.7, e); c.root.position.x = to.x - Math.sin(e * Math.PI) * 0.06; }, { ease: ease.out, delay: 0.04 });
  const p0 = f.p, pEnd = pull.start;
  await tween(clamp(1.1 + (pEnd - p0) * 0.03, 1.2, 1.9), (e, k) => {
    const g = glide(k);
    f.p = lerp(p0, pEnd, g);
    f.shape.rest = lerp(EXIT_HEADING, 0, smooth(0, 0.32, g));
    f.shape.curl = lerp(STUB.curl, 0.28, smooth(0.04, 0.8, g));
    f.shape.curlLen = lerp(STUB.curlLen, 7, g);
    f.setProcessed(smooth(0, 0.6, g));
  });
  c.tilt = 0;
  pull.target = f.p;
  mode = 'open';
  wake();
  filmHover(lastPointer.x, lastPointer.y);
}

async function closeRoll() {
  if (mode !== 'open' || lightbox.isOpen) return;
  closeFilms();
  dropPrints(printGroup(active));
  mode = 'closing';
  hoverSeg = null;
  canvas.className = '';
  document.activeElement?.blur?.();
  $('#roll').classList.remove('on');
  const c = active, f = c.film, p0 = f.p, s0 = { ...f.shape };
  c.tag.classList.add('away');
  shootShelf(true);          // from where the camera will end up, so picture and shelf can change places unseen

  // 1 · wind the film back in. The leader's curl, the exit bend and the raw-film tint follow how much
  // film is still out, so the tongue curls up as it reaches the lip rather than on a timer; meanwhile
  // the camera eases towards the can, which is where the eye is going next.
  const R = clamp(0.8 + (p0 - STUB.p) * 0.007, 0.9, 1.4);
  const v0 = { pos: view.pos.clone(), target: view.target.clone() };
  const lip = stage.clone().add(new THREE.Vector3(-0.3, FILM_YC, 0.4));
  const vA = { target: v0.target.clone().lerp(lip, 0.3) };
  vA.pos = vA.target.clone().add(v0.pos.clone().sub(v0.target).multiplyScalar(0.92));
  const rewound = tween(R, (e, k) => {
    f.p = lerp(p0, STUB.p, reel(k));
    const n = 1 - smooth(STUB.p, STUB.p + 9, f.p);
    f.shape.rest = lerp(s0.rest, EXIT_HEADING, smooth(0, 1, n));
    f.shape.curl = lerp(s0.curl, STUB.curl, n * n);
    f.shape.curlLen = lerp(s0.curlLen, STUB.curlLen, n);
    f.setProcessed(1 - n);
    setTable(1 - smooth(0.3, 0.86, k));
    if (k <= 0.8) {
      const m = ease.sine(k / 0.8);
      view.pos.lerpVectors(v0.pos, vA.pos, m);
      view.target.lerpVectors(v0.target, vA.target, m);
    }
  });

  // 2 · lift off while the last of the leader is still going in, and carry the can home. The house lights
  // come up and the shelf comes back into focus early, so you can see where it is headed; the shelved
  // tags follow.
  const over = c.slot.clone().add(new THREE.Vector3(0, 0, 1.4)), HOVER = 1.0;
  let B = null;
  const carried = tween(1.2, (e, k) => {
    if (!B) {
      B = { pos: view.pos.clone(), target: view.target.clone(), v1: shelfView(), from: c.root.position.clone(), tilt: c.tilt };
      B.mid = B.from.clone().lerp(over, 0.45).add(new THREE.Vector3(0, 2.4, 0));
      c.vel = {};
      sound.lift();
    }
    const a = (1 - e) * (1 - e), b = 2 * (1 - e) * e, d = e * e;
    c.root.position.set(B.from.x * a + B.mid.x * b + over.x * d, B.from.y * a + B.mid.y * b + over.y * d, B.from.z * a + B.mid.z * b + over.z * d);
    c.lift = HOVER * smooth(0, 0.6, k);
    c.grounded = 0;
    c.turn = lerp(Math.PI, 0, ease.inOut(smooth(0.05, 0.9, k)));
    c.tilt = -Math.sin(Math.PI * e) * 0.08;
    view.pos.lerpVectors(B.pos, B.v1.pos, e);
    view.target.lerpVectors(B.target, B.v1.target, e);
    setDusk(1 - smooth(0.02, 0.8, k));
    dusk.u.uAlpha.value = 1 - smooth(0.9, 1, k);
    if (k > 0.16 && document.body.classList.contains('night')) setNight(false);
    if (k > 0.45) document.body.classList.remove('in-roll');
    if (k > 0.86) document.body.classList.remove('carry');      // the tags hang on the real shelf: not before the camera is there
  }, { ease: ease.inOut, delay: R * 0.8 });
  await Promise.all([rewound, carried]);
  dusk.mesh.visible = panel.visible = false;
  setTable(0); setDusk(0);
  c.setStage(false);

  // 3 · set it down: back over the shelf, then down onto it, with a little rock as it settles
  let landed = false;
  await tween(0.62, (e, k) => {
    c.root.position.z = lerp(over.z, c.slot.z, ease.out(Math.min(1, k / 0.7)));
    c.lift = HOVER * (1 - smooth(0.12, 0.82, k)) ** 1.6;
    c.grounded = smooth(0.2, 0.82, k);
    c.tilt = k < 0.82 ? 0 : Math.sin((k - 0.82) / 0.18 * Math.PI * 2) * 0.014 * (1 - (k - 0.82) / 0.18);
    if (!landed && k >= 0.8) {
      landed = true;
      sound.land();
      c.tag.classList.remove('away', 'bump');
      void c.tag.offsetWidth;
      c.tag.classList.add('bump');
    }
  });
  c.root.position.copy(c.slot);
  Object.assign(c, { lift: 0, out: 0, turn: 0, tilt: 0, grounded: 1, vel: {} });
  rest(c);
  f.setOrder(1, 2);
  Object.assign(f.shape, { rest: EXIT_HEADING, curl: STUB.curl, curlLen: STUB.curlLen, flutter: 0 });
  f.p = STUB.p; f.vel = {};
  f.release();
  f.setProcessed(0);
  f.setCasts(true);
  $('#roll').hidden = true;
  active = null;
  mode = 'shelf';
  shadowsDirty = true;
  syncNames();
  const h = canisterAt(lastPointer.x, lastPointer.y);
  if (h) setHover(h);
  kick();
}

// ---------------------------------------------------------------- film simulation
const lutTex = new Map();
function simTexture(id) {
  if (!lutTex.has(id)) lutTex.set(id, lutData(id).then(lutTexture));
  return lutTex.get(id);
}
const rollSim = c => simOf(rolls.get(c.stock.id), c.stock.id);

// how strongly a roll's film is laid over its pictures (the 浓度 slider), 0..1
const DEFAULT_AMT = 0.85;
const rollAmt = c => rolls.get(c.stock.id)?.simAmt ?? DEFAULT_AMT;

const isBW = id => +(simById(id).group === 'bw');

// a roll's film: its base, ink and edge text on the strip right away, its LUT once that has loaded, and
// SpektraLab's prints of its frames as the darkroom makes them
function applySim(c) {
  const sim = rollSim(c);
  c.film.setStyle(sim);
  c.film.setSim(sim.id);
  c.film.lut.amt.value = rollAmt(c);
  simTexture(sim.id).then(t => {
    if (rollSim(c) !== sim) return;
    c.film.lut.a.value = t;
    c.film.lut.mono.value.x = isBW(sim.id);
    c.film.lut.t.value = 0;
    kick();
  });
}

// SpektraLab prints of the open roll's frames: the ones in view first, then outwards along the strip
const printGroup = c => c.stock.id + '~' + rollSim(c).id;
function printStrip() {
  const c = active, sim = c && rollSim(c);
  if (!c || sim.id === 'none') return;
  const mid = c.film.p - pull.sigCenter;
  const segs = c.film.segs.filter(s => s.kind === 'frame' && !c.film.prints.has(s.photo.id))
    .sort((a, b) => Math.abs(a.u0 + a.len / 2 - mid) - Math.abs(b.u0 + b.len / 2 - mid));
  segs.forEach((s, i) => {
    const p = photos.get(s.photo.id);
    printOf(p, sim.id, 's', { prio: i < 6 ? 1 : 0, group: printGroup(c) }).then(url => {
      if (url && active === c) c.film.setPrint(p.id, sim.id, url).then(ok => ok && kick());
    });
  });
}

// the button at the foot of the table: the film the roll is printed on
const barePrefix = /^(Kodak|Fujifilm|Ilford) /;
function showSim() {
  const sim = rollSim(active);
  $('#simPick').style.setProperty('--film', sim.id === 'none' ? 'transparent' : sim.base);
  $('#simName').textContent = sim.name.replace(barePrefix, '');
  $('#simAmt').classList.toggle('off', sim.id === 'none');
  setAmtUI(rollAmt(active));
}
function setAmtUI(v) {
  const pc = Math.round(v * 100);
  for (const el of document.querySelectorAll('.amt input')) { el.value = pc; el.style.setProperty('--v', pc + '%'); }
  for (const el of document.querySelectorAll('.amt output')) el.textContent = pc;
}
// dragging either slider (roll head or lightbox) moves the strip and the lightbox; letting go keeps it
function setAmt(v, save) {
  if (!active) return;
  active.film.lut.amt.value = v;
  setAmtUI(v);
  lightbox.setAmount(v);
  if (save) {
    const roll = rolls.get(active.stock.id);
    roll.simAmt = v;
    store.put('rolls', roll);
  }
  kick();
}
for (const el of document.querySelectorAll('.amt input')) {
  el.addEventListener('input', () => setAmt(el.value / 100, false));
  el.addEventListener('change', () => setAmt(el.value / 100, true));
  el.addEventListener('pointerup', () => el.blur());   // the arrow keys go back to stepping frames
  for (const ev of ['pointerdown', 'click', 'wheel']) el.closest('.amt').addEventListener(ev, e => e.stopPropagation());
}

// the picker: a reel of every film along the foot of the table, clear of the strip, each one a print of the
// roll's first frame. Opening it lays the strip out developed; pointing at a film shows it on the strip (the
// LUT's B slot fades in over A); choosing one makes it the roll's.
const films = $('#films'), reelEl = films.querySelector('.reel');
let simOpen = false, simHover = null, lutTarget = 0;

function developAll(on, now = false) {
  const segs = active.film.segs.filter(s => s.kind === 'frame');
  if (now) { for (const s of segs) s.uniforms.uSat.value = on || s.photo.color ? 1 : 0; return; }
  const from = segs.map(s => s.uniforms.uSat.value);
  tween(0.6, e => segs.forEach((s, i) => { s.uniforms.uSat.value = lerp(from[i], on || s.photo.color ? 1 : 0, e); }), { ease: ease.sine });
}

function previewPhoto() {
  const r = rolls.get(active.stock.id);
  return photos.get(r.photoIds.find(id => photos.has(id))) || { id: 'demo-p133.jpg', demo: 'demo/p133.jpg' };
}
const loadImg = url => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; });
function cover(g, im) {
  const W = g.canvas.width, H = g.canvas.height, k = Math.max(W / im.naturalWidth, H / im.naturalHeight) || 1;
  g.drawImage(im, (W - im.naturalWidth * k) / 2, (H - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k);
}
async function previewSource(p) {
  const im = await loadImg(p.demo || store.photoUrls(p).thumbUrl);
  const c = new OffscreenCanvas(144, 96), g = c.getContext('2d');
  if (im) cover(g, im);
  return g.getImageData(0, 0, 144, 96);
}

async function openFilms() {
  if (simOpen || mode !== 'open' || lightbox.isOpen) return;
  simOpen = true;
  const cur = rollSim(active), by = ['none', ...GROUPS.map(g => g[0]).filter(g => g !== 'none')];
  const card = s => {
    const [, brand, name] = /^(Kodak|Fujifilm|Ilford|CineStill)? ?(.*)$/.exec(s.name);
    return `<button class="film${s.id === cur.id ? ' on' : ''}" data-id="${s.id}" data-group="${s.group}" aria-pressed="${s.id === cur.id}"><canvas width="312" height="208"></canvas><small>${brand || '&nbsp;'}</small><span>${name}</span></button>`;
  };
  reelEl.innerHTML = by.map(g => `<div class="lot" data-group="${g}">${SIMS.filter(s => s.group === g).map(card).join('')}</div>`).join('');
  films.querySelector('.groups').innerHTML = GROUPS.filter(g => g[0] !== 'none').map(([g, name]) => `<button data-group="${g}">${name}</button>`).join('');
  films.hidden = false;
  document.body.classList.add('picking');
  requestAnimationFrame(() => films.classList.add('on'));
  const on = reelEl.querySelector('.on');
  if (on) reelEl.scrollLeft = on.offsetLeft - (reelEl.clientWidth - on.offsetWidth) / 2;
  markGroup();
  developAll(true);
  const p = previewPhoto(), src = await previewSource(p);
  const opts = [...reelEl.querySelectorAll('.film')], near = b => Math.abs(b.offsetLeft - (on?.offsetLeft || 0));
  opts.sort((a, b) => near(a) - near(b));      // the ones in view first
  for (const b of opts) {
    const lut = await lutData(b.dataset.id);
    if (!simOpen) return;
    const c = new OffscreenCanvas(144, 96);
    c.getContext('2d').putImageData(new ImageData(gradePixels(src.data, lut), 144, 96), 0, 0);
    b.querySelector('canvas').getContext('2d').drawImage(c, 0, 0, 312, 208);
    b.classList.add('ready');
  }
  // then each as SpektraLab prints it, the roll's own film first
  for (const b of opts) {
    if (b.dataset.id === 'none') {
      const im = await loadImg(p.demo || store.photoUrls(p).thumbUrl);
      if (im && simOpen) cover(b.querySelector('canvas').getContext('2d'), im);
      continue;
    }
    printOf(p, b.dataset.id, 'p', { prio: 2 }).then(async url => {
      const im = url && await loadImg(url);
      if (im && simOpen && b.isConnected) cover(b.querySelector('canvas').getContext('2d'), im);
    });
  }
}

// the group whose films are at the middle of the reel
function markGroup() {
  const mid = reelEl.scrollLeft + reelEl.clientWidth / 2, end = reelEl.scrollLeft + reelEl.clientWidth >= reelEl.scrollWidth - 4;
  let cur = reelEl.children[1];
  if (end) cur = reelEl.lastElementChild;
  else if (reelEl.scrollLeft > 4) for (const l of reelEl.children) if (l.offsetLeft <= mid) cur = l;
  for (const b of films.querySelectorAll('.groups button')) b.setAttribute('aria-pressed', b.dataset.group === cur?.dataset.group);
}

function closeFilms() {
  if (!simOpen) return;
  simOpen = false;
  simHover = null;
  lutTarget = 0;
  films.classList.remove('on');
  document.body.classList.remove('picking');
  setTimeout(() => { if (!simOpen) films.hidden = true; }, 320);
  if (active) developAll(false);
  kick();
}

async function previewSim(id) {
  if (id === simHover) return;
  simHover = id;
  if (!id) { lutTarget = 0; kick(); return; }
  const t = await simTexture(id);
  if (simHover !== id || !active) return;
  active.film.lut.b.value = t;
  active.film.lut.mono.value.y = isBW(id);
  lutTarget = 1;
  kick();
}

async function chooseSim(id) {
  const c = active, roll = rolls.get(c.stock.id);
  dropPrints(printGroup(c));
  roll.sim = id;
  store.put('rolls', roll);
  const t = await simTexture(id);
  c.film.lut.a.value = t;
  c.film.lut.mono.value.x = isBW(id);
  c.film.lut.t.value = 0;
  lutTarget = 0;
  simHover = null;
  c.film.setStyle(simById(id));
  c.film.setSim(id);
  buildFilm();
  showSim();
  for (const b of reelEl.querySelectorAll('.film')) { b.classList.toggle('on', b.dataset.id === id); b.setAttribute('aria-pressed', b.dataset.id === id); }
  if (simOpen) developAll(true, true);
  kick();
}

$('#simPick').addEventListener('click', e => { e.stopPropagation(); simOpen ? closeFilms() : openFilms(); });
reelEl.addEventListener('pointerover', e => { const b = e.target.closest('.film'); if (b && !reelDrag?.moved) previewSim(b.dataset.id); });
reelEl.addEventListener('pointerleave', () => previewSim(null));
reelEl.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('.film'); if (b && !reelDrag?.moved) chooseSim(b.dataset.id); });
reelEl.addEventListener('scroll', markGroup, { passive: true });
films.querySelector('.groups').addEventListener('click', e => {
  const g = e.target.closest('button')?.dataset.group, lot = g && reelEl.querySelector(`.lot[data-group="${g}"]`);
  if (lot) reelEl.scrollTo({ left: lot.offsetLeft - 40, behavior: CALM ? 'auto' : 'smooth' });
});
// the reel moves by wheel or by pulling it along
let reelDrag = null, reelTo = null;
films.addEventListener('wheel', e => {
  e.preventDefault(); e.stopPropagation();
  const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 16 : 1);
  const go = reelTo == null;
  reelTo = clamp((reelTo ?? reelEl.scrollLeft) + d * 1.3, 0, reelEl.scrollWidth - reelEl.clientWidth);
  const roll = () => {
    const x = reelEl.scrollLeft, n = x + (reelTo - x) * 0.2;
    reelEl.scrollLeft = Math.abs(reelTo - n) < 1 ? reelTo : n;
    if (Math.abs(reelTo - reelEl.scrollLeft) > 1) requestAnimationFrame(roll); else reelTo = null;
  };
  if (go) requestAnimationFrame(roll);
}, { passive: false });
reelEl.addEventListener('pointerdown', e => { if (e.button === 0) reelDrag = { x: e.clientX, from: reelEl.scrollLeft, moved: false }; });
addEventListener('pointermove', e => {
  if (!reelDrag || !(e.buttons & 1)) return;
  if (Math.abs(e.clientX - reelDrag.x) > 5) { reelDrag.moved = true; previewSim(null); }
  if (reelDrag.moved) reelEl.scrollLeft = reelDrag.from + reelDrag.x - e.clientX;
});
addEventListener('pointerup', () => { if (reelDrag) setTimeout(() => { reelDrag = null; }, 0); });
addEventListener('pointerdown', e => { if (simOpen && !e.target.closest('#films, #simPick, #simAmt')) closeFilms(); }, true);

// ---------------------------------------------------------------- lightbox
function frameRect(i) {
  if (!active) return null;
  const seg = active.film.segs.find(s => s.kind === 'frame' && s.index === i);
  if (!seg) return null;
  const pts = active.film.frameCorners(seg).map(toScreen);
  const x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x));
  const y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
  if (x1 < 0 || x0 > innerWidth) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function centerFrame(i) {
  const fr = active.film.frames, seg = fr[clamp(i, 0, fr.length - 1)];
  if (!seg) return;
  pull.target = clamp(seg.u0 + seg.len / 2 + pull.sigCenter, pull.min, pull.max);
  pull.lastInput = clock;
  kick();
}

// the arrow keys step a whole frame, full or half
function stepFrame(d) {
  const f = active.film;
  centerFrame(f.frameAt(pull.target - pull.sigCenter - LEADER) + d);
}

const lightbox = new Lightbox({
  onShow: () => { document.body.classList.add('dark'); },
  onHide: () => { document.body.classList.remove('dark'); },
  rectFor: i => frameRect(i),
  onIndex: i => centerFrame(i),
  onColor: it => setColor(it.id, it.color),
  onDelete: it => deletePhoto(it.id),
  onClose: () => filmHover(lastPointer.x, lastPointer.y),
  onMedia: v => sound.media(v),
});

async function openLightbox(seg) {
  const id = active.stock.id, s = active.stock, sim = rollSim(active);
  hoverSeg = null;
  setPreview(null);
  closeFilms();
  centerFrame(seg.index);
  const from = frameRect(seg.index), lut = await lutData(sim.id);
  lightbox.open(framesOf(id), seg.index, { name: rolls.get(id).name, stock: `${s.brand} ${s.title}` }, from, {
    muted: !sound.on, lut, film: sim, amount: rollAmt(active), grain: grainOf(sim.id), halation: halationOf(sim.id),
    print: (it, prio) => printOf(photos.get(it.id), sim.id, 'l', { prio }),
  });
}

function setColor(id, color) {
  const p = photos.get(id);
  if (!p) return;
  p.color = color;
  store.put('photos', p);
  sound.develop();
  const seg = active?.film.segs.find(s => s.photo?.id === id);
  if (seg) {
    seg.photo.color = color;
    const u = seg.uniforms.uSat, a = u.value;
    tween(1.4, e => { u.value = lerp(a, color ? 1 : 0, e); }, { ease: ease.sine });
  }
}

let pendingDelete = null;
function finalizeDelete() {
  if (!pendingDelete) return;
  clearTimeout(pendingDelete.timer);
  const { id } = pendingDelete;
  pendingDelete = null;
  store.del('photos', id);
  store.dropUrls(id);
  photos.delete(id);
  forgetPrints(id);
}

async function deletePhoto(id) {
  finalizeDelete();
  const roll = rolls.get(active.stock.id), at = roll.photoIds.indexOf(id);
  if (at < 0) return;
  roll.photoIds.splice(at, 1);
  await store.put('rolls', roll);
  buildFilm();
  pull.target = clamp(pull.target, pull.min, pull.max);
  refreshRoom(); syncNames();
  pendingDelete = { id, roll: roll.id, at, timer: setTimeout(finalizeDelete, 8000) };
  toast(`已剪下 · No. ${String(at + 1).padStart(2, '0')}`, '撤销', () => {
    const pd = pendingDelete;
    if (!pd) return;
    clearTimeout(pd.timer);
    pendingDelete = null;
    const r = rolls.get(pd.roll);
    r.photoIds.splice(pd.at, 0, pd.id);
    store.put('rolls', r);
    if (lightbox.isOpen && active?.stock.id === pd.roll) {
      const p = photos.get(pd.id);
      lightbox.items.splice(pd.at, 0, frameItem(p));
      lightbox.label();
    }
    if (active?.stock.id === pd.roll) { buildFilm(); refreshRoom(); centerFrame(pd.at); }
    syncNames();
  });
}

// ---------------------------------------------------------------- loading photos
let toastTimer;
function toast(msg, action, fn, sticky) {
  const t = $('#toast');
  t.querySelector('.msg').textContent = msg;
  const b = t.querySelector('.act');
  b.textContent = action || '';
  b.onclick = () => { t.classList.remove('on'); fn?.(); };
  t.classList.add('on');
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = setTimeout(() => t.classList.remove('on'), action ? 7000 : 3200);
}

// loaded pictures go into the can: each one lifts off where it was dropped and is drawn into the felt lip,
// turning edge-on as it goes, while the spool takes it up
function lipOf(c) {
  c.root.updateWorldMatrix(true, true);
  return toScreen(tmp.set(MOUTH.x, FILM_YC, MOUTH.y).applyMatrix4(c.pivot.matrixWorld));
}
function feed(c, rec, i, from) {
  const im = new Image();
  im.className = 'feed';
  im.src = store.photoUrls(rec).thumbUrl;
  const h = 92, w = h * clamp(rec.w / rec.h, 0.6, 1.8);
  Object.assign(im.style, { width: w + 'px', height: h + 'px' });
  const to = lipOf(c), a = (i * 2.4) % 6.28, x0 = from.x + Math.cos(a) * 46 - w / 2, y0 = from.y + Math.sin(a) * 30 - h / 2;
  const end = `translate(${to.x - w / 2}px, ${to.y - h / 2}px) perspective(500px) rotateY(78deg) scale(.42)`;
  document.body.appendChild(im);
  const run = im.decode().catch(() => {}).then(() => im.animate([
    { transform: `translate(${x0}px, ${y0 + 14}px) scale(.86)`, opacity: 0, easing: 'cubic-bezier(.2,.75,.25,1)' },
    { transform: `translate(${x0}px, ${y0}px) rotate(${(i % 2 ? 1 : -1) * 3}deg)`, opacity: 1, offset: 0.32, easing: 'cubic-bezier(.45,0,.75,.4)' },
    { transform: end, opacity: 1, offset: 0.94 },
    { transform: end, opacity: 0 },
  ], { duration: CALM ? 1 : 820, delay: i * 110, fill: 'both' }).finished);
  return run.then(() => {
    im.remove();
    sound.tick(0.9);
    if (c === active) return;
    (c.vel ||= {}).lift = 1.6; (c.film.vel ||= {}).p = -9;      // the can takes it with a nudge
    const b = c.tag.querySelector('.count b');
    b.textContent = String(Math.min(EXPOSURES, +b.textContent + 1)).padStart(2, '0');
    kick();
  });
}

let dropPoint = null;
async function addFiles(files, id) {
  files = files.filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|hif)$/i.test(f.name) || store.isVideo(f));
  const from = dropPoint; dropPoint = null;
  if (!files.length) return toast('没有照片或视频');
  const roll = rolls.get(id), room = EXPOSURES - roll.photoIds.length;
  if (room <= 0) return toast(`${roll.name} · 已满 ${EXPOSURES}`);
  const take = files.slice(0, room);
  // decode two at a time (HEIC takes a second or two each), then file them in the order given
  const decoded = new Array(take.length);
  let next = 0, done = 0, ok = 0, clips = 0;
  toast(`装片 1/${take.length}`, null, null, true);
  await Promise.all([0, 1].map(async () => {
    while (next < take.length) {
      const i = next++;
      decoded[i] = await store.ingest(take[i]).catch(e => { console.warn('ingest failed', take[i].name, e); return null; });
      toast(`装片 ${Math.min(++done + 1, take.length)}/${take.length}`, null, null, true);
    }
  }));
  const added = [];
  for (let i = 0; i < take.length; i++) {
    const r = decoded[i];
    if (!r) continue;
    try {
      const rec = {
        id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), roll: id,
        w: r.w, h: r.h, color: false, full: r.full, thumb: r.thumb, name: take[i].name, added: Date.now(),
      };
      if (r.kind === 'video') Object.assign(rec, { kind: 'video', video: r.video, dur: r.dur });
      await store.put('photos', rec);
      photos.set(rec.id, rec);
      roll.photoIds.push(rec.id);
      added.push(rec);
      ok++;
      if (rec.kind === 'video') clips++;
    } catch (e) { console.warn('save failed', take[i].name, e); }
  }
  await store.put('rolls', roll);
  if (active?.stock.id === id && mode === 'open') {
    buildFilm();
    refreshRoom();
    pull.target = pull.max;
    pull.lastInput = clock;
    kick();
  } else if (added.length) {
    const c = canisters.find(c => c.stock.id === id), at = from || lipOf(c);
    if (hover !== c && mode === 'shelf') { c.tLift = 0.3; c.tOut = 0.55; }
    kick();
    // a long queue is shown by its first dozen
    await Promise.all(added.slice(0, 12).map((rec, i) => feed(c, rec, i, at)));
    if (hover !== c) rest(c);
    c.tag.classList.remove('bump'); void c.tag.offsetWidth; c.tag.classList.add('bump');
    kick();
  }
  syncNames();
  const extra = files.length - take.length, bad = take.length - ok;
  if (!ok) return toast(`没能读取 · ${take.length} 个文件`);
  // "3 张", "2 段视频", "3 张、2 段视频"
  const amount = [ok - clips && `${ok - clips} 张`, clips && `${clips} 段视频`].filter(Boolean).join('、');
  toast([`${roll.name} · 装入 ${amount}`, extra > 0 && `超出 ${extra}`, bad && `没能读取 ${bad}`].filter(Boolean).join(' · '));
}

const fileInput = $('#file');
let fileTarget = null;
function pickFiles(id) { fileTarget = id; fileInput.value = ''; fileInput.click(); }
fileInput.addEventListener('change', () => { if (fileTarget && fileInput.files.length) addFiles([...fileInput.files], fileTarget); });
$('#load').addEventListener('click', () => active && pickFiles(active.stock.id));

// drag & drop: onto a can on the shelf, or anywhere while a roll is open
let dragDepth = 0, dropTarget = null;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
function setDrop(on, e) {
  const d = $('#drop');
  if (!on) {
    d.classList.remove('on');
    if (dropTarget && dropTarget !== active) { rest(dropTarget); dropTarget.tag.classList.remove('drop'); }
    dropTarget = null;
    kick();
    return;
  }
  let c = active;
  if (mode === 'shelf') {
    c = canisterAt(e.clientX, e.clientY);
    if (c !== dropTarget) {
      if (dropTarget) { rest(dropTarget); dropTarget.tag.classList.remove('drop'); }
      // the can offers its lip, with the film drawn in out of the way
      if (c) { Object.assign(c, { tLift: 0.5, tOut: 1.2, tTurn: -0.5, tP: 1.6 }); c.tag.classList.add('drop'); }
      kick();
    }
  }
  dropTarget = c;
  d.classList.toggle('shelf', mode === 'shelf');
  d.classList.add('on');
}
addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; setDrop(true, e); });
addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDrop(true, e); });
addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; setDrop(false); } });
addEventListener('drop', e => {
  e.preventDefault();
  const target = dropTarget;
  dragDepth = 0;
  setDrop(false);
  if (!e.dataTransfer?.files.length) return;
  if (mode !== 'shelf' && mode !== 'open') return;
  if (!target) return;
  dropPoint = { x: e.clientX, y: e.clientY };
  addFiles([...e.dataTransfer.files], target.stock.id);
});

// ---------------------------------------------------------------- pointer, wheel, keys
const lastPointer = { x: -1, y: -1 };
let down = null;
canvas.addEventListener('pointermove', e => {
  lastPointer.x = e.clientX; lastPointer.y = e.clientY;
  par.tx = e.clientX / innerWidth - 0.5;
  par.ty = e.clientY / innerHeight - 0.5;
  if (mode === 'shelf') {
    if (down?.can && !down.can.drag && Math.abs(e.clientX - down.x) > 6) grab(down.can, down.x);
    if (down?.can?.drag) { const D = down.can.drag; D.to = D.from + (e.clientX - D.x) * 0.0125; }
    else setHover(canisterAt(e.clientX, e.clientY));
  } else if (mode === 'open') {
    if (down && Math.abs(e.clientX - down.x) > 4 && !pull.drag) {
      pull.drag = { x: down.x, p: pull.target, vx: 0, t: clock, last: e.clientX };
      canvas.className = 'grabbing';
      hoverSeg = null;
    }
    if (pull.drag) {
      const D = pull.drag, perPx = pull.visW / innerWidth;
      const now = performance.now() / 1000, dtp = Math.max(1e-3, now - (D.tw || now - 0.016));
      D.vx = lerp(D.vx, -(e.clientX - D.last) * perPx / dtp, 0.35);
      D.tw = now; D.last = e.clientX;
      const raw = D.p + (D.x - e.clientX) * perPx, end = clamp(raw, pull.min, pull.max);
      pull.target = end + (raw - end) * 0.32;          // past either end the film pulls back
      pull.lastInput = clock;
    } else filmHover(e.clientX, e.clientY);
  }
  kick();
});
canvas.addEventListener('pointercancel', () => { if (down?.can?.drag) letGo(down.can); down = null; pull.drag = null; });
canvas.addEventListener('pointerleave', () => { par.tx = par.ty = 0; if (mode === 'shelf' && !down?.can?.drag) setHover(null); hoverSeg = null; kick(); });
canvas.addEventListener('pointerdown', e => {
  sound.ensure();
  if (e.button !== 0) return;
  // a click away from a name being edited only finishes the edit; it doesn't also open a roll
  if (document.activeElement?.isContentEditable) { document.activeElement.blur(); down = null; return; }
  down = { x: e.clientX, y: e.clientY, can: mode === 'shelf' ? canisterAt(e.clientX, e.clientY) : null };
  if (mode === 'open' || down.can) canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', e => {
  const d = down;
  down = null;
  if (!d) return;
  if (d.can?.drag) { letGo(d.can); setHover(canisterAt(e.clientX, e.clientY)); return; }
  if (pull.drag) {
    pull.target += clamp(pull.drag.vx, -40, 40) * 0.22;
    pull.drag = null;
    pull.lastInput = clock;
    filmHover(e.clientX, e.clientY);
    return;
  }
  if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
  if (mode === 'shelf') {
    const c = canisterAt(e.clientX, e.clientY);
    if (c) openRoll(c);
  } else if (mode === 'open') {
    filmHover(e.clientX, e.clientY);
    if (hoverSeg?.kind === 'frame') openLightbox(hoverSeg);
    else if (hoverSeg?.kind === 'add') pickFiles(active.stock.id);
    else if (pick(e.clientX, e.clientY, [active.hit]) && !pick(e.clientX, e.clientY, active.film.segs.map(s => s.mesh))) closeRoll();
  }
});
addEventListener('wheel', e => {
  if (mode !== 'open' || lightbox.isOpen || simOpen) return;
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
  const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * k;
  pull.target = clamp(pull.target + d * 0.011 * (pull.visW / 16), pull.min - 2.4, pull.max + 2.4);
  pull.lastInput = clock;
  kick();
}, { passive: true });

addEventListener('keydown', e => {
  if (e.ctrlKey && e.shiftKey && e.code === 'KeyR') { e.preventDefault(); toggleRecording(); return; }
  if (simOpen && e.key === 'Escape') { closeFilms(); return; }
  if (e.target.isContentEditable || e.target.closest?.('.amt')) return;
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button')) return;      // the button's own
  if (lightbox.isOpen) {
    if (e.key === 'Escape') lightbox.zoomed ? lightbox.unzoom() : lightbox.close();
    else if (e.key === 'ArrowLeft') lightbox.go(-1);
    else if (e.key === 'ArrowRight') lightbox.go(1);
    else if (e.key === ' ' && lightbox.isVideo) { e.preventDefault(); lightbox.playPause(); }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); lightbox.toggle(); }
    else if (e.key === 'Delete') lightbox.remove();
    return;
  }
  if (mode === 'open') {
    if (e.key === 'Escape' || e.key === 'Backspace') closeRoll();
    else if (e.key === 'ArrowRight') stepFrame(1);
    else if (e.key === 'ArrowLeft') stepFrame(-1);
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const f = active.film, s = f.frames[f.frameAt(f.p - LEADER - pull.sigCenter)];
      if (s?.kind === 'frame') openLightbox(s);
    }
  } else if (mode === 'shelf') {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -L.cols, ArrowDown: L.cols }[e.key];
    if (by) {
      e.preventDefault();
      const i = canisters.indexOf(hover);
      setHover(canisters[i < 0 ? 0 : i + by] || hover);
    } else if (e.key === 'Enter' && hover) openRoll(hover);
  }
});

$('#back').addEventListener('click', () => closeRoll());
bindName($('#rollName'), () => active?.stock.id);
const scrub = $('#scrub');
const scrubTo = e => {
  if (mode !== 'open') return;
  const r = scrub.getBoundingClientRect();
  pull.target = clamp(clamp((e.clientX - r.left) / r.width, 0, 1) * pull.span + LEADER + pull.sigCenter, pull.min, pull.max);
  pull.lastInput = clock;
  kick();
};
scrub.addEventListener('pointerdown', e => { scrub.setPointerCapture(e.pointerId); scrub.classList.add('held'); scrubTo(e); });
scrub.addEventListener('pointermove', e => { if (scrub.classList.contains('held')) scrubTo(e); });
for (const ev of ['pointerup', 'pointercancel']) scrub.addEventListener(ev, () => scrub.classList.remove('held'));
const soundBtn = $('#sound');
window.anhe?.onAway?.(() => sound.hush());      // minimised while the opening still sounds
soundBtn.classList.toggle('off', !sound.on);
soundBtn.addEventListener('click', () => { sound.ensure(); soundBtn.classList.toggle('off', !sound.toggle()); });

// screen recording: the ring in the title bar, or Ctrl+Shift+R. While it runs, the ring is hidden from
// the page (so it never shows in the video) and main.js puts a pill window with the time in its place.
const recorder = new Recorder(sound), recBtn = $('#rec');
const PILL_W = 92;
const mmss = t => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
async function toggleRecording() {
  if (recorder.busy) return;
  if (!recorder.on) {
    const r = recBtn.getBoundingClientRect();
    document.body.classList.add('recording');
    try {
      await recorder.start({ x: r.right - PILL_W, y: r.top, w: PILL_W, h: r.height, dark: document.body.classList.contains('dark') || document.body.classList.contains('night') });
    } catch (e) {
      document.body.classList.remove('recording');
      console.warn('recording failed', e);
      toast('录屏没能开始');
    }
    return;
  }
  const r = await recorder.stop();
  document.body.classList.remove('recording');
  if (r?.file) toast(`录屏已保存 · ${mmss(r.seconds)}`, '打开位置', () => window.anhe.rec.reveal());
}
recorder.onEnded = () => { if (recorder.on) toggleRecording(); };
recBtn.addEventListener('click', toggleRecording);
window.anhe?.rec.onStopRequest(() => { if (recorder.on) toggleRecording(); });

// ---------------------------------------------------------------- data
async function loadData() {
  const [rs, ps] = await Promise.all([store.all('rolls'), store.all('photos')]);
  for (const r of rs) rolls.set(r.id, r);
  for (const p of ps) photos.set(p.id, p);
  const seeded = await store.getMeta('seeded');
  if (!seeded) {
    const manifest = await fetch('demo/manifest.json').then(r => r.json()).catch(() => []);
    const per = Math.ceil(manifest.length / STOCKS.length);
    const newRolls = [], newPhotos = [];
    STOCKS.forEach((s, i) => {
      const r = rolls.get(s.id) || { id: s.id, name: s.name, photoIds: [] };
      const share = manifest.slice(i * per, i * per + per);
      for (const [file, w, h] of share) {
        const p = { id: 'demo-' + file, roll: s.id, w, h, color: false, demo: 'demo/' + file, added: 0 };
        newPhotos.push(p); photos.set(p.id, p);
        if (!r.photoIds.includes(p.id)) r.photoIds.push(p.id);
      }
      rolls.set(s.id, r); newRolls.push(r);
    });
    await store.putMany('photos', newPhotos);
    await store.putMany('rolls', newRolls);
    await store.setMeta('seeded', 1);
  }
  for (const s of STOCKS) if (!rolls.has(s.id)) { const r = { id: s.id, name: s.name, photoIds: [] }; rolls.set(s.id, r); store.put('rolls', r); }
  // drop photos no roll refers to (for instance a deletion that was still undoable when the app closed)
  const used = new Set([...rolls.values()].flatMap(r => r.photoIds));
  for (const r of rolls.values()) r.photoIds = r.photoIds.filter(id => photos.has(id));
  for (const id of [...photos.keys()]) if (!used.has(id)) { photos.delete(id); store.del('photos', id); }
}

// ---------------------------------------------------------------- boot
async function boot() {
  let eager = false;      // a press while things are still loading counts: the prologue then starts at speed
  const press = () => { eager = true; };
  for (const e of ['pointerdown', 'keydown', 'wheel']) addEventListener(e, press, { capture: true, once: true });
  const calm = CALM || /[?&]prologue=0/.test(location.search);
  if (!calm) sound.overture();
  await Promise.all([loadLabelFonts(), document.fonts.ready]);
  canisters = STOCKS.map((s, i) => {
    const c = new Canister(s, i, renderer);
    c.film = new Film(s, c.pivot, renderer);
    c.film.light.copy(SUN_DIR);
    scene.add(c.root);
    return c;
  });
  await loadData();
  buildTags();
  syncNames();
  resize();
  setLight({ day: 1, table: 0, mirror: 1, bounce: 1 });
  Object.assign(view, shelfView());
  camera.position.copy(view.pos); camera.lookAt(view.target);
  await renderer.compileAsync(scene, camera).catch(() => {});
  if (!eager) await sound.awake();
  await prologue({
    canisters, view, shelfView, tween, ease, lerp, smooth, setLight, STUB, step, render, kick, sound, calm,
    turnWindow: a => { envTurn = a; },
    hurry: k => { hurry = k; },
    eager: () => eager,
    dawn: () => setNight(false),
    ready: () => window.anhe?.ready?.(),
  });
  hurry = 1;
  envTurn = 0;
  mode = 'shelf';
  wake();
  if (lastPointer.x >= 0) setHover(canisterAt(lastPointer.x, lastPointer.y));
  kick();
}

// test hooks: deterministic stepping for screenshots
window.__anhe = {
  freeze() { frozen = true; },
  thaw() { frozen = false; kick(); },
  advance(sec, fps = 60) { let t = sec; while (t > 1e-6) { const d = Math.min(1 / fps, t); step(d); t -= d; } render(); },
  open: i => openRoll(canisters[i]),
  close: () => closeRoll(),
  frame: i => { const s = active?.film.segs.find(x => x.kind === 'frame' && x.index === i); if (s) openLightbox(s); },
  hover: i => setHover(canisters[i] || null),
  add: (i, files) => addFiles(files, canisters[i].stock.id),
  rect: i => frameRect(i),
  sim: id => id ? chooseSim(id) : rollSim(active).id,
  films: on => on ? openFilms() : closeFilms(),
  simHover: id => previewSim(id),
  amt: v => { if (v != null) setAmt(v, true); return active?.film.lut.amt.value; },
  prints: () => active ? { sim: active.film.sim, n: active.film.prints.size, of: active.film.frameCount, on: active.film.segs.filter(s => s.uniforms.uPrintOn?.value > 0.99).length } : null,
  preview: () => ({ seg: preview.seg?.index ?? -1, playing: !!preview.tex, effects: !!preview.printTex, time: preview.video?.currentTime || 0 }),
  pull: d => { pull.target = clamp(pull.target + d, pull.min, pull.max); pull.lastInput = clock; kick(); },
  state: () => ({ mode, p: active?.film.p, pull: { ...pull, drag: null }, tweens: tweens.size }),
  sound: () => sound,
  tune(o) {
    if (o.light) setLight(o.light);
    if (o.sunColor) sun.light.color.set(o.sunColor);
    if (o.exposure != null) renderer.toneMappingExposure = o.exposure;
    if (o.wall) wall.material.color.set(o.wall);
    if (o.tone) renderer.toneMapping = THREE[o.tone];
    scene.traverse(m => { if (m.material) [].concat(m.material).forEach(x => { x.needsUpdate = true; }); });
    kick();
  },
  look(pos, target) { Object.assign(view, { pos: new THREE.Vector3(...pos), target: new THREE.Vector3(...target) }); kick(); },
  still: () => { still.t = 99; sun.wind = 0; },
  pushIn: () => { mode = 'boot'; },
  turn: (i, a) => { const c = canisters[i]; c.held = true; c.turn = a; shadowsDirty = true; kick(); },
  labels() {
    const k = 0.25, c = document.createElement('canvas');
    c.width = 2048 * k * 3; c.height = 1040 * k * 4;
    const g = c.getContext('2d');
    canisters.forEach((can, i) => g.drawImage(can.labelMaterial.map.image, (i % 3) * 2048 * k, Math.floor(i / 3) * 1040 * k, 2048 * k, 1040 * k));
    return c.toDataURL('image/png');
  },
  lightbox,
};

boot();
