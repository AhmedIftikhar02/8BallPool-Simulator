import { STATE } from '../physics/constants.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { computeStrike, powerToCueSpeed, launchSpeed } from '../physics/cue.js';
import { rackPositions, cueBallStart } from './rack.js';

const DEG = Math.PI / 180;
const CUE_GAP = 0.012; // resting tip distance behind the ball (m)
const MAX_PULL = 0.24; // cue draw-back at full power (m)
const MAX_STEPS_PER_FRAME = 120;

/**
 * Game flow for the table: aiming, the cue stroke, running the physics and
 * returning control when everything stops. Rules for 2-player 8-ball plug in
 * on top of this (next milestone).
 */
export class GameController {
  constructor({ view, balls, cue, aimLine, rig, hud, sound, settings }) {
    this.view = view;
    this.ballsView = balls;
    this.cue = cue;
    this.aimLine = aimLine;
    this.rig = rig;
    this.hud = hud;
    this.sound = sound;
    this.settings = settings;

    this.geom = buildTableGeometry();
    this.world = new PhysicsWorld(this.geom, settings.physics);
    this.R = this.geom.ballRadius;

    this.phase = 'menu'; // menu | aim | stroke | rolling
    this.mode = 'practice';
    this.heading = 0;
    this.userElevation = settings.defaultElevation;
    this.elevation = this.userElevation * DEG;
    this.tool = null; // null | 'place' | 'edit'
    this.preShot = null;
    this.stroke = null;
    this.acc = 0;
    this.pulling = false;
    this.overview = false;
    this.lastShot = null;
  }

  // ---------------------------------------------------------------- setup
  startPractice() {
    this.mode = 'practice';
    this.rerack();
    this.phase = 'aim';
  }

  rerack() {
    const w = this.world;
    w.balls.length = 0;
    w.events.length = 0;
    for (const p of rackPositions(this.geom)) w.addBall(p.id, p.x, p.y);
    const c = cueBallStart(this.geom);
    w.addBall(0, c.x, c.y);
    for (let id = 0; id <= 15; id++) this.ballsView.randomizeOrientation(id);
    this.heading = 0;
    this.preShot = null;
    this.stroke = null;
    this.phase = 'aim';
    this.setTool(null);
    this.hud.setPower(0);
    this.hud.setHint('');
  }

  get cueBall() {
    return this.world.ball(0);
  }

  // ---------------------------------------------------------------- aiming
  canAim() {
    return this.phase === 'aim';
  }

  aimDrag(dx, fine, pointerType) {
    if (!this.canAim()) return;
    const base = (pointerType === 'mouse' ? 0.11 : 0.16) * this.settings.aimSensitivity;
    this.heading -= dx * base * (fine ? 0.12 : 1) * DEG;
  }

  fineAim(dx) {
    if (!this.canAim()) return;
    this.heading -= dx * 0.012 * this.settings.fineAimSensitivity * DEG;
  }

  aimAt([x, y]) {
    if (!this.canAim()) return;
    const cb = this.cueBall;
    if (!cb || !cb.onTable) return;
    if (Math.hypot(x - cb.x, y - cb.y) < this.R * 1.2) return;
    this.heading = Math.atan2(y - cb.y, x - cb.x);
  }

  /** Lowest elevation that keeps the cue clear of the rail and of balls behind the cue ball. */
  requiredElevation() {
    const cb = this.cueBall;
    const R = this.R;
    const t = this.geom.table;
    const bx = -Math.cos(this.heading);
    const by = -Math.sin(this.heading);
    const zc = R + this.hud.tipY * R;
    let need = 0;
    // rail: distance from the ball to the inner rail edge along the backward ray
    const ex = this.geom.halfLength + t.cushionDepth;
    const ey = this.geom.halfWidth + t.cushionDepth;
    const tx = bx > 1e-6 ? (ex - cb.x) / bx : bx < -1e-6 ? (-ex - cb.x) / bx : Infinity;
    const ty = by > 1e-6 ? (ey - cb.y) / by : by < -1e-6 ? (-ey - cb.y) / by : Infinity;
    const dRail = Math.max(0.02, Math.min(tx, ty) - R);
    need = Math.max(need, Math.atan2(t.railHeight + 0.016 - zc, dRail));
    // other balls lying under the cue
    for (const b of this.world.balls) {
      if (b.id === 0 || !b.onTable) continue;
      const px = b.x - cb.x;
      const py = b.y - cb.y;
      const along = px * bx + py * by;
      if (along <= 0) continue;
      const lat = Math.abs(px * by - py * bx);
      if (lat > R + 0.013) continue;
      const d = Math.max(0.01, along - R - R);
      need = Math.max(need, Math.atan2(2 * R + 0.014 - zc, d));
    }
    return need;
  }

