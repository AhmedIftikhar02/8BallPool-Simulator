import { PhysicsWorld } from '../physics/world.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { computeStrike, powerToCueSpeed } from '../physics/cue.js';
import { STATE } from '../physics/constants.js';
import { EightBallRules, shotRecordFromEvents, SOLIDS, STRIPES } from '../game/rules.js';
import { NineBallRules } from '../game/nine-ball.js';

/**
 * Computer opponent: chooses a shot the way a player does, then checks it on
 * the real physics before playing it.
 *
 * 1. Geometry: for every legal ball and every pocket, the "ghost ball" spot
 *    the cue ball must reach to send that ball into that pocket. Shots with
 *    a blocked path, too thin a cut or a bad angle into the pocket are
 *    dropped; the rest are ranked by cut angle and distance.
 * 2. Simulation: the best candidates (and a few power / spin variants and
 *    safeties) are played out on a copy of the table with the same physics
 *    engine and judged by the same WPA referee as the real game. The score
 *    rewards a legal pot and a good position for the next shot, and
 *    punishes fouls and leaving the opponent an easy shot.
 * 3. The difficulty sets how many shots it checks and how precisely it
 *    executes the chosen one (aim and power error).
 *
 * Pure module: runs in a Web Worker (see ai-worker.js) or on the main thread.
 */

export const LEVELS = {
  easy: { budgetMs: 250, maxSims: 6, aimErrDeg: 1.5, powerErr: 0.12, spin: false, sloppy: 0.35 },
  medium: { budgetMs: 700, maxSims: 16, aimErrDeg: 0.5, powerErr: 0.06, spin: false, sloppy: 0.1 },
  hard: { budgetMs: 1400, maxSims: 36, aimErrDeg: 0.12, powerErr: 0.025, spin: true, sloppy: 0 },
};

const DEG = Math.PI / 180;
const SIM_STEP = 0.002; // collisions are solved exactly (time of impact), so 2 ms steps are safe here
const SIM_MAX_TIME = 14;

let cache = null;
function simWorld(params) {
  if (!cache) {
    const geom = buildTableGeometry();
    const world = new PhysicsWorld(geom, params);
    for (let id = 0; id <= 15; id++) world.addBall(id, 0, 0);
    cache = { geom, world };
  }
  cache.world.setParams(params);
  return cache;
}

function rulesFrom(state) {
  const r = Object.create(state.type === 'nine' ? NineBallRules.prototype : EightBallRules.prototype);
  Object.assign(r, JSON.parse(JSON.stringify(state)));
  return r;
}

function onTableSet(balls) {
  return new Set(balls.filter((b) => b.id !== 0 && b.state !== STATE.POCKETED).map((b) => b.id));
}

/** Balls the shooter may hit first. */
function legalTargets(rules, onTable) {
  if (rules.type === 'nine') {
    const low = rules.lowest(onTable);
    return low === null ? [] : [low];
  }
  const me = rules.players[rules.current];
  if (rules.tableOpen || !me.group) return [...onTable].filter((id) => id !== 8);
  const mine = (me.group === 'solids' ? SOLIDS : STRIPES).filter((id) => onTable.has(id));
  return mine.length ? mine : [8];
}

/** Squared distance from point p to segment a→b. */
function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const L = dx * dx + dy * dy;
  let t = L > 0 ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + dx * t - px;
  const qy = ay + dy * t - py;
  return qx * qx + qy * qy;
}

function pathClear(balls, ax, ay, bx, by, ignore, clear) {
  const c2 = clear * clear;
  for (const b of balls) {
    if (ignore.includes(b.id) || b.state === STATE.POCKETED) continue;
    if (segDist2(b.x, b.y, ax, ay, bx, by) < c2) return false;
  }
  return true;
}

/** How well a ball travelling along (ux, uy) enters pocket p (1 = straight in). */
function approach(p, ux, uy, geom) {
  const side = Math.abs(p.x) < geom.halfLength * 0.5;
  if (side) {
    const c = uy * Math.sign(p.y); // must come in roughly square to the side rail
    return c < Math.cos(42 * DEG) ? 0 : (c - Math.cos(42 * DEG)) / (1 - Math.cos(42 * DEG));
  }
  const c = (ux * Math.sign(p.x) + uy * Math.sign(p.y)) / Math.SQRT2;
  return c < Math.cos(58 * DEG) ? 0 : 0.35 + 0.65 * (c - Math.cos(58 * DEG)) / (1 - Math.cos(58 * DEG));
}

