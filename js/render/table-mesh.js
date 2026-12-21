import * as THREE from 'three';
import { clothTexture, woodTexture } from './textures.js';

/**
 * 3D model of the table, built from the same geometry the physics uses so
 * cushions, jaws and pocket openings line up exactly with the collision model.
 *
 * Shapes are drawn in the physics plane (x, y) and rotated so that
 * physics (x, y, z) → three.js (x, z, −y).
 */
export function buildTableMesh(geom, quality) {
  const group = new THREE.Group();
  group.name = 'table';
  const t = geom.table;
  const hx = geom.halfLength;
  const hy = geom.halfWidth;
  const depth = t.cushionDepth;
  const railW = t.railWidth;
  const railTop = t.railHeight;

  // ---- Materials -----------------------------------------------------------
  const clothTex = clothTexture('#0f5233');
  clothTex.repeat.set(5, 5);
  const cloth = new THREE.MeshStandardMaterial({ color: 0xffffff, map: clothTex, roughness: 0.95, metalness: 0, envMapIntensity: 0.05 });
  const cushionTex = clothTex.clone();
  cushionTex.needsUpdate = true;
  const cushionMat = new THREE.MeshStandardMaterial({ color: 0xd2dcd6, map: cushionTex, roughness: 0.95, envMapIntensity: 0.05 });
  const wood = woodTexture('#3a1f12', 5);
  wood.repeat.set(1.6, 6);
  const railMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: wood, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.45, envMapIntensity: 0.3 });
  const apronWood = woodTexture('#2c170d', 9);
  apronWood.repeat.set(1.6, 6);
  const apronMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: apronWood, roughness: 0.5, clearcoat: 0.3, envMapIntensity: 0.25 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x15100c, roughness: 0.75, side: THREE.DoubleSide, envMapIntensity: 0.1 });
  const pocketDark = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 1, side: THREE.DoubleSide });
  const pearl = new THREE.MeshStandardMaterial({ color: 0xf3ead6, roughness: 0.3, metalness: 0.1, emissive: 0x2a261d, envMapIntensity: 0.6 });

  const shadows = quality !== 'low';

  // ---- Slate bed with pocket cut-outs ----------------------------------------
  const bedShape = rectShape(hx + depth + 0.03, hy + depth + 0.03);
  for (const p of geom.pockets) {
    const hole = new THREE.Path();
    hole.absarc(p.x, p.y, p.radius, 0, Math.PI * 2, true);
    bedShape.holes.push(hole);
  }
  const bed = extrude(bedShape, 0.03, cloth, { curveSegments: 48 });
  bed.position.y = -0.03;
  bed.receiveShadow = true;
  group.add(bed);

  // ---- Cushions (rubber covered in cloth) -------------------------------------
  for (const c of geom.cushions) {
    const s = new THREE.Shape(c.polygon.map(([x, y]) => new THREE.Vector2(x, y)));
    const mesh = extrude(s, 0.036, cushionMat, { bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.0015, bevelSegments: 2 });
    mesh.position.y = 0;
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // ---- Wooden rails: outer rounded rectangle minus (cushion area ∪ pockets) ----
  const innerOutline = unionOutline(hx + depth, hy + depth, geom.pockets, 1440);
  const outerHX = hx + depth + railW;
  const outerHY = hy + depth + railW;
  const railShape = roundedRectShape(outerHX, outerHY, 0.05);
  railShape.holes.push(new THREE.Path(innerOutline));
  const rail = extrude(railShape, railTop + 0.035 - 0.012, railMat, { bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 3, curveSegments: 12 });
  rail.position.y = -0.035;
  rail.castShadow = shadows;
  rail.receiveShadow = true;
  group.add(rail);

  // Apron and body below the rails
  const apronShape = roundedRectShape(outerHX - 0.012, outerHY - 0.012, 0.045);
  apronShape.holes.push(new THREE.Path(innerOutline));
  const apron = extrude(apronShape, 0.16, apronMat, { curveSegments: 12 });
  apron.position.y = -0.2;
  apron.castShadow = shadows;
  group.add(apron);
  const bottom = new THREE.Mesh(new THREE.BoxGeometry((outerHX - 0.02) * 2, 0.02, (outerHY - 0.02) * 2), apronMat);
  bottom.position.y = -0.2;
  group.add(bottom);

  // Legs
  const floorY = -t.bedHeight;
  const legH = -0.2 - floorY;
  const legGeo = new THREE.BoxGeometry(0.16, legH, 0.16);
  for (const sx of [-1, 0, 1]) {
    for (const sy of [-1, 1]) {
      if (sx === 0) continue;
      const leg = new THREE.Mesh(legGeo, apronMat);
      leg.position.set(sx * (hx - 0.12), floorY + legH / 2, -sy * (hy - 0.05));
      leg.castShadow = shadows;
      leg.receiveShadow = true;
      group.add(leg);
    }
  }
  // Cross beams
  const beam = new THREE.Mesh(new THREE.BoxGeometry(hx * 2 - 0.3, 0.12, 0.1), apronMat);
  beam.position.set(0, floorY + 0.25, 0);
  group.add(beam);

  // ---- Pockets: liners above the bed, dark wells below -----------------------
  for (const p of geom.pockets) {
    const well = new THREE.Mesh(new THREE.CylinderGeometry(p.radius, p.radius * 0.92, 0.16, 40, 1, true), pocketDark);
    well.position.set(p.x, -0.08, -p.y);
    group.add(well);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(p.radius * 0.92, 32), pocketDark);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(p.x, -0.159, -p.y);
    group.add(floor);
    const liner = arcWall(p, hx + depth - 0.002, hy + depth - 0.002, -0.004, railTop + 0.004);
    if (liner) group.add(new THREE.Mesh(liner, leather));
  }

  // ---- Diamonds (sights) ----------------------------------------------------
  const sightOffset = depth + 0.045;
  const diamond = new THREE.Shape([new THREE.Vector2(0.009, 0), new THREE.Vector2(0, 0.005), new THREE.Vector2(-0.009, 0), new THREE.Vector2(0, -0.005)]);
  const dGeo = new THREE.ShapeGeometry(diamond);
  dGeo.rotateX(-Math.PI / 2);
  const L = hx * 2;
  const W = hy * 2;
  const sights = [];
  for (const k of [-3, -2, -1, 1, 2, 3]) for (const sy of [-1, 1]) sights.push([(k * L) / 8, sy * (hy + sightOffset), 0]);
  for (const k of [-1, 0, 1]) for (const sx of [-1, 1]) sights.push([sx * (hx + sightOffset), (k * W) / 4, Math.PI / 2]);
  for (const [x, y, rot] of sights) {
    const d = new THREE.Mesh(dGeo, pearl);
    d.position.set(x, railTop + 0.0006, -y);
    d.rotation.y = rot;
    group.add(d);
  }

  // Head string and foot spot markers (subtle, as on a real table)
  const spotMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 });
  const spot = new THREE.Mesh(new THREE.CircleGeometry(0.006, 20), spotMat);
  spot.rotation.x = -Math.PI / 2;
  spot.position.set(geom.footSpot[0], 0.0004, -geom.footSpot[1]);
  group.add(spot);

  return group;
}