  updateElevation() {
    const need = this.requiredElevation();
    this.elevation = Math.min(30 * DEG, Math.max(this.userElevation * DEG, need));
    this.hud.showElevation(this.elevation / DEG);
  }

  // --------------------------------------------------------------- shooting
  canShoot() {
    return this.phase === 'aim' && !!this.cueBall && this.cueBall.onTable;
  }

  powerStart() {
    if (!this.canShoot()) return;
    this.pulling = true;
  }

  powerRelease(cancel) {
    this.pulling = false;
    if (cancel || !this.canShoot()) return;
    this.shoot();
  }

  shoot(power = this.hud.power) {
    if (!this.canShoot() || power < 0.01) return;
    this.updateElevation();
    const cueSpeed = powerToCueSpeed(power, this.world.params);
    this.preShot = { snap: this.world.snapshot(), heading: this.heading };
    this.shotFocus = { x: this.cueBall.x, y: this.cueBall.y };
    const pull = CUE_GAP + power * MAX_PULL;
    // forward stroke: accelerate from rest to cueSpeed over the pull distance
    const duration = Math.min(0.6, Math.max(0.06, (2 * pull) / Math.max(cueSpeed, 0.3)));
    this.stroke = { t: 0, duration, pull, cueSpeed, follow: 0, power };
    this.phase = 'stroke';
    this.setTool(null);
  }

  strike() {
    const shot = {
      heading: this.heading,
      elevation: this.elevation,
      tipX: this.hud.tipX,
      tipY: this.hud.tipY,
      cueSpeed: this.stroke.cueSpeed,
    };
    const s = computeStrike(shot, this.world.params);
    this.world.applyStrike(0, s);
    this.lastShot = { ...shot, launch: Math.hypot(s.vx, s.vy) };
    this.sound.hit('cue', this.stroke.cueSpeed);
    if (this.settings.afterShotCamera === 'overview') this.rig.setMode('overview');
  }

  undo() {
    if (!this.preShot || this.phase === 'stroke') return;
    this.world.restore(this.preShot.snap);
    this.heading = this.preShot.heading;
    this.phase = 'aim';
    this.stroke = null;
    this.rig.setMode(this.overview ? 'overview' : 'aim');
    this.hud.toast('Shot reset');
  }

  // ------------------------------------------------------- ball placement
  setTool(tool) {
    this.tool = tool;
    this.hud.setPressed('btn-place', tool === 'place');
    this.hud.setPressed('btn-edit', tool === 'edit');
    this.hud.setHint(tool === 'place' ? 'Drag the cue ball to place it' : tool === 'edit' ? 'Drag any ball to set up a shot' : '');
  }

  toggleTool(tool) {
    if (this.phase !== 'aim') return;
    this.setTool(this.tool === tool ? null : tool);
  }