/** First-guess power for a shot of these distances and cut angle. */
function basePower(dCue, dObj, cosCut) {
  const d = dCue + (dObj + 0.25) / Math.max(0.35, cosCut);
  return Math.max(0.16, Math.min(0.9, 0.12 + 0.2 * d));
}

/**
 * Geometric pot candidates from cue position (cx, cy).
 * Returns [{target, pocket, heading, power, score}]
 */
function potCandidates(geom, balls, cx, cy, targets) {
  const R = geom.ballRadius;
  const out = [];
  const lim = geom.contactDist;
  for (const id of targets) {
    const t = balls.find((b) => b.id === id);
    if (!t || t.state === STATE.POCKETED) continue;
    for (const p of geom.pockets) {
      const dx = p.x - t.x;
      const dy = p.y - t.y;
      const dObj = Math.hypot(dx, dy);
      if (dObj < 1e-4) continue;
      const ux = dx / dObj;
      const uy = dy / dObj;
      const app = approach(p, ux, uy, geom);
      if (app <= 0) continue;
      const gx = t.x - ux * 2 * R;
      const gy = t.y - uy * 2 * R;
      if (Math.abs(gx) > geom.halfLength - lim + 0.002 || Math.abs(gy) > geom.halfWidth - lim + 0.002) continue;
      const vx = gx - cx;
      const vy = gy - cy;
      const dCue = Math.hypot(vx, vy);
      if (dCue < 1e-3) continue;
      const cosCut = (vx * ux + vy * uy) / dCue;
      if (cosCut < Math.cos(78 * DEG)) continue;
      if (!pathClear(balls, cx, cy, gx, gy, [0, id], 2 * R - 0.001)) continue;
      if (!pathClear(balls, t.x, t.y, p.x, p.y, [0, id], 2 * R - 0.002)) continue;
      const score = cosCut * cosCut * app * Math.exp(-(0.45 * dCue + 0.7 * dObj));
      out.push({ target: id, pocket: p.id, heading: Math.atan2(vy, vx), power: basePower(dCue, dObj, cosCut), score, dCue, gx, gy, ux, uy });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Best geometric pot score available to `rulesState`'s current shooter (0 = nothing). */
function bestPotScore(geom, balls, rules) {
  const cb = balls.find((b) => b.id === 0);
  if (!cb || cb.state === STATE.POCKETED) return 0.6; // ball in hand: something will be on
  const c = potCandidates(geom, balls, cb.x, cb.y, legalTargets(rules, onTableSet(balls)));
  return c.length ? Math.min(1, c[0].score * 2.2) : 0;
}

/** Spots to put the cue ball for a pot of target → pocket (ball in hand). */
function handPositions(geom, world, balls, rules, kitchen) {
  const R = geom.ballRadius;
  const spots = [];
  const targets = legalTargets(rules, onTableSet(balls));
  for (const id of targets) {
    const t = balls.find((b) => b.id === id);
    if (!t || t.state === STATE.POCKETED) continue;
    for (const p of geom.pockets) {
      const dx = p.x - t.x;
      const dy = p.y - t.y;
      const d = Math.hypot(dx, dy);
      const ux = dx / d;
      const uy = dy / d;
      if (approach(p, ux, uy, geom) <= 0) continue;
      if (!pathClear(balls, t.x, t.y, p.x, p.y, [0, id], 2 * R - 0.002)) continue;
      const gx = t.x - ux * 2 * R;
      const gy = t.y - uy * 2 * R;
      for (const dist of [0.22, 0.38, 0.6]) {
        for (const ang of [0, 10, -10, 22, -22]) {
          const a = Math.atan2(-uy, -ux) + ang * DEG;
          const x = gx + Math.cos(a) * dist;
          const y = gy + Math.sin(a) * dist;
          if (kitchen && x > geom.headString - 0.002) continue;
          if (!world.isFreeSpot(x, y, 0)) continue;
          if (!pathClear(balls, x, y, gx, gy, [0, id], 2 * R - 0.001)) continue;
          spots.push([x, y]);
        }
      }
    }
  }
  if (kitchen) {
    // fall-back spots in the kitchen
    for (const y of [0, 0.2, -0.2, 0.4, -0.4]) {
      const x = geom.headString - 0.15;
      if (world.isFreeSpot(x, y, 0)) spots.push([x, y]);
    }
  } else if (!spots.length) {
    for (let k = 0; k < 40 && spots.length < 6; k++) {
      const x = (Math.random() * 2 - 1) * (geom.halfLength - 0.1);
      const y = (Math.random() * 2 - 1) * (geom.halfWidth - 0.1);
      if (world.isFreeSpot(x, y, 0)) spots.push([x, y]);
    }
  }
  return spots;
}

/** Play one shot on the copy of the table and judge it. */
function simulate(env, shot) {
  const { world, geom } = env;
  world.restore(env.snap);
  for (const b of world.balls) if (!env.snap.find((s) => s.id === b.id)) b.state = STATE.POCKETED;
  if (shot.cue) world.ball(0).place(shot.cue[0], shot.cue[1], geom.ballRadius);
  world.events.length = 0;
  world.time = 0;
  const s = computeStrike(
    { heading: shot.heading, elevation: env.elevation, tipX: shot.tipX || 0, tipY: shot.tipY || 0, cueSpeed: powerToCueSpeed(shot.power, world.params) },
    world.params
  );
  world.applyStrike(0, s);
  const log = [];
  while (world.time < SIM_MAX_TIME) {
    world.step(SIM_STEP);
    if (world.events.length) {
      for (const e of world.events) log.push(e);
      world.events.length = 0;
    }
    if (!world.isMoving()) break;
  }
  const rules = rulesFrom(env.rules);
  if (shot.calledPocket !== undefined && shot.calledPocket !== null) rules.calledPocket = shot.calledPocket;
  const out = rules.judge(shotRecordFromEvents(log), env.onTableBefore);
  const after = world.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, state: b.state }));
  return { out, rules, after };
}

