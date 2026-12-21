import { BALL, DEFAULT_PARAMS, STATE } from '../physics/constants.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { computeStrike } from '../physics/cue.js';
import { rackPositions, cueBallStart, mulberry32 } from '../game/rack.js';

/**
 * Physics validation suite. Each test compares the simulation against a
 * closed-form result or a well-known pool rule of thumb, and reports the
 * measured value so calibration drift is visible.
 */

const R = BALL.radius;
const m = BALL.mass;
const I = 0.4 * m * R * R;
const P = DEFAULT_PARAMS;
const g = P.gravity;

const geom = buildTableGeometry();

function world(params = P) {
  return new PhysicsWorld(geom, params);
}

function run(w, maxT = 60, until = null) {
  const h = w.params.timeStep;
  const steps = Math.ceil(maxT / h);
  for (let i = 0; i < steps; i++) {
    w.step(h);
    if (until && until(w)) return true;
    if (!until && !w.isMoving()) return true;
  }
  return false;
}

function energy(w) {
  let e = 0;
  for (const b of w.balls) {
    if (b.state === STATE.POCKETED) continue;
    e += 0.5 * m * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    e += 0.5 * I * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);
    e += m * g * (b.z - R);
  }
  return e;
}

const deg = (r) => (r * 180) / Math.PI;
const angleOf = (x, y) => Math.atan2(y, x);

function firstEvent(w, type) {
  return w.events.find((e) => e.type === type);
}