  pickBall([x, y]) {
    if (this.phase !== 'aim' || !this.tool) return null;
    let best = null;
    let bd = this.R * 2.2;
    for (const b of this.world.balls) {
      if (!b.onTable) continue;
      if (this.tool === 'place' && b.id !== 0) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bd) {
        bd = d;
        best = b.id;
      }
    }
    return best;
  }

  dragBall(id, [x, y]) {
    const b = this.world.ball(id);
    if (!b) return;
    // Move toward the pointer in small steps so the ball slides around obstacles.
    const steps = 12;
    const sx = b.x;
    const sy = b.y;
    for (let i = steps; i >= 1; i--) {
      const tx = sx + ((x - sx) * i) / steps;
      const ty = sy + ((y - sy) * i) / steps;
      if (this.world.isFreeSpot(tx, ty, id)) {
        b.place(tx, ty, this.R);
        return;
      }
    }
  }

  // ------------------------------------------------------------- per frame
  update(dt) {
    const w = this.world;
    if (this.phase === 'stroke') this.updateStroke(dt);
    if (this.phase === 'rolling' || (this.stroke && this.stroke.struck)) {
      this.acc += dt;
      const h = w.params.timeStep;
      let n = 0;
      while (this.acc >= h && n < MAX_STEPS_PER_FRAME) {
        w.step(h);
        this.acc -= h;
        n++;
      }
      if (n === MAX_STEPS_PER_FRAME) this.acc = 0; // drop time rather than spiral
      this.drainEvents(dt);
      if (this.phase === 'rolling' && !w.isMoving()) this.onSettled();
    }

    const cb = this.cueBall;
    if (this.phase === 'aim' && cb && cb.onTable) {
      this.updateElevation();
      const c = Math.cos(this.heading);
      const s = Math.sin(this.heading);
      const hit = w.castCueBall(cb.x, cb.y, c, s, 0);
      this.aimLine.visible = true;
      this.aimLine.setWidthForDistance(this.rig.distance);
      this.aimLine.update(cb.x, cb.y, this.heading, this.R, hit ? hit.t : 3);
      const pull = this.pulling ? this.hud.power * MAX_PULL : 0;
      this.poseCue(CUE_GAP + pull);
      this.cue.visible = true;
      const cueSpeed = powerToCueSpeed(this.hud.power, w.params);
      this.hud.setSpeedText(this.settings.showShotSpeed && this.hud.power > 0 ? `${(launchSpeed(cueSpeed, w.params) * 3.6).toFixed(1)} km/h` : '');
    } else {
      this.aimLine.visible = false;
      if (this.phase !== 'stroke') this.cue.visible = false;
    }

    this.ballsView.update(w);
    // While balls run, the player stays where they stood for the shot.
    const standing = this.phase === 'aim' ? null : this.shotFocus;
    const focus = standing || (cb && cb.onTable ? cb : { x: 0, y: 0 });
    this.rig.update(dt, focus, this.heading, this.view.camera.aspect);
  }

  poseCue(gap) {
    const cb = this.cueBall;
    const R = this.R;
    // contact point on the ball for the current tip offset and elevation
    const ce = Math.cos(this.elevation);
    const se = Math.sin(this.elevation);
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    const d = [ce * ch, ce * sh, -se];
    let rx = d[1];
    let ry = -d[0];
    const rl = Math.hypot(rx, ry);
    rx /= rl;
    ry /= rl;
    const up = [ry * d[2], -rx * d[2], rx * d[1] - ry * d[0]];
    let a = this.hud.tipX;
    let b = this.hud.tipY;
    a *= R;
    b *= R;
    const back = Math.sqrt(Math.max(0, R * R - a * a - b * b));
    const P = [cb.x + a * rx + b * up[0] - back * d[0], cb.y + a * ry + b * up[1] - back * d[1], cb.z + b * up[2] - back * d[2]];
    this.cue.pose(P, this.heading, this.elevation, gap);
  }

  updateStroke(dt) {
    const st = this.stroke;
    if (!st.struck) {
      st.t += dt;
      const u = Math.min(1, st.t / st.duration);
      // constant acceleration: distance covered ∝ u²
      const gap = st.pull * (1 - u * u);
      this.poseCue(gap);
      this.cue.visible = true;
      if (u >= 1) {
        st.struck = true;
        this.strike();
        this.phase = 'rolling';
        st.after = 0;
      }
    }
  }

  drainEvents(dt) {
    const ev = this.world.events;
    if (this.stroke && this.stroke.struck && this.stroke.after !== undefined && this.stroke.after < 0.5) {
      // short follow-through, then the cue is withdrawn
      this.stroke.after += dt;
      const f = Math.min(1, this.stroke.after / 0.12);
      this.poseCueFollow(-0.05 * f);
    }
    for (const e of ev) {
      if (e.type === 'ball') this.sound.hit('ball', e.speed);
      else if (e.type === 'cushion') this.sound.hit('cushion', e.speed);
      else if (e.type === 'pocket') this.sound.hit('pocket', 1);
    }
    ev.length = 0;
  }

  poseCueFollow(gap) {
    // the cue ball has left; keep the cue on its original line
    if (!this.preShot) return;
    const snap = this.preShot.snap.find((s) => s.id === 0);
    if (!snap) return;
    const cb = this.cueBall;
    const save = [cb.x, cb.y, cb.z];
    cb.x = snap.x;
    cb.y = snap.y;
    cb.z = snap.z;
    this.poseCue(gap);
    [cb.x, cb.y, cb.z] = save;
    this.cue.visible = this.stroke.after < 0.45;
  }

  onSettled() {
    this.phase = 'aim';
    this.stroke = null;
    this.rig.setMode(this.overview ? 'overview' : 'aim');
    const cb = this.cueBall;
    if (cb.state === STATE.POCKETED) {
      // Practice: scratch → cue ball in hand behind the head string
      const c = cueBallStart(this.geom);
      let x = c.x;
      let y = c.y;
      for (let k = 0; k < 40 && !this.world.isFreeSpot(x, y, 0); k++) y += (k % 2 ? 1 : -1) * k * 0.03;
      cb.place(x, y, this.R);
      this.hud.toast('Scratch — cue ball in hand');
      this.setTool('place');
    }
    const left = this.world.balls.filter((b) => b.id !== 0 && b.onTable).length;
    if (left === 0) this.hud.toast('Table cleared');
  }

  toggleOverview() {
    this.overview = !this.overview;
    this.rig.setMode(this.overview ? 'overview' : 'aim');
    this.hud.setPressed('btn-camera', this.overview);
  }

  applyPhysicsSettings() {
    this.world.setParams(this.settings.physics);
  }
}
