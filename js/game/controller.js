import { STATE } from '../physics/constants.js';
import { buildTableGeometry } from '../physics/table-geometry.js';
import { PhysicsWorld } from '../physics/world.js';
import { computeStrike, powerToCueSpeed, launchSpeed } from '../physics/cue.js';
import { rackPositions, rack9Positions, cueBallStart } from './rack.js';
import { EightBallRules, shotRecordFromEvents, DECISION_OPTIONS } from './rules.js';
import { NineBallRules } from './nine-ball.js';
import { recordShot, recordRun, recordGame } from './stats-store.js';
import { DRILLS, prepareVariation, judgeDrill, drillKey } from './drills.js';
import { statFor, recordAttempt, saveSetup } from './practice-store.js';
import { AiClient } from '../ai/ai-player.js';
import { Vector3 } from 'three';
import { dailyState, recordDailyTry, recordMatch, recordShotProgress, recordRunProgress, findOpponent, DAILY_TRIES, recordStreakShot, recordTrickTry, trickState, trickOpen, recordSpeedRun, SPEED_SECONDS, streakMultiplier } from './progress.js';
import { TRICKS, judgeTrick, trickStars } from './tricks.js';
import { TUTORIAL, AIM_TOLERANCE, BACKSPIN_TIP } from './tutorial.js';
import { recordTutorialDone, tourneyState, recordTourneyMatch } from './progress.js';
import { cupById, opponentSeat, ROUND_SHORT } from './tournament.js';

const SLOWMO_SCALE = 0.35; // time scale of the short slow motion after a special pot
const newTally = () => ({ pots: 0, bestRun: 0, fouls: 0, banks: 0, combos: 0 });

/** Bank and combination pots in a shot's event log (break shots never count). */
function specialPots(log, firstHit) {
  let banks = 0;
  let combos = 0;
  // kick: the cue ball touched a cushion before it hit any ball
  const firstBall = log.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0));
  const kicked = !!firstBall && log.some((e) => e.type === 'cushion' && e.a === 0 && e.time < firstBall.time);
  const potted = log.some((e) => e.type === 'pocket' && e.a !== 0);
  const kicks = kicked && potted ? 1 : 0;
  const cushioned = new Set();
  for (const e of log) {
    if (e.type === 'cushion' && e.a !== 0) cushioned.add(e.a);
    else if (e.type === 'pocket' && e.a !== 0) {
      if (cushioned.has(e.a)) banks++;
      else if (firstHit !== null && firstHit !== undefined && e.a !== firstHit) combos++;
    }
  }
  return { banks, combos, kicks };
}

const DEG = Math.PI / 180;
const CUE_GAP = 0.012; // resting tip distance behind the ball (m)
const MAX_PULL = 0.24; // cue draw-back at full power (m)
const MAX_STEPS_PER_FRAME = 120;
/** Referee for a game type: 'eight' (default) or 'nine'. */
function makeRules(game, names, breaker) {
  return game === 'nine' ? new NineBallRules(names, breaker) : new EightBallRules(names, breaker);
}

const REPLAY_SPEED = 0.5; // replays run at half speed
const REPLAY_SPIN = 0.22; // rad/s the replay camera turns around the table

/**
 * Game flow for the table: aiming, the cue stroke, running the physics and
 * returning control when everything stops. Rules for 2-player 8-ball plug in
 * on top of this (next milestone).
 */
export class GameController {
  constructor({ view, balls, cue, aimLine, rig, hud, sound, settings, haptics }) {
    this.view = view;
    this.ballsView = balls;
    this.cue = cue;
    this.aimLine = aimLine;
    this.rig = rig;
    this.hud = hud;
    this.sound = sound;
    this.haptics = haptics || null;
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
    this.rules = null;
    this.shotLog = [];
    this.blocked = false; // a dialog (handover, decision, game over) is open
    this.pocketMarker = null; // set by main: (pocket|null) => void
    this.drillVisual = null; // set by main: (prepared|null) => void
    this.drill = null; // prepared drill variation while a drill is running
    this.ai = null; // { player, level } when playing the computer
    this.aiClient = null;
    this.aiAim = null; // aiming / stroke animation of the computer's shot
    this.aiToken = 0;
    this.net = null; // online match state (see "online match")
    this.netRemoteShot = false; // the running shot was played on the other phone
  }

  /** Whether the computer is the player at the table right now. */
  get aiTurn() {
    return !!(this.ai && this.rules && this.rules.current === this.ai.player && this.rules.winner === null);
  }

  /** Online: whether the friend on the other phone is at the table. */
  get remoteTurn() {
    return !!(this.net && this.rules && this.rules.current !== this.net.seat && this.rules.winner === null);
  }

  /** The local player may not aim or shoot (computer or friend is playing). */
  get inputLocked() {
    return this.aiTurn || this.remoteTurn;
  }

  // ---------------------------------------------------------------- drills
  /** Put exactly these balls on the table; every other ball is removed. */
  loadLayout(cue, balls) {
    const w = this.world;
    for (const b of w.balls) {
      b.stop();
      b.state = STATE.POCKETED;
    }
    w.ball(0).place(cue[0], cue[1], this.R);
    for (const b of balls) {
      const ball = w.ball(b.id);
      if (ball) ball.place(b.x, b.y, this.R);
    }
    w.events.length = 0;
    this.preShot = null;
    this.stroke = null;
    this.phase = 'aim';
    this.setTool(null);
    this.resetShotControls();
    // face the first object ball (or the far end for cue-ball-only drills)
    const t = balls[0] || { x: this.geom.halfLength, y: cue[1] };
    this.heading = Math.atan2(t.y - cue[1], t.x - cue[0]);
  }

  startDrill(drillId, vIndex) {
    const drill = DRILLS.find((d) => d.id === drillId);
    if (!drill || this.mode !== 'practice') return;
    const prep = prepareVariation(this.geom, this.world.params, drill, vIndex, this.settings.defaultElevation);
    this.drill = prep;
    this.loadLayout(prep.layout.cue, prep.layout.balls);
    this.drillVisual && this.drillVisual(prep);
    this.hud.showDrillBar(prep, statFor(drillKey(drill.id, vIndex)));
  }

  resetDrill() {
    if (this.trick) return this.resetTrick();
    if (this.tutorial) return this.setupTutorialStep(this.tutorial.step, { retry: true });
    if (this.speed) return;
    if (!this.drill || this.phase === 'stroke') return;
    this.loadLayout(this.drill.layout.cue, this.drill.layout.balls);
    this.hud.setHint(this.drill.drill.tip);
  }

  nextVariation(step = 1) {
    if (this.trick) return this.nextTrick(step);
    if (!this.drill || this.daily) return;
    const n = this.drill.drill.variations.length;
    this.startDrill(this.drill.drill.id, (this.drill.vIndex + step + n) % n);
  }

  exitDrill() {
    if (!this.drill) return;
    this.clearDrill();
    this.rerack();
  }

  clearDrill() {
    this.drill = null;
    this.daily = null;
    this.trick = null;
    this.speed = null;
    this.tutorial = null;
    this.coach(null);
    this.setFire(0);
    document.body.classList.remove('arcade');
    this.drillVisual && this.drillVisual(null);
    this.hud.showDrillBar(null);
  }

  judgeDrillShot() {
    const d = this.drill;
    const res = judgeDrill(d, this.shotLog, this.world);
    if (this.daily) return this.judgeDaily(res);
    const key = drillKey(d.drill.id, d.vIndex);
    const s = recordAttempt(key, res.success);
    this.hud.showDrillBar(d, s);
    this.hud.toast(res.success ? `Success · ${s.made}/${s.attempts}` : `${res.reason} · ${s.made}/${s.attempts}`, 2400);
    this.hud.setHint('Press Reset (R) to set the drill up again', 4000);
  }

  saveCurrentSetup(name) {
    const cb = this.cueBall;
    if (!cb.onTable) return null;
    const balls = this.world.balls.filter((b) => b.id !== 0 && b.onTable).map((b) => ({ id: b.id, x: b.x, y: b.y }));
    return saveSetup(name, [cb.x, cb.y], balls);
  }

  loadSetup(setup) {
    if (this.mode !== 'practice' || this.phase === 'stroke') return;
    this.clearDrill();
    this.loadLayout(setup.cue, setup.balls);
    this.hud.toast(`Loaded "${setup.name}"`);
  }

  // ---------------------------------------------------------------- setup
  startPractice() {
    this.tourney = null;
    this.leaveOnline();
    this.mode = 'practice';
    this.rules = null;
    this.ai = null;
    this.aiAim = null;
    this.aiToken++;
    this.blocked = false;
    this.clearDrill();
    this.rerack();
    this.phase = 'aim';
    this.hud.setMode('practice');
  }

