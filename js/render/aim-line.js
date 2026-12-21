import * as THREE from 'three';

/**
 * The single aiming line: from the cue ball's edge along the aim direction
 * to where the cue ball's leading edge first touches something (an object
 * ball or a cushion). Nothing about what happens after contact is shown.
 */
export class AimLine {
  constructor(scene) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0.5, 0, 0); // starts at origin, extends along +x
    this.mat = new THREE.MeshBasicMaterial({ color: 0xf6f1e4, transparent: true, opacity: 0.62, depthWrite: false });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = 2;
    this.mesh.name = 'aim-line';
    scene.add(this.mesh);
    this.width = 0.0016;
  }

  /**
   * @param {number} x0 cue ball centre (physics x)
   * @param {number} y0 cue ball centre (physics y)
   * @param {number} heading aim heading (radians)
   * @param {number} R ball radius
   * @param {number} travel distance the cue ball centre travels before contact
   */
  update(x0, y0, heading, R, travel) {
    const start = R;
    const end = Math.max(start + 0.001, travel + R);
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    this.mesh.position.set(x0 + c * start, 0.0009, -(y0 + s * start));
    this.mesh.rotation.set(0, heading, 0);
    this.mesh.scale.set(end - start, 1, this.width);
  }

  setWidthForDistance(cameraDistance) {
    // keep the line visually thin but never vanishing at long range
    this.width = THREE.MathUtils.clamp(cameraDistance * 0.0011, 0.0012, 0.0034);
  }

  set visible(v) {
    this.mesh.visible = v;
  }
}
