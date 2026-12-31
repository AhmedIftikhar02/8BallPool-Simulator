/**
 * Standard 8-ball rack: apex ball on the foot spot, 8-ball in the centre of
 * the third row, one solid and one stripe in the two back corners, the rest
 * random.
 *
 * No two real racks are the same: balls are never perfectly frozen, the
 * gaps between them differ by fractions of a millimetre, and the whole rack
 * sits a hair off the spot. A break is chaotic, so those tiny differences
 * decide where the balls go - which is why the same break shot never gives
 * the same result. Each rack here gets its own small imperfections.
 */
export const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
export const STRIPES = [9, 10, 11, 12, 13, 14, 15];

export function rackPositions(geom, rng = Math.random) {
  const R = geom.ballRadius;
  const gap = 0.00015; // 0.15 mm between balls
  const dx = (2 * R + gap) * Math.cos(Math.PI / 6);
  const dy = 2 * R + gap;
  const [fx, fy] = geom.footSpot;

  // Slots row by row (row 0 = apex).
  const slots = [];
  for (let row = 0; row < 5; row++) {
    for (let k = 0; k <= row; k++) {
      slots.push({ row, x: fx + row * dx, y: fy + (k - row / 2) * dy });
    }
  }
  // Slot indices: apex 0, centre of row 3 (index 4), back corners 10 and 14.
  const assign = new Array(15).fill(0);
  assign[4] = 8;
  const pool = [...SOLIDS, ...STRIPES];
  shuffle(pool, rng);
  const cornerSolid = pool.find((n) => n <= 7);
  const cornerStripe = pool.find((n) => n >= 9);
  const solidLeft = rng() < 0.5;
  assign[10] = solidLeft ? cornerSolid : cornerStripe;
  assign[14] = solidLeft ? cornerStripe : cornerSolid;
  const rest = pool.filter((n) => n !== cornerSolid && n !== cornerStripe);
  let ri = 0;
  for (let i = 0; i < 15; i++) if (assign[i] === 0) assign[i] = rest[ri++];

  const balls = slots.map((s, i) => ({ id: assign[i], x: s.x, y: s.y }));
  return imperfect(balls, R, rng);
}

/**
 * 9-ball diamond (rows of 1-2-3-2-1): the 1-ball on the foot spot at the
 * apex, the 9 in the centre, the other seven at random. Same small real-rack
 * imperfections as the 8-ball rack.
 */
export function rack9Positions(geom, rng = Math.random) {
  const R = geom.ballRadius;
  const gap = 0.00015;
  const dx = (2 * R + gap) * Math.cos(Math.PI / 6);
  const dy = 2 * R + gap;
  const [fx, fy] = geom.footSpot;
  const slots = [];
  [1, 2, 3, 2, 1].forEach((count, row) => {
    for (let k = 0; k < count; k++) slots.push({ x: fx + row * dx, y: fy + (k - (count - 1) / 2) * dy });
  });
  // slot 0 = apex, slot 4 = centre of the middle row
  const rest = shuffle([2, 3, 4, 5, 6, 7, 8], rng);
  const ids = slots.map((_, i) => (i === 0 ? 1 : i === 4 ? 9 : rest.pop()));
  const balls = slots.map((s, i) => ({ id: ids[i], x: s.x, y: s.y }));
  return imperfect(balls, R, rng);
}

/**
 * Real-rack imperfections: the rack as a whole off by up to ±0.8 mm and
 * ±0.25°, every ball nudged by up to 0.35 mm, then any overlap pushed apart
 * (balls touch or leave gaps of a few tenths of a millimetre, never overlap).
 */
function imperfect(balls, R, rng) {
  const [ax, ay] = [balls[0].x, balls[0].y];
  const ox = (rng() * 2 - 1) * 0.0008;
  const oy = (rng() * 2 - 1) * 0.0008;
  const rot = (rng() * 2 - 1) * 0.25 * (Math.PI / 180);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (const b of balls) {
    const x = b.x - ax;
    const y = b.y - ay;
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 0.00035;
    b.x = ax + ox + x * c - y * s + Math.cos(a) * r;
    b.y = ay + oy + x * s + y * c + Math.sin(a) * r;
  }
  const min = 2 * R + 0.00002;
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        const p = balls[i];
        const q = balls[j];
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d < min) {
          const push = (min - d) / 2 + 1e-7;
          const ux = dx / (d || 1);
          const uy = dy / (d || 1);
          p.x -= ux * push;
          p.y -= uy * push;
          q.x += ux * push;
          q.y += uy * push;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return balls;
}

export function cueBallStart(geom) {
  return { id: 0, x: geom.headString - 0.12, y: 0.0 };
}

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Small deterministic PRNG for reproducible tests. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
