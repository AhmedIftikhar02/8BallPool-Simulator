import * as THREE from 'three';
import { ballTexture, contactShadowTexture } from './textures.js';
import { STATE } from '../physics/constants.js';
import { IS_MOBILE, MAX_TEX } from './device.js';

/** Ball meshes driven by physics state. */
export class BallsView {
  constructor(scene, radius, quality) {
    this.scene = scene;
    this.R = radius;
    this.meshes = new Map();
    this.offsets = new Map();
    // Balls are small on a phone screen: 40×28 is visually identical there.
    const seg = quality === 'low' ? [24, 16] : IS_MOBILE ? [40, 28] : [48, 32];
    this.geo = new THREE.SphereGeometry(radius, seg[0], seg[1]);
    this._q = new THREE.Quaternion();
    this.shadows = new Map();
    this.shadowGeo = new THREE.PlaneGeometry(radius * 2.7, radius * 2.7);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false });
    for (let id = 0; id <= 15; id++) {
      // Phenolic resin: a glossy coat over a slightly softer base colour.
      const mat = new THREE.MeshPhysicalMaterial({
        map: ballTexture(id, Math.min(MAX_TEX, quality === 'high' ? 2048 : quality === 'low' ? 512 : 1024)),
        roughness: 0.28,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.0,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.castShadow = quality !== 'low';
      mesh.receiveShadow = false;
      mesh.name = `ball-${id}`;
      scene.add(mesh);
      this.meshes.set(id, mesh);
      this.offsets.set(id, new THREE.Quaternion());
      // Contact occlusion: the dark spot where a ball sits on the cloth.
      const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
      shadow.name = `contact-${id}`;
      shadow.renderOrder = 1;
      scene.add(shadow);
      this.shadows.set(id, shadow);
    }
  }

  /** Give a ball a random starting orientation (purely visual). */
  randomizeOrientation(id, rng = Math.random) {
    const u1 = rng();
    const u2 = rng();
    const u3 = rng();
    const q = new THREE.Quaternion(
      Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2),
      Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2),
      Math.sqrt(u1) * Math.sin(2 * Math.PI * u3),
      Math.sqrt(u1) * Math.cos(2 * Math.PI * u3)
    );
    this.offsets.set(id, q);
  }

  update(world) {
    for (const b of world.balls) {
      const mesh = this.meshes.get(b.id);
      if (!mesh) continue;
      const shadow = this.shadows.get(b.id);
      if (b.state === STATE.POCKETED) {
        mesh.visible = false;
        shadow.visible = false;
        continue;
      }
      mesh.visible = true;
      shadow.visible = b.state !== STATE.FALLING;
      shadow.position.set(b.x, 0.0006, -b.y);
      mesh.position.set(b.x, b.z, -b.y);
      // physics (x,y,z) → three (x, z, −y): rotation vector maps the same way
      this._q.set(b.qx, b.qz, -b.qy, b.qw);
      mesh.quaternion.copy(this._q).multiply(this.offsets.get(b.id));
    }
    for (const [id, mesh] of this.meshes) {
      if (!world.ball(id)) {
        mesh.visible = false;
        this.shadows.get(id).visible = false;
      }
    }
  }
}
