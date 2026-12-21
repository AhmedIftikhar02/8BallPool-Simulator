import { STATE } from '../physics/constants.js';
import { PhysicsWorld } from '../physics/world.js';
import { computeStrike, powerToCueSpeed } from '../physics/cue.js';

/**
 * Practice drills. Each variation is a ball layout, a target pocket and/or a
 * target zone for the cue ball. Nothing here is shown to the player except
 * the balls, the target pocket and the zone — never a path.
 *
 * Zones for cue-ball control drills are not hand-placed guesses: they are
 * found by simulating a reference shot (stated tip offset and power) with the
 * current physics parameters, so every zone is reachable on this table.
 */

const DEG = Math.PI / 180;
const OBJ = 1; // object ball used in single-ball drills
const SECOND = 11; // second object ball for position play

/** Object ball and cue ball for a cut of `cut` degrees into a pocket. */
function cutLayout(geom, { pocket, approach, dist, cut, cueDist, side = 1 }) {
  const R = geom.ballRadius;
  const P = geom.pockets[pocket];
  const a = approach * DEG;
  const O = [P.x + Math.cos(a) * dist, P.y + Math.sin(a) * dist];
  const ux = (P.x - O[0]) / Math.hypot(P.x - O[0], P.y - O[1]);
  const uy = (P.y - O[1]) / Math.hypot(P.x - O[0], P.y - O[1]);
  const G = [O[0] - 2 * R * ux, O[1] - 2 * R * uy];
  const t = side * cut * DEG;
  // direction of travel of the cue ball toward the ghost ball
  const dx = ux * Math.cos(t) - uy * Math.sin(t);
  const dy = ux * Math.sin(t) + uy * Math.cos(t);
  const C = [G[0] - dx * cueDist, G[1] - dy * cueDist];
  return { cue: C, balls: [{ id: OBJ, x: O[0], y: O[1] }], ghost: G };
}

/** One-rail bank layout: the cue ball sits behind the object ball on the mirror line. */
function bankLayout(geom, { pocket, obj, railY, cueDist }) {
  const P = geom.pockets[pocket];
  const line = Math.sign(railY) * (geom.halfWidth - geom.contactDist);
  const mirror = [P.x, 2 * line - P.y];
  const dx = obj[0] - mirror[0];
  const dy = obj[1] - mirror[1];
  const L = Math.hypot(dx, dy);
  const C = [obj[0] + (dx / L) * cueDist, obj[1] + (dy / L) * cueDist];
  return { cue: C, balls: [{ id: OBJ, x: obj[0], y: obj[1] }], ghost: null };
}

