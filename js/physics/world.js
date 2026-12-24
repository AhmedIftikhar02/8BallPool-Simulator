import { BALL, DEFAULT_PARAMS, STATE } from './constants.js';
import { Ball } from './ball.js';

const SLIP_EPS = 1e-6; // m/s, contact-point slip below which a ball is rolling
const STOP_EPS = 1e-6; // m/s
const SPIN_EPS = 0.05; // rad/s
const MAX_EVENTS_PER_STEP = 4000;
const POCKET_DEPTH = 0.13; // a falling ball is "pocketed" once it is this far below the bed

/**
 * Billiards physics world.
 *
 * Motion model (between collisions, solved exactly per interval):
 *  - Sliding: kinetic friction mu_s·m·g opposes the contact-point slip.
 *    The slip direction is constant, its magnitude falls at (7/2)·mu_s·g.
 *  - Rolling: rolling resistance mu_r·m·g, spin locked to v (ω × r = −v).
 *  - Side spin about z decays at a constant rate (spinning friction).
 *
 * Collisions are found by time of impact inside each fixed step, advanced
 * to exactly, and resolved with impulse models:
 *  - Ball–ball: restitution + speed-dependent friction (throw, spin transfer).
 *  - Ball–cushion: rigid-body model of Han (2005) with the contact point at the
 *    cushion nose height above the ball centre.
 */
export class PhysicsWorld {
  constructor(geometry, params = DEFAULT_PARAMS) {
    this.geom = geometry;
    this.params = { ...params };
    this.R = geometry.ballRadius;
    this.m = BALL.mass;
    this.I = 0.4 * this.m * this.R * this.R;
    this.balls = [];
    this.events = [];
    this.time = 0;
    this._best = { t: 0, kind: 0, i: 0, j: 0 };
  }

  setParams(p) {
    this.params = { ...this.params, ...p };
  }

  addBall(id, x, y) {
    const b = new Ball(id, x, y, this.R);
    this.balls.push(b);
    return b;
  }

  ball(id) {
    return this.balls.find((b) => b.id === id);
  }

  snapshot() {
    return this.balls.map((b) => b.snapshot());
  }

  restore(snap) {
    for (const s of snap) {
      const b = this.ball(s.id);
      if (b) b.restore(s);
    }
    this.events.length = 0;
  }

  /** True while any ball is translating or dropping into a pocket. */
  isMoving() {
    for (const b of this.balls) {
      if (b.state === STATE.SLIDING || b.state === STATE.ROLLING || b.state === STATE.FALLING) return true;
    }
    return false;
  }

  /** Apply a cue strike result ({vx, vy, wx, wy, wz}) to a ball. */
  applyStrike(id, s) {
    const b = this.ball(id);
    b.vx = s.vx;
    b.vy = s.vy;
    b.wx = s.wx;
    b.wy = s.wy;
    b.wz = s.wz;
    b.state = STATE.SLIDING;
    this.events.push({ type: 'strike', time: this.time, a: id, speed: Math.hypot(s.vx, s.vy) });
  }

  // ---------------------------------------------------------------------
  // Stepping
  // ---------------------------------------------------------------------

  /** Advance the simulation by one fixed step h (seconds). */
  step(h = this.params.timeStep) {
    let rem = h;
    let guard = 0;
    while (rem > 1e-12) {
      const ev = guard < MAX_EVENTS_PER_STEP ? this.nextEvent(rem) : null;
      const t = ev ? Math.max(0, ev.t) : rem;
      if (t > 0) {
        for (const b of this.balls) this.advanceBall(b, t);
        this.time += t;
        this.checkPockets();
      }
      rem -= t;
      if (ev) {
        guard++;
        if (ev.kind === 1) this.collideBalls(this.balls[ev.i], this.balls[ev.j]);
        else this.collideCushion(this.balls[ev.i], this.geom.segments[ev.j]);
      }
    }
    if (guard >= MAX_EVENTS_PER_STEP) this.separateOverlaps();
  }