  /** Start a local match (8-ball or 9-ball); with aiLevel, player 2 is the AI. */
  startMatch(names, breaker = 0, aiLevel = null, game = this.gameType || 'eight') {
    this.gameType = game;
    if (!this.career || this.career.frames[0] + this.career.frames[1] === 0) this.tally = newTally();
    this.leaveOnline();
    this.mode = '2p';
    this.matchNames = names;
    this.ai = aiLevel ? { player: 1, level: aiLevel } : null;
    if (this.ai && !this.aiClient) this.aiClient = new AiClient();
    this.aiAim = null;
    this.aiToken++;
    this.rules = makeRules(game, names, breaker);
    this.blocked = false;
    this.clearDrill();
    this.rerack();
    this.hud.setMode('2p', game);
    const gameName = game === 'nine' ? '9-Ball' : '8-Ball';
    this.hud.setMatchTag(this.ai ? gameName : `2P · ${gameName}`);
    this.beginTurn({ reasons: ['Break — cue ball in hand behind the head string'], first: true });
  }

  rematch() {
    const nextBreaker = this.rules ? 1 - this.rules.breaker : 0;
    if (this.net) {
      // online: the host deals the new rack; the guest asks for it
      if (this.net.seat === 0) this.netHostStart(this.net.link, this.matchNames, nextBreaker);
      else {
        this.net.link.send({ t: 'rematch' });
        this.hud.toast('Rematch requested…', 2400);
      }
      return;
    }
    if (this.career && this.career.over) return this.startCareer(this.career.opp.id);
    if (this.tourney) return this.startTourneyMatch();
    this.startMatch(this.matchNames, nextBreaker, this.ai ? this.ai.level : null);
  }