export const tests = [
  {
    name: 'Centre cue hit gives v = (1+e)·M·V/(M+m) and no spin',
    run() {
      const V = 3;
      const s = computeStrike({ heading: 0, elevation: 0, tipX: 0, tipY: 0, cueSpeed: V }, P);
      const expected = ((1 + P.cueTipRestitution) * P.cueMass * V) / (P.cueMass + m);
      const err = Math.abs(s.vx - expected) / expected;
      const spin = Math.hypot(s.wx, s.wy, s.wz);
      return { pass: err < 1e-9 && spin < 1e-9, detail: `v = ${s.vx.toFixed(4)} m/s (expected ${expected.toFixed(4)}), |ω| = ${spin.toExponential(1)}` };
    },
  },
  {
    name: 'Sliding → rolling: speed settles at 5/7 of launch speed',
    run() {
      const w = world();
      const b = w.addBall(0, -1.0, 0);
      const v0 = 2;
      w.applyStrike(0, { vx: v0, vy: 0, wx: 0, wy: 0, wz: 0 });
      const x0 = b.x;
      run(w, 5, (w) => w.ball(0).state === STATE.ROLLING);
      const v = Math.hypot(b.vx, b.vy);
      const slideDist = b.x - x0;
      const expDist = (12 / 49) * (v0 * v0) / (P.muSlide * g);
      const ok = Math.abs(v / v0 - 5 / 7) < 0.002 && Math.abs(slideDist - expDist) / expDist < 0.01;
      return { pass: ok, detail: `v/v0 = ${(v / v0).toFixed(4)} (5/7 = 0.7143), slide distance ${(slideDist * 100).toFixed(1)} cm (theory ${(expDist * 100).toFixed(1)} cm)` };
    },
  },
  {
    name: 'Rolling ball stops after v²/(2·μr·g)',
    run() {
      const w = world();
      const b = w.addBall(0, -1.0, 0);
      const v0 = 0.5;
      w.applyStrike(0, { vx: v0, vy: 0, wx: 0, wy: v0 / R, wz: 0 });
      run(w, 30);
      const d = b.x + 1.0;
      const exp = (v0 * v0) / (2 * P.muRoll * g);
      return { pass: Math.abs(d - exp) / exp < 0.005 && b.state === STATE.STATIONARY, detail: `travelled ${(d * 100).toFixed(1)} cm (theory ${(exp * 100).toFixed(1)} cm)` };
    },
  },
  {
    name: 'Stun shot (head-on, sliding): cue ball stops, object ball takes (1+e)/2 of speed',
    run() {
      const w = world();
      w.addBall(0, -0.5, 0);
      w.addBall(1, -0.5 + 0.15, 0);
      const v0 = 2;
      w.applyStrike(0, { vx: v0, vy: 0, wx: 0, wy: 0, wz: 0 });
      run(w, 1, (w) => !!firstEvent(w, 'ball'));
      const cb = w.ball(0);
      const ob = w.ball(1);
      const vin = w.events.find((e) => e.type === 'ball').speed;
      const ratioCue = Math.hypot(cb.vx, cb.vy) / vin;
      const ratioObj = ob.vx / vin;
      const ok = ratioCue < 0.04 && Math.abs(ratioObj - (1 + P.ballRestitution) / 2) < 0.01;
      return { pass: ok, detail: `cue ball keeps ${(ratioCue * 100).toFixed(1)} %, object ball ${(ratioObj * 100).toFixed(1)} % of impact speed` };
    },
  },
  {
    name: '90° rule: stun cut shot separates the balls at about 90°',
    run() {
      const w = world();
      w.addBall(0, -0.5, 0);
      // half-ball hit: object ball offset by R from the line of aim
      w.addBall(1, -0.5 + 0.15, R);
      w.applyStrike(0, { vx: 2, vy: 0, wx: 0, wy: 0, wz: 0 });
      run(w, 1, (w) => !!firstEvent(w, 'ball'));
      const cb = w.ball(0);
      const ob = w.ball(1);
      const a = deg(Math.abs(angleOf(cb.vx, cb.vy) - angleOf(ob.vx, ob.vy)));
      // Perfectly elastic, frictionless balls give exactly 90°. With e = 0.95 the
      // cue ball keeps (1−e)/2 of its normal speed (≈2.5° here) and throw
      // friction adds a few more degrees, so real stun cuts open up to ≈84–88°.
      return { pass: a > 82 && a < 90, detail: `separation angle ${a.toFixed(1)}° (90° only for perfectly elastic, frictionless balls)` };
    },
  },
  {
    name: '30° rule: rolling cue ball deflects ≈ 30–34° on a half-ball hit',
    run() {
      const w = world();
      w.addBall(0, -1.0, 0);
      w.addBall(1, 0.0, R);
      const v = 1.2;
      w.applyStrike(0, { vx: v, vy: 0, wx: 0, wy: v / R, wz: 0 });
      run(w, 3, (w) => !!firstEvent(w, 'ball'));
      const cb = w.ball(0);
      // let the cue ball's draw/follow finish (it re-reaches rolling)
      run(w, 3, (w) => w.ball(0).state !== STATE.SLIDING);
      const a = deg(Math.abs(angleOf(cb.vx, cb.vy)));
      return { pass: a > 28 && a < 36, detail: `cue-ball deflection ${a.toFixed(1)}° (ideal rolling theory 33.7°)` };
    },
  },
  {
    name: 'Draw shot: low hit brings the cue ball back',
    run() {
      const w = world();
      w.addBall(0, -0.6, 0);
      w.addBall(1, -0.1, 0);
      const s = computeStrike({ heading: 0, elevation: 0, tipX: 0, tipY: -0.45, cueSpeed: 3 }, P);
      w.applyStrike(0, s);
      run(w, 20);
      const contactX = -0.1 - 2 * R;
      const back = contactX - w.ball(0).x;
      return { pass: back > 0.15, detail: `cue ball drew back ${(back * 100).toFixed(0)} cm from the contact point` };
    },
  },
  {
    name: 'Follow shot: high hit carries the cue ball forward',
    run() {
      const w = world();
      w.addBall(0, -0.6, 0);
      w.addBall(1, -0.1, 0.0);
      const s = computeStrike({ heading: 0, elevation: 0, tipX: 0, tipY: 0.45, cueSpeed: 2 }, P);
      w.applyStrike(0, s);
      run(w, 3, (w) => !!firstEvent(w, 'ball'));
      const cb = w.ball(0);
      const vin = firstEvent(w, 'ball').speed;
      // wait for the topspin to grip the cloth again
      run(w, 3, (w) => w.ball(0).state !== STATE.SLIDING);
      const ratio = cb.vx / vin;
      return { pass: ratio > 0.25, detail: `after re-gripping, cue ball rolls forward at ${(ratio * 100).toFixed(0)} % of impact speed (ideal natural-roll follow: 2/7 ≈ 29 %)` };
    },
  },
  {
    name: 'Cushion: square rolling hit rebounds straight with plausible speed loss',
    run() {
      const w = world();
      const b = w.addBall(0, 0.5, 0.0);
      const v = 1.5;
      w.applyStrike(0, { vx: 0, vy: v, wx: -v / R, wy: 0, wz: 0 });
      run(w, 2, (w) => !!firstEvent(w, 'cushion'));
      const ratio = -b.vy / v;
      const lateral = Math.abs(b.vx);
      return { pass: ratio > 0.55 && ratio < 0.85 && lateral < 1e-9, detail: `rebound speed ${(ratio * 100).toFixed(0)} % of approach, lateral ${lateral.toExponential(1)} m/s` };
    },
  },
  {
    name: 'Cushion: side spin changes the rebound angle (right english → right)',
    run() {
      const w = world();
      const b = w.addBall(0, 0.5, 0.0);
      // Shooting toward +y, the shooter's right is +x. Squirt removed (vx = 0)
      // so only the spin acts on the rebound.
      const s = computeStrike({ heading: Math.PI / 2, elevation: 0, tipX: 0.4, tipY: 0, cueSpeed: 2 }, P);
      w.applyStrike(0, { ...s, vx: 0, vy: Math.hypot(s.vx, s.vy) });
      run(w, 2, (w) => !!firstEvent(w, 'cushion'));
      const ang = deg(Math.atan2(b.vx, -b.vy));
      return { pass: ang > 3, detail: `rebound deflected ${ang.toFixed(1)}° toward the shooter's right` };
    },
  },
  {
    name: 'Squirt: right english pushes the cue ball slightly left',
    run() {
      const s = computeStrike({ heading: 0, elevation: 0, tipX: 0.5, tipY: 0, cueSpeed: 3 }, P);
      const a = deg(Math.atan2(s.vy, s.vx));
      return { pass: a > 0.5 && a < 4, detail: `squirt ${a.toFixed(2)}° at maximum side (0.5 R); tune with "Shaft end mass" for low-deflection shafts` };
    },
  },
  {
    name: 'Pocket: ball rolled down the diagonal drops into the corner',
    run() {
      const w = world();
      const b = w.addBall(1, 0.9, 0.3);
      const pk = geom.pockets[0];
      const dx = pk.x - b.x;
      const dy = pk.y - b.y;
      const L = Math.hypot(dx, dy);
      const v = 1.2;
      w.applyStrike(1, { vx: (v * dx) / L, vy: (v * dy) / L, wx: (-v * dy) / L / R, wy: (v * dx) / L / R, wz: 0 });
      run(w, 5);
      return { pass: b.state === STATE.POCKETED && b.pocket === 0, detail: `state ${b.state === STATE.POCKETED ? 'pocketed' : 'not pocketed'}, pocket ${b.pocket}` };
    },
  },
  {
    name: 'Pocket jaw: a ball hitting the jaw point is rejected',
    run() {
      const w = world();
      const pk = geom.pockets[0];
      const [jx, jy] = pk.longPoint;
      // aim the ball centre straight at the jaw tip of the long rail, from the table
      const b = w.addBall(1, jx - 0.5, jy - 0.25);
      const dx = jx - b.x;
      const dy = jy - 0.01 - b.y;
      const L = Math.hypot(dx, dy);
      const v = 1.5;
      w.applyStrike(1, { vx: (v * dx) / L, vy: (v * dy) / L, wx: (-v * dy) / L / R, wy: (v * dx) / L / R, wz: 0 });
      run(w, 8);
      return { pass: b.state !== STATE.POCKETED, detail: `ball ${b.state === STATE.POCKETED ? 'went in (unexpected)' : 'stayed on the table'}` };
    },
  },
  {
    name: 'Break: no energy gain, no overlaps, everything comes to rest',
    run() {
      const w = world();
      const rng = mulberry32(7);
      for (const p of rackPositions(geom, rng)) w.addBall(p.id, p.x, p.y);
      const c = cueBallStart(geom);
      w.addBall(0, c.x, c.y);
      const s = computeStrike({ heading: 0, elevation: 0, tipX: 0, tipY: 0.1, cueSpeed: 7 }, P);
      w.applyStrike(0, s);
      let e = energy(w);
      let maxGain = 0;
      let minDist = Infinity;
      const h = P.timeStep;
      let t = 0;
      while (w.isMoving() && t < 60) {
        w.step(h);
        t += h;
        const e2 = energy(w);
        maxGain = Math.max(maxGain, e2 - e);
        e = e2;
      }
      for (let i = 0; i < w.balls.length; i++)
        for (let j = i + 1; j < w.balls.length; j++) {
          const a = w.balls[i];
          const b = w.balls[j];
          if (!a.onTable || !b.onTable) continue;
          minDist = Math.min(minDist, Math.hypot(a.x - b.x, a.y - b.y));
        }
      const pocketed = w.balls.filter((b) => b.state === STATE.POCKETED).length;
      const ok = maxGain < 1e-9 && minDist > 2 * R - 1e-5 && !w.isMoving();
      return { pass: ok, detail: `settled in ${t.toFixed(1)} s, ${pocketed} pocketed, max energy gain ${maxGain.toExponential(1)} J, closest pair ${(minDist * 1000).toFixed(2)} mm (2R = ${(2 * R * 1000).toFixed(2)})` };
    },
  },
  {
    name: 'Determinism: identical shots give identical results',
    run() {
      const out = [];
      for (let k = 0; k < 2; k++) {
        const w = world();
        for (const p of rackPositions(geom, mulberry32(3))) w.addBall(p.id, p.x, p.y);
        const c = cueBallStart(geom);
        w.addBall(0, c.x, c.y + 0.01);
        w.applyStrike(0, computeStrike({ heading: 0.01, elevation: 0.05, tipX: 0.2, tipY: -0.1, cueSpeed: 6 }, P));
        run(w, 60);
        out.push(w.balls.map((b) => `${b.x.toFixed(9)},${b.y.toFixed(9)}`).join(';'));
      }
      return { pass: out[0] === out[1], detail: out[0] === out[1] ? 'bit-identical end positions' : 'results differ' };
    },
  },
];

export function runAll() {
  return tests.map((t) => {
    const t0 = performance.now();
    try {
      const r = t.run();
      return { name: t.name, ...r, ms: performance.now() - t0 };
    } catch (err) {
      return { name: t.name, pass: false, detail: String(err && err.stack ? err.stack : err), ms: performance.now() - t0 };
    }
  });
}