  /** Earliest collision within the next h seconds, or null. */
  nextEvent(h) {
    const balls = this.balls;
    const segs = this.geom.segments;
    const best = this._best;
    let bestT = Infinity;
    const n = balls.length;
    for (let i = 0; i < n; i++) {
      const a = balls[i];
      if (!a.onTable) continue;
      const aMoving = a.state === STATE.SLIDING || a.state === STATE.ROLLING;
      for (let j = i + 1; j < n; j++) {
        const b = balls[j];
        if (!b.onTable) continue;
        if (!aMoving && b.state !== STATE.SLIDING && b.state !== STATE.ROLLING) continue;
        const t = this.toiBallBall(a, b, h);
        if (t >= 0 && t < bestT) {
          bestT = t;
          best.kind = 1;
          best.i = i;
          best.j = j;
        }
      }
      if (!aMoving) continue;
      for (let k = 0; k < segs.length; k++) {
        const t = this.toiBallSegment(a, segs[k], h);
        if (t >= 0 && t < bestT) {
          bestT = t;
          best.kind = 2;
          best.i = i;
          best.j = k;
        }
      }
    }
    if (bestT === Infinity) return null;
    best.t = bestT;
    return best;
  }

  toiBallBall(a, b, h) {
    const px = b.x - a.x;
    const py = b.y - a.y;
    const wx = b.vx - a.vx;
    const wy = b.vy - a.vy;
    const B = px * wx + py * wy;
    if (B >= 0) return -1; // separating or relatively at rest
    const D = 2 * this.R;
    const C = px * px + py * py - D * D;
    if (C <= 0) return 0; // touching/overlapping and approaching
    const A = wx * wx + wy * wy;
    const disc = B * B - A * C;
    if (disc < 0) return -1;
    const t = (-B - Math.sqrt(disc)) / A;
    return t <= h ? t : -1;
  }

  toiBallSegment(b, s, h) {
    const r = this.geom.contactDist;
    let best = -1;
    // Quick reject: too far away to reach the segment this step.
    const speed = Math.abs(b.vx) + Math.abs(b.vy);
    const midX = (s.ax + s.bx) / 2;
    const midY = (s.ay + s.by) / 2;
    if (Math.abs(b.x - midX) + Math.abs(b.y - midY) > s.len + r + speed * h + 0.01) return -1;

    // Face of the segment
    const d0 = (b.x - s.ax) * s.nx + (b.y - s.ay) * s.ny;
    const vn = b.vx * s.nx + b.vy * s.ny;
    if (vn < 0 && d0 > 0) {
      let t = (d0 - r) / -vn;
      if (t < 0) t = 0;
      if (t <= h) {
        const cx = b.x + b.vx * t - s.ax;
        const cy = b.y + b.vy * t - s.ay;
        const along = cx * s.tx + cy * s.ty;
        if (along >= 0 && along <= s.len) best = t;
      }
    }
    // End points (rounded jaw tips)
    const te1 = this.toiPoint(b, s.ax, s.ay, r, h);
    if (te1 >= 0 && (best < 0 || te1 < best)) best = te1;
    const te2 = this.toiPoint(b, s.bx, s.by, r, h);
    if (te2 >= 0 && (best < 0 || te2 < best)) best = te2;
    return best;
  }

  toiPoint(b, ex, ey, r, h) {
    const px = b.x - ex;
    const py = b.y - ey;
    const B = px * b.vx + py * b.vy;
    if (B >= 0) return -1;
    const C = px * px + py * py - r * r;
    if (C <= 0) return 0;
    const A = b.vx * b.vx + b.vy * b.vy;
    const disc = B * B - A * C;
    if (disc < 0) return -1;
    const t = (-B - Math.sqrt(disc)) / A;
    return t <= h ? t : -1;
  }

  // ---------------------------------------------------------------------
  // Free motion
  // ---------------------------------------------------------------------