  rerack() {
    if (this.pocketCam) this.endPocketCam();
    if (this.replay) {
      this.replay = null;
      this.rig.exitOrbit();
      this.hud.setPressed('btn-replay', false);
    }
    this.replayShot = null;
    this._run = 0;
    const w = this.world;
    w.balls.length = 0;
    w.events.length = 0;
    const rack = this.rules && this.rules.type === 'nine' ? rack9Positions : rackPositions;
    for (const p of rack(this.geom)) w.addBall(p.id, p.x, p.y);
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
    return this.phase === 'aim' && !this.inputLocked;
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
  canShoot(byAi = false) {
    if (this.inputLocked && !byAi) return false;
    if (this.phase !== 'aim' || this.blocked || !this.cueBall || !this.cueBall.onTable) return false;
    if (this.rules && this.rules.needsCall(this.objectBallsOnTable()) && this.rules.calledPocket === null) return false;
    return true;
  }

  objectBallsOnTable() {
    return new Set(this.world.balls.filter((b) => b.id !== 0 && b.onTable).map((b) => b.id));
  }

  /** Tap near a pocket to nominate it for the 8-ball. */
  pickPocket([x, y]) {
    if (!this.rules || this.phase !== 'aim' || this.blocked || this.inputLocked) return false;
    if (!this.rules.needsCall(this.objectBallsOnTable())) return false;
    let best = null;
    let bd = 0.16;
    for (const p of this.geom.pockets) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    if (!best) return false;
    this.rules.calledPocket = best.id;
    this.pocketMarker && this.pocketMarker(best);
    this.hud.setHint('8-ball called — shoot when ready', 3000);
    return true;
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

  shoot(power = this.hud.power, byAi = false) {
    if (!this.canShoot(byAi) || power < 0.01) return;
    if (!byAi) this.exitOrbit(); // watch your own shot from the cue
    this._celebrate = !byAi && !(this.rules && this.rules.isBreak);
    // your own shots only (the AI's and the friend's would slow their turns), never on the break
    this._pocketCamUsed = byAi || !!(this.rules && this.rules.isBreak);
    this._potsThisShot = 0;
    this.replayShot = null; // set again at the strike: never replay an older shot
    this.updateElevation();
    const cueSpeed = powerToCueSpeed(power, this.world.params);
    this.preShot = {
      snap: this.world.snapshot(),
      heading: this.heading,
      tipX: this.hud.tipX,
      tipY: this.hud.tipY,
      elevation: this.userElevation,
    };
    this.shotFocus = { x: this.cueBall.x, y: this.cueBall.y };
    this.onTableBefore = this.objectBallsOnTable();
    this.shotLog = [];
    this.world.events.length = 0;
    const pull = CUE_GAP + power * MAX_PULL;
    // forward stroke: accelerate from rest to cueSpeed over the pull distance
    const duration = Math.min(0.6, Math.max(0.06, (2 * pull) / Math.max(cueSpeed, 0.3)));
    // Freeze the cue settings at the moment of the shot: the stroke animation
    // runs up to 0.6 s, and the strike must use what was aimed (and what was
    // sent to the friend online), not keys pressed during the follow-through.
    this.stroke = { t: 0, duration, pull, cueSpeed, follow: 0, power, elevation: this.elevation };
    this.strokePower = power;
    if (this.net && !byAi) {
      this.netRemoteShot = false;
      this.net.link.send({ t: 'shot', pre: this.preShot.snap, h: this.heading, p: power, tx: this.hud.tipX, ty: this.hud.tipY, el: this.userElevation, cp: this.rules ? this.rules.calledPocket : null });
    }
    this.phase = 'stroke';
    this.setTool(null);
  }

  strike() {
    if (this.speed) this.speed.started = true;
    const p = this.preShot;
    const shot = {
      heading: p.heading,
      elevation: this.stroke.elevation,
      tipX: p.tipX,
      tipY: p.tipY,
      cueSpeed: this.stroke.cueSpeed,
    };
    this.heading = p.heading;
    const s = computeStrike(shot, this.world.params);
    this.replayShot = { pre: this.preShot.snap, strike: { ...s }, cueSpeed: this.stroke.cueSpeed, heading: p.heading, post: null };
    this.world.applyStrike(0, s);
    this.lastShot = { ...shot, launch: Math.hypot(s.vx, s.vy) };
    this.sound.hit('cue', this.stroke.cueSpeed);
    if (this.particles) {
      const tip = this.cue.group.position;
      this.particles.chalk(tip, { x: Math.cos(this.heading), z: -Math.sin(this.heading) }, this.strokePower || 0.5);
    }
    if (this.haptics) this.haptics.strike(this.strokePower || 0.5);
    if (this.settings.afterShotCamera === 'overview') this.rig.setMode('overview');
  }

  undo() {
    if (this.mode !== 'practice' || !this.preShot || this.phase === 'stroke' || this.phase === 'replay') return;
    if (this.trick || this.speed || this.tutorial) return;
    this.world.restore(this.preShot.snap);
    this.heading = this.preShot.heading;
    // "Repeat shot" brings back the exact cue settings of that shot.
    this.hud.setTip(this.preShot.tipX, this.preShot.tipY);
    this.hud.setElevation(this.preShot.elevation);
    this.phase = 'aim';
    this.stroke = null;
    this.rig.setMode(this.overview ? 'overview' : 'aim');
    this.hud.toast('Shot reset');
  }

  /** After every shot the cue tip goes back to centre and elevation to the default. */
  resetShotControls() {
    this.hud.setTip(0, 0);
    this.hud.setElevation(this.settings.defaultElevation);
  }

  // ------------------------------------------------------- ball placement
  setTool(tool) {
    this.tool = tool;
    // Ball in hand / arranging balls: look down on the table (like the real
    // thing, and the drag maps evenly onto the cloth). Back to the player's
    // view once placed, see dragEnd.
    clearTimeout(this._viewT);
    if (this.phase === 'aim' && !this.inputLocked) this.rig.setMode(this.overview || tool ? 'overview' : 'aim');
    this.hud.setPressed('btn-place', tool === 'place');
    this.hud.setPressed('btn-edit', tool === 'edit');
    let hint = tool === 'place' ? 'Drag the cue ball to place it' : tool === 'edit' ? 'Drag any ball to set up a shot' : '';
    if (tool === 'place' && this.kitchenOnly()) hint = 'Ball in hand behind the head string — drag the cue ball';
    else if (tool === 'place' && this.rules) hint = 'Ball in hand — drag the cue ball anywhere';
    this.hud.setHint(hint);
  }

  kitchenOnly() {
    return !!this.rules && this.rules.ballInHand === 'kitchen';
  }

  toggleTool(tool) {
    if (this.phase !== 'aim' || this.blocked || this.inputLocked) return;
    if (this.trick || this.tutorial || (this.speed && tool === 'edit')) return; // the layout is the challenge
    if (this.mode === '2p' && (tool === 'edit' || !this.rules.ballInHand)) return;
    this.setTool(this.tool === tool ? null : tool);
  }

  pickBall([x, y]) {
    if (this.phase !== 'aim' || this.blocked || this.inputLocked) return null;
    if (this.pickPocket([x, y])) return null;
    if (this.trick || this.tutorial) return null;
    if (this.speed && this.tool !== 'place') return null;
    // In a match, the cue ball can always be grabbed while ball in hand.
    if (this.rules && this.rules.ballInHand && !this.tool) this.setTool('place');
    if (!this.tool) return null;
    let best = null;
    // a finger is wider than a ball on a phone: grab generously
    let bd = this.R * 3;
    for (const b of this.world.balls) {
      if (!b.onTable) continue;
      if (this.tool === 'place' && b.id !== 0) continue;
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < bd) {
        bd = d;
        best = b.id;
      }
    }
    if (best !== null) {
      // Keep the offset between the finger and the ball, so the ball does not
      // jump under the finger when it is grabbed off-centre.
      const b = this.world.ball(best);
      this.grab = { id: best, dx: b.x - x, dy: b.y - y, tx: b.x, ty: b.y };
    }
    return best;
  }

  /**
   * Ball placement drag. The aim camera follows the cue ball, so moving the
   * ball used to move the camera, which moved the table under the finger,
   * which moved the ball again: it ran away from the finger, fast and jerky.
   * Now the camera holds still while a ball is held, the pointer only sets a
   * target, and the ball glides to it every frame (smooth and exact).
   */
  dragStart(id) {
    const b = this.world.ball(id);
    if (!b) return;
    clearTimeout(this._viewT);
    const cb = this.cueBall;
    this.dragFocus = { x: cb && cb.onTable ? cb.x : 0, y: cb && cb.onTable ? cb.y : 0 };
    if (!this.grab || this.grab.id !== id) this.grab = { id, dx: 0, dy: 0, tx: b.x, ty: b.y };
  }

  dragBall(id, [x, y]) {
    if (!this.grab || this.grab.id !== id) this.dragStart(id);
    if (!this.dragFocus) this.dragStart(id);
    const g = this.grab;
    if (!g) return;
    let tx = x + g.dx;
    let ty = y + g.dy;
    // stay on the cloth
    const lim = this.geom.contactDist + 0.0006;
    const lx = this.geom.halfLength - lim;
    const ly = this.geom.halfWidth - lim;
    tx = Math.max(-lx, Math.min(lx, tx));
    ty = Math.max(-ly, Math.min(ly, ty));
    // Behind the head string: the ball's centre must stay in the kitchen.
    if (id === 0 && this.kitchenOnly()) tx = Math.min(tx, this.geom.headString - 0.001);
    g.tx = tx;
    g.ty = ty;
  }

  dragEnd(id) {
    if (this.grab && this.grab.id === id) this.moveBallToward(id, this.grab.tx, this.grab.ty, 1);
    this.grab = null;
    this.dragFocus = null;
    // Cue ball placed: return to the aiming view (the tool stays on, so the
    // hand button or another grab in this view can still move it).
    if (id === 0 && this.tool === 'place' && !this.overview) {
      clearTimeout(this._viewT);
      this._viewT = setTimeout(() => {
        if (this.phase === 'aim' && !this.grab && !this.overview) this.rig.setMode('aim');
      }, 450);
    }
  }

  /** Glide a held ball toward (x, y); slides around other balls in small steps. */
  moveBallToward(id, x, y, k) {
    const b = this.world.ball(id);
    if (!b) return;
    const gx = b.x + (x - b.x) * k;
    const gy = b.y + (y - b.y) * k;
    if (Math.hypot(gx - b.x, gy - b.y) < 1e-5) return;
    const steps = 12;
    const sx = b.x;
    const sy = b.y;
    for (let i = steps; i >= 1; i--) {
      const tx = sx + ((gx - sx) * i) / steps;
      const ty = sy + ((gy - sy) * i) / steps;
      if (this.world.isFreeSpot(tx, ty, id)) {
        b.place(tx, ty, this.R);
        return;
      }
    }
  }

  // ------------------------------------------------------------- per frame
  update(dt) {
    const w = this.world;
    if (this.aiAim) this.updateAiAim(dt);
    if (this.net) this.updateOnline(dt);
    if (this.phase === 'stroke') this.updateStroke(dt);
    if (this.phase === 'replay') this.updateReplay(dt);
    this.updateReplayButton();
    const waiting = !!this.rules && this.inputLocked;
    if (waiting !== this._waiting) {
      this._waiting = waiting;
      this.hud.setWaiting(waiting);
    }
    if (this.speed) this.updateSpeed(dt);
    if (this.tutorial) this.updateTutorial();
    if (this.grab && this.dragFocus) this.moveBallToward(this.grab.id, this.grab.tx, this.grab.ty, 1 - Math.exp(-dt * 28));
    if (this.phase === 'rolling' || (this.stroke && this.stroke.struck)) {
      let scale = 1;
      if (this.slowmo > 0) {
        this.slowmo -= dt;
        scale = SLOWMO_SCALE;
      }
      this.acc += dt * scale;
      const h = w.params.timeStep;
      let n = 0;
      while (this.acc >= h && n < MAX_STEPS_PER_FRAME) {
        w.step(h);
        this.acc -= h;
        n++;
      }
      if (n === MAX_STEPS_PER_FRAME) this.acc = 0; // drop time rather than spiral
      this.drainEvents(dt);
      this.updatePocketCam(dt);
      if (this.phase === 'rolling' && !w.isMoving()) this.onSettled();
    }
    this.updateRollingSound();

    const cb = this.cueBall;
    if (this.phase === 'aim' && cb && cb.onTable) {
      this.updateElevation();
      const c = Math.cos(this.heading);
      const s = Math.sin(this.heading);
      const hit = w.castCueBall(cb.x, cb.y, c, s, 0);
      this.aimLine.setMode(this.settings.aimGuide);
      this.aimLine.visible = true;
      this.aimLine.update(cb.x, cb.y, this.heading, this.R, hit, hit && hit.kind === 'ball' ? w.ball(hit.ballId) : null);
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
    // Steep (jump / massé) elevations: lift the eye above the cue line.
    this.rig.minPitch = this.phase === 'aim' && this.elevation > 8 * DEG ? this.elevation + 7 * DEG : 0;
    // While balls run, the player stays where they stood for the shot.
    const standing = this.dragFocus || (this.phase === 'aim' ? null : this.shotFocus);
    const focus = standing || (cb && cb.onTable ? cb : { x: 0, y: 0 });
    this.rig.update(dt, focus, this.heading, this.view.camera.aspect);
    if (this.cue.visible) this.cue.fadeNear(this.view.camera);
  }

  /** Cloth rolling noise follows how fast the balls on the table move. */
  updateRollingSound() {
    let sum = 0;
    let sx = 0;
    if (this.phase === 'rolling' || (this.phase === 'replay' && this.replay && this.replay.struck)) {
      for (const b of this.world.balls) {
        if (!b.onTable || b.z > this.R * 1.05) continue; // airborne balls are silent
        const v = Math.hypot(b.vx, b.vy);
        sum += v;
        sx += v * b.x;
      }
    }
    this.sound.rolling(sum, sum > 0 ? sx / sum : 0);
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
    const now = this.world.time;
    for (const e of ev) {
      this.shotLog.push(e);
      if (e.type === 'strike') continue;
      if (e.type === 'pocket') this.celebratePot(e);
      // Collisions earlier in this frame play that much earlier (a break
      // becomes a cascade of clicks) and are panned to where they happened.
      const b = e.a !== undefined ? this.world.ball(e.a) : null;
      const x = e.x !== undefined ? e.x : b ? b.x : 0;
      this.sound.hit(e.type, e.speed || 0, { offset: e.time - now, x });
      if (this.haptics) this.haptics.event(e);
      if (this.particles) this.eventParticles(e);
    }
    ev.length = 0;
  }

  /** Chalk and dust for a physics event (three.js frame: x, z up, −y). */
  eventParticles(e) {
    const P = this.particles;
    const R = this.R;
    if (e.type === 'ball') {
      const a = this.world.ball(e.a);
      const b = this.world.ball(e.b);
      if (a && b) P.contact((a.x + b.x) / 2, R, -(a.y + b.y) / 2, e.speed || 0);
    } else if (e.type === 'pocket') {
      const p = this.geom.pockets[e.pocket];
      if (p) P.pocketDust(p.x, 0.01, -p.y, e.speed || 0);
    } else if (e.type === 'cushion' && e.kind === 'nose') {
      P.cushionDust(e.x, 0.03, -e.y, e.speed || 0);
    }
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
    if (this.pocketCam) this.endPocketCam();
    if (this.replayShot && !this.replayShot.post) this.replayShot.post = this.world.snapshot();
    this.resetShotControls();
    this.phase = 'aim';
    this.stroke = null;
    this.rig.setMode(this.overview ? 'overview' : 'aim');
    if (this.rules) {
      if (this.net && this.netRemoteShot) {
        // the friend's phone judges its own shot; wait for its result
        if (this.net.pendingResult) this.applyRemoteResult(this.net.pendingResult);
        else this.hud.setHint('Syncing…', 0);
        return;
      }
      this.judgeShot();
      return;
    }
    if (this.tutorial) {
      this.judgeTutorialShot();
      return;
    }
    if (this.trick) {
      this.judgeTrickShot();
      return;
    }
    if (this.speed) {
      this.judgeSpeedShot();
      return;
    }
    if (this.drill) {
      this.judgeDrillShot();
      return;
    }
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

  // ---------------------------------------------------------- 8-ball match
  judgeShot() {
    const r = this.rules;
    const rec = shotRecordFromEvents(this.shotLog);
    const wasBreak = r.isBreak;
    const out = r.judge(rec, this.onTableBefore || this.objectBallsOnTable());
    if (wasBreak && rec.pocketed.filter((p) => p.id !== 0).length >= 2) this.sound.crowd('ooh', 0.7);
    if (this.isLocalPlayer(out.shooter)) {
      const pots = rec.pocketed.filter((p) => p.id !== 0).length;
      recordShot({ pots, foul: out.foul, isBreak: wasBreak });
      this._run = (this._run || 0) + (out.foul ? 0 : pots);
      const t = this.tally || (this.tally = newTally());
      if (out.foul) t.fouls++;
      else {
        t.pots += pots;
        const sp = wasBreak ? { banks: 0, combos: 0, kicks: 0 } : specialPots(this.shotLog, rec.firstHit);
        t.banks += sp.banks;
        t.combos += sp.combos;
        this.toastAch(recordShotProgress({ pots, ...sp }));
        if (pots > 0) {
          this._streak = (this._streak || 0) + 1;
          const counted = !!(this.ai || this.net);
          const res = recordStreakShot({ streak: this._streak, pots, ...sp, counted });
          this.showStreak(this._streak, res.coins);
          this.toastAch(res.achievements);
        } else this.endStreak();
      }
      if (out.foul) this.endStreak();
      if (!out.continueTurn || out.gameOver) {
        recordRun(this._run);
        t.bestRun = Math.max(t.bestRun, this._run);
        this.toastAch(recordRunProgress(this._run));
        this._run = 0;
        this.endStreak();
      }
    } else this.endStreak();
    if (this.net) {
      this.net.seq++;
      this.net.link.send({ t: 'result', seq: this.net.seq, snap: this.world.snapshot(), rules: plainRules(r), out });
    }
    this.applyOutcome(out);
  }

  /** Show the result of a judged shot and hand over (shared by local and online play). */
  applyOutcome(out) {
    const r = this.rules;
    if (out.respot) this.spotBall(out.respot); // 9-ball: the 9 comes back after a foul
    this.pocketMarker && this.pocketMarker(null);
    this.hud.updateScoreboard(r, this.objectBallsOnTable());
    if (out.gameOver) {
      this.blocked = true;
      this.setTool(null);
      if (this._statsCounted !== r) {
        this._statsCounted = r;
        const kind = this.ai ? 'ai' : this.net ? 'online' : 'local';
        recordGame({ kind, won: kind !== 'local' && this.isLocalPlayer(out.winner), level: this.ai && this.ai.level, game: r.type || 'eight' });
      }
      if (this.haptics) this.haptics.pattern(this.ai && out.winner === this.ai.player ? ['heavy'] : ['medium', 110, 'medium', 110, 'heavy']);
      this.endGame(out);
      return;
    }
    if (out.decision) {
      this.blocked = true;
      const d = out.decision;
      const titles = {
        illegalBreak: 'Illegal break',
        eightBreak: '8-ball on the break',
        eightBreakScratch: '8-ball on the break with a scratch',
      };
      if (this.net && d.chooser !== this.net.seat) {
        this.hud.setHint(`${r.players[d.chooser].name} is deciding…`, 0);
        this.hud.toast(`${titles[d.kind]} — ${r.players[d.chooser].name} decides`, 2600);
        return;
      }
      if (this.ai && d.chooser === this.ai.player) {
        // The computer takes the table (or re-spots the 8) and plays on.
        const pick = d.kind === 'illegalBreak' ? 'accept' : 'respot';
        const label = DECISION_OPTIONS[d.kind].find(([k]) => k === pick)[1];
        this.hud.toast(`${titles[d.kind]} — ${r.players[d.chooser].name}: ${label}`, 2600);
        const token = this.aiToken;
        setTimeout(() => token === this.aiToken && this.applyDecision(out, pick), 1200);
        return;
      }
      this.hud.showDecision(r.players[d.chooser].name, titles[d.kind], out.reasons.join('. '), DECISION_OPTIONS[d.kind], (opt) => this.applyDecision(out, opt));
      return;
    }
    this.beginTurn(out);
  }

  applyDecision(out, option) {
    const res = this.rules.resolveDecision(out.decision, option);
    this.blocked = false;
    if (res.rerack) {
      this.rerack();
      this.beginTurn({ reasons: ['Re-rack — break with ball in hand behind the head string'], continueTurn: res.breaker === out.shooter });
    } else {
      if (res.respotEight) this.spotBall(8);
      this.beginTurn({ reasons: [option === 'accept' ? 'Table accepted' : '8-ball re-spotted'], continueTurn: res.shooter === out.shooter });
    }
    if (this.net) this.netSendState('state');
  }

  /** Re-spot a ball on the foot spot, or as close behind it as possible. */
  spotBall(id) {
    const b = this.world.ball(id);
    const [fx, fy] = this.geom.footSpot;
    const step = 2 * this.R + 0.0005;
    // WPA: on the long string behind the foot spot, otherwise in front of it.
    const candidates = [];
    for (let k = 0; k <= 20; k++) candidates.push(fx + k * step);
    for (let k = 1; k <= 30; k++) candidates.push(fx - k * step);
    for (const x of candidates) {
      if (this.world.isFreeSpot(x, fy, id)) {
        b.place(x, fy, this.R);
        return;
      }
    }
  }

  /** Put the cue ball back on the table for ball in hand. */
  placeCueBallForHand() {
    const cb = this.cueBall;
    const kitchen = this.kitchenOnly();
    const needs = !cb.onTable || (kitchen && cb.x > this.geom.headString);
    if (!needs) return;
    const c = cueBallStart(this.geom);
    let y = 0;
    for (let k = 0; k < 40 && !this.world.isFreeSpot(c.x, y, 0); k++) y = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.06;
    cb.place(c.x, y, this.R);
  }

  beginTurn(out) {
    const r = this.rules;
    this.phase = 'aim';
    if (r.ballInHand) this.placeCueBallForHand();
    this.setTool(r.ballInHand ? 'place' : null);
    const onTable = this.objectBallsOnTable();
    this.hud.updateScoreboard(r, onTable);
    const player = r.player;
    if (r.needsCall(onTable)) this.hud.setHint(`${player.name} is on the 8 — tap a pocket to call it`, 0);
    // aim the new shooter at the centre of the table from wherever the cue ball is
    const cb = this.cueBall;
    if (!out.continueTurn) this.heading = Math.atan2(-cb.y, (cb.x < 0 ? this.geom.footSpot[0] : -this.geom.footSpot[0]) - cb.x);
    const reason = out.reasons.join('. ');
    this.lastTurn = { reasons: out.reasons, foul: !!out.foul, continueTurn: !!out.continueTurn, first: !!out.first };
    const handover = !out.continueTurn && this.settings.turnHandover && !this.ai && !this.net;
    if (out.foul && this.haptics) this.haptics.pattern(['light', 90, 'light']);
    if (handover) {
      this.blocked = true;
      const target = r.targetText ? r.targetText(onTable) : '';
      const sub = r.ballInHand === 'anywhere' ? 'Ball in hand anywhere' : r.ballInHand === 'kitchen' ? 'Ball in hand behind the head string' : target ? target.charAt(0).toUpperCase() + target.slice(1) : player.group ? `You are on ${r.needsCall(onTable) ? 'the 8-ball' : player.group}` : 'Table is open';
      this.hud.showHandover(player.name, reason, sub, () => (this.blocked = false));
    } else {
      const who = this.net && !this.remoteTurn ? 'You' : player.name;
      this.hud.toast(out.foul ? `Foul — ${out.reasons[0]}` : out.continueTurn && !out.first ? `${who} ${who === 'You' ? 'continue' : 'continues'}` : this.net && !this.remoteTurn ? 'Your turn' : `${player.name} to shoot`);
    }
    if (this.net && this.remoteTurn) this.hud.setHint(`${player.name} is aiming…`, 0);
    if (this.aiTurn) this.startAiTurn();
  }

  toastAch(list) {
    if (list && list.length && this.ui) this.ui.toastAchievements(list);
  }

  /** A game ended: frames in a career match, XP and the summary screen. */
  endGame(out) {
    const r = this.rules;
    const reason = out.reasons[0];
    const winnerName = r.players[out.winner].name;
    // the room applauds a win by the person holding the device (and any winner in a 2-player game)
    const localWin = this.ai || this.net ? this.isLocalPlayer(out.winner) : true;
    if (localWin) this.sound.crowd('applause', this.career && !this.career.over ? 0.55 : 1);
    if (!this.ui) {
      this.hud.showGameOver(winnerName, reason, () => this.rematch());
      return;
    }
    if (this.tourney) {
      const won = out.winner === 0;
      const level = this.ai && this.ai.level;
      const summary = recordMatch({ kind: 'ai', won, level, tally: this.tally, reason, game: r.type });
      const tres = recordTourneyMatch(won);
      if (tres && tres.finished && tres.place === 'champion') this.sound.crowd('applause', 1);
      this.ui.showMatchEnd({ winnerName, reason, youWon: won, summary, tourney: tres });
      return;
    }
    if (this.career) {
      const c = this.career;
      c.frames[out.winner]++;
      c.over = c.frames[out.winner] >= c.opp.raceTo;
      const summary = c.over ? recordMatch({ kind: 'career', won: out.winner === 0, tally: this.tally, opp: c.opp, reason, game: r.type }) : null;
      this.ui.showMatchEnd({ winnerName, reason, youWon: out.winner === 0, frame: { score: [...c.frames], raceTo: c.opp.raceTo, over: c.over }, summary, opp: c.opp });
      return;
    }
    const counted = !!(this.ai || this.net);
    const youWon = counted ? this.isLocalPlayer(out.winner) : null;
    const summary = counted ? recordMatch({ kind: this.ai ? 'ai' : 'online', won: youWon, level: this.ai && this.ai.level, tally: this.tally, reason, game: r.type }) : null;
    this.ui.showMatchEnd({ winnerName, reason, youWon, summary });
  }

  // ------------------------------------------------------- daily challenge
  /** Today's shot. practice: play it again without rewards (after it is done). */
  startDaily(practice = false) {
    const d = dailyState();
    this.startPractice();
    this.daily = { key: d.key, practice: practice || d.done, name: `${d.name} · ${d.variant}` };
    this.startDrill(d.drillId, d.vIndex);
    this.showDailyBar();
  }

  showDailyBar() {
    const st = dailyState(this.daily.key);
    const n = Math.min(DAILY_TRIES, st.tries + 1);
    const text = this.daily.practice ? 'Practice · no rewards' : `Try ${n} of ${DAILY_TRIES} · make it now for ${'★'.repeat(DAILY_TRIES + 1 - n)}`;
    this.hud.setDailyBar(`Daily · ${this.daily.name}`, text);
  }

  judgeDaily(res) {
    if (this.daily.practice) {
      this.hud.toast(res.success ? 'Success' : res.reason, 2000);
      this.hud.setHint('Press Reset (R) to try again', 4000);
      return;
    }
    const out = recordDailyTry(res.success, this.daily.key);
    if (out === null) {
      const st = dailyState(this.daily.key);
      this.hud.toast(`${res.reason} · ${st.triesLeft} ${st.triesLeft === 1 ? 'try' : 'tries'} left`, 2200);
      const token = (this._dailyToken = (this._dailyToken || 0) + 1);
      setTimeout(() => {
        if (token !== this._dailyToken || !this.daily || this.phase !== 'aim') return;
        this.resetDrill();
        this.showDailyBar();
      }, 1400);
      this.showDailyBar();
      return;
    }
    this.daily.practice = true;
    this.showDailyBar();
    if (out.stars === 3) this.sound.crowd('applause', 0.7);
    if (this.ui) this.ui.showDailyResult(out, this.daily.name);
  }

  // --------------------------------------------------------------- streaks
  /** Potting shots in a row: x2, x3 and "On fire" from the third. */
  showStreak(streak, coins) {
    if (streak < 2) return;
    const mult = streakMultiplier(streak);
    if (this.ui) this.ui.streak(streak, mult, coins);
    this.sound.chime(streak >= 3 ? 'fire' : 'streak');
    if (streak === 3) this.sound.crowd('applause', 0.5);
    if (this.haptics) this.haptics.pattern(streak >= 3 ? ['heavy', 90, 'medium', 90, 'heavy'] : ['medium', 80, 'medium']);
    this.setFire(streak);
  }

  endStreak() {
    this._streak = 0;
    this.setFire(0);
  }

  setFire(streak) {
    document.body.classList.toggle('on-fire', streak >= 3);
  }

  // ----------------------------------------------------------- trick shots
  startTrick(index) {
    const level = TRICKS[index];
    if (!level || !trickOpen(index)) return false;
    this.startPractice();
    document.body.classList.add('arcade');
    document.getElementById('mode-chip').textContent = 'Trick shots';
    this.trick = { index, level, runTries: 0, layout: level.layout(this.geom) };
    this.loadLayout(this.trick.layout.cue, this.trick.layout.balls);
    this.showTrickBar();
    this.hud.setHint('');
    return true;
  }

  showTrickBar() {
    const t = this.trick;
    const st = trickState(t.level.id);
    const now = trickStars(t.runTries + 1);
    const next = t.index + 1 < TRICKS.length && trickOpen(t.index + 1);
    // the goal lives in the bar (always there, never over the table); the
    // stars say what making it now is worth; tries show once there are some
    const tries = t.runTries ? `Try ${t.runTries + 1} · ` : st.stars ? `Best ${'★'.repeat(st.stars)} · ` : '';
    this.hud.setArcadeBar(`Trick ${t.index + 1} · ${t.level.name} · ${'★'.repeat(now)}`, `${tries}${t.level.desc}`, next);
  }

  resetTrick() {
    if (!this.trick || this.phase === 'stroke' || this.phase === 'rolling') return;
    this.loadLayout(this.trick.layout.cue, this.trick.layout.balls);
    this.hud.setHint('');
    this.showTrickBar();
  }

  nextTrick(step = 1) {
    const i = this.trick.index + step;
    if (i < 0 || i >= TRICKS.length || !trickOpen(i)) return;
    this.startTrick(i);
  }

  judgeTrickShot() {
    const t = this.trick;
    const res = judgeTrick(t.level, this.shotLog, this.world);
    t.runTries++;
    const out = recordTrickTry(t.level.id, res.success, t.runTries);
    if (!res.success) {
      this.sound.chime('fail');
      this.hud.toast(res.reason, 1800);
      const token = (this._trickToken = (this._trickToken || 0) + 1);
      setTimeout(() => {
        if (token !== this._trickToken || !this.trick || this.phase !== 'aim') return;
        this.resetTrick();
      }, 1500);
      this.showTrickBar();
      return;
    }
    for (let k = 0; k < out.stars; k++) setTimeout(() => this.sound.chime('star', k + 1), 250 + k * 220);
    if (out.stars === 3) this.sound.crowd('applause', 0.7);
    else this.sound.crowd('ooh', 0.6);
    const hasNext = t.index + 1 < TRICKS.length;
    if (this.ui) this.ui.showTrickResult(out, t.level, t.index, hasNext);
    t.runTries = 0;
    this.showTrickBar();
  }

  // -------------------------------------------------------------- tutorial
  startTutorial() {
    this.startPractice();
    document.body.classList.add('arcade');
    document.getElementById('mode-chip').textContent = 'Tutorial';
    this.tutorial = { step: 0, layout: null, busy: false };
    this.setupTutorialStep(0);
  }

  /** Pulse ring on the control a step is about (null clears it). */
  coach(selector) {
    document.querySelectorAll('.coach-pulse').forEach((e) => e.classList.remove('coach-pulse'));
    if (selector) document.querySelector(selector)?.classList.add('coach-pulse');
  }

  /** Set up step i. retry: the same step again after a miss (easier start). */
  setupTutorialStep(i, { retry = false } = {}) {
    const t = this.tutorial;
    if (!t || this.phase === 'stroke' || this.phase === 'rolling') return;
    t.step = i;
    t.busy = false;
    const step = TUTORIAL[i];
    // a "same layout" step replays its lead-in step's table (the ball has not moved yet)
    if (step.layout) t.layout = step.layout(this.geom);
    if (step.layout || retry) this.loadLayout(t.layout.cue, t.layout.balls);
    const offset = retry ? 0 : step.startOffset || 0;
    if (step.layout || retry) this.heading = t.layout.heading + offset;
    if (step.id !== 'draw') this.hud.setTip(0, 0);
    this.hud.setHint('');
    this.hud.setArcadeBar(`Tutorial · ${i + 1}/${TUTORIAL.length} · ${step.title}`, step.text, false);
    this.coach(step.highlight);
  }

  nextTutorialStep() {
    const t = this.tutorial;
    this.sound.chime('star', Math.min(3, t.step + 1));
    if (t.step + 1 >= TUTORIAL.length) return this.finishTutorial();
    this.setupTutorialStep(t.step + 1);
  }

  /** Steps that finish without a shot: on the aim line, backspin set. */
  updateTutorial() {
    const t = this.tutorial;
    if (t.busy || this.phase !== 'aim' || this.blocked) return;
    const id = TUTORIAL[t.step].id;
    if (id === 'aim') {
      let d = this.heading - t.layout.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) < AIM_TOLERANCE) {
        t.busy = true;
        this.heading = t.layout.heading; // snap exactly onto the line
        setTimeout(() => this.tutorial && this.nextTutorialStep(), 350);
      }
    } else if (id === 'spin' && this.hud.tipY <= BACKSPIN_TIP) {
      t.busy = true;
      setTimeout(() => this.tutorial && this.nextTutorialStep(), 350);
    }
  }

  judgeTutorialShot() {
    const t = this.tutorial;
    const id = TUTORIAL[t.step].id;
    const target = t.layout.balls[0].id;
    const potted = this.shotLog.some((e) => e.type === 'pocket' && e.a === target);
    const scratch = this.cueBall.state === STATE.POCKETED;
    const retry = (text) => {
      this.hud.toast(text, 1800);
      this.sound.chime('fail');
      setTimeout(() => this.tutorial && this.setupTutorialStep(t.step, { retry: true }), 900);
    };
    if (scratch) return retry('The cue ball went in — try again');
    if (!potted) return retry(id === 'cut' ? 'Close — follow the aim line' : 'Missed — try again');
    if (id === 'aim' || id === 'shoot') return this.setupTutorialStep(2), this.sound.chime('star', 2);
    if (id === 'spin') return retry('Nice — now set backspin first');
    this.nextTutorialStep();
  }

  finishTutorial() {
    const res = recordTutorialDone();
    this.tutorial = null;
    this.coach(null);
    this.hud.showDrillBar(null);
    this.blocked = true;
    try {
      localStorage.setItem('pool-sim-guide-seen', '1'); // the text guide is not needed after this
    } catch {
      /* storage blocked */
    }
    this.sound.crowd('applause', 0.7);
    if (this.ui) this.ui.showTutorialDone(res);
  }

  // ------------------------------------------------------------ speed pool
  startSpeed() {
    this.startPractice();
    document.body.classList.add('arcade');
    document.getElementById('mode-chip').textContent = 'Speed pool';
    this.speed = { left: SPEED_SECONDS, score: 0, started: false, timeUp: false, over: false, streak: 0, lastSec: -1 };
    this.showSpeedBar();
    this.hud.setHint('Break! The clock starts with your first shot.');
  }

  showSpeedBar() {
    const sp = this.speed;
    const s = Math.max(0, Math.ceil(sp.left));
    const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const best = this.ui && this.ui.speedBest ? this.ui.speedBest() : 0;
    this.hud.setArcadeBar(`Speed Pool · ${clock}`, `${sp.score} ball${sp.score === 1 ? '' : 's'}${best ? ` · best ${best}` : ''}${sp.started ? '' : ' · clock starts on your first shot'}`, false);
  }

  updateSpeed(dt) {
    const sp = this.speed;
    if (sp.over || !sp.started || this.blocked || this.phase === 'menu') return;
    sp.left -= dt;
    const sec = Math.ceil(Math.max(0, sp.left));
    if (sec !== sp.lastSec) {
      sp.lastSec = sec;
      if (sec <= 10 && sec > 0) this.sound.chime('tick');
      this.showSpeedBar();
    }
    if (sp.left <= 0 && !sp.timeUp) {
      sp.timeUp = true;
      if (this.phase === 'aim') this.finishSpeed();
      else this.hud.toast('Time! Last shot still counts', 1600);
    }
  }

  judgeSpeedShot() {
    const sp = this.speed;
    const pots = this.shotLog.filter((e) => e.type === 'pocket' && e.a !== 0).length;
    sp.score += pots;
    if (pots > 0) {
      sp.streak++;
      if (sp.streak >= 2) this.showStreak(sp.streak, 0);
      this.sound.chime('coin');
    } else {
      sp.streak = 0;
      this.setFire(0);
    }
    const cb = this.cueBall;
    if (cb.state === STATE.POCKETED) {
      sp.left = Math.max(0, sp.left - 5);
      const c = cueBallStart(this.geom);
      let y = c.y;
      for (let k = 0; k < 40 && !this.world.isFreeSpot(c.x, y, 0); k++) y += (k % 2 ? 1 : -1) * k * 0.03;
      cb.place(c.x, y, this.R);
      this.setTool('place');
      this.hud.toast('Scratch · −5 s · cue ball in hand', 1800);
      sp.streak = 0;
      this.setFire(0);
    }
    const left = this.world.balls.filter((b) => b.id !== 0 && b.onTable).length;
    if (left === 0 && !sp.timeUp) {
      sp.left += 15;
      this.hud.toast('Table cleared! +15 s', 1800);
      this.sound.crowd('applause', 0.6);
      const keep = this.speed;
      this.rerack();
      this.speed = keep;
    }
    this.showSpeedBar();
    if (sp.timeUp || sp.left <= 0) this.finishSpeed();
  }

  finishSpeed() {
    const sp = this.speed;
    if (!sp || sp.over) return;
    sp.over = true;
    sp.left = 0;
    this.setFire(0);
    this.showSpeedBar();
    this.blocked = true;
    const out = recordSpeedRun(sp.score);
    if (out.newBest) this.sound.crowd('applause', 0.8);
    if (this.ui) this.ui.showSpeedResult(out);
  }

  // ------------------------------------------------------------ tournament
  /** The player's next match in the current bracket (single frame, 8-ball). */
  startTourneyMatch() {
    const st = tourneyState();
    const seat = st ? opponentSeat(st) : null;
    if (seat === null) return false;
    const cup = cupById(st.cup);
    const opp = st.players[seat];
    this.career = null;
    this.tourney = { cup: cup.id, round: st.round };
    this.tally = newTally();
    this.startMatch([st.players[0].name, opp.name], 0, cup.levels[st.round], 'eight');
    this.tourney = { cup: cup.id, round: st.round }; // startMatch leaves it alone; set again for clarity
    this.hud.setMatchTag(`${cup.name} · ${ROUND_SHORT[st.round]}`);
    return true;
  }

  // --------------------------------------------------------------- career
  startCareer(oppId) {
    const f = findOpponent(oppId);
    if (!f) return;
    this.tourney = null;
    this.career = { opp: f.opp, frames: [0, 0], over: false };
    this.tally = newTally();
    this.startMatch([this.settings.playerName || 'You', f.opp.name], 0, f.opp.level, f.opp.game);
  }

  // ------------------------------------------------------------ celebration
  /** Screen position of a pocket (for the celebration burst). */
  pocketScreen(i) {
    const p = this.geom.pockets[i];
    if (!p) return null;
    const v = new Vector3(p.x, 0, -p.y).project(this.view.camera);
    const r = this.view.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  /** Called for each pocket event while balls roll: label special pots and slow time briefly. */
  celebratePot(e) {
    if (!this._celebrate || e.a === 0 || !this.ui) return;
    this._potsThisShot = (this._potsThisShot || 0) + 1;
    let label = null;
    const cushioned = this.shotLog.some((x) => x.type === 'cushion' && x.a === e.a && x.time <= e.time);
    const first = this.shotLog.find((x) => x.type === 'ball' && (x.a === 0 || x.b === 0));
    const firstHit = first ? (first.a === 0 ? first.b : first.a) : null;
    const cueCushion = first && this.shotLog.some((x) => x.type === 'cushion' && x.a === 0 && x.time < first.time);
    if (cueCushion) label = 'Kick shot!';
    else if (cushioned) label = 'Bank shot!';
    else if (firstHit !== null && firstHit !== e.a) label = 'Combo!';
    else if (this._potsThisShot === 2) label = 'Double!';
    if (!label) return;
    // no XP chip here: the shot may still turn out a foul; XP is counted in the match summary
    this.ui.celebrate(label, this.pocketScreen(e.pocket));
    this.sound.crowd('ooh', 0.8);
    this.slowmo = 0.8;
  }

  // ------------------------------------------------------------ pocket cam
  /**
   * When a ball is heading straight into a pocket and close to it, cut to a
   * low camera behind that pocket looking back at the ball, in slow motion,
   * and cut back a moment after it drops (or misses). Once per shot.
   */
  updatePocketCam(dt) {
    const pc = this.pocketCam;
    const R = this.R;
    if (pc) {
      pc.t += dt;
      const b = this.world.ball(pc.id);
      const live = b && b.onTable;
      if (live) {
        pc.look.set(b.x, R, -b.y).lerp(pc.pocket, 0.25);
        this.rig.cine.look.copy(pc.look);
        if (pc.potAt === undefined) this.slowmo = 0.15; // keep slow motion until it drops
      } else if (pc.potAt === undefined) pc.potAt = pc.t;
      const stopped = live && Math.hypot(b.vx, b.vy) < 0.03;
      if ((pc.potAt !== undefined && pc.t - pc.potAt > 0.6) || pc.t > 2.4 || stopped) this.endPocketCam();
      return;
    }
    if (this._pocketCamUsed || this.settings.pocketCam === false || this.rig.orbit || this.phase !== 'rolling') return;
    const pockets = this.geom.pockets;
    for (const b of this.world.balls) {
      if (b.id === 0 || !b.onTable) continue;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < 0.25) continue;
      for (let i = 0; i < pockets.length; i++) {
        const P = pockets[i];
        const dx = P.x - b.x;
        const dy = P.y - b.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.45 || d < 0.07) continue;
        if (dx * b.vx + dy * b.vy <= 0) continue; // moving away
        const offLine = Math.abs(dx * b.vy - dy * b.vx) / sp; // pocket centre's distance from the ball's path
        if (offLine > 0.035 || d / sp > 1.1) continue;
        this.startPocketCam(b.id, i);
        return;
      }
    }
  }

