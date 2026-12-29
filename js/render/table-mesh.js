import * as THREE from 'three';
import { clothTexture, clothNormalMap, edgeShadowTexture } from './textures.js';
import { woodMaps, leatherMaps, brushedMetalMaps } from './pbr.js';
import { IS_MOBILE, MAX_TEX } from './device.js';
import { REFLECT_LAYER } from './reflector.js';

// The rail opening is cut this much wider than the pocket hole (the bevel
// grows the rail shape by its bevelSize); liners and lips follow the opening.
const RAIL_OPENING = 0.0095;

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
  const clothTex = clothTexture('#0b4529');
  clothTex.repeat.set(5, 5);
  const weave = clothNormalMap();
  weave.repeat.set(28, 28); // ≈3.5 cm tiles: fine twill visible up close only
  // Wool cloth: rough base plus a sheen lobe, which gives felt its soft
  // grazing-angle glow instead of a plastic highlight.
  const clothProps = {
    map: clothTex,
    normalMap: weave,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.9,
    metalness: 0,
    sheen: 0.35,
    sheenRoughness: 0.8,
    sheenColor: new THREE.Color(0x2c7a52),
    envMapIntensity: 0.06,
  };
  // Sheen + clear lighting model on High; phones get the standard model,
  // which costs far less per pixel on the largest surface on screen.
  const sheen = quality === 'high' && !IS_MOBILE;
  const ClothMaterial = sheen ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  if (!sheen) {
    delete clothProps.sheen;
    delete clothProps.sheenRoughness;
    delete clothProps.sheenColor;
  }
  if (quality === 'low') delete clothProps.normalMap;
  const cloth = new ClothMaterial({ color: 0xffffff, ...clothProps });
  const cushionTex = clothTex.clone();
  cushionTex.needsUpdate = true;
  const cushionMat = new ClothMaterial({ ...clothProps, map: cushionTex, color: 0xd2dcd6 });
  const edgeShadow = new THREE.MeshBasicMaterial({ map: edgeShadowTexture(), transparent: true, depthWrite: false });
  // Lacquered walnut rails: grain, open pores and a clear coat on top.
  const texSize = Math.min(MAX_TEX, quality === 'high' ? 2048 : quality === 'low' ? 512 : 1024);
  // Clear coat doubles the specular work per pixel; on phones keep it for High only.
  const coat = !IS_MOBILE || quality === 'high';
  const Lacquer = coat ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const lacquer = (props, cc, ccr) => (coat ? { ...props, clearcoat: cc, clearcoatRoughness: ccr } : { ...props, roughness: Math.min(props.roughness, 0.55) });
  const railWood = woodMaps({ size: texSize, seed: 3 });
  for (const tx of Object.values(railWood)) tx.repeat.set(0.75, 3);
  // Under a clear coat the grain is felt, not seen: keep the normal map faint.
  const railMat = new Lacquer(lacquer({ ...railWood, normalScale: new THREE.Vector2(0.22, 0.22), roughness: 1.5, envMapIntensity: 0.7 }, 0.9, 0.06));
  const apronWood = woodMaps({ size: texSize / 2, seed: 9, dark: [34, 17, 9], light: [78, 42, 22] });
  for (const tx of Object.values(apronWood)) tx.repeat.set(0.75, 3);
  const apronMat = new Lacquer(lacquer({ ...apronWood, normalScale: new THREE.Vector2(0.2, 0.2), roughness: 1.5, envMapIntensity: 0.5 }, 0.7, 0.12));
  const leatherMaps_ = leatherMaps({ size: quality === 'low' ? 256 : 512 });
  // Smooth, slightly worn black-brown pocket leather (fine pebble only).
  // The pebble albedo read as carpet up close: keep only its fine relief.
  delete leatherMaps_.map;
  const leather = new THREE.MeshStandardMaterial({ ...leatherMaps_, normalScale: new THREE.Vector2(0.25, 0.25), color: 0x2a1c14, roughness: 0.8, side: THREE.DoubleSide, envMapIntensity: 0.4 });
  const brushed = brushedMetalMaps();
  // Aged satin brass: darker base and a soft (not mirror) sheen, so the lamp
  // reads as a warm glint instead of blowing the casting out to white.
  delete brushed.roughnessMap;
  const brass = new THREE.MeshStandardMaterial({ color: 0x4f3b22, metalness: 1, roughness: 0.5, ...brushed, normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 0.8 });
  const pocketDark = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 1, side: THREE.DoubleSide });
  const pearl = new THREE.MeshStandardMaterial({ color: 0xf3ead6, roughness: 0.3, metalness: 0.1, emissive: 0x2a261d, envMapIntensity: 0.6 });

  // Static table parts casting into the shadow map would be re-rendered in
  // every shadow pass while anything moves (~60k triangles). Under lamps
  // straight above, their shadows fall under the table anyway; the cushion
  // occlusion strips fake the rest. On phones only balls and cue cast.
  const shadows = quality !== 'low' && !IS_MOBILE;
  const outlineSamples = IS_MOBILE ? 720 : 1440;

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
  bed.name = 'cloth-bed';
  bed.userData.bakeExtent = [hx + depth + 0.03, hy + depth + 0.03];
  group.add(bed);

  // ---- Cushions (rubber covered in cloth) -------------------------------------
  for (const c of geom.cushions) {
    const mesh = new THREE.Mesh(cushionGeometry(c.polygon, t.cushionNoseHeight), cushionMat);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // Soft occlusion on the cloth along the foot of every cushion and jaw.
  for (const s of geom.segments) {
    // Jaw faces point into the pocket throat: a wide strip there would lay a
    // dark wedge across the pocket opening, so they get a narrow one.
    const strip = edgeStrip(s, s.kind === 'jaw' ? 0.012 : 0.045);
    const m = new THREE.Mesh(strip, edgeShadow);
    m.renderOrder = 1;
    group.add(m);
  }

  // ---- Wooden rails: outer rounded rectangle minus (cushion area ∪ pockets) ----
  const innerOutline = unionOutline(hx + depth, hy + depth, geom.pockets, outlineSamples);
  const outerHX = hx + depth + railW;
  const outerHY = hy + depth + railW;
  const railShape = roundedRectShape(outerHX, outerHY, 0.05);
  // The bevel grows the shape by bevelSize, which also shrinks the pocket
  // openings; cut the rail's openings that much larger so the leather shows.
  const railOutline = unionOutline(hx + depth, hy + depth, geom.pockets.map((p) => ({ ...p, radius: p.radius + RAIL_OPENING })), outlineSamples);
  railShape.holes.push(new THREE.Path(railOutline));
  // Generous rounded edges (bevel) like a hand-finished rail.
  const rail = extrude(railShape, railTop + 0.035 - 0.024, railMat, { bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.009, bevelSegments: 6, curveSegments: 12 });
  rail.position.y = -0.035;
  rail.castShadow = shadows;
  rail.receiveShadow = true;
  rail.layers.enable(REFLECT_LAYER);
  group.add(rail);

  // Apron and body below the rails
  const apronShape = roundedRectShape(outerHX - 0.012, outerHY - 0.012, 0.045);
  apronShape.holes.push(new THREE.Path(innerOutline));
  const apron = extrude(apronShape, 0.16, apronMat, { curveSegments: 12 });
  apron.position.y = -0.2;
  apron.castShadow = shadows;
  apron.layers.enable(REFLECT_LAYER);
  group.add(apron);
  const bottom = new THREE.Mesh(new THREE.BoxGeometry((outerHX - 0.02) * 2, 0.02, (outerHY - 0.02) * 2), apronMat);
  bottom.position.y = -0.2;
  bottom.layers.enable(REFLECT_LAYER);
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
      leg.layers.enable(REFLECT_LAYER);
      group.add(leg);
    }
  }
  // Cross beams
  const beam = new THREE.Mesh(new THREE.BoxGeometry(hx * 2 - 0.3, 0.12, 0.1), apronMat);
  beam.position.set(0, floorY + 0.25, 0);
  beam.layers.enable(REFLECT_LAYER);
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
    // Leather liner just inside the rail opening. The rail's bevel pulls its
    // cut wall in by bevelSize all the way down (to radius + 0.5 mm, and the
    // straight edges to depth − 9 mm), so the liner sits at the hole radius
    // and spans every part of the circle outside that shrunken rectangle;
    // the old one stopped 7 mm short and left striped wood slivers showing
    // beside the jaws. It runs from inside the slate hole to the rail top.
    const linerR = p.radius - 0.0003;
    const shrink = RAIL_OPENING + 0.0005;
    const liner = arcWall(p, hx + depth - shrink, hy + depth - shrink, -0.03, railTop + 0.004, linerR);
    if (liner) group.add(new THREE.Mesh(liner, leather));
    // Rolled leather lip where the pocket meets the rail
    const lipR = linerR + 0.003;
    for (const run of arcRuns(p, hx + depth - 0.002, hy + depth - 0.002, lipR)) {
      const pts = run.map((a) => new THREE.Vector3(p.x + Math.cos(a) * lipR, railTop + 0.003, -(p.y + Math.sin(a) * lipR)));
      if (pts.length < 2) continue;
      const lip = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, 0.0065, 10, false), leather);
      lip.castShadow = shadows;
      group.add(lip);
    }
    // Brushed brass casting on the rail around the pocket
    const plate = pocketPlate(p, hx + depth + 0.004, hy + depth + 0.004, lipR + 0.006, lipR + 0.034, railTop + 0.0002, railTop + 0.0026);
    if (plate) {
      const m = new THREE.Mesh(plate, brass);
      m.receiveShadow = true;
      group.add(m);
    }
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

