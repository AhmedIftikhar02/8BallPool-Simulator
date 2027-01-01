import { STATE } from '../physics/constants.js';

/**
 * Trick Shot mode: set layouts that must be cleared in ONE shot.
 *
 * Every level is checked by simulation (tests: trick validation) so it can
 * be made with the real physics; `solve` records one shot that makes it
 * (heading offset, power, tip), used only by the tests and never shown.
 *
 * Goal fields:
 *   pot:   ball ids that must all drop (or `count` of them)
 *   first: the ball the cue ball must hit first
 *   bank:  this ball must touch a cushion before it drops
 *   kick:  the cue ball must touch a cushion before it hits any ball
 * A scratch always fails.
 */

const DEG = Math.PI / 180;

/** Point `d` out from pocket `i` along the direction `deg` (0 = +x). */
function fromPocket(g, i, deg, d) {
  const P = g.pockets[i];
  return [P.x + Math.cos(deg * DEG) * d, P.y + Math.sin(deg * DEG) * d];
}

/** Ball hanging in the jaws of a corner pocket (d: distance from the pocket centre). */
function hanger(g, i, d = 0.11) {
  const P = g.pockets[i];
  return [P.x - (P.sx * d) / Math.SQRT2, P.y - (P.sy * d) / Math.SQRT2];
}

/** Ghost-ball point for sending `obj` toward `target`. */
function ghost(g, obj, target) {
  const dx = target[0] - obj[0];
  const dy = target[1] - obj[1];
  const L = Math.hypot(dx, dy);
  const r2 = 2 * g.ballRadius;
  return [obj[0] - (dx / L) * r2, obj[1] - (dy / L) * r2];
}

/** Cue ball `dist` behind the ghost point, approaching it at `cut` degrees off the object line. */
function cueFor(g, obj, target, cut, dist) {
  const G = ghost(g, obj, target);
  const ux = (target[0] - obj[0]) / Math.hypot(target[0] - obj[0], target[1] - obj[1]);
  const uy = (target[1] - obj[1]) / Math.hypot(target[0] - obj[0], target[1] - obj[1]);
  const t = cut * DEG;
  const dx = ux * Math.cos(t) - uy * Math.sin(t);
  const dy = ux * Math.sin(t) + uy * Math.cos(t);
  return [G[0] - dx * dist, G[1] - dy * dist];
}

const P = (g, i) => [g.pockets[i].x, g.pockets[i].y];
const B = (id, p) => ({ id, x: p[0], y: p[1] });