  startPocketCam(id, i) {
    const P = this.geom.pockets[i];
    const n = Math.hypot(P.x, P.y) || 1;
    // behind the pocket, outside the rail, low: the ball rolls toward the lens
    const ex = P.x + (P.x / n) * 0.3;
    const ey = P.y + (P.y / n) * 0.3;
    const b = this.world.ball(id);
    const pocket = new Vector3(P.x, 0, -P.y);
    const look = new Vector3(b.x, this.R, -b.y);
    this.pocketCam = { id, t: 0, pocket, look };
    this.rig.cine = { eye: new Vector3(ex, 0.17, -ey), look: look.clone() };
    this._pocketCamUsed = true;
    this.slowmo = 0.15;
  }

  endPocketCam() {
    this.pocketCam = null;
    this.rig.cine = null;
  }

  /** Whether seat `idx` is the person holding this device (vs the AI, or online). */
  isLocalPlayer(idx) {
    if (this.ai) return idx !== this.ai.player;
    if (this.net) return idx === this.net.seat;
    return false;
  }

  // ------------------------------------------------------- computer player
  async startAiTurn() {
    const token = ++this.aiToken;
    const r = this.rules;
    this.setTool(null);
    this.hud.setHint(`${r.player.name} is thinking…`, 0);
    const state = {
      snap: this.world.snapshot(),
      params: { ...this.world.params },
      rules: JSON.parse(JSON.stringify(r)),
      elevationDeg: this.settings.defaultElevation,
    };
    let shot;
    try {
      [shot] = await Promise.all([this.aiClient.plan(state, this.ai.level), new Promise((res) => setTimeout(res, 650))]);
    } catch (err) {
      console.warn('AI planner failed', err);
      shot = { cue: null, heading: this.heading, power: 0.35, tipX: 0, tipY: 0, calledPocket: null };
    }
    // The match may have been left, paused into the menu or restarted meanwhile.
    if (token !== this.aiToken || !this.aiTurn || this.phase !== 'aim') return;
    if (shot.cue && r.ballInHand) {
      const [x, y] = shot.cue;
      const okKitchen = r.ballInHand !== 'kitchen' || x < this.geom.headString;
      if (okKitchen && this.world.isFreeSpot(x, y, 0)) this.cueBall.place(x, y, this.R);
    }
    if (r.needsCall(this.objectBallsOnTable())) {
      const p = this.geom.pockets.find((q) => q.id === shot.calledPocket) || this.geom.pockets[0];
      r.calledPocket = p.id;
      this.pocketMarker && this.pocketMarker(p);
    }
    this.hud.setTip(shot.tipX || 0, shot.tipY || 0);
    this.hud.setHint('');
    // turn the shortest way round to the chosen line
    let to = shot.heading;
    while (to - this.heading > Math.PI) to -= 2 * Math.PI;
    while (to - this.heading < -Math.PI) to += 2 * Math.PI;
    const turn = Math.abs(to - this.heading);
    this.aiAim = { token, t: 0, from: this.heading, to, aimTime: 0.45 + Math.min(1, turn / Math.PI) * 0.7, power: shot.power };
  }