function rectShape(hx, hy) {
  return new THREE.Shape([new THREE.Vector2(-hx, -hy), new THREE.Vector2(hx, -hy), new THREE.Vector2(hx, hy), new THREE.Vector2(-hx, hy)]);
}

function roundedRectShape(hx, hy, r) {
  const s = new THREE.Shape();
  s.moveTo(-hx + r, -hy);
  s.lineTo(hx - r, -hy);
  s.absarc(hx - r, -hy + r, r, -Math.PI / 2, 0, false);
  s.lineTo(hx, hy - r);
  s.absarc(hx - r, hy - r, r, 0, Math.PI / 2, false);
  s.lineTo(-hx + r, hy);
  s.absarc(-hx + r, hy - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-hx, -hy + r);
  s.absarc(-hx + r, -hy + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function extrude(shape, height, material, opts = {}) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 24, ...opts });
  geo.rotateX(-Math.PI / 2);
  if (opts.bevelEnabled) geo.translate(0, opts.bevelThickness || 0, 0);
  return new THREE.Mesh(geo, material);
}

/**
 * Outline of (rectangle ∪ pocket circles), sampled radially from the table
 * centre. The union is star-shaped about the origin for pocket circles that
 * straddle the rectangle edge, which is the case for every pocket here.
 */
function unionOutline(hw, hh, pockets, samples) {
  const pts = [];
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const rr = Math.min(Math.abs(c) > 1e-9 ? hw / Math.abs(c) : Infinity, Math.abs(s) > 1e-9 ? hh / Math.abs(s) : Infinity);
    let r = rr;
    for (const p of pockets) {
      const dc = c * p.x + s * p.y;
      const disc = dc * dc - (p.x * p.x + p.y * p.y) + p.radius * p.radius;
      if (disc < 0) continue;
      const near = dc - Math.sqrt(disc);
      const far = dc + Math.sqrt(disc);
      if (near <= rr + 0.002 && far > r) r = far;
    }
    pts.push(new THREE.Vector2(c * r, s * r));
  }
  return pts;
}

/** Vertical wall following the part of a pocket circle outside the cushion rectangle. */
function arcWall(p, hw, hh, y0, y1, radius = p.radius) {
  const n = 120;
  const pos = [];
  const outside = (x, y) => Math.abs(x) > hw || Math.abs(y) > hh;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([p.x + Math.cos(a) * radius, p.y + Math.sin(a) * radius]);
  }
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    if (!outside(ax, ay) || !outside(bx, by)) continue;
    // two triangles: (a,y0) (b,y0) (b,y1) / (a,y0) (b,y1) (a,y1)
    pos.push(ax, y0, -ay, bx, y0, -by, bx, y1, -by);
    pos.push(ax, y0, -ay, bx, y1, -by, ax, y1, -ay);
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