export const TRICKS = [
  {
    id: 't1',
    name: 'Warm-up',
    desc: 'Pot the 1 in the corner.',
    goal: { pot: [1] },
    layout: (g) => {
      const o = fromPocket(g, 0, 215, 0.4);
      return { cue: cueFor(g, o, P(g, 0), 0, 0.5), balls: [B(1, o)] };
    },
  },
  {
    id: 't2',
    name: 'Side door',
    desc: 'Pot the 3 in the side pocket.',
    goal: { pot: [3] },
    layout: (g) => {
      const o = fromPocket(g, 4, 255, 0.35);
      return { cue: cueFor(g, o, P(g, 4), -30, 0.5), balls: [B(3, o)] };
    },
  },
  {
    id: 't3',
    name: 'Train',
    desc: 'Three in a row: hit the 3, pot the 1.',
    goal: { pot: [1], first: 3 },
    layout: (g) => {
      const o1 = fromPocket(g, 1, -35, 0.25);
      const o2 = fromPocket(g, 1, -35, 0.25 + 2 * g.ballRadius + 0.004);
      const o3 = fromPocket(g, 1, -35, 0.25 + 4 * g.ballRadius + 0.008);
      return { cue: cueFor(g, o3, ghost(g, o2, ghost(g, o1, P(g, 1))), 0, 0.5), balls: [B(1, o1), B(2, o2), B(3, o3)] };
    },
  },
  {
    id: 't4',
    name: 'Thin cut',
    desc: 'Cut the 2 into the corner.',
    goal: { pot: [2] },
    layout: (g) => {
      const o = fromPocket(g, 0, 200, 0.5);
      return { cue: cueFor(g, o, P(g, 0), 40, 0.55), balls: [B(2, o)] };
    },
  },
  {
    id: 't5',
    name: 'Combo',
    desc: 'Hit the 2 first and send it into the 1. Pot the 1.',
    goal: { pot: [1], first: 2 },
    layout: (g) => {
      const o1 = fromPocket(g, 0, 215, 0.3);
      const o2 = fromPocket(g, 0, 215, 0.48);
      return { cue: cueFor(g, o2, ghost(g, o1, P(g, 0)), 15, 0.45), balls: [B(1, o1), B(2, o2)] };
    },
  },
  {
    id: 't6',
    name: 'Kick',
    desc: 'The 1 is hidden. Hit a cushion first, then pot the 1.',
    goal: { pot: [1], kick: true },
    layout: (g) => {
      const o = hanger(g, 0, 0.12);
      const c = [0.2, 0.05];
      // a wall of balls between the cue ball and the 1
      const mx = (o[0] + c[0]) / 2;
      const my = (o[1] + c[1]) / 2;
      return { cue: c, balls: [B(1, o), B(9, [mx - 0.03, my + 0.035]), B(10, [mx + 0.03, my - 0.035])] };
    },
  },
  {
    id: 't7',
    name: 'Dead combo',
    desc: 'The 3 and the 4 are frozen together. Hit the 3 and pot the 4.',
    goal: { pot: [4], first: 3 },
    layout: (g) => {
      const o4 = fromPocket(g, 2, 30, 0.55);
      const dx = o4[0] - g.pockets[2].x;
      const dy = o4[1] - g.pockets[2].y;
      const L = Math.hypot(dx, dy);
      const gap = 2 * g.ballRadius + 0.0005;
      const o3 = [o4[0] + (dx / L) * gap, o4[1] + (dy / L) * gap];
      return { cue: [o3[0] + 0.45, o3[1] - 0.06], balls: [B(4, o4), B(3, o3)] };
    },
  },
  {
    id: 't8',
    name: 'Carom',
    desc: 'Glance off the 2 and knock the 1 in.',
    goal: { pot: [1], first: 2 },
    layout: (g) => {
      const o1 = hanger(g, 1, 0.13);
      return { cue: [-0.35, 0.05], balls: [B(1, o1), B(2, [-0.82, 0.25])] };
    },
  },
  {
    id: 't9',
    name: 'Four-ball train',
    desc: 'Hit the 4. Pot the 1.',
    goal: { pot: [1], first: 4 },
    layout: (g) => {
      const s = 2 * g.ballRadius + 0.006;
      const pts = [0, 1, 2, 3].map((k) => fromPocket(g, 2, 38, 0.24 + k * s));
      let aim = P(g, 2);
      for (let k = 0; k < 3; k++) aim = ghost(g, pts[k], aim);
      return { cue: cueFor(g, pts[3], aim, 8, 0.55), balls: pts.map((p, k) => B(k + 1, p)) };
    },
  },
  {
    id: 't10',
    name: 'Cross bank',
    desc: 'Bank the 5 off the cushion into a pocket.',
    goal: { pot: [5], bank: 5 },
    layout: (g) => {
      // mirror the side pocket in the near rail line
      const line = -(g.halfWidth - g.contactDist);
      const pk = P(g, 4);
      const mirror = [pk[0], 2 * line - pk[1]];
      const o = [0.3, -0.32];
      const L = Math.hypot(o[0] - mirror[0], o[1] - mirror[1]);
      const c = [o[0] + ((o[0] - mirror[0]) / L) * 0.45, o[1] + ((o[1] - mirror[1]) / L) * 0.45];
      return { cue: c, balls: [B(5, o)] };
    },
  },
  {
    id: 't11',
    name: 'Double',
    desc: 'Pot the 1 and the 2 in one shot.',
    goal: { pot: [1, 2] },
    layout: (g) => ({ cue: [0.55, 0.3], balls: [B(1, hanger(g, 0, 0.1)), B(2, hanger(g, 3, 0.1))] }),
  },
  {
    id: 't12',
    name: 'Long kick',
    desc: 'Kick off a cushion and pot the 8.',
    goal: { pot: [8], kick: true },
    layout: (g) => {
      const o = hanger(g, 2, 0.12);
      const c = [0.5, -0.1];
      const mx = (o[0] + c[0]) / 2;
      const my = (o[1] + c[1]) / 2;
      return { cue: c, balls: [B(8, o), B(11, [mx, my]), B(12, [mx + 0.06, my + 0.02]), B(13, [mx - 0.06, my - 0.02])] };
    },
  },
  {
    id: 't13',
    name: 'Cut combo',
    desc: 'Hit the 5 first. Pot the 2.',
    goal: { pot: [2], first: 5 },
    layout: (g) => {
      const o1 = fromPocket(g, 3, 150, 0.28);
      const o2 = fromPocket(g, 3, 140, 0.55);
      return { cue: cueFor(g, o2, ghost(g, o1, P(g, 3)), 25, 0.5), balls: [B(2, o1), B(5, o2)] };
    },
  },
  {
    id: 't14',
    name: 'Long combo',
    desc: 'Hit the 4 first. Pot the 6.',
    goal: { pot: [6], first: 4 },
    layout: (g) => {
      const o1 = fromPocket(g, 0, 208, 0.35);
      const o2 = fromPocket(g, 0, 208, 0.62);
      return { cue: cueFor(g, o2, ghost(g, o1, P(g, 0)), -8, 0.5), balls: [B(6, o1), B(4, o2)] };
    },
  },
  {
    id: 't15',
    name: 'Two of three',
    desc: 'Three balls hang in the pockets. Pot any two of them in one shot.',
    goal: { pot: [1, 2, 3], count: 2 },
    layout: (g) => ({ cue: [0.55, 0], balls: [B(1, hanger(g, 0, 0.1)), B(2, hanger(g, 3, 0.1)), B(3, fromPocket(g, 4, 270, 0.11))] }),
  },
  {
    id: 't16',
    name: 'Corner bank',
    desc: 'A ball blocks the way. Bank the 7 into a pocket.',
    goal: { pot: [7], bank: 7 },
    layout: (g) => {
      const o = [0.55, -0.42];
      const line = -(g.halfWidth - g.contactDist);
      const pk = P(g, 0);
      const mirror = [pk[0], 2 * line - pk[1]];
      const L = Math.hypot(o[0] - mirror[0], o[1] - mirror[1]);
      const c = [o[0] + ((o[0] - mirror[0]) / L) * 0.45, o[1] + ((o[1] - mirror[1]) / L) * 0.45];
      // blocker on the straight line to the nearest corner
      const d = P(g, 3);
      return { cue: c, balls: [B(7, o), B(8, [o[0] + (d[0] - o[0]) * 0.5, o[1] + (d[1] - o[1]) * 0.5])] };
    },
  },
  {
    id: 't17',
    name: 'Bank combo',
    desc: 'Bank the 6 into the 9 and pot the 9.',
    goal: { pot: [9], first: 6 },
    layout: (g) => ({ cue: [-0.2, -0.2], balls: [B(9, hanger(g, 1, 0.14)), B(6, [-0.55, -0.5])] }),
  },
  {
    id: 't18',
    name: 'Kick double',
    desc: 'Kick off a cushion and pot the 10 and the 11.',
    goal: { pot: [10, 11], kick: true },
    layout: (g) => ({ cue: [-0.2, 0], balls: [B(10, hanger(g, 0, 0.1)), B(11, hanger(g, 3, 0.1)), B(14, [0.35, 0.03]), B(15, [0.35, -0.03])] }),
  },
  {
    id: 't19',
    name: 'Rail runner',
    desc: 'Pot the 4 and the 5 along the same rail.',
    goal: { pot: [4, 5] },
    layout: (g) => ({ cue: [0.9, 0.45], balls: [B(4, fromPocket(g, 4, 270, 0.1)), B(5, hanger(g, 1, 0.1))] }),
  },
  {
    id: 't20',
    name: 'Grand finale',
    desc: 'Kick off a cushion into the 1, and send the 1 into the 8. Pot the 8.',
    goal: { pot: [8], first: 1, kick: true },
    layout: (g) => {
      const o8 = hanger(g, 1, 0.13);
      const o1 = fromPocket(g, 1, -40, 0.4);
      const c = [0.15, 0.2];
      const mx = (o1[0] + c[0]) / 2;
      const my = (o1[1] + c[1]) / 2;
      return { cue: c, balls: [B(8, o8), B(1, o1), B(14, [mx, my + 0.03]), B(15, [mx + 0.02, my - 0.035])] };
    },
  },
];