/** Value of a simulated result for the AI (higher is better). */
function evaluate(env, res) {
  const { out, rules, after } = res;
  const me = env.rules.current;
  if (out.gameOver) return out.winner === me ? 1e4 : -1e4;
  if (out.decision) return out.decision.chooser === me ? 50 : -150;
  if (out.foul) return -600 - 250 * bestPotScore(env.geom, after, rules);
  if (out.continueTurn) {
    // still at the table: how good is the next shot from here?
    return 1000 + 500 * bestPotScore(env.geom, after, rules);
  }
  // turn passes: leave the opponent as little as possible
  return -350 * bestPotScore(env.geom, after, rules);
}

function breakShot(geom, rules, env) {
  const y = (Math.random() * 2 - 1) * 0.12;
  const x = geom.headString - 0.04;
  const apex = env.snap.filter((s) => s.id !== 0 && s.state !== STATE.POCKETED).reduce((best, s) => (!best || s.x < best.x ? s : best), null);
  const tx = apex ? apex.x : geom.footSpot[0];
  const ty = apex ? apex.y : 0;
  return { cue: [x, y], heading: Math.atan2(ty - y, tx - x), power: 0.97, tipX: 0, tipY: -0.12, calledPocket: null };
}

/**
 * @param {object} state  { snap, params, rules (plain state), elevationDeg }
 * @param {string} level  easy | medium | hard
 * @returns {object} shot { cue:[x,y]|null, heading, power, tipX, tipY, calledPocket, note }
 */