  advanceBall(b, t) {
    if (b.state === STATE.POCKETED || b.state === STATE.STATIONARY) return;
    if (b.state === STATE.FALLING) {
      this.advanceFalling(b, t);
      return;
    }
    const { muSlide, muRoll, gravity: g } = this.params;
    const R = this.R;
    let rem = t;
    for (let pass = 0; pass < 4 && rem > 0; pass++) {
      const ux = b.vx - R * b.wy;
      const uy = b.vy + R * b.wx;
      const us = Math.hypot(ux, uy);
      const speed = Math.hypot(b.vx, b.vy);
      let dt;
      if (us > SLIP_EPS) {
        // ---- sliding
        const tau = (2 * us) / (7 * muSlide * g);
        dt = Math.min(rem, tau);
        const ex = ux / us;
        const ey = uy / us;
        const a = muSlide * g;
        const k = (5 * muSlide * g) / (2 * R);
        const wxm = b.wx - k * ey * dt * 0.5;
        const wym = b.wy + k * ex * dt * 0.5;
        b.x += b.vx * dt - 0.5 * a * ex * dt * dt;
        b.y += b.vy * dt - 0.5 * a * ey * dt * dt;
        b.vx -= a * ex * dt;
        b.vy -= a * ey * dt;
        b.wx -= k * ey * dt;
        b.wy += k * ex * dt;
        if (dt >= tau) {
          // natural roll reached: lock spin to velocity exactly
          b.wx = -b.vy / R;
          b.wy = b.vx / R;
        }
        this.decaySpin(b, wxm, wym, dt);
      } else if (speed > STOP_EPS) {
        // ---- rolling
        const a = muRoll * g;
        const tr = speed / a;
        dt = Math.min(rem, tr);
        const dist = speed * dt - 0.5 * a * dt * dt;
        const ex = b.vx / speed;
        const ey = b.vy / speed;
        const ns = dt >= tr ? 0 : speed - a * dt;
        const ms = (speed + ns) / 2;
        b.x += ex * dist;
        b.y += ey * dist;
        b.vx = ex * ns;
        b.vy = ey * ns;
        b.wx = -b.vy / R;
        b.wy = b.vx / R;
        this.decaySpin(b, (-ey * ms) / R, (ex * ms) / R, dt);
      } else {
        // ---- only spinning in place (or at rest)
        b.vx = b.vy = 0;
        b.wx = b.wy = 0;
        dt = rem;
        this.decaySpin(b, 0, 0, dt);
      }
      rem -= dt;
    }
    this.classify(b);
  }

  /** Decay vertical-axis spin and rotate the orientation over dt. */
  decaySpin(b, wxMid, wyMid, dt) {
    const dec = this.params.spinDecel * dt;
    const w0 = b.wz;
    if (Math.abs(b.wz) <= dec) b.wz = 0;
    else b.wz -= Math.sign(b.wz) * dec;
    b.integrateOrientation(wxMid, wyMid, (w0 + b.wz) / 2, dt);
  }

  classify(b) {
    const R = this.R;
    const us = Math.hypot(b.vx - R * b.wy, b.vy + R * b.wx);
    if (us > SLIP_EPS) b.state = STATE.SLIDING;
    else if (Math.hypot(b.vx, b.vy) > STOP_EPS) b.state = STATE.ROLLING;
    else if (Math.abs(b.wz) > SPIN_EPS) b.state = STATE.SPINNING;
    else {
      b.state = STATE.STATIONARY;
      b.stop();
    }
  }

  /** Ball dropping into a pocket: gravity plus a soft pocket wall. */
  advanceFalling(b, t) {
    const g = this.params.gravity;
    const R = this.R;
    const p = this.geom.pockets[b.pocket];
    b.vz -= g * t;
    b.x += b.vx * t;
    b.y += b.vy * t;
    b.z += b.vz * t;
    const dx = b.x - p.x;
    const dy = b.y - p.y;
    const d = Math.hypot(dx, dy);
    const dmax = Math.max(0.004, p.radius - R);
    if (b.z < R * 0.9 && d > dmax) {
      const nx = dx / d;
      const ny = dy / d;
      const vr = b.vx * nx + b.vy * ny;
      if (vr > 0) {
        const e = 0.35; // leather/rubber pocket liner, heavily damped
        b.vx -= (1 + e) * vr * nx;
        b.vy -= (1 + e) * vr * ny;
        b.vx *= 0.8;
        b.vy *= 0.8;
        if (vr > 0.4) this.events.push({ type: 'pocketWall', time: this.time, a: b.id, speed: vr });
      }
      const corr = (d - dmax) * Math.min(1, t * 80);
      b.x -= nx * corr;
      b.y -= ny * corr;
    }
    b.integrateOrientation(b.wx, b.wy, b.wz, t);
    if (b.z < R - POCKET_DEPTH) {
      b.state = STATE.POCKETED;
      b.stop();
      this.events.push({ type: 'pocketed', time: this.time, a: b.id, pocket: b.pocket });
    }
  }