/** Stars for a cleared level from the number of tries it took. */
export function trickStars(tries) {
  return tries <= 1 ? 3 : tries <= 3 ? 2 : 1;
}

/** Judge one attempt from the shot's event log and the table after it. */
export function judgeTrick(level, log, world) {
  const goal = level.goal;
  const cb = world.ball(0);
  if (cb.state === STATE.POCKETED) return { success: false, reason: 'Scratch' };
  const potted = new Set(log.filter((e) => e.type === 'pocket' && e.a !== 0).map((e) => e.a));
  const firstEv = log.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0));
  const firstHit = firstEv ? (firstEv.a === 0 ? firstEv.b : firstEv.a) : null;
  if (firstHit === null) return { success: false, reason: 'No ball hit' };
  if (goal.kick) {
    const firstBallT = firstEv.time;
    const kicked = log.some((e) => e.type === 'cushion' && e.a === 0 && e.time < firstBallT);
    if (!kicked) return { success: false, reason: 'Hit a cushion first' };
  }
  if (goal.first !== undefined && firstHit !== goal.first) return { success: false, reason: `Hit the ${goal.first} first` };
  if (goal.bank !== undefined) {
    const potEv = log.find((e) => e.type === 'pocket' && e.a === goal.bank);
    const banked = potEv && log.some((e) => e.type === 'cushion' && e.a === goal.bank && e.time < potEv.time);
    if (potEv && !banked) return { success: false, reason: `The ${goal.bank} must hit a cushion first` };
  }
  const missing = goal.pot.filter((id) => !potted.has(id));
  const need = goal.count || goal.pot.length;
  if (goal.pot.length - missing.length < need) {
    const made = goal.pot.length - missing.length;
    return { success: false, reason: made ? `${made} of ${need} — so close` : need > 1 ? `Pot ${need} balls` : `Missed the ${missing[0]}` };
  }
  return { success: true, reason: 'Trick made!' };
}
