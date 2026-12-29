import * as THREE from 'three';

/**
 * Particle effects in one draw call: chalk puffs when the tip strikes,
 * chalk flecks on hard ball contacts, dust when a ball drops into a pocket
 * or slams a cushion, and fine dust motes drifting in the lamp's light.
 *
 * Everything lives in a fixed pool (no allocation while playing, so no
 * garbage-collection hitches) drawn as one THREE.Points with a tiny shader.
 * Burst particles only exist for about a second; while none are alive the
 * system reports idle and the frame loop can stop redrawing the table.
 * Motes only advance on frames that are drawn anyway, so they never force a
 * redraw of an idle table by themselves.
 */
const VERT = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max( 1.0, aSize * uScale / -mv.z );
  // sub-pixel points fade instead of flickering
  vAlpha = aAlpha * clamp( aSize * uScale / -mv.z, 0.0, 1.0 );
  vColor = aColor;
}`;
const FRAG = `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot( p, p );
  if ( d > 1.0 ) discard;
  float a = vAlpha * ( 1.0 - d ) * ( 1.0 - d );
  gl_FragColor = vec4( vColor, a );
}`;

export class Particles {
  /**
   * @param {THREE.Scene} scene
   * @param {{max?:number, motes?:number}} opts
   */
  constructor(scene, { max = 320, motes = 60 } = {}) {
    this.max = max;
    this.moteCount = Math.min(motes, max);
    const n = max;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.alpha0 = new Float32Array(n);
    this.color = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.age = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.gravity = new Float32Array(n);
    this.next = this.moteCount; // ring-buffer cursor for bursts
    this.live = 0; // burst particles alive
    this.moteT = 0;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uScale: { value: 500 } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.name = 'particles';
    this.points.renderOrder = 3;
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.geometry = g;
    this.seedMotes();
  }

  /** Point size scale: pixels per metre at 1 m distance. */
  setViewport(heightPx, camera) {
    this.material.uniforms.uScale.value = (heightPx * camera.projectionMatrix.elements[5]) / 2;
  }

  seedMotes() {
    for (let i = 0; i < this.moteCount; i++) this.resetMote(i, true);
  }

  resetMote(i, anywhere) {
    const k = i * 3;
    // inside the lamp's light cone above the cloth
    this.pos[k] = (Math.random() * 2 - 1) * 1.05;
    this.pos[k + 1] = anywhere ? 0.08 + Math.random() * 0.8 : 0.85 + Math.random() * 0.06;
    this.pos[k + 2] = (Math.random() * 2 - 1) * 0.42;
    this.vel[k] = (Math.random() - 0.5) * 0.012;
    this.vel[k + 1] = -0.004 - Math.random() * 0.008;
    this.vel[k + 2] = (Math.random() - 0.5) * 0.012;
    this.size[i] = 0.0011 + Math.random() * 0.0012;
    const c = 0.9 + Math.random() * 0.1;
    this.color[k] = c;
    this.color[k + 1] = c * 0.93;
    this.color[k + 2] = c * 0.8;
    this.alpha[i] = 0;
    this.alpha0[i] = 0.12 + Math.random() * 0.18;
    this.age[i] = anywhere ? Math.random() * 20 : 0;
    this.life[i] = 14 + Math.random() * 12;
  }

  /** True while burst particles are alive (the scene needs redrawing). */
  get active() {
    return this.live > 0;
  }

  burst(x, y, z, { count = 10, color = [1, 1, 1], speed = 0.2, up = 0.1, size = 0.006, grow = 0.02, life = 0.8, alpha = 0.5, drag = 3, gravity = 0, dir = null, spread = 1 } = {}) {
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = this.next + 1 >= this.max ? this.moteCount : this.next + 1;
      // a free slot adds a live particle; a busy one (oldest) is reused in place
      if (!(this.life[i] > 0 && this.age[i] < this.life[i])) this.live++;
      const k = i * 3;
      this.pos[k] = x;
      this.pos[k + 1] = y;
      this.pos[k + 2] = z;
      // random direction, optionally biased along dir
      let vx = Math.random() * 2 - 1;
      let vy = Math.random() * 2 - 1;
      let vz = Math.random() * 2 - 1;
      const l = Math.hypot(vx, vy, vz) || 1;
      vx /= l;
      vy /= l;
      vz /= l;
      if (dir) {
        vx = dir[0] + vx * spread;
        vy = dir[1] + vy * spread;
        vz = dir[2] + vz * spread;
      }
      const s = speed * (0.4 + Math.random() * 0.8);
      this.vel[k] = vx * s;
      this.vel[k + 1] = vy * s * 0.6 + up * (0.5 + Math.random());
      this.vel[k + 2] = vz * s;
      this.size[i] = size * (0.6 + Math.random() * 0.8);
      this.grow[i] = grow * (0.7 + Math.random() * 0.6);
      this.alpha0[i] = alpha * (0.6 + Math.random() * 0.4);
      this.alpha[i] = this.alpha0[i];
      const j = 0.92 + Math.random() * 0.16;
      this.color[k] = Math.min(1, color[0] * j);
      this.color[k + 1] = Math.min(1, color[1] * j);
      this.color[k + 2] = Math.min(1, color[2] * j);
      this.age[i] = 0;
      this.life[i] = life * (0.7 + Math.random() * 0.6);
      this.drag[i] = drag;
      this.gravity[i] = gravity;
    }
  }

  // ---- effects used by the game ---------------------------------------------
  /** Blue chalk puff off the cue tip. p = three.js position, d = stroke direction. */
  chalk(p, d, power = 0.5) {
    this.burst(p.x, p.y, p.z, {
      count: 8 + Math.round(power * 10),
      color: [0.42, 0.58, 0.86],
      speed: 0.08 + power * 0.25,
      up: 0.02,
      size: 0.003,
      grow: 0.018,
      life: 0.9,
      alpha: 0.45,
      drag: 4.5,
      gravity: -0.05,
      dir: [-d.x * 0.6, 0.15, -d.z * 0.6],
      spread: 0.9,
    });
  }

  /** Tiny chalk flecks where two balls meet hard. */
  contact(x, y, z, speed) {
    if (speed < 1.2) return;
    this.burst(x, y, z, { count: Math.min(6, 2 + Math.round(speed)), color: [0.6, 0.72, 0.9], speed: 0.12, up: 0.02, size: 0.0022, grow: 0.006, life: 0.5, alpha: 0.3, drag: 5, gravity: -0.1 });
  }

  /** Puff of dust rising out of a pocket as a ball drops in. */
  pocketDust(x, y, z, speed) {
    this.burst(x, y, z, { count: 6 + Math.min(8, Math.round(speed * 4)), color: [0.85, 0.82, 0.76], speed: 0.06, up: 0.06, size: 0.006, grow: 0.03, life: 1.0, alpha: 0.16, drag: 2.5 });
  }

  /** Cloth dust shaken off a cushion by a hard hit. */
  cushionDust(x, y, z, speed) {
    if (speed < 1.6) return;
    this.burst(x, y, z, { count: 3 + Math.min(5, Math.round(speed)), color: [0.75, 0.8, 0.76], speed: 0.05, up: 0.03, size: 0.004, grow: 0.015, life: 0.8, alpha: 0.12, drag: 3 });
  }

  /**
   * Advance the simulation.
   * @param {number} dt seconds
   * @param {boolean} drawing true when this frame is being rendered anyway
   */
  update(dt, drawing) {
    if (this.live === 0 && !drawing) return;
    const P = this.pos;
    const V = this.vel;
    // motes: slow drift, fade in and out, respawn at the top
    if (drawing && this.moteCount) {
      const t = Math.min(dt, 0.05);
      this.moteT += t;
      for (let i = 0; i < this.moteCount; i++) {
        const k = i * 3;
        this.age[i] += t;
        P[k] += (V[k] + Math.sin(this.moteT * 0.3 + i) * 0.003) * t;
        P[k + 1] += V[k + 1] * t;
        P[k + 2] += (V[k + 2] + Math.cos(this.moteT * 0.27 + i * 1.7) * 0.003) * t;
        const a = this.age[i] / this.life[i];
        this.alpha[i] = this.alpha0[i] * Math.min(1, a * 6) * Math.min(1, (1 - a) * 6);
        if (a >= 1 || P[k + 1] < 0.03) this.resetMote(i, false);
      }
    }
    let live = 0;
    if (this.live > 0) {
      const t = Math.min(dt, 0.05);
      for (let i = this.moteCount; i < this.max; i++) {
        if (!(this.life[i] > 0) || this.age[i] >= this.life[i]) continue;
        const k = i * 3;
        this.age[i] += t;
        if (this.age[i] >= this.life[i]) {
          this.alpha[i] = 0;
          this.size[i] = 0;
          continue;
        }
        live++;
        const damp = Math.exp(-this.drag[i] * t);
        V[k] *= damp;
        V[k + 1] = V[k + 1] * damp + this.gravity[i] * t;
        V[k + 2] *= damp;
        P[k] += V[k] * t;
        P[k + 1] = Math.max(0.001, P[k + 1] + V[k + 1] * t);
        P[k + 2] += V[k + 2] * t;
        this.size[i] += this.grow[i] * t;
        const a = this.age[i] / this.life[i];
        this.alpha[i] = this.alpha0[i] * (1 - a) * (1 - a);
      }
    }
    this.live = live;
    const g = this.geometry.attributes;
    g.position.needsUpdate = true;
    g.aSize.needsUpdate = true;
    g.aAlpha.needsUpdate = true;
    g.aColor.needsUpdate = true;
  }
}
