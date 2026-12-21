import { STATE } from '../physics/constants.js';
import { PhysicsWorld } from '../physics/world.js';

/**
 * Fitting physics parameters to measurements taken on a real table with a
 * phone stopwatch and a tape measure. Both tests roll the ball by hand, so it
 * starts in natural roll and only rolling resistance acts until a cushion.
 *
 * 1) Roll test → rolling resistance
 *    Roll a ball and time it from release until it stops; measure the
 *    distance it travelled. Constant deceleration a = μr·g gives
 *    d = ½·a·t²  →  μr = 2d / (g·t²).
 *
 * 2) Cushion test → cushion restitution
 *    Start with the ball frozen against the head cushion and roll it the
 *    length of the table. Time it from release until it hits the foot
 *    cushion, then measure how far from the foot cushion it stops on the way
 *    back. The time gives the arrival speed (using the fitted μr); the
 *    return distance is then matched by simulating the cushion impact.
 */

export function fitRollingResistance(distanceM, timeS, g = 9.81) {
  if (!(distanceM > 0) || !(timeS > 0)) return null;
  return (2 * distanceM) / (g * timeS * timeS);
}

/** Speed with which a hand-rolled ball reaches the foot cushion. */
export function arrivalSpeed(geom, params, timeToRail) {
  const a = params.muRoll * params.gravity;
  const D = 2 * (geom.halfLength - geom.contactDist); // centre travel, cushion to cushion
  const v0 = (D + 0.5 * a * timeToRail * timeToRail) / timeToRail;
  const v1 = v0 - a * timeToRail;
  return v1 > 0 ? { v0, v1, D } : null;
}

/** Simulated return distance (cushion to the near edge of the ball) for a rolling ball arriving at speed v1. */
export function simulateReturn(geom, params, v1) {
  const w = new PhysicsWorld(geom, params);
  const R = geom.ballRadius;
  const xStart = geom.halfLength - geom.contactDist - 0.002;
  const b = w.addBall(0, xStart, 0);
  b.vx = v1;
  b.wy = v1 / R;
  b.state = STATE.ROLLING;
  for (let i = 0; i < 60000 && w.isMoving(); i++) w.step(params.timeStep);
  const noseX = geom.halfLength;
  return noseX - b.x - R;
}

/**
 * Find the cushion restitution that reproduces the measured return distance.
 * The return distance grows monotonically with restitution, so bisection works.
 */
export function fitCushionRestitution(geom, params, timeToRail, returnDistM) {
  const arr = arrivalSpeed(geom, params, timeToRail);
  if (!arr || !(returnDistM > 0)) return null;
  let lo = 0.4;
  let hi = 0.99;
  const at = (e) => simulateReturn(geom, { ...params, cushionRestitution: e }, arr.v1);
  if (returnDistM <= at(lo)) return { value: lo, clamped: true, arrival: arr.v1 };
  if (returnDistM >= at(hi)) return { value: hi, clamped: true, arrival: arr.v1 };
  for (let k = 0; k < 22; k++) {
    const mid = (lo + hi) / 2;
    if (at(mid) < returnDistM) lo = mid;
    else hi = mid;
  }
  return { value: (lo + hi) / 2, clamped: false, arrival: arr.v1 };
}