/**
 * Sculpted cushion: the K-66 style profile (undercut face, rounded nose at
 * the contact height, top sloping up to the rail) swept between the cushion
 * nose and its back edge. polygon = [jawEnd1, nose1, nose2, jawEnd2].
 * Profile points are (u, h): u = 0 at the nose → 1 at the back, h = height.
 */
function cushionGeometry(polygon, noseH) {
  const [e1, p1, p2, e2] = polygon;
  const profile = [
    [0.24, 0],
    [0.04, noseH - 0.006],
    [0, noseH - 0.002],
    [0.015, noseH + 0.0012],
    [0.08, noseH + 0.0032],
    [1, 0.044],
    [1, 0],
  ];
  const at = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const L = profile.map(([u, h]) => [...at(p1, e1, u), h]);
  const R = profile.map(([u, h]) => [...at(p2, e2, u), h]);
  const pos = [];
  const uv = [];
  const push = (p) => {
    pos.push(p[0], p[2], -p[1]);
    uv.push(p[0], p[1] + p[2]);
  };
  const tri = (a, b, c) => {
    push(a);
    push(b);
    push(c);
  };
  const n = profile.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(L[i], R[i], R[j]);
    tri(L[i], R[j], L[j]);
  }
  // end caps (convex profile → fan from the centroid)
  for (const side of [L, R]) {
    const cx = side.reduce((s, p) => s + p[0], 0) / n;
    const cy = side.reduce((s, p) => s + p[1], 0) / n;
    const ch = side.reduce((s, p) => s + p[2], 0) / n;
    const c = [cx, cy, ch];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (side === L) tri(c, side[j], side[i]);
      else tri(c, side[i], side[j]);
    }
  }
  // Make every triangle face outward. Cushions on opposite rails run in
  // opposite directions, which mirrors the winding; the old fix flipped all
  // faces by checking one, and on some cushions the jaw-end caps still faced
  // inward: culled, they showed the dark rail cut behind them as black
  // boxes at the pocket jaws. The solid is convex, so a face is outward when
  // its normal points away from the solid's centre.
  let mx = 0;
  let my = 0;
  let mz = 0;
  const nv = pos.length / 3;
  for (let k = 0; k < pos.length; k += 3) {
    mx += pos[k];
    my += pos[k + 1];
    mz += pos[k + 2];
  }
  mx /= nv;
  my /= nv;
  mz /= nv;
  for (let k = 0; k < pos.length; k += 9) {
    const ax = pos[k + 3] - pos[k];
    const ay = pos[k + 4] - pos[k + 1];
    const az = pos[k + 5] - pos[k + 2];
    const bx = pos[k + 6] - pos[k];
    const by = pos[k + 7] - pos[k + 1];
    const bz = pos[k + 8] - pos[k + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const cx = (pos[k] + pos[k + 3] + pos[k + 6]) / 3 - mx;
    const cy = (pos[k + 1] + pos[k + 4] + pos[k + 7]) / 3 - my;
    const cz = (pos[k + 2] + pos[k + 5] + pos[k + 8]) / 3 - mz;
    if (nx * cx + ny * cy + nz * cz < 0) {
      for (let c = 0; c < 3; c++) {
        const tmp = pos[k + 3 + c];
        pos[k + 3 + c] = pos[k + 6 + c];
        pos[k + 6 + c] = tmp;
      }
      const u = (k / 3) * 2;
      for (let c = 0; c < 2; c++) {
        const tmp = uv[u + 2 + c];
        uv[u + 2 + c] = uv[u + 4 + c];
        uv[u + 4 + c] = tmp;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Shadow strip on the cloth along a cushion segment, fading toward the table. */
function edgeStrip(s, width) {
  const back = 0.012; // starts under the undercut of the cushion
  const ax = s.ax - s.nx * back;
  const ay = s.ay - s.ny * back;
  const bx = s.bx - s.nx * back;
  const by = s.by - s.ny * back;
  const w = width + back;
  const pts = [
    [ax, ay, 0],
    [bx, by, 0],
    [bx + s.nx * w, by + s.ny * w, 1],
    [ax + s.nx * w, ay + s.ny * w, 1],
  ];
  const pos = [];
  const uv = [];
  for (const k of [0, 1, 2, 0, 2, 3]) {
    const [x, y, v] = pts[k];
    pos.push(x, 0.0004, -y);
    uv.push(0.5, 1 - v);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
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
  const uv = [];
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
    const u0 = (i / n) * 6;
    const u1 = ((i + 1) / n) * 6;
    uv.push(u0, y0 * 8, u1, y0 * 8, u1, y1 * 8, u0, y0 * 8, u1, y1 * 8, u0, y1 * 8);
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Contiguous angle runs (radians) where a pocket circle lies outside the cushion rectangle. */
function arcRuns(p, hw, hh, radius, n = 120) {
  const out = (a) => {
    const x = p.x + Math.cos(a) * radius;
    const y = p.y + Math.sin(a) * radius;
    return Math.abs(x) > hw || Math.abs(y) > hh;
  };
  const flags = [];
  for (let i = 0; i < n; i++) flags.push(out((i / n) * Math.PI * 2));
  // start scanning just after an "inside" sample so runs do not wrap
  const start = flags.indexOf(false);
  if (start < 0) return [Array.from({ length: n + 1 }, (_, i) => (i / n) * Math.PI * 2)];
  const runs = [];
  let cur = null;
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    const a = ((start + k) / n) * Math.PI * 2;
    if (flags[i]) {
      if (!cur) cur = [];
      cur.push(a);
    } else if (cur) {
      runs.push(cur);
      cur = null;
    }
  }
  if (cur) runs.push(cur);
  return runs;
}

/** Flat metal plate (annulus sector) on the rail top around a pocket. */
function pocketPlate(p, hw, hh, r0, r1, y0, y1) {
  const pos = [];
  const uv = [];
  const quad = (a, b, c, d, ua, ub) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    uv.push(ua[0], ua[1], ub[0], ua[1], ub[0], ub[1], ua[0], ua[1], ub[0], ub[1], ua[0], ub[1]);
  };
  const P = (a, r, y) => [p.x + Math.cos(a) * r, y, -(p.y + Math.sin(a) * r)];
  for (const run of arcRuns(p, hw, hh, r0)) {
    for (let i = 0; i < run.length - 1; i++) {
      const a = run[i];
      const b = run[i + 1];
      const u0 = i / run.length;
      const u1 = (i + 1) / run.length;
      quad(P(a, r0, y1), P(a, r1, y1), P(b, r1, y1), P(b, r0, y1), [u0, 0], [u1, 1]); // top
      quad(P(a, r1, y1), P(a, r1, y0), P(b, r1, y0), P(b, r1, y1), [u0, 0], [u1, 0.05]); // outer edge
      quad(P(a, r0, y0), P(a, r0, y1), P(b, r0, y1), P(b, r0, y0), [u0, 0], [u1, 0.05]); // inner edge
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
