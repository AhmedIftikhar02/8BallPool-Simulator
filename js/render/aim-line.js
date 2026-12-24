import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

/**
 * Aiming aid, in three modes (Settings → Controls → Aim guide):
 *
 *  - 'none'     nothing at all: aim by eye along the cue, like a real table.
 *  - 'standard' one line from the cue ball to where its leading edge first
 *               touches a ball or a cushion. Nothing after contact.
 *  - 'guide'    the standard line ending in a ghost-ball circle at contact,
 *               plus where the object ball will go (along the line of
 *               centres) and where the cue ball will glance off (the tangent
 *               line), or the rebound off a cushion. Straight-line geometry
 *               only: spin, throw and speed are left to the player.
 *
 * All lines are thin screen-space lines (constant pixel width, anti-aliased)
 * lying 2.5 mm above the cloth. Every piece is a unit line or unit circle
 * placed by position / rotation / scale, so nothing is reallocated per frame.
 */
const Y = 0.0025;

function unitLineGeo() {
  const g = new LineGeometry();
  g.setPositions([0, 0, 0, 1, 0, 0]);
  return g;
}

function unitCircleGeo(n = 48) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(Math.cos(a), 0, Math.sin(a));
  }
  const g = new LineGeometry();
  g.setPositions(pts);
  return g;
}

export class AimLine {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'aim-line';
    const common = { transparent: true, depthTest: true, depthWrite: false, worldUnits: false };
    const mat = (color, linewidth, opacity) => new LineMaterial({ color, linewidth, opacity, ...common });
    this.mats = [];
    const make = (geo, material, order) => {
      this.mats.push(material);
      const l = new Line2(geo, material);
      l.renderOrder = order;
      l.frustumCulled = false;
      this.group.add(l);
      return l;
    };
    const line = unitLineGeo();
    // Main aim line: thin, soft white with a faint shadow so it still reads
    // on bright cloth.
    this.mainEdge = make(line, mat(0x05140c, 2.6, 0.18), 10);
    this.main = make(line, mat(0xffffff, 1.1, 0.62), 11);
    // Guide pieces
    this.ghost = make(unitCircleGeo(), mat(0xffffff, 1.0, 0.5), 11);
    this.objLine = make(line, mat(0xffffff, 1.0, 0.5), 11);
    this.cueLine = make(line, mat(0xcfe8ff, 0.9, 0.32), 11);
    this.bounce = make(line, mat(0xffffff, 0.9, 0.3), 11);
    scene.add(this.group);
    this.mode = 'standard';
    this.setResolution(window.innerWidth, window.innerHeight);
  }

  /** LineMaterial needs the viewport size (CSS pixels) to keep its pixel width. */
  setResolution(w, h) {
    for (const m of this.mats) m.resolution.set(w, h);
  }

  setMode(mode) {
    this.mode = mode === 'none' || mode === 'guide' ? mode : 'standard';
  }

  /** Place a unit line from physics point (x, y) along heading a, length len. */
  seg(line, x, y, a, len) {
    line.visible = len > 0.002;
    line.position.set(x, Y, -y);
    line.rotation.set(0, a, 0);
    line.scale.set(Math.max(0.001, len), 1, 1);
  }

  /**
   * @param {number} x0 cue ball centre (physics x)
   * @param {number} y0 cue ball centre (physics y)
   * @param {number} heading aim heading (radians)
   * @param {number} R ball radius
   * @param {object|null} hit result of world.castCueBall ({t, kind, ...})
   * @param {object|null} target the object ball hit ({x, y}) when kind is 'ball'
   */
  update(x0, y0, heading, R, hit, target = null) {
    const guide = this.mode === 'guide';
    const travel = hit ? hit.t : 3;
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    // where the cue ball's centre is at contact
    const cx = x0 + c * travel;
    const cy = y0 + s * travel;
    // standard: to the leading edge; guide: to the ghost ball's edge
    const start = R;
    const end = guide && hit ? Math.max(start + 0.001, travel - R) : Math.max(start + 0.001, travel + R);
    this.seg(this.mainEdge, x0 + c * start, y0 + s * start, heading, end - start);
    this.seg(this.main, x0 + c * start, y0 + s * start, heading, end - start);

    this.ghost.visible = false;
    this.objLine.visible = false;
    this.cueLine.visible = false;
    this.bounce.visible = false;
    if (!guide || !hit) return;

    // ghost ball outline at contact
    this.ghost.visible = true;
    this.ghost.position.set(cx, Y, -cy);
    this.ghost.scale.set(R, 1, R);

    if (hit.kind === 'ball' && target) {
      // object ball leaves along the line of centres
      let nx = target.x - cx;
      let ny = target.y - cy;
      const d = Math.hypot(nx, ny) || 1;
      nx /= d;
      ny /= d;
      const full = Math.max(0, c * nx + s * ny); // cos of the cut angle
      this.seg(this.objLine, target.x + nx * R, target.y + ny * R, Math.atan2(ny, nx), 0.06 + 0.42 * full);
      // cue ball glances off along the tangent line (stun-shot direction)
      let tx = c - full * nx;
      let ty = s - full * ny;
      const tl = Math.hypot(tx, ty);
      if (tl > 0.02) {
        tx /= tl;
        ty /= tl;
        this.seg(this.cueLine, cx + tx * R, cy + ty * R, Math.atan2(ty, tx), 0.04 + 0.3 * tl);
      }
    } else if (hit.kind === 'cushion' && hit.nx !== undefined) {
      // mirror off the cushion
      const dn = c * hit.nx + s * hit.ny;
      const rx = c - 2 * dn * hit.nx;
      const ry = s - 2 * dn * hit.ny;
      this.seg(this.bounce, cx + rx * R, cy + ry * R, Math.atan2(ry, rx), 0.28);
    }
  }

  setWidthForDistance() {
    /* screen-space lines: width is constant in pixels */
  }

  set visible(v) {
    this.group.visible = v && this.mode !== 'none';
  }
}