  /** Animate the computer lining up, drawing the cue back, then striking. */
  updateAiAim(dt) {
    const a = this.aiAim;
    if (a.token !== this.aiToken || this.phase !== 'aim' || !this.aiTurn) {
      this.aiAim = null;
      this.pulling = false;
      return;
    }
    a.t += dt;
    const u = Math.min(1, a.t / a.aimTime);
    const e = u * u * (3 - 2 * u);
    this.heading = a.from + (a.to - a.from) * e;
    const pullStart = a.aimTime + 0.25;
    const pullTime = 0.35 + 0.35 * a.power;
    if (a.t > pullStart) {
      const k = Math.min(1, (a.t - pullStart) / pullTime);
      this.pulling = true;
      this.hud.setPower(a.power * k);
      if (k >= 1 && a.t > pullStart + pullTime + 0.15) {
        this.aiAim = null;
        this.pulling = false;
        this.heading = a.to;
        this.shoot(a.power, true);
        this.hud.setPower(0);
      }
    }
  }

  toggleOverview() {
    if (this.rig.orbit && this.phase !== 'replay') this.exitOrbit();
    this.overview = !this.overview;
    this.rig.setMode(this.overview ? 'overview' : 'aim');
    this.hud.setPressed('btn-camera', this.overview);
  }

