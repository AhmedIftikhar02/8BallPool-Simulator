import * as THREE from 'three';

const lerp = (a, b, t) => a + (b - a) * t;

function angleLerp(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Player's-eye camera. In aim mode it stands behind the cue ball on the
 * stroke line, slightly elevated, looking down the shot. Zoom moves it along
 * a curve: closer is lower (sighting down the cue), further is higher.
 * Overview mode shows the whole table from above the near long rail.
 */
export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'aim';
    this.zoomT = 0.42; // 0 = down on the cue, 1 = standing back
    this.yaw = 0;
    this.focus = new THREE.Vector3();
    this.eye = new THREE.Vector3(0, 2, 2);
    this.look = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this.followRate = 10;
    this.initialized = false;
    this.minPitch = 0; // raised for steep cue elevations so the cue stays below the eye
    // 360° view: free orbit around a point on the table. Independent of
    // `mode`, so the game can keep switching aim/overview underneath and the
    // player returns to that view when they leave the orbit.
    this.orbit = null; // {yaw, pitch, dist, target: Vector3, spin}
    // Short cinematic shot set by the game (the pocket cam): {eye, look} Vector3s.
    this.cine = null;
  }

  /** Start orbiting from wherever the camera is now. `spin` (rad/s) turns it on its own (replays). */
  enterOrbit(spin = 0) {
    const target = new THREE.Vector3(0, 0, 0);
    const v = this.eye.clone().sub(target);
    const dist = THREE.MathUtils.clamp(v.length(), 1.1, 4.6);
    this.orbit = {
      yaw: Math.atan2(v.z, v.x),
      pitch: THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(v.y / (v.length() || 1), -1, 1)), 0.14, 1.48),
      dist,
      target,
      spin,
    };
  }

  exitOrbit() {
    this.orbit = null;
  }

  /** Drag in screen pixels: horizontal turns around the table, vertical tilts. */
  orbitDrag(dx, dy) {
    const o = this.orbit;
    if (!o) return;
    o.spin = 0; // the player took over
    o.yaw += dx * 0.0085;
    o.pitch = THREE.MathUtils.clamp(o.pitch + dy * 0.006, 0.14, 1.48);
  }

  orbitZoom(delta) {
    const o = this.orbit;
    if (!o) return;
    o.dist = THREE.MathUtils.clamp(o.dist * (1 + delta * 1.6), 1.1, 4.6);
  }

  get distance() {
    return lerp(0.38, 2.3, this.zoomT);
  }

  get pitch() {
    return Math.max(this.minPitch, lerp(7, 46, Math.pow(this.zoomT, 1.15)) * (Math.PI / 180));
  }

  zoomBy(delta) {
    this.zoomT = THREE.MathUtils.clamp(this.zoomT + delta, 0, 1);
  }

  setMode(mode) {
    this.mode = mode;
  }

  /**
   * @param {number} dt seconds since last frame
   * @param {{x:number,y:number}} cue cue ball position (physics)
   * @param {number} heading aim heading (radians, physics)
   */
  update(dt, cue, heading, aspect) {
    const k = 1 - Math.exp(-dt * this.followRate);
    if (this.cine && !this.orbit) {
      this._eye.copy(this.cine.eye);
      this._look.copy(this.cine.look);
    } else if (this.orbit) {
      const o = this.orbit;
      o.yaw += o.spin * dt;
      const c = Math.cos(o.pitch);
      this._eye.set(o.target.x + Math.cos(o.yaw) * c * o.dist, o.target.y + Math.sin(o.pitch) * o.dist, o.target.z + Math.sin(o.yaw) * c * o.dist);
      this._look.copy(o.target);
    } else if (this.mode === 'aim') {
      this.yaw = this.initialized ? angleLerp(this.yaw, heading, Math.min(1, k * 1.6)) : heading;
      this.focus.set(cue.x, 0, -cue.y);
      const d = this.distance;
      const p = this.pitch;
      const cx = Math.cos(this.yaw);
      const cy = Math.sin(this.yaw);
      // eye behind the ball, look ahead along the line so the table fills the view
      this._eye.set(cue.x - cx * d * Math.cos(p), 0.06 + d * Math.sin(p), -(cue.y - cy * d * Math.cos(p)));
      const ahead = lerp(0.35, 0.9, this.zoomT);
      this._look.set(cue.x + cx * ahead, 0, -(cue.y + cy * ahead));
    } else {
      // Overview: from the near long rail, low enough to see under the lamp.
      const s = aspect < 1.3 ? 1.35 / Math.max(0.6, aspect) : aspect < 1.6 ? 1.2 : 1; // keep the near corners clear of the side HUD
      this._eye.set(0, 2.25 * s, 1.85 * s);
      this._look.set(0, -0.05, 0.02);
    }
    if (!this.initialized) {
      this.eye.copy(this._eye);
      this.look.copy(this._look);
      this.initialized = true;
    } else {
      // the pocket cam cuts in fast, then tracks the ball
      const kk = this.cine ? 1 - Math.exp(-dt * 16) : k;
      this.eye.lerp(this._eye, kk);
      this.look.lerp(this._look, kk);
    }
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.look);
  }
}
