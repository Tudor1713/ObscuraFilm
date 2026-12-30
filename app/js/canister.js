import * as THREE from '../vendor/three.module.js';
import { paintLabel } from './stocks.js';

// Canister geometry in scene units (1 unit = 1 cm). Origin at the centre of the bottom cap; the felt lip
// sits on +x and the film leaves it heading right-and-back, like the reference can.
export const R = 1.25;
export const BODY_Y0 = 0.17, BODY_Y1 = 4.33;
export const FILM_YC = 2.25;
export const MOUTH = new THREE.Vector2(1.36, -0.34);    // (x, z) of the slit
export const EXIT_HEADING = 0.6;                        // radians, turning from +x towards -z
const H = 4.5, TOP_Y = 5.0;                             // the shell, and the spool standing proud of it

// Three of the twelve came with bare tinplate ends, the rest are black
const TIN = new Set(['hp5', 'vista200', 'lucky100']);

const V = list => list.map(([r, y]) => new THREE.Vector2(r, y));

let shared;
function sharedParts() {
  if (shared) return shared;
  const black = new THREE.MeshPhysicalMaterial({
    color: 0x0c0b0b, metalness: 0, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.13, side: THREE.DoubleSide,
  });
  const tin = new THREE.MeshPhysicalMaterial({ color: 0xcfcac0, metalness: 1, roughness: 0.3, side: THREE.DoubleSide });
  const shell = new THREE.MeshPhysicalMaterial({ color: 0x100f0f, metalness: 0, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.16, side: THREE.DoubleSide });
  const plastic = new THREE.MeshPhysicalMaterial({ color: 0x131212, metalness: 0, roughness: 0.38, clearcoat: 0.25, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x040404, roughness: 0.9, side: THREE.DoubleSide, envMapIntensity: 0.2 });
  const felt = new THREE.MeshPhysicalMaterial({
    color: 0x070606, roughness: 1, sheen: 1, sheenColor: new THREE.Color(0x6a625a), sheenRoughness: 0.6,
  });

  // Pressed end caps: a sunken face with two beads to stiffen it, and a rim rolled tightly over the shell.
  // Turned from tight little radii, so each step holds its own thin line of light.
  const face = V([
    [0.47, 0.13], [0.475, 0.085], [0.49, 0.072], [0.6, 0.072], [0.64, 0.066], [0.668, 0.046], [0.7, 0.04], [0.735, 0.046], [0.76, 0.066], [0.79, 0.072],
    [0.95, 0.072], [0.985, 0.078], [1.01, 0.096], [1.04, 0.102], [1.128, 0.102], [1.155, 0.092], [1.17, 0.066], [1.178, 0.034], [1.19, 0.013], [1.212, 0.002],
    [1.244, 0], [1.27, 0.004], [1.289, 0.016], [1.298, 0.034], [1.3, 0.056], [1.3, 0.132], [1.296, 0.15], [1.287, 0.162], [1.273, 0.168], [1.252, 0.17],
  ]);
  const bottomCap = new THREE.LatheGeometry(face, 160);
  const topCap = new THREE.LatheGeometry(face.map(v => new THREE.Vector2(v.x, H - v.y)).reverse(), 160);

  // the spool: a hollow barrel with an eased mouth, and the bar the rewind fork catches
  const barrel = new THREE.LatheGeometry(V([
    [0.415, H - 0.16], [0.415, TOP_Y - 0.05], [0.411, TOP_Y - 0.028], [0.4, TOP_Y - 0.01], [0.384, TOP_Y], [0.342, TOP_Y], [0.33, TOP_Y - 0.004],
    [0.322, TOP_Y - 0.014], [0.319, TOP_Y - 0.03], [0.312, TOP_Y - 0.4], [0, TOP_Y - 0.4],
  ]).reverse(), 72);
  const keyBar = new THREE.BoxGeometry(0.62, 0.2, 0.1);
  keyBar.translate(0, TOP_Y - 0.26, 0);
  const well = new THREE.RingGeometry(0.4, 0.5, 48);       // the dark gap round it, and the hole at the foot
  well.rotateX(-Math.PI / 2); well.translate(0, H - 0.15, 0);
  const hub = new THREE.LatheGeometry(V([[0, 0.1], [0.3, 0.1], [0.31, 0.03], [0.33, 0.02], [0.41, 0.02], [0.42, 0.035], [0.42, 0.15]]), 48);

  // felt-lined light trap: the shell folds out into a spout around the slit
  const nOut = new THREE.Vector2(Math.sin(EXIT_HEADING), Math.cos(EXIT_HEADING)); // outward normal of the film path (x, z)
  const dir = new THREE.Vector2(Math.cos(EXIT_HEADING), -Math.sin(EXIT_HEADING));
  const P = (x, z) => new THREE.Vector2(x, -z);
  const outer = MOUTH.clone().addScaledVector(nOut, 0.1).addScaledVector(dir, 0.04);
  const inner = MOUTH.clone().addScaledVector(nOut, -0.1).addScaledVector(dir, 0.02);
  const shape = new THREE.Shape();
  shape.moveTo(...P(R * Math.cos(0.26) * 0.96, R * Math.sin(0.26) * 0.96).toArray());
  shape.bezierCurveTo(...P(1.31, 0.22).toArray(), ...P(1.45, 0.02).toArray(), ...P(outer.x, outer.y).toArray());
  shape.quadraticCurveTo(...P(outer.x - 0.02, outer.y - 0.1).toArray(), ...P(MOUTH.x + 0.02, MOUTH.y - 0.02).toArray());
  shape.quadraticCurveTo(...P(inner.x + 0.04, inner.y - 0.02).toArray(), ...P(inner.x, inner.y).toArray());
  shape.bezierCurveTo(...P(1.2, -0.55).toArray(), ...P(1.12, -0.56).toArray(), ...P(R * Math.cos(-0.46) * 0.96, R * Math.sin(-0.46) * 0.96).toArray());
  shape.closePath();
  const lip = new THREE.ExtrudeGeometry(shape, {
    depth: 4.1, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.026, bevelSegments: 4, curveSegments: 32,
  });
  lip.rotateX(-Math.PI / 2);
  lip.translate(0, 0.2, 0);
  const feltGeo = new THREE.BoxGeometry(0.26, 3.9, 0.17);
  feltGeo.rotateY(EXIT_HEADING);
  feltGeo.translate(MOUTH.x - dir.x * 0.1, FILM_YC, MOUTH.y - dir.y * 0.1);

  const hit = new THREE.CylinderGeometry(1.75, 1.75, 5.8, 16);
  hit.translate(0.2, 2.7, 0);

  shared = { black, tin, shell, plastic, dark, felt, bottomCap, topCap, barrel, keyBar, well, hub, lip, feltGeo, hit };
  return shared;
}

