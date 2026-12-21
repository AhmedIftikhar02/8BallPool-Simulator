/**
 * Standard 8-ball rack: apex ball on the foot spot, 8-ball in the centre of
 * the third row, one solid and one stripe in the two back corners, the rest
 * random. Balls are frozen with a tiny gap (racks are never perfectly tight).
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

  return slots.map((s, i) => ({ id: assign[i], x: s.x, y: s.y }));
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