  checkPockets() {
    const pockets = this.geom.pockets;
    const hx = this.geom.halfLength + 0.25;
    const hy = this.geom.halfWidth + 0.25;
    for (const b of this.balls) {
      if (!b.onTable) continue;
      for (const p of pockets) {
        const dx = b.x - p.x;
        const dy = b.y - p.y;
        if (dx * dx + dy * dy < p.radius * p.radius) {
          b.state = STATE.FALLING;
          b.pocket = p.id;
          b.vz = 0;
          this.events.push({ type: 'pocket', time: this.time, a: b.id, pocket: p.id, speed: Math.hypot(b.vx, b.vy) });
          break;
        }
      }
      // Fail-safe: never let a ball leave the table silently.
      if (b.onTable && (Math.abs(b.x) > hx || Math.abs(b.y) > hy)) {
        let nearest = pockets[0];
        let nd = Infinity;
        for (const p of pockets) {
          const d = Math.hypot(b.x - p.x, b.y - p.y);
          if (d < nd) {
            nd = d;
            nearest = p;
          }
        }
        b.state = STATE.POCKETED;
        b.pocket = nearest.id;
        b.stop();
        this.events.push({ type: 'pocketed', time: this.time, a: b.id, pocket: nearest.id, offTable: true });
      }
    }
  }

  // ---------------------------------------------------------------------
  // Collision response
  // ---------------------------------------------------------------------

  collideBalls(a, b) {
    const R = this.R;
    const m = this.m;
    const I = this.I;
    const p = this.params;
    let nx = b.x - a.x;
    let ny = b.y - a.y;
    const dist = Math.hypot(nx, ny);
    nx /= dist;
    ny /= dist;
    const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (vn <= 0) return;

    const Jn = ((1 + p.ballRestitution) / 2) * m * vn;

    // Contact-point velocities (3D). r_a = R·n, r_b = −R·n.
    // ω × (R n) = (−wz·R·ny, wz·R·nx, R(wx·ny − wy·nx))
    const cax = a.vx - a.wz * R * ny;
    const cay = a.vy + a.wz * R * nx;
    const caz = R * (a.wx * ny - a.wy * nx);
    const cbx = b.vx + b.wz * R * ny;
    const cby = b.vy - b.wz * R * nx;
    const cbz = -R * (b.wx * ny - b.wy * nx);
    let sx = cax - cbx;
    let sy = cay - cby;
    const sz = caz - cbz;
    const sn = sx * nx + sy * ny;
    sx -= sn * nx;
    sy -= sn * ny;
    const smag = Math.hypot(sx, sy, sz);

    let Px = -Jn * nx;
    let Py = -Jn * ny;
    let Pz = 0;
    if (smag > 1e-9) {
      const mu = p.ballFrictionA + p.ballFrictionB * Math.exp(-p.ballFrictionC * smag);
      const Jt = Math.min(mu * Jn, (m * smag) / 7);
      Px -= (Jt * sx) / smag;
      Py -= (Jt * sy) / smag;
      Pz -= (Jt * sz) / smag;
    }
    // Linear: vertical impulse is absorbed by the table.
    a.vx += Px / m;
    a.vy += Py / m;
    b.vx -= Px / m;
    b.vy -= Py / m;
    // Angular: Δω = (r × P)/I, identical for both balls (r_b = −r_a, P_b = −P_a)
    const dwx = (R * ny * Pz) / I;
    const dwy = (-R * nx * Pz) / I;
    const dwz = (R * (nx * Py - ny * Px)) / I;
    a.wx += dwx;
    a.wy += dwy;
    a.wz += dwz;
    b.wx += dwx;
    b.wy += dwy;
    b.wz += dwz;

    // Remove any residual overlap symmetrically.
    const overlap = 2 * R - dist;
    if (overlap > 0) {
      a.x -= nx * overlap * 0.5;
      a.y -= ny * overlap * 0.5;
      b.x += nx * overlap * 0.5;
      b.y += ny * overlap * 0.5;
    }
    a.state = STATE.SLIDING;
    b.state = STATE.SLIDING;
    this.classify(a);
    this.classify(b);
    this.events.push({ type: 'ball', time: this.time, a: a.id, b: b.id, speed: vn });
  }