let blobTex;
function blobTexture() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  // nearly black where the rim touches, gone within a finger's width
  for (const [o, a] of [[0, 0.8], [0.5, 0.78], [0.575, 0.6], [0.63, 0.34], [0.72, 0.15], [0.85, 0.05], [1, 0]]) grd.addColorStop(o, `rgba(24,13,4,${a})`);
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  blobTex = new THREE.CanvasTexture(c);
  return blobTex;
}

export class Canister {
  constructor(stock, index, renderer) {
    const s = sharedParts();
    this.stock = stock;
    this.index = index;

    this.root = new THREE.Group();          // sits on the shelf / stage
    this.pivot = new THREE.Group();         // lift, tilt and turn
    this.root.add(this.pivot);

    const art = paintLabel(stock, index + 1);
    const map = new THREE.CanvasTexture(art.color);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const roughnessMap = new THREE.CanvasTexture(art.rough);
    // printed tinplate under varnish: the ink scatters, the varnish mirrors the window
    this.labelMaterial = new THREE.MeshPhysicalMaterial({
      map, roughnessMap, roughness: 1, metalness: 0.18,
      clearcoat: 0.85, clearcoatRoughness: 0.27, clearcoatRoughnessMap: roughnessMap,
    });
    const labelGeo = new THREE.CylinderGeometry(R, R, BODY_Y1 - BODY_Y0, 192, 1, true, Math.PI / 2, Math.PI * 2);
    labelGeo.translate(0, (BODY_Y0 + BODY_Y1) / 2, 0);

    const cap = TIN.has(stock.id) ? s.tin : s.black;
    const meshes = [
      new THREE.Mesh(labelGeo, this.labelMaterial),
      new THREE.Mesh(s.bottomCap, cap),
      new THREE.Mesh(s.topCap, cap),
      new THREE.Mesh(s.lip, s.shell),
      new THREE.Mesh(s.feltGeo, s.felt),
      new THREE.Mesh(s.hub, s.plastic),
      new THREE.Mesh(s.well, s.dark),
    ];
    for (const m of meshes) { m.castShadow = true; m.receiveShadow = true; this.pivot.add(m); }

    this.spool = new THREE.Group();
    for (const [g, mat] of [[s.barrel, s.plastic], [s.keyBar, s.plastic]]) {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = m.receiveShadow = true;
      this.spool.add(m);
    }
    this.pivot.add(this.spool);

    this.hit = new THREE.Mesh(s.hit, new THREE.MeshBasicMaterial({ visible: false }));
    this.hit.userData.canister = this;
    this.root.add(this.hit);

    this.blob = new THREE.Mesh(
      new THREE.PlaneGeometry(4.5, 4.5),
      new THREE.MeshBasicMaterial({
        map: blobTexture(), transparent: false, depthWrite: false, color: 0xffffff,
        blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        opacity: 0.8,
      }),
    );
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.set(0.1, 0.004, 0);
    this.blob.renderOrder = 0.8;
    this.root.add(this.blob);

    this.meshes = [...meshes, ...this.spool.children];
    this.lift = 0; this.tilt = 0; this.turn = 0; this.spin = 0; this.out = 0;   // `out` = towards you, off the shelf
    this.grounded = 1;   // fades the contact shadow while the can is carried through the air
  }

  setStage(on) {
    for (const m of this.meshes) m.renderOrder = on ? 10 : 0;
    this.blob.renderOrder = on ? 10.5 : 0.8;
  }

  apply() {
    this.pivot.position.set(0, this.lift, this.out);
    this.pivot.rotation.set(0, this.turn, this.tilt, 'YXZ');
    this.spool.rotation.y = this.spin;
    const k = Math.max(0, 1 - this.lift / 2.2);
    this.blob.position.z = this.out;
    this.blob.scale.setScalar(1 + this.lift * 0.35);
    this.blob.material.opacity = 0.8 * k * k * this.grounded;
  }

  dispose() {
    this.labelMaterial.map.dispose();
    this.labelMaterial.roughnessMap.dispose();
    this.labelMaterial.dispose();
  }
}