export function planShot(state, level = 'medium') {
  const L = LEVELS[level] || LEVELS.medium;
  const t0 = Date.now();
  const { geom, world } = simWorld(state.params);
  const env = {
    geom,
    world,
    snap: state.snap,
    rules: state.rules,
    elevation: (state.elevationDeg || 4) * DEG,
    onTableBefore: onTableSet(state.snap),
  };
  const rules = rulesFrom(state.rules);
  if (rules.isBreak) return withError(breakShot(geom, rules, env), { ...L, aimErrDeg: L.aimErrDeg * 0.5 }, 'break');

  // The live position, for placement checks.
  world.restore(state.snap);
  for (const b of world.balls) if (!state.snap.find((s) => s.id === b.id)) b.state = STATE.POCKETED;
  const balls = state.snap;
  const onTable = env.onTableBefore;
  const targets = legalTargets(rules, onTable);
  const needsCall = rules.type !== 'nine' && !rules.tableOpen && targets.length === 1 && targets[0] === 8;

  // ---- candidate shots -------------------------------------------------
  const cands = [];
  const cueStarts = [];
  if (rules.ballInHand) {
    for (const spot of handPositions(geom, world, balls, rules, rules.ballInHand === 'kitchen')) cueStarts.push(spot);
  } else {
    const cb = balls.find((b) => b.id === 0);
    cueStarts.push(null);
    env.cue = [cb.x, cb.y];
  }
  for (const start of cueStarts) {
    const [cx, cy] = start || env.cue;
    for (const c of potCandidates(geom, balls, cx, cy, targets).slice(0, 4)) {
      cands.push({ ...c, cue: start, prior: c.score });
    }
  }
  cands.sort((a, b) => b.prior - a.prior);
  // drop near duplicates (same ball, same pocket, close cue spot)
  const seen = new Set();
  const pots = [];
  for (const c of cands) {
    const k = `${c.target}-${c.pocket}-${c.cue ? Math.round(c.cue[0] * 8) + ',' + Math.round(c.cue[1] * 8) : ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pots.push(c);
  }

  // Safeties / kicks: hit a legal ball full or thin at moderate pace.
  const safeties = [];
  const startForSafety = cueStarts[0] || env.cue;
  if (startForSafety) {
    const [cx, cy] = startForSafety;
    for (const id of targets) {
      const t = balls.find((b) => b.id === id);
      if (!t) continue;
      const h = Math.atan2(t.y - cy, t.x - cx);
      const thin = Math.atan2(1.4 * geom.ballRadius, Math.max(0.08, Math.hypot(t.x - cx, t.y - cy)));
      for (const off of [0, 1, -1]) safeties.push({ target: id, pocket: null, cue: cueStarts[0] || null, heading: h + off * thin, power: 0.32, prior: 0 });
    }
  }

  // ---- simulate the best ones -----------------------------------------
  const tries = [];
  for (const c of pots) {
    tries.push({ ...c, tipX: 0, tipY: 0 });
    if (level !== 'easy') tries.push({ ...c, power: Math.min(0.95, c.power * 1.3), tipX: 0, tipY: 0 });
    if (L.spin) {
      tries.push({ ...c, tipX: 0, tipY: -0.35 });
      tries.push({ ...c, tipX: 0, tipY: 0.3 });
    }
  }
  // interleave a few safeties so they are considered even when pots exist
  const plan = [];
  let si = 0;
  for (let i = 0; i < tries.length; i++) {
    plan.push(tries[i]);
    if (i % 4 === 3 && si < safeties.length) plan.push(safeties[si++]);
  }
  while (si < safeties.length) plan.push(safeties[si++]);

  let best = null;
  let sims = 0;
  for (const shot of plan) {
    if (sims >= L.maxSims || (sims >= 2 && Date.now() - t0 > L.budgetMs)) break;
    const called = needsCall ? shot.pocket ?? nearestPocket(geom, balls.find((b) => b.id === 8)) : null;
    const res = simulate(env, { ...shot, calledPocket: called });
    sims++;
    // a sloppy player sometimes settles for a worse choice
    const value = evaluate(env, res) + (Math.random() < L.sloppy ? -400 * Math.random() : 0);
    if (!best || value > best.value) best = { shot: { ...shot, calledPocket: called }, value, out: res.out };
  }
  if (!best) {
    // nothing simulated: hit the first legal ball
    const s = safeties[0] || { heading: 0, power: 0.3, cue: cueStarts[0] || null };
    best = { shot: { ...s, tipX: 0, tipY: 0, calledPocket: needsCall ? nearestPocket(geom, balls.find((b) => b.id === 8)) : null }, value: 0 };
  }
  const note = best.out ? (best.out.continueTurn || (best.out.gameOver && best.out.winner === rules.current) ? 'pot' : best.out.foul ? 'risky' : 'safety') : 'fallback';
  return withError({ cue: best.shot.cue || null, heading: best.shot.heading, power: best.shot.power, tipX: best.shot.tipX || 0, tipY: best.shot.tipY || 0, calledPocket: best.shot.calledPocket ?? null, sims, ms: Date.now() - t0 }, L, note);
}

function nearestPocket(geom, b) {
  if (!b) return 0;
  let best = geom.pockets[0];
  for (const p of geom.pockets) if (Math.hypot(p.x - b.x, p.y - b.y) < Math.hypot(best.x - b.x, best.y - b.y)) best = p;
  return best.id;
}

/** Human-like execution error for the chosen difficulty. */
function withError(shot, L, note) {
  const g = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; // ~[-1, 1], bell shaped
  return {
    ...shot,
    heading: shot.heading + g() * L.aimErrDeg * DEG,
    power: Math.max(0.05, Math.min(1, shot.power * (1 + g() * L.powerErr))),
    note,
  };
}