  /**
   * Han (2005) cushion model, written in vector form.
   * N: horizontal unit normal pointing from the cushion into the table.
   * The cushion nose touches the ball above its equator at angle θ:
   * contact offset r = (−R cosθ·N, R sinθ), contact normal n = −r/R.
   */
  collideCushion(b, s) {
    const R = this.R;
    const m = this.m;
    const I = this.I;
    const p = this.params;
    const theta = this.geom.contactAngle;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Closest point on the segment → contact normal (handles jaw tips).
    const rx = b.x - s.ax;
    const ry = b.y - s.ay;
    let along = rx * s.tx + ry * s.ty;
    along = Math.max(0, Math.min(s.len, along));
    const qx = s.ax + s.tx * along;
    const qy = s.ay + s.ty * along;
    let Nx = b.x - qx;
    let Ny = b.y - qy;
    const d = Math.hypot(Nx, Ny);
    if (d < 1e-9) {
      Nx = s.nx;
      Ny = s.ny;
    } else {
      Nx /= d;
      Ny /= d;
    }
    const vN = b.vx * Nx + b.vy * Ny;
    if (vN >= 0) return; // already moving away

    // contact normal n (into the ball) and offset r from centre to contact
    const nX = cosT * Nx;
    const nY = cosT * Ny;
    const nZ = -sinT;
    const r_x = -R * cosT * Nx;
    const r_y = -R * cosT * Ny;
    const r_z = R * sinT;

    const c = -(b.vx * nX + b.vy * nY); // approach speed along n (>0)
    const Pn = (1 + p.cushionRestitution) * m * c;

    // contact point velocity v + ω × r
    const vcx = b.vx + (b.wy * r_z - b.wz * r_y);
    const vcy = b.vy + (b.wz * r_x - b.wx * r_z);
    const vcz = 0 + (b.wx * r_y - b.wy * r_x);
    const vcn = vcx * nX + vcy * nY + vcz * nZ;
    const sx = vcx - vcn * nX;
    const sy = vcy - vcn * nY;
    const sz = vcz - vcn * nZ;
    const smag = Math.hypot(sx, sy, sz);

    const A = 7 / (2 * m); // tangential inverse effective mass
    let Ptx = 0;
    let Pty = 0;
    let Ptz = 0;
    if (smag > 1e-9) {
      const stick = smag / A;
      const Pt = Math.min(stick, p.cushionFriction * Pn);
      Ptx = (-Pt * sx) / smag;
      Pty = (-Pt * sy) / smag;
      Ptz = (-Pt * sz) / smag;
    }
    const Px = Pn * nX + Ptx;
    const Py = Pn * nY + Pty;
    const Pz = Pn * nZ + Ptz;

    b.vx += Px / m;
    b.vy += Py / m;
    b.wx += (r_y * Pz - r_z * Py) / I;
    b.wy += (r_z * Px - r_x * Pz) / I;
    b.wz += (r_x * Py - r_y * Px) / I;

    // Guarantee the ball leaves the cushion.
    const vNafter = b.vx * Nx + b.vy * Ny;
    if (vNafter < 0) {
      b.vx -= vNafter * Nx;
      b.vy -= vNafter * Ny;
    }
    const pen = this.geom.contactDist - d;
    if (pen > 0) {
      b.x += Nx * pen;
      b.y += Ny * pen;
    }
    b.state = STATE.SLIDING;
    this.classify(b);
    this.events.push({ type: 'cushion', time: this.time, a: b.id, speed: -vN, kind: s.kind, x: b.x, y: b.y });
  }

