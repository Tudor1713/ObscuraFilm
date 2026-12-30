// The first five seconds, played by the shelf itself: a dark room, the window's reflection sliding round
// the first can; its film comes out of the felt; then the morning gets in, the camera steps back, and there
// are twelve. The name stands beside the can and goes up to its corner with the light. A click, a key or
// the wheel runs the rest of it through at once.
import * as THREE from '../vendor/three.module.js';

const DIM = { day: 0.045, bounce: 0.13 };
const LENGTH = 5.25;     // 2.75 in the dark, 2.5 stepping back; opening.ogg is mixed to these times

export async function prologue(o) {
  const { canisters, view, shelfView, tween, ease, lerp, smooth, setLight, STUB } = o;
  const body = document.body, brand = document.querySelector('#brand');
  const home = shelfView();

  if (o.calm) {
    o.dawn();
    setLight({ day: 0, table: 0, mirror: 0, bounce: 0 });
    o.step(0.001); o.render(); o.ready();
    body.classList.remove('booting', 'title');
    body.classList.add('here');
    await tween(0.7, e => setLight({ day: e, mirror: e, bounce: e }), { ease: ease.sine });
    return;
  }

  // close on the first can, standing right of the middle so the name has the dark to itself
  const hero = canisters[0], at = hero.root.position.clone();
  const t = Math.tan(12 * Math.PI / 180), aspect = innerWidth / innerHeight;
  const macro = (dist, side, y, el, az) => {
    const target = new THREE.Vector3(at.x - side * 2 * dist * t * aspect, at.y + y, at.z + 0.6);
    return { target, pos: target.clone().add(new THREE.Vector3(Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist)) };
  };
  const side = aspect > 1.3 ? 0.2 : 0.06;
  const A = macro(11.5, side, 3.35, 0.2, 0.2), B = macro(13.2, side, 3.0, 0.13, 0.06);
  for (const c of canisters) { c.held = true; c.film.p = c === hero ? 0.12 : 0.3; c.film.update(); }
  setLight({ day: 0, table: 0, mirror: 0, bounce: 0 });
  view.pos.copy(A.pos); view.target.copy(A.target);
  o.turnWindow(2.2);

  // the name, large, in the dark: placed by transform from where it will end up
  const m = brand.querySelector('.mark').getBoundingClientRect(), k = Math.max(2.4, Math.min(4.2, innerHeight / 225));
  brand.style.setProperty('--tx', `${(innerWidth * 0.17 - m.left).toFixed(1)}px`);
  brand.style.setProperty('--ty', `${(innerHeight * 0.44 - m.top).toFixed(1)}px`);
  brand.style.setProperty('--tk', k.toFixed(3));
  o.step(0.001); o.render(); o.ready();
  body.classList.remove('booting');

  let skipped = false;
  const skip = () => { skipped = true; o.hurry(9); o.sound.hush(); body.classList.add('hurry'); off(); };
  const evs = ['pointerdown', 'keydown', 'wheel'];
  const off = () => evs.forEach(e => removeEventListener(e, skip, true));
  evs.forEach(e => addEventListener(e, skip, true));
  if (o.eager()) skip();

  o.sound.sing();
  tween(LENGTH, (e, q) => { const pace = o.sound.follow(q * LENGTH); if (!skipped) o.hurry(pace); });
  const when = (sec, fn) => tween(0.001, () => {}, { delay: sec }).then(fn);
  const drift = tween(2.75, e => { view.pos.lerpVectors(A.pos, B.pos, e); view.target.lerpVectors(A.target, B.target, e); }, { ease: x => x * (2 - x) * 0.6 + x * 0.4 });
  tween(2.6, (e, q) => { o.turnWindow(lerp(2.2, 0, e)); setLight({ mirror: 0.62 * smooth(0, 0.3, q) }); }, { delay: 0.12, ease: ease.sine });
  tween(1.9, e => { hero.film.p = lerp(0.12, STUB.p, e); hero.spin = -hero.film.p / 0.52; hero.film.update(); }, { delay: 0.95, ease: ease.inOut });
  // a first greyness on the wall behind it, enough for the film to show what it is
  tween(1.7, e => setLight({ day: DIM.day * e, bounce: DIM.bounce * e }), { delay: 1.0, ease: ease.sine });
  when(1.0, () => body.classList.add('named'));

  await drift;
  // morning: the sun comes across the shelf while the camera steps back to see all of it
  const P0 = view.pos.clone(), T0 = view.target.clone();
  tween(2.2, e => setLight({ day: lerp(DIM.day, 1, e), bounce: lerp(DIM.bounce, 1, e), mirror: lerp(0.62, 1, e) }), { ease: ease.sine, delay: 0.1 });
  when(0.55, () => { body.classList.remove('title', 'named'); o.dawn(); });
  when(1.75, () => body.classList.add('here'));
  for (const c of canisters) if (c !== hero) tween(1.0, e => { c.film.p = lerp(0.3, STUB.p, e); c.film.update(); }, { delay: 0.75 + c.order * 0.1, ease: ease.out });
  await tween(2.5, e => {
    view.pos.lerpVectors(P0, home.pos, e);
    view.target.lerpVectors(T0, home.target, e);
  }, { ease: x => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2) * 0.55 + ease.inOut(x) * 0.45 });
  off();
  body.classList.remove('hurry');
  for (const c of canisters) { c.held = false; c.film.p = STUB.p; c.film.update(); }
  Object.assign(view, shelfView());
}