export const DRILLS = [
  {
    id: 'straight',
    name: 'Straight shots',
    tip: 'Keep the cue level and follow straight through the cue ball.',
    variations: [
      { label: 'Short', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.32, cut: 0, cueDist: 0.3 }), pocket: 0 },
      { label: 'Medium', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.5, cut: 0, cueDist: 0.75 }), pocket: 0 },
      { label: 'Long', layout: (g) => cutLayout(g, { pocket: 0, approach: 208, dist: 0.9, cut: 0, cueDist: 1.1 }), pocket: 0 },
      { label: 'Side pocket', layout: (g) => cutLayout(g, { pocket: 4, approach: 270, dist: 0.35, cut: 0, cueDist: 0.5 }), pocket: 4 },
    ],
  },
  {
    id: 'cut',
    name: 'Cut shots',
    tip: 'Picture the ghost ball touching the object ball, then send the cue ball to that spot.',
    variations: [15, 30, 45, 60].map((c) => ({
      label: `${c}°`,
      layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.45, cut: c, cueDist: 0.6 }),
      pocket: 0,
    })),
  },
  {
    id: 'bank',
    name: 'Bank shots',
    tip: 'The object ball comes off the cushion at about the angle it went in — a little shorter at speed.',
    variations: [
      { label: 'Cross side', layout: (g) => bankLayout(g, { pocket: 4, obj: [0.3, -0.32], railY: -1, cueDist: 0.45 }), pocket: 4 },
      { label: 'Cross corner', layout: (g) => bankLayout(g, { pocket: 0, obj: [0.55, -0.4], railY: -1, cueDist: 0.45 }), pocket: 0 },
    ],
  },
  {
    id: 'follow',
    name: 'Follow shots',
    tip: 'Strike above centre. The cue ball rolls forward after contact.',
    variations: [
      { label: 'Gentle', layout: (g) => cutLayout(g, { pocket: 0, approach: 215, dist: 0.8, cut: 20, cueDist: 0.5 }), pocket: 0, ref: { tipX: 0, tipY: 0.4, power: 0.3 }, expect: 'forward' },
      { label: 'Firm', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.4, cut: 20, cueDist: 0.5 }), pocket: 0, ref: { tipX: 0, tipY: 0.4, power: 0.45 } },
    ],
  },
  {
    id: 'draw',
    name: 'Draw shots',
    tip: 'Strike low with a smooth, accelerating stroke. Shorter distance keeps more backspin.',
    variations: [
      { label: 'Straight', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.35, cut: 0, cueDist: 0.45 }), pocket: 0, ref: { tipX: 0, tipY: -0.45, power: 0.5 }, expect: 'back' },
      { label: 'Angled', layout: (g) => cutLayout(g, { pocket: 0, approach: 215, dist: 0.8, cut: 25, cueDist: 0.4, side: -1 }), pocket: 0, ref: { tipX: 0, tipY: -0.45, power: 0.4 }, expect: 'back' },
    ],
  },
  {
    id: 'stun',
    name: 'Stun shots',
    tip: 'Hit just below centre so the cue ball arrives sliding with no spin and stops dead.',
    variations: [
      { label: 'Stop shot', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.4, cut: 0, cueDist: 0.5 }), pocket: 0, ref: { tipX: 0, tipY: -0.3, power: 0.45 }, radius: 0.09, expect: 'stop' },
      { label: 'Stun run', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.4, cut: 30, cueDist: 0.5 }), pocket: 0, ref: { tipX: 0, tipY: -0.3, power: 0.45 } },
    ],
  },
  {
    id: 'side',
    name: 'Side-spin shots',
    tip: 'Side spin changes the angle off the cushion. Remember the cue ball squirts slightly away from the side you hit.',
    variations: [
      { label: 'Left spin', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.4, cut: 30, cueDist: 0.55 }), pocket: 0, ref: { tipX: -0.35, tipY: 0.1, power: 0.42 } },
      { label: 'Right spin', layout: (g) => cutLayout(g, { pocket: 0, approach: 225, dist: 0.4, cut: 30, cueDist: 0.55 }), pocket: 0, ref: { tipX: 0.35, tipY: 0.1, power: 0.42 } },
    ],
  },
  {
    id: 'position',
    name: 'Cue-ball positioning',
    tip: 'Pocket the ball and leave the cue ball in the ring for an easy shot on the next ball.',
    variations: [
      {
        label: 'Shape A',
        layout: (g) => {
          const l = cutLayout(g, { pocket: 0, approach: 225, dist: 0.5, cut: 30, cueDist: 0.6 });
          l.balls.push({ id: SECOND, x: -0.55, y: 0.3 });
          return l;
        },
        pocket: 0,
        ref: { tipX: 0, tipY: 0.2, power: 0.32 },
        radius: 0.15,
      },
      {
        label: 'Shape B',
        layout: (g) => {
          const l = cutLayout(g, { pocket: 0, approach: 225, dist: 0.5, cut: 30, cueDist: 0.6 });
          l.balls.push({ id: SECOND, x: 0.25, y: -0.4 });
          return l;
        },
        pocket: 0,
        ref: { tipX: 0, tipY: -0.3, power: 0.4 },
        radius: 0.15,
      },
    ],
  },
  {
    id: 'speed',
    name: 'Speed control',
    tip: 'Only the cue ball. Lag and Centre: send it to the far cushion and back into the ring.',
    variations: [
      { label: 'Lag', layout: (g) => ({ cue: [g.headString, 0], balls: [] }), zone: (g) => ({ x: -g.halfLength + 0.16, y: 0, r: 0.12 }), cushion: 'foot' },
      { label: 'Centre', layout: (g) => ({ cue: [g.headString, 0], balls: [] }), zone: () => ({ x: 0, y: 0, r: 0.12 }), cushion: 'foot' },
      { label: 'Foot spot', layout: (g) => ({ cue: [g.headString, 0], balls: [] }), zone: (g) => ({ x: g.footSpot[0], y: 0, r: 0.1 }), cushion: false },
    ],
  },
];

export function drillKey(drillId, vIndex) {
  return `${drillId}:${vIndex}`;
}

