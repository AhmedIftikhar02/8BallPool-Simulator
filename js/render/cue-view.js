import * as THREE from 'three';
import { woodMaps, linenWrapMaps } from './pbr.js';
import { IS_MOBILE } from './device.js';

const CUE_LENGTH = 1.47; // 58 in

/**
 * Cue stick model. Built along +Y from the tip (y = 0) to the butt, then
 * oriented so +Y points backwards from the cue ball along the stroke line.
 */
export class CueView {
  /** look (Locker cosmetics, optional): {forearm: [darkRGB, lightRGB]} for the forearm and butt wood. */
  constructor(scene, look = {}) {
    this.group = new THREE.Group();
    this.group.name = 'cue';
    // Grain runs along the cue: rotate the generated maps a quarter turn.
    const along = (maps, rx, ry) => {
      for (const t of Object.values(maps)) {
        t.center.set(0.5, 0.5);
        t.rotation = Math.PI / 2;
        t.repeat.set(rx, ry);
      }
      return maps;
    };
    const maple = along(woodMaps({ size: 512, seed: 61, dark: [196, 160, 112], light: [232, 206, 164] }), 0.6, 1);
    const [fd, fl] = look.forearm || [[14, 9, 7], [46, 28, 18]];
    const ebony = along(woodMaps({ size: 512, seed: 17, dark: fd, light: fl }), 0.6, 1);
    const linen = linenWrapMaps({ size: 256 });
    for (const t of Object.values(linen)) t.repeat.set(1, 4);

    const parts = [
      // [from y, to y, r0, r1, material]
      [0, 0.009, 0.0064, 0.0064, new THREE.MeshStandardMaterial({ color: 0x2a5d9e, roughness: 0.95 })], // chalked tip
      [0.009, 0.034, 0.0064, 0.0066, new THREE.MeshPhysicalMaterial({ color: 0xf2eee2, roughness: 0.3, clearcoat: 0.5 })], // ferrule
      [0.034, 0.74, 0.0066, 0.0102, new THREE.MeshPhysicalMaterial({ ...maple, roughness: 1, clearcoat: 0.7, clearcoatRoughness: 0.15 })], // shaft
      [0.74, 0.76, 0.0102, 0.0108, new THREE.MeshStandardMaterial({ color: 0xc8c8c8, metalness: 0.9, roughness: 0.25 })], // joint
      [0.76, 1.05, 0.0108, 0.0128, new THREE.MeshPhysicalMaterial({ ...ebony, roughness: 1, clearcoat: 0.9, clearcoatRoughness: 0.08 })], // forearm
      [1.05, 1.06, 0.0128, 0.0129, new THREE.MeshStandardMaterial({ color: 0xc9a45c, metalness: 0.9, roughness: 0.3 })], // ring
      [1.06, 1.33, 0.0129, 0.0138, new THREE.MeshStandardMaterial({ ...linen, roughness: 0.9 })], // Irish linen wrap
      [1.33, 1.34, 0.0138, 0.0139, new THREE.MeshStandardMaterial({ color: 0xc9a45c, metalness: 0.9, roughness: 0.3 })],
      [1.34, CUE_LENGTH, 0.0139, 0.0145, new THREE.MeshPhysicalMaterial({ ...ebony, roughness: 1, clearcoat: 0.9, clearcoatRoughness: 0.08 })], // butt
    ];
    this.materials = [];
    this.opacity = 1;
    for (const [y0, y1, r0, r1, mat] of parts) {
      const geo = new THREE.CylinderGeometry(r1, r0, y1 - y0, IS_MOBILE ? 24 : 40, 1, false);
      geo.translate(0, (y0 + y1) / 2, 0);
      // Transparent from the start (switching later would recompile the
      // shaders mid-game); opacity stays 1 unless the cue nears the camera.
      mat.transparent = true;
      this.materials.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      this.group.add(mesh);
    }
    scene.add(this.group);
    this._dir = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  /**
   * Place the cue for a stroke.
   * @param {number[]} contact  physics-frame point on the ball surface where the tip will strike
   * @param {number} heading    aim heading (radians, physics frame)
   * @param {number} elevation  cue elevation (radians)
   * @param {number} gap        tip distance back from the contact point (m)
   */
  pose(contact, heading, elevation, gap) {
    // Backward direction (from ball toward the butt), physics frame.
    const bx = -Math.cos(elevation) * Math.cos(heading);
    const by = -Math.cos(elevation) * Math.sin(heading);
    const bz = Math.sin(elevation);
    this._dir.set(bx, bz, -by).normalize();
    this.group.quaternion.setFromUnitVectors(this._up, this._dir);
    this.group.position.set(contact[0] + bx * gap, contact[2] + bz * gap, -(contact[1] + by * gap));
  }

  /**
   * Fade the cue out when it passes close to the camera (steep elevation
   * shots), instead of filling the screen with the inside of the shaft.
   */
  fadeNear(camera) {
    if (this.hand) this.hand.fadeNear(camera);
    const g = this.group;
    const cam = camera.position;
    // closest point on the cue axis (tip at g.position, along this._dir)
    const px = cam.x - g.position.x;
    const py = cam.y - g.position.y;
    const pz = cam.z - g.position.z;
    const t = Math.min(CUE_LENGTH, Math.max(0, px * this._dir.x + py * this._dir.y + pz * this._dir.z));
    const d = Math.hypot(px - this._dir.x * t, py - this._dir.y * t, pz - this._dir.z * t);
    const o = Math.min(1, Math.max(0.12, (d - 0.03) / 0.09));
    if (Math.abs(o - this.opacity) > 0.01) {
      this.opacity = o;
      for (const m of this.materials) {
        m.opacity = o;
        m.depthWrite = o > 0.99;
      }
    }
  }

  set visible(v) {
    this.group.visible = v;
    if (this.hand) this.hand.visible = v; // the bridge hand comes and goes with the cue
    if (this.figure) this.figure.visible = v;
  }

  get visible() {
    return this.group.visible;
  }
}
