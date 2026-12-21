import { DEFAULT_PARAMS } from '../physics/constants.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { DRILLS, prepareVariation, simulateShot, judgeDrill } from '../game/drills.js';

/**
 * Every drill must be possible on this table: balls start on free spots,
 * and for each drill some shot exists that the judge scores as a success.
 */
const geom = buildTableGeometry();
const P = DEFAULT_PARAMS;
const DEG = Math.PI / 180;

function layoutValid(layout) {
  const w = new PhysicsWorld(geom, P);
  const all = [{ id: 0, x: layout.cue[0], y: layout.cue[1] }, ...layout.balls];
  for (const b of all) {
    if (!w.isFreeSpot(b.x, b.y, b.id)) return `ball ${b.id} not on a free spot`;
    w.addBall(b.id, b.x, b.y);
  }
  return null;
}

/** Find any successful shot by scanning headings (and powers for speed drills). */
function findSuccess(prep) {
  const { layout } = prep;
  if (prep.refHeading !== null) {
    const v = prep.drill.variations[prep.vIndex];
    const res = simulateShot(geom, P, layout, { heading: prep.refHeading, elevation: 4 * DEG, ...v.ref });
    return judgeDrill(prep, res.log, res.world).success ? 'reference shot' : null;
  }
  const target = layout.balls.length ? layout.balls[0] : { x: geom.halfLength, y: layout.cue[1] };
  const base = Math.atan2(target.y - layout.cue[1], target.x - layout.cue[0]);
  // Speed drills: scan power in 1 % steps (the power bar is continuous).
  const powers = layout.balls.length ? [0.3, 0.4] : Array.from({ length: 56 }, (_, i) => 0.15 + i * 0.01);
  const spread = layout.balls.length ? 80 : 0;
  for (const power of powers) {
    for (let k = -spread; k <= spread; k++) {
      const heading = base + k * 0.1 * DEG;
      const res = simulateShot(geom, P, layout, { heading, elevation: 4 * DEG, tipX: 0, tipY: 0, power });
      if (judgeDrill(prep, res.log, res.world).success) return `power ${power}, ${(k * 0.1).toFixed(1)}° from the ball`;
    }
  }
  return null;
}

export const drillTests = DRILLS.flatMap((d) =>
  d.variations.map((v, i) => ({
    name: `${d.name} · ${v.label} is playable`,
    run() {
      const prep = prepareVariation(geom, P, d, i, 4);
      const bad = layoutValid(prep.layout);
      if (bad) return { pass: false, detail: bad };
      if (d.variations[i].ref && !prep.zone) return { pass: false, detail: 'reference shot never pocketed the ball' };
      const how = findSuccess(prep);
      const zone = prep.zone ? `ring at (${prep.zone.x.toFixed(2)}, ${prep.zone.y.toFixed(2)}) r ${Math.round(prep.zone.r * 100)} cm` : 'no ring';
      // The ring must teach the right skill: draw comes back, follow goes on, stun stops.
      const expect = d.variations[i].expect;
      let shapeOk = true;
      let shape = '';
      if (expect && prep.zone) {
        const [cx, cy] = prep.layout.cue;
        const g = prep.layout.ghost;
        // A stunned cue ball leaves along the tangent line. Follow bends it to
        // the object-ball side of that line, draw bends it to the other side.
        const o = prep.layout.balls[0];
        const L = Math.hypot(o.x - g[0], o.y - g[1]);
        const side = ((prep.zone.x - g[0]) * (o.x - g[0]) + (prep.zone.y - g[1]) * (o.y - g[1])) / L;
        const atGhost = Math.hypot(prep.zone.x - g[0], prep.zone.y - g[1]);
        void cx;
        void cy;
        if (expect === 'back') shapeOk = side < -0.05;
        if (expect === 'forward') shapeOk = side > 0.05;
        if (expect === 'stop') shapeOk = atGhost < 0.1;
        shape = `; ${expect}: ring ${Math.round(atGhost * 100)} cm from contact point${shapeOk ? '' : ' (wrong direction)'}`;
      }
      return { pass: !!how && shapeOk, detail: how ? `${zone}; solved by ${how}${shape}` : `${zone}; no successful shot found` };
    },
  }))
);

export function runDrills() {
  return drillTests.map((t) => {
    const t0 = performance.now();
    try {
      return { name: t.name, ...t.run(), ms: performance.now() - t0 };
    } catch (e) {
      return { name: t.name, pass: false, detail: String(e.stack || e), ms: performance.now() - t0 };
    }
  });
}