// --------------------------------------------------------------------------
// Headless simulation used to place zones and validate drills
// --------------------------------------------------------------------------

export function simulateShot(geom, params, layout, shot) {
  const w = new PhysicsWorld(geom, params);
  w.addBall(0, layout.cue[0], layout.cue[1]);
  for (const b of layout.balls) w.addBall(b.id, b.x, b.y);
  w.applyStrike(0, computeStrike({ ...shot, cueSpeed: powerToCueSpeed(shot.power, params) }, params));
  const log = [];
  const h = params.timeStep;
  for (let i = 0; i < 30000 && w.isMoving(); i++) {
    w.step(h);
    if (w.events.length) {
      log.push(...w.events);
      w.events.length = 0;
    }
  }
  return { world: w, log };
}

/** Did the reference ball go into the target pocket without a scratch? */
function pottedClean(res, pocket) {
  const cb = res.world.ball(0);
  const pot = res.log.some((e) => e.type === 'pocket' && e.a === OBJ && e.pocket === pocket);
  return pot && cb.state !== STATE.POCKETED;
}

const cache = new Map();

/**
 * Resolve a variation into a ready layout: positions, target pocket and zone.
 * For reference-shot drills the heading that pockets the ball is searched
 * around the ghost-ball line, and the cue ball's resting place becomes the
 * zone centre.
 */
export function prepareVariation(geom, params, drill, vIndex, elevationDeg = 4) {
  const v = drill.variations[vIndex];
  const key = `${drillKey(drill.id, vIndex)}|${JSON.stringify(params)}|${elevationDeg}`;
  if (cache.has(key)) return cache.get(key);
  const layout = v.layout(geom);
  const out = { drill, vIndex, label: v.label, layout, pocket: v.pocket ?? null, zone: null, cushion: v.cushion || false, refHeading: null };
  if (v.zone) out.zone = v.zone(geom);
  if (v.ref) {
    const base = Math.atan2(layout.ghost[1] - layout.cue[1], layout.ghost[0] - layout.cue[0]);
    const good = [];
    for (let k = -60; k <= 60; k++) {
      const heading = base + k * 0.05 * DEG;
      const res = simulateShot(geom, params, layout, { heading, elevation: elevationDeg * DEG, tipX: v.ref.tipX, tipY: v.ref.tipY, power: v.ref.power });
      if (pottedClean(res, v.pocket)) good.push({ heading, res });
    }
    if (good.length) {
      const mid = good[Math.floor(good.length / 2)];
      const cb = mid.res.world.ball(0);
      out.refHeading = mid.heading;
      out.zone = { x: cb.x, y: cb.y, r: v.radius || 0.13 };
    }
  }
  cache.set(key, out);
  return out;
}

/** Judge a drill attempt from the shot's physics events and the table after it. */
export function judgeDrill(prepared, log, world) {
  const cb = world.ball(0);
  const scratch = cb.state === STATE.POCKETED;
  const potOk = prepared.pocket === null || log.some((e) => e.type === 'pocket' && e.a === OBJ && e.pocket === prepared.pocket);
  const wrongPot = log.some((e) => e.type === 'pocket' && e.a !== 0 && e.a !== OBJ);
  let zoneOk = true;
  let zoneMiss = 0;
  if (prepared.zone && !scratch) {
    const d = Math.hypot(cb.x - prepared.zone.x, cb.y - prepared.zone.y);
    zoneOk = d <= prepared.zone.r;
    zoneMiss = d - prepared.zone.r;
  }
  // 'foot': the cue ball must reach the far (foot) cushion, as in a lag.
  const cushionOk =
    !prepared.cushion ||
    log.some((e) => e.type === 'cushion' && e.a === 0 && (prepared.cushion !== 'foot' || e.x > 0));
  const success = !scratch && potOk && !wrongPot && (prepared.zone ? zoneOk : true) && cushionOk;
  let reason = 'Success';
  if (scratch) reason = 'Scratch';
  else if (!potOk) reason = 'Missed the pocket';
  else if (wrongPot) reason = 'Another ball dropped';
  else if (!cushionOk) reason = prepared.cushion === 'foot' ? 'Cue ball must reach the far cushion' : 'Cue ball must reach a cushion';
  else if (!zoneOk) reason = `Cue ball ${Math.round(zoneMiss * 100)} cm outside the ring`;
  return { success, reason };
}
