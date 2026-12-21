import * as THREE from 'three';
import { woodTexture } from './textures.js';

const CUE_LENGTH = 1.47; // 58 in

/**
 * Cue stick model. Built along +Y from the tip (y = 0) to the butt, then
 * oriented so +Y points backwards from the cue ball along the stroke line.
 */
export class CueView {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'cue';
    const maple = woodTexture('#d9b98a', 31, 512, 128);
    maple.repeat.set(1, 1);
    const ebony = woodTexture('#1a0f0a', 17, 512, 128);

    const parts = [
      // [from y, to y, r0, r1, material]
      [0, 0.009, 0.0064, 0.0064, new THREE.MeshStandardMaterial({ color: 0x2a5d9e, roughness: 0.95 })], // chalked tip
      [0.009, 0.034, 0.0064, 0.0066, new THREE.MeshPhysicalMaterial({ color: 0xf2eee2, roughness: 0.3, clearcoat: 0.5 })], // ferrule
      [0.034, 0.74, 0.0066, 0.0102, new THREE.MeshPhysicalMaterial({ map: maple, roughness: 0.35, clearcoat: 0.6 })], // shaft
      [0.74, 0.76, 0.0102, 0.0108, new THREE.MeshStandardMaterial({ color: 0xc8c8c8, metalness: 0.9, roughness: 0.25 })], // joint
      [0.76, 1.05, 0.0108, 0.0128, new THREE.MeshPhysicalMaterial({ map: ebony, roughness: 0.3, clearcoat: 0.8 })], // forearm
      [1.05, 1.06, 0.0128, 0.0129, new THREE.MeshStandardMaterial({ color: 0xc9a45c, metalness: 0.9, roughness: 0.3 })], // ring
      [1.06, 1.33, 0.0129, 0.0138, new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.85 })], // wrap
      [1.33, 1.34, 0.0138, 0.0139, new THREE.MeshStandardMaterial({ color: 0xc9a45c, metalness: 0.9, roughness: 0.3 })],
      [1.34, CUE_LENGTH, 0.0139, 0.0145, new THREE.MeshPhysicalMaterial({ map: ebony, roughness: 0.3, clearcoat: 0.8 })], // butt
    ];
    for (const [y0, y1, r0, r1, mat] of parts) {
      const geo = new THREE.CylinderGeometry(r1, r0, y1 - y0, 28, 1, false);
      geo.translate(0, (y0 + y1) / 2, 0);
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

  set visible(v) {
    this.group.visible = v;
  }

  get visible() {
    return this.group.visible;
  }
}
