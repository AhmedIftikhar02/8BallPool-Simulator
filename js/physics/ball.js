import { STATE } from './constants.js';

/**
 * Rigid ball state in the physics frame. Plain numeric fields keep the hot
 * loops allocation-free.
 */
export class Ball {
  constructor(id, x = 0, y = 0, radius = 0.028575) {
    this.id = id;
    this.x = x;
    this.y = y;
    this.z = radius;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.wx = 0; // angular velocity (rad/s), world axes
    this.wy = 0;
    this.wz = 0;
    // orientation quaternion (w, x, y, z), world frame — used for rendering
    this.qw = 1;
    this.qx = 0;
    this.qy = 0;
    this.qz = 0;
    this.state = STATE.STATIONARY;
    this.pocket = -1; // pocket id once falling / pocketed
  }

  get onTable() {
    return this.state !== STATE.FALLING && this.state !== STATE.POCKETED;
  }

  get inPlay() {
    return this.state !== STATE.POCKETED;
  }

  place(x, y, radius) {
    this.x = x;
    this.y = y;
    this.z = radius;
    this.stop();
    this.state = STATE.STATIONARY;
    this.pocket = -1;
  }

  stop() {
    this.vx = this.vy = this.vz = 0;
    this.wx = this.wy = this.wz = 0;
  }

  snapshot() {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      z: this.z,
      q: [this.qw, this.qx, this.qy, this.qz],
      state: this.state,
      pocket: this.pocket,
    };
  }

  restore(s) {
    this.x = s.x;
    this.y = s.y;
    this.z = s.z;
    [this.qw, this.qx, this.qy, this.qz] = s.q;
    this.stop();
    this.state = s.state;
    this.pocket = s.pocket;
  }

  /** Rotate the orientation by angular velocity (wx, wy, wz) over dt. */
  integrateOrientation(wx, wy, wz, dt) {
    const wmag = Math.hypot(wx, wy, wz);
    if (wmag < 1e-9) return;
    const half = 0.5 * wmag * dt;
    const s = Math.sin(half) / wmag;
    const dw = Math.cos(half);
    const dx = wx * s;
    const dy = wy * s;
    const dz = wz * s;
    const { qw, qx, qy, qz } = this;
    // q = dq * q
    this.qw = dw * qw - dx * qx - dy * qy - dz * qz;
    this.qx = dw * qx + dx * qw + dy * qz - dz * qy;
    this.qy = dw * qy - dx * qz + dy * qw + dz * qx;
    this.qz = dw * qz + dx * qy - dy * qx + dz * qw;
    const n = Math.hypot(this.qw, this.qx, this.qy, this.qz);
    this.qw /= n;
    this.qx /= n;
    this.qy /= n;
    this.qz /= n;
  }
}
