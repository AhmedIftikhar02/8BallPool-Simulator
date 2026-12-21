import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

/**
 * The single aiming line: from the cue ball's edge along the aim direction
 * to where the cue ball's leading edge first touches something (an object
 * ball or a cushion). Nothing about what happens after contact is shown.
 *
 * Drawn as a screen-space line (constant pixel width, anti-aliased) with a
 * faint dark edge so it reads on the green cloth at any distance. It sits
 * 2.5 mm above the cloth, well clear of depth precision limits.
 */
export class AimLine {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'aim-line';
    const geo = new LineGeometry();
    geo.setPositions([0, 0, 0, 1, 0, 0]);
    // Depth-tested so the cue ball hides the start of the line: it emerges
    // from in front of the ball, as a line on the cloth would.
    const common = { transparent: true, depthTest: true, depthWrite: false, worldUnits: false };
    this.edgeMat = new LineMaterial({ color: 0x0a1a12, linewidth: 4.5, opacity: 0.4, ...common });
    this.coreMat = new LineMaterial({ color: 0xfffaf0, linewidth: 2, opacity: 0.95, ...common });
    const edge = new Line2(geo, this.edgeMat);
    const core = new Line2(geo, this.coreMat);
    edge.renderOrder = 10;
    core.renderOrder = 11;
    edge.frustumCulled = false;
    core.frustumCulled = false;
    this.group.add(edge, core);
    scene.add(this.group);
    this.setResolution(window.innerWidth, window.innerHeight);
  }

  /** LineMaterial needs the viewport size (CSS pixels) to keep its pixel width. */
  setResolution(w, h) {
    this.edgeMat.resolution.set(w, h);
    this.coreMat.resolution.set(w, h);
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
    this.group.position.set(x0 + c * start, 0.0025, -(y0 + s * start));
    this.group.rotation.set(0, heading, 0);
    this.group.scale.set(end - start, 1, 1);
  }

  setWidthForDistance() {
    /* screen-space line: width is constant in pixels */
  }

  set visible(v) {
    this.group.visible = v;
  }
}
