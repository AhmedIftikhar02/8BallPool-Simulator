import { BALL, TABLE } from './constants.js';

const DEG = Math.PI / 180;

/**
 * Builds the 2D collision geometry of a pool table in the physics frame
 * (origin at the table centre, x along the length, y across, z up).
 *
 * Output:
 *  - cushions: one entry per rail rubber, with its plan polygon (for rendering)
 *  - segments: collision line segments (cushion noses + pocket jaws) with a
 *    unit normal pointing to the playable side
 *  - pockets: hole centre and radius (ball drops when its centre passes the edge)
 *  - contact geometry derived from the cushion nose height
 */
export function buildTableGeometry(table = TABLE, ball = BALL) {
  const hx = table.length / 2;
  const hy = table.width / 2;
  const R = ball.radius;
  const depth = table.cushionDepth;

  // Angle of the cushion contact point above the ball's equator.
  const contactAngle = Math.asin((table.cushionNoseHeight - R) / R);
  // Horizontal distance from ball centre to cushion nose at contact.
  const contactDist = R * Math.cos(contactAngle);

  const pockets = [];
  const segments = [];
  const cushions = [];

  // ---- Pockets -----------------------------------------------------------
  const cornerSigns = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ];
  const dCorner = table.cornerMouth / Math.SQRT2; // offset of mouth points from the corner
  const gammaC = (180 - table.cornerJawAngle) * DEG; // jaw deviation from rail line
  const cornerOffset = table.cornerHoleRadius - (table.cornerMouth / 2 - table.cornerShelf);

  for (const [sx, sy] of cornerSigns) {
    pockets.push({
      id: pockets.length,
      kind: 'corner',
      x: sx * (hx + cornerOffset / Math.SQRT2),
      y: sy * (hy + cornerOffset / Math.SQRT2),
      radius: table.cornerHoleRadius,
      // mouth points and jaw directions for the long rail and the short rail
      longPoint: [sx * (hx - dCorner), sy * hy],
      longJaw: [sx * Math.cos(gammaC), sy * Math.sin(gammaC)],
      shortPoint: [sx * hx, sy * (hy - dCorner)],
      shortJaw: [sx * Math.sin(gammaC), sy * Math.cos(gammaC)],
      sx,
      sy,
    });
  }
  const gammaS = (180 - table.sideJawAngle) * DEG;
  for (const sy of [1, -1]) {
    const m = table.sideMouth / 2;
    pockets.push({
      id: pockets.length,
      kind: 'side',
      x: 0,
      y: sy * (hy + table.sideShelf + table.sideHoleRadius),
      radius: table.sideHoleRadius,
      leftPoint: [-m, sy * hy],
      leftJaw: [Math.cos(gammaS), sy * Math.sin(gammaS)],
      rightPoint: [m, sy * hy],
      rightJaw: [-Math.cos(gammaS), sy * Math.sin(gammaS)],
      sx: 0,
      sy,
    });
  }

  const byCorner = (sx, sy) => pockets.find((p) => p.kind === 'corner' && p.sx === sx && p.sy === sy);
  const bySide = (sy) => pockets.find((p) => p.kind === 'side' && p.sy === sy);

  /** Jaw end point: travel along the jaw until reaching the back of the cushion. */
  function jawEnd(point, dir, outward) {
    const outComp = dir[0] * outward[0] + dir[1] * outward[1];
    const len = depth / outComp;
    return [point[0] + dir[0] * len, point[1] + dir[1] * len];
  }

  function addCushion(name, p1, jaw1, p2, jaw2, outward, pocket1, pocket2) {
    const e1 = jawEnd(p1, jaw1, outward);
    const e2 = jawEnd(p2, jaw2, outward);
    cushions.push({ name, polygon: [e1, p1, p2, e2], outward });
    const inward = [-outward[0], -outward[1]];
    addSegment(p1, p2, inward, 'nose');
    addSegment(p1, e1, jawNormal(p1, e1, pocket1), 'jaw');
    addSegment(p2, e2, jawNormal(p2, e2, pocket2), 'jaw');
  }

  function jawNormal(a, b, pocket) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    let nx = -dy / len;
    let ny = dx / len;
    // point toward the side that contains the pocket axis (the playable side)
    const cx = pocket.x - a[0];
    const cy = pocket.y - a[1];
    if (nx * cx + ny * cy < 0) {
      nx = -nx;
      ny = -ny;
    }
    return [nx, ny];
  }

  function addSegment(a, b, n, kind) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    segments.push({
      ax: a[0],
      ay: a[1],
      bx: b[0],
      by: b[1],
      tx: dx / len,
      ty: dy / len,
      len,
      nx: n[0],
      ny: n[1],
      kind,
    });
  }

  // Long rails (two per side, split by the side pocket)
  for (const sy of [1, -1]) {
    const side = bySide(sy);
    for (const sx of [-1, 1]) {
      const corner = byCorner(sx, sy);
      const sidePoint = sx < 0 ? side.leftPoint : side.rightPoint;
      const sideJaw = sx < 0 ? side.leftJaw : side.rightJaw;
      addCushion(`long${sy > 0 ? 'N' : 'S'}${sx > 0 ? 'E' : 'W'}`, corner.longPoint, corner.longJaw, sidePoint, sideJaw, [0, sy], corner, side);
    }
  }
  // Short rails
  for (const sx of [1, -1]) {
    const a = byCorner(sx, 1);
    const b = byCorner(sx, -1);
    addCushion(`short${sx > 0 ? 'E' : 'W'}`, a.shortPoint, a.shortJaw, b.shortPoint, b.shortJaw, [sx, 0], a, b);
  }

  return {
    halfLength: hx,
    halfWidth: hy,
    ballRadius: R,
    contactAngle,
    contactDist,
    cushionDepth: depth,
    pockets,
    segments,
    cushions,
    footSpot: [hx / 2, 0],
    headString: -hx / 2,
    table,
  };
}
