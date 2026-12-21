import { DEFAULT_PARAMS, STATE } from '../physics/constants.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { fitRollingResistance, fitCushionRestitution } from '../game/calibration.js';

/**
 * Round-trip checks: play the measurement procedure on a simulated table with
 * known "true" parameters, feed the measured numbers to the fitter, and check
 * the fitter recovers the true values.
 */
const geom = buildTableGeometry();
const R = geom.ballRadius;

function rollBall(params, x0, v0) {
  const w = new PhysicsWorld(geom, params);
  const b = w.addBall(0, x0, 0);
  b.vx = v0;
  b.wy = v0 / R;
  b.state = STATE.ROLLING;
  let t = 0;
  let tRail = null;
  while (w.isMoving() && t < 60) {
    w.step(params.timeStep);
    t += params.timeStep;
    if (tRail === null && w.events.some((e) => e.type === 'cushion')) tRail = t;
    w.events.length = 0;
  }
  return { b, t, tRail };
}

export const calibrationTests = [
  {
    name: 'Roll test recovers rolling resistance (true μr = 0.0085)',
    run() {
      const truth = { ...DEFAULT_PARAMS, muRoll: 0.0085 };
      const { b, t } = rollBall(truth, -1.0, 0.55);
      const d = b.x + 1.0;
      // a stopwatch is only good to about a tenth of a second
      const tMeasured = Math.round(t * 10) / 10;
      const fit = fitRollingResistance(d, tMeasured);
      const err = Math.abs(fit - truth.muRoll) / truth.muRoll;
      return { pass: err < 0.04, detail: `measured ${(d * 100).toFixed(0)} cm in ${tMeasured.toFixed(1)} s → μr ${fit.toFixed(4)} (${(err * 100).toFixed(1)} % off)` };
    },
  },
  {
    name: 'Cushion test recovers cushion restitution (true e = 0.78)',
    run() {
      const truth = { ...DEFAULT_PARAMS, cushionRestitution: 0.78 };
      const x0 = -geom.halfLength + geom.contactDist;
      const { b, tRail } = rollBall(truth, x0, 0.95);
      const back = geom.halfLength - b.x - R;
      const tMeasured = Math.round(tRail * 10) / 10;
      const fit = fitCushionRestitution(geom, { ...DEFAULT_PARAMS }, tMeasured, back);
      const err = Math.abs(fit.value - 0.78);
      return { pass: err < 0.03, detail: `hit the cushion after ${tMeasured.toFixed(1)} s, stopped ${(back * 100).toFixed(0)} cm back → e ${fit.value.toFixed(3)}` };
    },
  },
];

export function runCalibration() {
  return calibrationTests.map((t) => {
    const t0 = performance.now();
    try {
      return { name: t.name, ...t.run(), ms: performance.now() - t0 };
    } catch (e) {
      return { name: t.name, pass: false, detail: String(e.stack || e), ms: performance.now() - t0 };
    }
  });
}