  /** Compact layout's single View button: aim → table → 360° → aim. */
  cycleView() {
    if (this.phase === 'menu') return;
    if (this.rig.orbit) {
      this.exitOrbit();
      if (this.overview) this.toggleOverview();
      this.hud.toast('View · Aim', 1200);
    } else if (this.overview) {
      this.enterOrbit();
    } else {
      this.toggleOverview();
      this.hud.toast('View · Table', 1200);
    }
  }

  // ------------------------------------------------------------ 360° view
  toggleOrbit() {
    if (this.phase === 'menu') return;
    if (this.rig.orbit) this.exitOrbit();
    else this.enterOrbit();
  }

  enterOrbit() {
    if (this.phase === 'menu' || this.rig.orbit) return;
    this.rig.enterOrbit(0);
    this.hud.setPressed('btn-orbit', true);
    this.hud.toast('360° view · drag to look around · double-tap to go back', 2600);
  }

  exitOrbit() {
    if (!this.rig.orbit) return;
    this.rig.exitOrbit();
    this.hud.setPressed('btn-orbit', false);
  }

  // ---------------------------------------------------------- instant replay
  /** A finished shot can be watched again while it is a local player's turn. */
  canReplay() {
    return !!(this.replayShot && this.replayShot.post) && this.phase === 'aim' && !this.blocked && !this.aiTurn && !this.remoteTurn && !this.grab && !this.aiAim;
  }

