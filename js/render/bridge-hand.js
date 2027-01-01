import * as THREE from 'three';
import { IS_MOBILE } from './device.js';

/**
 * The bridge hand: a left hand in an open bridge on the cloth, the cue
 * resting in the V between the raised thumb and the index knuckle, with the
 * wrist and a shirt sleeve running back toward the player.
 *
 * Built from tapered segments and soft ellipsoids (no model download) and
 * re-posed every frame from the cue: it sits where the cue crosses the
 * bridge distance behind the cue ball, at the height the cue needs (the
 * fingers stay on the cloth, so a raised cue lifts the knuckles and the
 * thumb), turns with the aim, and moves onto the rail when the cue ball is
 * close to a cushion.
 */
const BRIDGE = 0.2; // bridge length: cue ball centre to the V of the hand (m)
const SKIN = '#b98062';
const CREASE = '#a46a50'; // knuckles and joints: a touch darker, like skin folds

export class BridgeHand {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'bridge-hand';
    const seg = IS_MOBILE ? 14 : 20;
    this.skin = new THREE.MeshPhysicalMaterial({
      color: SKIN,
      roughness: 0.52,
      metalness: 0,
      // a warm sheen at grazing angles reads as light passing under the skin
      sheen: 0.35,
      sheenColor: new THREE.Color('#e9a48a'),
      sheenRoughness: 0.6,
      clearcoat: 0.06,
      clearcoatRoughness: 0.7,
    });
    this.jointMat = this.skin.clone();
    this.jointMat.color = new THREE.Color(CREASE);
    this.nailMat = new THREE.MeshPhysicalMaterial({ color: '#e9c4b2', roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    this.sleeveMat = new THREE.MeshStandardMaterial({ color: '#23272d', roughness: 0.92 });
    this.cyl = new THREE.CylinderGeometry(1, 1, 1, seg, 1, true); // unit tube, scaled per segment
    this.sph = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75));
    this.parts = [];
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this.surface = 0;
    this.g = 0.04;
    this.build();
    scene.add(this.group);
    this.visible = false;
  }

  mesh(geo, mat) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = false;
    this.group.add(m);
    return m;
  }

  /** Creates the meshes; their transforms are set in layout(). */
  build() {
    const P = (name, mat = this.skin, jmat = mat) => {
      const p = { name, tube: this.mesh(this.cyl, mat), j0: this.mesh(this.sph, jmat), j1: this.mesh(this.sph, mat) };
      this.parts.push(p);
      return p;
    };
    // fingers: three bones each (knuckle → middle joint → end joint → tip)
    this.fingers = ['index', 'middle', 'ring', 'little'].map((n) => ({
      prox: P(`${n}-1`, this.skin, this.jointMat),
      mid: P(`${n}-2`, this.skin, this.jointMat),
      dist: P(`${n}-3`, this.skin, this.jointMat),
      nail: this.mesh(this.sph, this.nailMat),
    }));
    this.thumb = { meta: P('thumb-1'), prox: P('thumb-2'), nail: this.mesh(this.sph, this.nailMat) };
    this.palm = this.mesh(this.sph, this.skin);
    this.thenar = this.mesh(this.sph, this.skin); // the thumb's muscle pad
    this.heel = this.mesh(this.sph, this.skin);
    this.wrist = P('wrist');
    this.sleeve = P('sleeve', this.sleeveMat);
  }

  /** Tapered limb from a to b (hand space), radii r0 at a, r1 at b. */
  limb(p, a, b, r0, r1) {
    const d = this._d.subVectors(b, a);
    const len = d.length();
    const t = p.tube;
    t.position.copy(a).addScaledVector(d, 0.5);
    t.quaternion.setFromUnitVectors(this._up, d.normalize());
    t.scale.set((r0 + r1) / 2, len, (r0 + r1) / 2);
    p.j0.position.copy(a);
    p.j0.scale.setScalar(r0);
    p.j1.position.copy(b);
    p.j1.scale.setScalar(r1);
  }

  /** Hand-space point: f forward (toward the ball), l to the left, u up from the surface. */
  hp(v, f, l, u) {
    return v.set(f, u, -l);
  }

  /** Lay out the hand for a V height g above the surface it rests on. */
  layout(g) {
    const V = (f, l, u) => new THREE.Vector3(f, u, -l);
    // the V sits on the cue line (l = 0): thumb just right of it, index knuckle just left
    const kn = [
      [-0.012, 0.013, g - 0.007, 0.0088, 0.0076, [0.07, 0.033]],
      [-0.02, 0.033, g - 0.013, 0.009, 0.0078, [0.082, 0.062]],
      [-0.03, 0.051, g - 0.019, 0.0085, 0.0073, [0.068, 0.087]],
      [-0.044, 0.067, g - 0.025, 0.0075, 0.0063, [0.044, 0.103]],
    ];
    kn.forEach(([f, l, u, r0, r1, [tf, tl]], i) => {
      const K = V(f, l, Math.max(0.017, u));
      const T = V(tf, tl, r1 * 0.85 + 0.0004); // fingertip resting on the surface
      // joints along the finger (bones ~ 45 / 30 / 25 %), lifted into a natural arch
      const lift = 0.006 + 0.18 * Math.max(0, K.y - 0.02);
      const M = K.clone().lerp(T, 0.45);
      M.y += lift;
      const D = K.clone().lerp(T, 0.75);
      D.y += lift * 0.55;
      const fg = this.fingers[i];
      const rm = r0 * 0.88;
      const rd = r1 * 0.95;
      this.limb(fg.prox, K, M, r0 * 1.05, rm);
      this.limb(fg.mid, M, D, rm, rd);
      this.limb(fg.dist, D, T, rd, r1 * 0.85);
      // nail: a thin shell on top of the tip, along the finger
      const dir = this._a.subVectors(T, M).normalize();
      fg.nail.position.copy(T).addScaledVector(dir, -r1 * 0.55);
      fg.nail.position.y += r1 * 0.62;
      fg.nail.quaternion.setFromUnitVectors(this._up, dir);
      fg.nail.scale.set(r1 * 0.78, r1 * 1.25, r1 * 0.42);
    });
    // thumb: from the base of the palm up beside the index knuckle; its top forms the V
    const C = V(-0.062, -0.002, 0.017);
    const Mt = V(-0.032, -0.012, Math.max(0.02, g - 0.012));
    const Tt = V(0.006, -0.011, Math.max(0.024, g - 0.006));
    this.limb(this.thumb.meta, C, Mt, 0.0125, 0.0108);
    this.limb(this.thumb.prox, Mt, Tt, 0.0108, 0.0092);
    const td = this._a.subVectors(Tt, Mt).normalize();
    this.thumb.nail.position.copy(Tt).addScaledVector(td, -0.004);
    this.thumb.nail.position.y += 0.006;
    this.thumb.nail.quaternion.setFromUnitVectors(this._up, td);
    this.thumb.nail.scale.set(0.0075, 0.011, 0.0035);
    // palm: a soft slab from the knuckles back to the heel, tilted down toward the heel
    const knuckleH = Math.max(0.017, g - 0.016);
    this.palm.position.copy(V(-0.052, 0.036, (knuckleH + 0.016) / 2 + 0.002));
    this.palm.scale.set(0.046, 0.017, 0.04);
    this.palm.rotation.set(0, 0, Math.atan2(knuckleH - 0.016, 0.07) * 0.9);
    this.thenar.position.copy(V(-0.062, 0.008, 0.019));
    this.thenar.scale.set(0.03, 0.016, 0.02);
    this.thenar.rotation.set(0, 0.5, 0.15);
    this.heel.position.copy(V(-0.092, 0.03, 0.015));
    this.heel.scale.set(0.028, 0.015, 0.036);
    // wrist and forearm back toward the player, then the sleeve
    const W0 = V(-0.1, 0.034, 0.022);
    const W1 = V(-0.2, 0.068, 0.06);
    this.limb(this.wrist, W0, W1, 0.024, 0.029);
    this.limb(this.sleeve, V(-0.195, 0.07, 0.058), V(-0.36, 0.17, 0.12), 0.034, 0.04);
  }

  /**
   * Place the hand for the current cue.
   * contact: physics point on the cue ball where the tip strikes; heading, elevation: radians.
   * geom: table geometry (for the rail and the cushion line).
   */
  place(contact, heading, elevation, geom, cueRadius = 0.0068) {
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    // where the cue axis is BRIDGE metres back (horizontally) from the contact
    const gx = contact[0] - ch * BRIDGE;
    const gy = contact[1] - sh * BRIDGE;
    const axisZ = contact[2] + Math.tan(elevation) * BRIDGE;
    // on the cloth, or on the rail when the bridge point is past the cushion line
    const off = Math.abs(gx) > geom.halfLength - 0.012 || Math.abs(gy) > geom.halfWidth - 0.012;
    const surface = off ? geom.table.railHeight : 0;
    const g = Math.min(0.13, Math.max(0.028, axisZ - cueRadius - surface));
    if (Math.abs(g - this.g) > 0.0004 || !this._laid) {
      this.layout(g);
      this.g = g;
      this._laid = true;
    }
    this.group.position.set(gx, surface, -gy);
    this.group.rotation.set(0, heading, 0);
  }

  /** Hide when the camera is right on top of the hand (very low aim views). */
  fadeNear(camera) {
    const p = this.group.position;
    const c = camera.position;
    const near = Math.hypot(c.x - p.x, c.y - p.y - this.g, c.z - p.z) < 0.085;
    this.group.visible = this._want && !near && !this.suppressed;
  }

  set visible(v) {
    this._want = v;
    this.group.visible = v && !this.suppressed;
  }

  /** Hidden while the full player figure stands at the table instead. */
  suppress(on) {
    this.suppressed = on;
    this.group.visible = this._want && !on;
  }

  get visible() {
    return this.group.visible;
  }
}
