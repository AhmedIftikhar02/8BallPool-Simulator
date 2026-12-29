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
    // Soft contact shadow: a dark core where the ball touches the cloth and a
    // wide penumbra from the big overhead lamp (no shadow map needed).
    this.shadowGeo = new THREE.PlaneGeometry(radius * 3.6, radius * 3.6);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false });
    // Contact occlusion: the dark spot where a ball sits on the cloth.
    // One instanced draw for all 16 instead of 16 draw calls.
    this.shadowMesh = new THREE.InstancedMesh(this.shadowGeo, this.shadowMat, 16);
    this.shadowMesh.name = 'contact-shadows';
    this.shadowMesh.renderOrder = 1;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._m = new THREE.Matrix4();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < 16; i++) this.shadowMesh.setMatrixAt(i, this._zero);
    scene.add(this.shadowMesh);
    for (let id = 0; id <= 15; id++) {
      // Phenolic resin: a glossy coat over a slightly softer base colour.
      const mat = new THREE.MeshPhysicalMaterial({
        map: ballTexture(id, Math.min(MAX_TEX, quality === 'high' ? 2048 : quality === 'low' ? 512 : 1024)),
        // polished phenolic: a mirror-like clear coat over a smooth base,
        // crisp lamp highlights and clear reflections of the room
        roughness: 0.14,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.015,
        envMapIntensity: 1.3,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.castShadow = quality !== 'low';
      mesh.receiveShadow = false;
      mesh.name = `ball-${id}`;
      scene.add(mesh);
      this.meshes.set(id, mesh);
      this.offsets.set(id, new THREE.Quaternion());
    }
  }

  /** Reflections for the balls: the probe baked from the table surface. */
  setEnvMap(env) {
    for (const mesh of this.meshes.values()) {
      mesh.material.envMap = env;
      mesh.material.needsUpdate = true;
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
    const inst = this.shadowMesh;
    for (const [id, mesh] of this.meshes) {
      const b = world.ball(id);
      if (!b || b.state === STATE.POCKETED) {
        mesh.visible = false;
        inst.setMatrixAt(id, this._zero);
        continue;
      }
      mesh.visible = true;
      if (b.state === STATE.FALLING) inst.setMatrixAt(id, this._zero);
      else inst.setMatrixAt(id, this._m.makeTranslation(b.x, 0.0006, -b.y));
      mesh.position.set(b.x, b.z, -b.y);
      // physics (x,y,z) → three (x, z, −y): rotation vector maps the same way
      this._q.set(b.qx, b.qz, -b.qy, b.qw);
      mesh.quaternion.copy(this._q).multiply(this.offsets.get(id));
    }
    inst.instanceMatrix.needsUpdate = true;
  }
}