  separateOverlaps() {
    const D = 2 * this.R;
    for (let i = 0; i < this.balls.length; i++) {
      const a = this.balls[i];
      if (!a.onTable) continue;
      for (let j = i + 1; j < this.balls.length; j++) {
        const b = this.balls[j];
        if (!b.onTable) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d < D && d > 1e-9) {
          const o = (D - d) / 2;
          a.x -= (dx / d) * o;
          a.y -= (dy / d) * o;
          b.x += (dx / d) * o;
          b.y += (dy / d) * o;
        }
      }
    }
  }

  // ---------------------------------------------------------------------
  // Queries used by aiming and ball placement
  // ---------------------------------------------------------------------

  /**
   * Cast the cue ball's path (a disc of radius R) along a direction and return
   * the first thing it would touch: {t, kind: 'ball'|'cushion', ballId}.
   * Straight-line geometry only — no prediction of what happens after contact.
   */
  castCueBall(fromX, fromY, dirX, dirY, ignoreId) {
    const R = this.R;
    let bestT = Infinity;
    let hit = null;
    for (const b of this.balls) {
      if (b.id === ignoreId || !b.onTable) continue;
      const px = b.x - fromX;
      const py = b.y - fromY;
      const along = px * dirX + py * dirY;
      if (along <= 0) continue;
      const perp2 = px * px + py * py - along * along;
      const D2 = 4 * R * R;
      if (perp2 >= D2) continue;
      const t = along - Math.sqrt(D2 - perp2);
      if (t < bestT) {
        bestT = t;
        hit = { kind: 'ball', ballId: b.id };
      }
    }
    const r = this.geom.contactDist;
    for (const s of this.geom.segments) {
      const d0 = (fromX - s.ax) * s.nx + (fromY - s.ay) * s.ny;
      const vn = dirX * s.nx + dirY * s.ny;
      if (vn < 0 && d0 > 0) {
        const t = (d0 - r) / -vn;
        if (t > 0 && t < bestT) {
          const cx = fromX + dirX * t - s.ax;
          const cy = fromY + dirY * t - s.ay;
          const along = cx * s.tx + cy * s.ty;
          if (along >= 0 && along <= s.len) {
            bestT = t;
            hit = { kind: 'cushion', nx: s.nx, ny: s.ny };
          }
        }
      }
      for (const [ex, ey] of [
        [s.ax, s.ay],
        [s.bx, s.by],
      ]) {
        const px = ex - fromX;
        const py = ey - fromY;
        const along = px * dirX + py * dirY;
        if (along <= 0) continue;
        const perp2 = px * px + py * py - along * along;
        if (perp2 >= r * r) continue;
        const t = along - Math.sqrt(r * r - perp2);
        if (t > 0 && t < bestT) {
          bestT = t;
          // rounded jaw tip: the normal points from the tip to the ball centre
          const qx = fromX + dirX * t - ex;
          const qy = fromY + dirY * t - ey;
          const ql = Math.hypot(qx, qy) || 1;
          hit = { kind: 'cushion', nx: qx / ql, ny: qy / ql };
        }
      }
    }
    if (!hit) return null;
    hit.t = bestT;
    return hit;
  }

  /** Whether a ball centre at (x, y) is a legal resting place for a ball. */
  isFreeSpot(x, y, ignoreId) {
    const R = this.R;
    const g = this.geom;
    const lim = g.contactDist + 0.0005;
    if (Math.abs(x) > g.halfLength - lim || Math.abs(y) > g.halfWidth - lim) return false;
    for (const p of g.pockets) {
      if (Math.hypot(x - p.x, y - p.y) < p.radius + R * 0.6) return false;
    }
    for (const b of this.balls) {
      if (b.id === ignoreId || !b.onTable) continue;
      if (Math.hypot(b.x - x, b.y - y) < 2 * R + 0.0005) return false;
    }
    return true;
  }
}