  toggleReplay() {
    if (this.phase === 'replay') this.endReplay();
    else if (this.canReplay()) this.startReplay();
  }

  startReplay() {
    const r = this.replayShot;
    this.replay = {
      saved: this.world.snapshot(),
      heading: this.heading,
      hadOrbit: !!this.rig.orbit,
      tool: this.tool,
      t: 0,
      acc: 0,
      struck: false,
      stillFor: 0,
    };
    this.setTool(null);
    this.world.restore(r.pre);
    this.world.events.length = 0;
    this.heading = r.heading;
    this.phase = 'replay';
    if (!this.rig.orbit) this.rig.enterOrbit(REPLAY_SPIN);
    this.hud.setPressed('btn-replay', true);
    this.hud.setHint('Replay · half speed · tap replay again or Esc to stop', 0);
  }

  updateReplay(dt) {
    const rp = this.replay;
    const w = this.world;
    rp.t += dt;
    if (!rp.struck) {
      if (rp.t < 0.4) return;
      rp.struck = true;
      w.applyStrike(0, { ...this.replayShot.strike });
      this.sound.hit('cue', this.replayShot.cueSpeed);
    }
    rp.acc += dt * REPLAY_SPEED;
    const h = w.params.timeStep;
    let n = 0;
    while (rp.acc >= h && n < MAX_STEPS_PER_FRAME) {
      w.step(h);
      rp.acc -= h;
      n++;
    }
    if (n === MAX_STEPS_PER_FRAME) rp.acc = 0;
    // sounds and dust only: a replay is never judged again
    const now = w.time;
    for (const e of w.events) {
      if (e.type === 'strike') continue;
      const b = e.a !== undefined ? w.ball(e.a) : null;
      this.sound.hit(e.type, e.speed || 0, { offset: (e.time - now) / REPLAY_SPEED, x: e.x !== undefined ? e.x : b ? b.x : 0 });
      if (this.particles) this.eventParticles(e);
    }
    w.events.length = 0;
    if (!w.isMoving()) {
      rp.stillFor += dt;
      if (rp.stillFor > 0.7) this.endReplay();
    }
  }

  endReplay() {
    const rp = this.replay;
    if (!rp) return;
    this.replay = null;
    this.world.restore(rp.saved);
    this.world.events.length = 0;
    this.heading = rp.heading;
    this.phase = 'aim';
    if (!rp.hadOrbit) this.rig.exitOrbit();
    this.hud.setPressed('btn-replay', false);
    this.hud.setHint('');
    this.setTool(this.rules && this.rules.ballInHand ? 'place' : rp.tool);
  }

  /** Show the replay button only when a replay can start (or is running). */
  updateReplayButton() {
    const replaying = this.phase === 'replay';
    const show = replaying || this.canReplay();
    const key = `${show}|${replaying}`;
    if (key !== this._replayBtn) {
      this._replayBtn = key;
      this.hud.showReplayButton(show, replaying);
    }
  }

  applyPhysicsSettings() {
    // online, both phones must run the host's physics: apply after the match
    if (this.net) return;
    this.world.setParams(this.settings.physics);
  }

