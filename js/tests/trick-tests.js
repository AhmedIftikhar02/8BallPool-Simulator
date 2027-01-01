import { DEFAULT_PARAMS } from '../physics/constants.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { simulateShot } from '../game/drills.js';
import { TRICKS, judgeTrick } from '../game/tricks.js';

/**
 * Every trick shot must be possible: the balls start on free spots and a
 * known shot (found by scanning every heading at four powers, the middle of
 * the widest run of successful headings) clears the level.
 */
const geom = buildTableGeometry();
const P = DEFAULT_PARAMS;
const DEG = Math.PI / 180;

// heading (degrees, physics frame), power; centre tip, 4° elevation
const SOLVE = {
  t1: [35.5, 0.7],
  t2: [45, 0.5],
  t3: [145, 0.3],
  t4: [60.25, 0.3],
  t5: [49.75, 0.5],
  t6: [171, 0.5],
  t7: [172.5, 0.5],
  t8: [159, 0.3],
  t9: [225.5, 0.3],
  t10: [259.75, 0.5],
  t11: [25.25, 0.7],
  t12: [348.25, 0.5],
  t13: [73.25, 0.9],
  t14: [50.75, 0.9],
  t15: [43.25, 0.5],
  t16: [296.5, 0.5],
  t17: [218.25, 0.5],
  t18: [168.25, 0.7],
  t19: [169.25, 0.5],
  t20: [14, 0.5],
};

function layoutValid(layout) {
  const w = new PhysicsWorld(geom, P);
  const all = [{ id: 0, x: layout.cue[0], y: layout.cue[1] }, ...layout.balls];
  for (const b of all) {
    if (!w.isFreeSpot(b.x, b.y, b.id)) return `ball ${b.id} not on a free spot`;
    w.addBall(b.id, b.x, b.y);
  }
  return null;
}

function tryShot(level, layout, deg, power) {
  const res = simulateShot(geom, P, layout, { heading: deg * DEG, elevation: 4 * DEG, tipX: 0, tipY: 0, power });
  return judgeTrick(level, res.log, res.world);
}

export const trickTests = TRICKS.map((level, i) => ({
  name: `${i + 1}. ${level.name} can be made`,
  run() {
    const layout = level.layout(geom);
    const bad = layoutValid(layout);
    if (bad) return { pass: false, detail: bad };
    const s = SOLVE[level.id];
    if (!s) return { pass: false, detail: 'no known solution' };
    const r = tryShot(level, layout, s[0], s[1]);
    return { pass: r.success, detail: r.success ? `made at ${s[0]}°, power ${s[1]}` : `known shot failed: ${r.reason}` };
  },
}));

export function runTricks() {
  return trickTests.map((t) => {
    const t0 = performance.now();
    try {
      return { name: t.name, ...t.run(), ms: performance.now() - t0 };
    } catch (e) {
      return { name: t.name, pass: false, detail: String(e.stack || e), ms: performance.now() - t0 };
    }
  });
}
