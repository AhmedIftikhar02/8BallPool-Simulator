import { BALL } from './constants.js';

/**
 * Cue–ball impact model.
 *
 * The cue (mass M, speed V) strikes the ball at a point P on its surface,
 * moving along unit direction d (aim heading, tilted down by the cue
 * elevation). Treating the tip contact as an instantaneous impulse J·d with
 * tip restitution e:
 *
 *   J = (1 + e)·V / (1/M + 1/m + |P × d|² / I)
 *   v = J·d / m        (vertical part absorbed by the slate)
 *   ω = (P × J·d) / I
 *
 * For a centre hit this reduces to v = (1+e)·M·V / (M + m).
 *
 * Squirt (cue-ball deflection away from the side of the hit) comes from the
 * shaft's effective end mass m_e (Alciatore, TP A.31):
 *   tan(α) = (5/2)(b/R)√(1−(b/R)²) / (1 + m/m_e + (5/2)(1−(b/R)²))
 *
 * @param {object} shot
 * @param {number} shot.heading   aim heading in radians (physics frame)
 * @param {number} shot.elevation cue elevation in radians (0 = level)
 * @param {number} shot.tipX      horizontal tip offset, fraction of R (+ = right)
 * @param {number} shot.tipY      vertical tip offset, fraction of R (+ = above centre)
 * @param {number} shot.cueSpeed  cue speed at impact, m/s
 * @param {object} params         physics parameters
 */
export function computeStrike(shot, params, ball = BALL) {
  const R = ball.radius;
  const m = ball.mass;
  const I = 0.4 * m * R * R;
  const M = params.cueMass;
  const e = params.cueTipRestitution;

  // Clamp the tip offset to the usable area.
  let a = shot.tipX;
  let b = shot.tipY;
  const lim = params.maxTipOffset;
  const mag = Math.hypot(a, b);
  if (mag > lim) {
    a *= lim / mag;
    b *= lim / mag;
  }
  a *= R;
  b *= R;

  const ch = Math.cos(shot.heading);
  const sh = Math.sin(shot.heading);
  const ce = Math.cos(shot.elevation);
  const se = Math.sin(shot.elevation);
  // cue direction
  const dx = ce * ch;
  const dy = ce * sh;
  const dz = -se;
  // right = normalize(d × z) ; up = right × d
  let rx = dy;
  let ry = -dx;
  const rl = Math.hypot(rx, ry);
  rx /= rl;
  ry /= rl;
  const rz = 0;
  const ux = ry * dz - rz * dy;
  const uy = rz * dx - rx * dz;
  const uz = rx * dy - ry * dx;

  const back = Math.sqrt(Math.max(0, R * R - a * a - b * b));
  const Px = a * rx + b * ux - back * dx;
  const Py = a * ry + b * uy - back * dy;
  const Pz = a * rz + b * uz - back * dz;

  // P × d
  const cx = Py * dz - Pz * dy;
  const cy = Pz * dx - Px * dz;
  const cz = Px * dy - Py * dx;
  const k = 1 / M + 1 / m + (cx * cx + cy * cy + cz * cz) / I;
  const J = ((1 + e) * shot.cueSpeed) / k;

  let vx = (J * dx) / m;
  let vy = (J * dy) / m;
  const wx = (J * cx) / I;
  const wy = (J * cy) / I;
  const wz = (J * cz) / I;

  // Squirt: rotate the launch direction away from the side of the hit.
  const side = shot.tipX === 0 ? 0 : a / R;
  const squirt = squirtAngle(side, m, params.cueEndMass);
  if (squirt !== 0) {
    const ang = Math.sign(side) * squirt; // right english → deflect left (CCW)
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const nvx = vx * c - vy * s;
    const nvy = vx * s + vy * c;
    vx = nvx;
    vy = nvy;
  }

  return { vx, vy, wx, wy, wz, impulse: J, squirt };
}

/** Squirt angle (radians, ≥ 0) for side offset fraction s = b/R. */
export function squirtAngle(s, m, endMass) {
  const as = Math.abs(s);
  if (as < 1e-6 || endMass <= 0) return 0;
  const root = Math.sqrt(Math.max(0, 1 - as * as));
  return Math.atan((2.5 * as * root) / (1 + m / endMass + 2.5 * (1 - as * as)));
}

/** Map a power control value (0..1) to cue speed. Quadratic-ish for fine low-speed control. */
export function powerToCueSpeed(power, params) {
  const p = Math.max(0, Math.min(1, power));
  return params.minCueSpeed + (params.maxCueSpeed - params.minCueSpeed) * Math.pow(p, 1.7);
}

/** Centre-hit cue-ball launch speed for a given cue speed (for display). */
export function launchSpeed(cueSpeed, params, ball = BALL) {
  const M = params.cueMass;
  return ((1 + params.cueTipRestitution) * M * cueSpeed) / (M + ball.mass);
}