  // ---------------------------------------------------------- online match
  /*
   * Protocol (JSON over the direct data channel, see net/online.js):
   *   start  {game, names, breaker, snap, params, rules[, resume]}  host → guest
   *   aim    {h, p, pl, tx, ty, el, cue, cp}          live aiming, ~14 per second
   *   shot   {pre, h, p, tx, ty, el, cp}              the shooter struck the ball
   *   result {seq, snap, rules, out}                  shooter's judged outcome
   *   state  {seq, snap, rules, turn}                 after a rule decision
   *   sync   {seq, snap, rules, turn}                 after a reconnect
   *   rematch                                         guest asks the host for a new rack
   * The player at the table is authoritative: the other phone replays the
   * shot for the picture, then snaps to the shooter's final positions, so
   * the two tables can never drift apart.
   */
  beginOnline(link, seat, names, breaker, game = 'eight') {
    this.gameType = game;
    const own = this.net ? this.net.ownParams : { ...this.world.params };
    this.ai = null;
    this.aiAim = null;
    this.aiToken++;
    this.net = { link, seat, seq: 0, ownParams: own, remoteAim: null, pendingResult: null, queuedShot: null, aimAt: 0, aimKey: '', resultTimer: 0 };
    this.netRemoteShot = false;
    this.mode = '2p';
    this.matchNames = names;
    this.rules = makeRules(game, names, breaker);
    this.blocked = false;
    this.pulling = false;
    this.clearDrill();
    this.rerack();
    this.hud.hideMatchOverlays();
    this.hud.setMode('2p', game);
    this.hud.setMatchTag(game === 'nine' ? 'Online · 9-Ball' : 'Online', true);
  }

  /** Host: deal a rack and start (or restart) the match on both phones. */
  netHostStart(link, names, breaker = 0) {
    const game = this.gameType || 'eight';
    this.beginOnline(link, 0, names, breaker, game);
    link.send({ t: 'start', game, names, breaker, snap: this.world.snapshot(), params: { ...this.world.params }, rules: plainRules(this.rules) });
    this.beginTurn({ reasons: ['Break — cue ball in hand behind the head string'], first: true });
  }

  /**
   * Host: a friend joined a match that is already running (they reloaded the
   * page or restarted the app, so their phone has no game). Hand them the
   * table as it stands instead of a fresh rack.
   */
  netResume() {
    const n = this.net;
    if (!n || n.seat !== 0) return;
    n.link.send({
      t: 'start',
      resume: true,
      game: this.rules.type || 'eight',
      names: this.matchNames,
      breaker: this.rules.breaker,
      seq: n.seq,
      snap: this.world.snapshot(),
      params: { ...this.world.params },
      rules: plainRules(this.rules),
      turn: this.lastTurn || { reasons: [''] },
    });
  }

  /** Guest: the host dealt a rack, or handed over a match in progress. */
  netStart(link, m) {
    this.beginOnline(link, 1, m.names, m.breaker, m.game || 'eight');
    this.world.setParams(m.params);
    if (m.resume) {
      this.applyNetState({ seq: m.seq || 0, snap: m.snap, rules: m.rules, turn: m.turn });
      return;
    }
    this.world.restore(m.snap);
    Object.assign(this.rules, m.rules);
    this.beginTurn({ reasons: ['Break — cue ball in hand behind the head string'], first: true });
  }

  leaveOnline() {
    if (!this.net) return;
    const n = this.net;
    this.net = null;
    this.netRemoteShot = false;
    clearTimeout(n.resultTimer);
    n.link.close();
    this.world.setParams(this.settings.physics);
  }

  netMessage(m) {
    const n = this.net;
    if (!n) return;
    if (this.phase === 'replay' && m.t !== 'aim') this.endReplay();
    if (m.t === 'aim') n.remoteAim = m;
    else if (m.t === 'shot') {
      if (this.phase === 'aim' && !this.blocked) this.applyRemoteShot(m);
      else n.queuedShot = m;
    } else if (m.t === 'result') {
      if (this.phase === 'stroke' || this.phase === 'rolling') {
        // let the replay finish; snap to the result if it runs long
        n.pendingResult = m;
        clearTimeout(n.resultTimer);
        n.resultTimer = setTimeout(() => this.net && this.net.pendingResult === m && this.applyRemoteResult(m), 5000);
      } else this.applyRemoteResult(m);
    } else if (m.t === 'state') this.applyNetState(m);
    else if (m.t === 'sync') {
      if (m.seq > n.seq) this.applyNetState(m);
    } else if (m.t === 'rematch') {
      if (n.seat === 0 && this.rules && this.rules.winner !== null) this.netHostStart(n.link, this.matchNames, 1 - this.rules.breaker);
    }
  }

  netSendState(kind) {
    const n = this.net;
    if (!n) return;
    if (kind === 'state') n.seq++;
    n.link.send({ t: kind, seq: n.seq, snap: this.world.snapshot(), rules: plainRules(this.rules), turn: this.lastTurn || { reasons: [''] } });
  }

  applyNetState(m) {
    if (this.pocketCam) this.endPocketCam();
    const n = this.net;
    n.seq = m.seq;
    n.pendingResult = null;
    n.queuedShot = null;
    this.netRemoteShot = false;
    this.world.restore(m.snap);
    Object.assign(this.rules, m.rules);
    this.phase = 'aim';
    this.stroke = null;
    this.blocked = false;
    this.hud.hideMatchOverlays();
    this.hud.setHint('');
    if (this.rules.winner !== null) return;
    this.beginTurn(m.turn);
  }

  applyRemoteShot(m) {
    this.world.restore(m.pre);
    this.heading = m.h;
    this.hud.setTip(m.tx, m.ty);
    this.hud.setElevation(m.el);
    if (m.cp !== null && m.cp !== undefined) this.rules.calledPocket = m.cp;
    this.net.remoteAim = null;
    this.pulling = false;
    this.netRemoteShot = true;
    this.shoot(m.p, true);
    this.hud.setPower(0);
  }

  applyRemoteResult(m) {
    if (this.pocketCam) this.endPocketCam();
    const n = this.net;
    clearTimeout(n.resultTimer);
    n.pendingResult = null;
    n.seq = m.seq;
    this.netRemoteShot = false;
    this.world.restore(m.snap);
    Object.assign(this.rules, m.rules);
    this.phase = 'aim';
    this.stroke = null;
    // the friend's shot can still be replayed if the result arrived before our replay of it ended
    if (this.replayShot && !this.replayShot.post) this.replayShot.post = this.world.snapshot();
    this.hud.setHint('');
    this.applyOutcome(m.out);
  }

  /** Stream our aim to the friend; show theirs while they are at the table. */
  updateOnline(dt) {
    const n = this.net;
    if (n.queuedShot && this.phase === 'aim' && !this.blocked) {
      const m = n.queuedShot;
      n.queuedShot = null;
      this.applyRemoteShot(m);
      return;
    }
    if (this.phase !== 'aim' || !this.rules) return;
    if (!this.remoteTurn) {
      if (this.blocked) return;
      const now = performance.now();
      if (now - n.aimAt < 70) return;
      const cb = this.cueBall;
      const cue = this.rules.ballInHand && cb ? [cb.x, cb.y] : null;
      const msg = { t: 'aim', h: this.heading, p: this.hud.power, pl: this.pulling ? 1 : 0, tx: this.hud.tipX, ty: this.hud.tipY, el: this.userElevation, cue, cp: this.rules.calledPocket };
      const key = `${msg.h.toFixed(4)}|${msg.p.toFixed(3)}|${msg.pl}|${msg.tx.toFixed(2)}|${msg.ty.toFixed(2)}|${msg.el}|${cue ? cue[0].toFixed(3) + ',' + cue[1].toFixed(3) : ''}|${msg.cp}`;
      if (key === n.aimKey && now - n.aimAt < 1000) return;
      n.aimKey = key;
      n.aimAt = now;
      n.link.send(msg);
      return;
    }
    const a = n.remoteAim;
    if (!a) return;
    // glide toward the friend's heading so 14 updates a second look smooth
    let d = a.h - this.heading;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    this.heading += Math.abs(d) < 1e-4 ? d : d * Math.min(1, dt * 16);
    if (Math.abs(this.hud.power - a.p) > 1e-4) this.hud.setPower(a.p);
    this.pulling = !!a.pl;
    if (this.hud.tipX !== a.tx || this.hud.tipY !== a.ty) this.hud.setTip(a.tx, a.ty);
    if (this.userElevation !== a.el) this.hud.setElevation(a.el);
    if (a.cue && this.rules.ballInHand) {
      const cb = this.cueBall;
      if ((Math.abs(cb.x - a.cue[0]) > 1e-4 || Math.abs(cb.y - a.cue[1]) > 1e-4 || !cb.onTable) && this.world.isFreeSpot(a.cue[0], a.cue[1], 0)) cb.place(a.cue[0], a.cue[1], this.R);
    }
    if (a.cp !== this.rules.calledPocket && a.cp !== null && a.cp !== undefined) {
      this.rules.calledPocket = a.cp;
      const p = this.geom.pockets.find((q) => q.id === a.cp);
      this.pocketMarker && this.pocketMarker(p || null);
    }
  }
}

/** Rules state as plain data (for messages). */
function plainRules(r) {
  return JSON.parse(JSON.stringify(r));
}
