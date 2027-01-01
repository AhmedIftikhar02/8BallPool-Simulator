import { PARAM_META, DEFAULT_PARAMS } from '../physics/constants.js';
import { DRILLS, drillKey } from '../game/drills.js';
import { getStats, resetStats, getSetups, deleteSetup } from '../game/practice-store.js';
import { fitRollingResistance, fitCushionRestitution } from '../game/calibration.js';
import { makeBackupCode, readBackupCode, applyBackup, profileSummary } from '../game/backup.js';
import { profile, levelFromXp, markBackedUp } from '../game/progress.js';

const $ = (id) => document.getElementById(id);

// same colours as the balls on the table (render/textures.js BALL_COLORS)
const BALL_DOT = { 1: '#ffcc00', 2: '#1747c9', 3: '#d0141f', 4: '#5a2d91', 5: '#ff6400', 6: '#0b7a43', 7: '#7d1f2b' };
const IVORY = '#f3efe4';

/**
 * DOM HUD: power pull, cue-tip (spin) control, fine aim wheel, menus and
 * settings. It reports intent through callbacks and never touches physics.
 */
export class Hud {
  constructor(callbacks) {
    this.cb = callbacks;
    this.power = 0;
    this.tipX = 0;
    this.tipY = 0;
    this.elevation = 4;
    this.maxTip = 0.5;
    this.fineOffset = 0;
    this.bindPower();
    this.bindSpin();
    this.bindFine();
    this.bindButtons();
    this.drawSpin();
    this.drawFine();
  }

  // ---------------------------------------------------------------- power
  bindPower() {
    const el = $('power');
    const track = el.querySelector('.power-track');
    let active = null;
    // Relative pull: wherever you grab the panel, dragging down draws the
    // cue back from there (the cue never jumps to the finger). A full pull is
    // 85 % of the track, so full power is reachable on short screens too.
    const valueAt = (y) => {
      const r = track.getBoundingClientRect();
      return Math.max(0, Math.min(1, active.startPull + (y - active.y0) / (r.height * 0.85)));
    };
    el.addEventListener('pointerdown', (e) => {
      if (!this.cb.canShoot()) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.remove('striking');
      active = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, startPower: this.power, startPull: 0 };
      this.setPower(0);
      this.cb.onPowerStart();
    });
    el.addEventListener('pointermove', (e) => {
      if (!active || e.pointerId !== active.id) return;
      if (Math.abs(e.clientY - active.y0) > 6) active.moved = true;
      const cancel = Math.abs(e.clientX - active.x0) > 90;
      el.classList.toggle('cancel', cancel);
      this.setPower(valueAt(e.clientY));
      this.cb.onPowerChange(this.power, cancel);
    });
    const end = (e) => {
      if (!active || e.pointerId !== active.id) return;
      const cancel = el.classList.contains('cancel') || !active.moved || this.power < 0.015;
      el.classList.remove('cancel');
      if (cancel && !active.moved) this.setPower(active.startPower);
      active = null;
      this.cb.onPowerRelease(cancel);
      if (!cancel) {
        // the cue snaps forward into the ball; the number keeps the shot's power
        el.classList.add('striking');
        $('power-cue').style.setProperty('--pull', '0');
        $('power-track').style.setProperty('--pull', '0');
        clearTimeout(this._strikeT);
        this._strikeT = setTimeout(() => el.classList.remove('striking'), 200);
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', (e) => {
      if (active) el.classList.add('cancel');
      end(e);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') this.nudgePower(0.02);
      else if (e.key === 'ArrowUp') this.nudgePower(-0.02);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }

  nudgePower(d) {
    this.setPower(this.power + d);
    this.cb.onPowerChange(this.power, false);
  }

  setPower(p) {
    this.power = Math.max(0, Math.min(1, p));
    $('power-fill').style.height = `${(this.power * 100).toFixed(1)}%`;
    $('power-track').style.setProperty('--pull', this.power.toFixed(3));
    $('power-cue').style.removeProperty('--pull');
    $('power-value').textContent = Math.round(this.power * 100);
    $('power').setAttribute('aria-valuenow', String(Math.round(this.power * 100)));
  }

  setSpeedText(t) {
    // Called every frame while aiming: touch the DOM only when it changes.
    if (t === this._speedText) return;
    this._speedText = t;
    $('power-speed').textContent = t;
  }

  // ----------------------------------------------------------------- spin
  bindSpin() {
    const open = () => {
      if (!this.cb.canEditSpin()) return;
      $('spin-editor').hidden = false;
      this.drawSpin();
    };
    $('spin').addEventListener('click', open);
    $('spin').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    const close = () => ($('spin-editor').hidden = true);
    $('spin-close').addEventListener('click', close);
    // A tap anywhere outside the card closes it (on release, so the tap does
    // not fall through to the table and start aiming).
    let outside = false;
    $('spin-editor').addEventListener('pointerdown', (e) => (outside = e.target === $('spin-editor')));
    $('spin-editor').addEventListener('click', (e) => {
      if (outside && e.target === $('spin-editor')) close();
      outside = false;
    });
    $('spin-reset').addEventListener('click', () => this.setTip(0, 0));
    $('elev').addEventListener('input', (e) => this.setElevation(parseFloat(e.target.value)));

    const big = $('spin-big');
    let dragging = false;
    const fromEvent = (e) => {
      const r = big.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 2 - 1;
      const y = -(((e.clientY - r.top) / r.height) * 2 - 1);
      // canvas draws the ball with radius 0.9 of the half-size
      this.setTip(x / 0.9, y / 0.9);
    };
    big.addEventListener('pointerdown', (e) => {
      dragging = true;
      big.setPointerCapture(e.pointerId);
      fromEvent(e);
    });
    big.addEventListener('pointermove', (e) => dragging && fromEvent(e));
    big.addEventListener('pointerup', () => (dragging = false));
    big.addEventListener('dblclick', () => this.setTip(0, 0));
  }

  setTip(x, y) {
    const m = Math.hypot(x, y);
    if (m > this.maxTip) {
      x *= this.maxTip / m;
      y *= this.maxTip / m;
    }
    this.tipX = x;
    this.tipY = y;
    this.drawSpin();
    this.cb.onTipChange(x, y);
  }

  setElevation(deg) {
    this.elevation = deg;
    $('elev').value = String(deg);
    $('elev-val').textContent = `${deg.toFixed(1).replace(/\.0$/, '')}°`;
    this.cb.onElevationChange(deg);
  }

  /** Show the actual elevation used (may be raised to clear the rail). */
  showElevation(actualDeg) {
    $('elev-text').textContent = `Elevation ${actualDeg.toFixed(0)}°`;
  }

  drawSpin() {
    for (const [id, big] of [
      ['spin-small', false],
      ['spin-big', true],
    ]) {
      const c = $(id);
      const g = c.getContext('2d');
      const s = c.width;
      const r = s * 0.45;
      g.clearRect(0, 0, s, s);
      const grad = g.createRadialGradient(s * 0.4, s * 0.36, r * 0.1, s / 2, s / 2, r);
      grad.addColorStop(0, '#fbf8ef');
      grad.addColorStop(1, '#bdb7a6');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(s / 2, s / 2, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,.25)';
      g.lineWidth = s * 0.006;
      g.beginPath();
      g.moveTo(s / 2 - r, s / 2);
      g.lineTo(s / 2 + r, s / 2);
      g.moveTo(s / 2, s / 2 - r);
      g.lineTo(s / 2, s / 2 + r);
      g.stroke();
      if (big) {
        g.setLineDash([s * 0.02, s * 0.015]);
        g.strokeStyle = 'rgba(160,40,30,.55)';
        g.lineWidth = s * 0.006;
        g.beginPath();
        g.arc(s / 2, s / 2, r * this.maxTip, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.font = `600 ${s * 0.04}px Inter, sans-serif`;
        g.textAlign = 'center';
        g.fillText('TOP', s / 2, s / 2 - r * 0.78);
        g.fillText('DRAW', s / 2, s / 2 + r * 0.86);
      }
      const px = s / 2 + this.tipX * r;
      const py = s / 2 - this.tipY * r;
      g.fillStyle = '#b3262c';
      g.beginPath();
      g.arc(px, py, s * (big ? 0.035 : 0.07), 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,.8)';
      g.lineWidth = s * 0.008;
      g.stroke();
    }
    $('spin-text').textContent = describeTip(this.tipX, this.tipY);
    $('sr-side').textContent = `${this.tipX >= 0 ? '+' : '−'}${Math.abs(this.tipX).toFixed(2)} R`;
    $('sr-height').textContent = `${this.tipY >= 0 ? '+' : '−'}${Math.abs(this.tipY).toFixed(2)} R`;
  }

  // ------------------------------------------------------------- fine aim
  bindFine() {
    const el = $('fine');
    let last = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      last = e.clientX;
    });
    el.addEventListener('pointermove', (e) => {
      if (last === null) return;
      const dx = e.clientX - last;
      last = e.clientX;
      this.fineOffset += dx;
      this.drawFine();
      this.cb.onFineAim(dx);
    });
    const end = () => (last = null);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  drawFine() {
    const c = $('fine-canvas');
    const g = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    g.clearRect(0, 0, w, h);
    const spacing = 12;
    const off = ((this.fineOffset * 2) % spacing + spacing) % spacing;
    for (let x = -spacing; x < w + spacing; x += spacing) {
      const xx = x + off;
      const d = Math.abs(xx - w / 2) / (w / 2);
      g.strokeStyle = `rgba(232,222,196,${0.5 * (1 - d * d)})`;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(xx, h * 0.28);
      g.lineTo(xx, h * 0.72);
      g.stroke();
    }
    g.fillStyle = '#c9a45c';
    g.fillRect(w / 2 - 1.5, h * 0.15, 3, h * 0.7);
  }

  // -------------------------------------------------------------- buttons
  bindButtons() {
    const on = (id, fn) => $(id).addEventListener('click', fn);
    this.bindLongPressLabels();
    on('btn-pause', () => this.cb.onPause());
    on('btn-rerack', () => this.cb.onRerack());
    on('btn-undo', () => this.cb.onUndo());
    on('btn-place', () => this.cb.onTogglePlace());
    on('btn-edit', () => this.cb.onToggleEdit());
    on('btn-camera', () => this.cb.onToggleCamera());
    on('btn-orbit', () => this.cb.onToggleOrbit());
    on('btn-replay', () => this.cb.onReplay());
    on('replay-chip', () => this.cb.onReplay());
    on('btn-more', () => ($('more-sheet').hidden ? this.openMore() : this.closeMore()));
    // a tap anywhere else closes the More menu
    document.addEventListener(
      'pointerdown',
      (e) => {
        if ($('more-sheet').hidden) return;
        if (e.target.closest('#more-sheet, #btn-more')) return;
        this.closeMore();
      },
      true
    );
    on('menu-practice', () => this.cb.onStartPractice());
    on('btn-drills', () => this.openDrills());
    on('pause-guide', () => this.showGuide());
    on('guide-close', () => ($('guide').hidden = true));
    on('guide-ok', () => ($('guide').hidden = true));
    on('drills-close', () => ($('drills').hidden = true));
    on('db-reset', () => this.cb.onDrillReset());
    on('db-next', () => this.cb.onDrillNext());
    on('db-exit', () => this.cb.onDrillExit());
    document.querySelectorAll('.dtab').forEach((t) =>
      t.addEventListener('click', () => {
        document.querySelectorAll('.dtab').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
        this.renderDrills(t.dataset.dtab);
      })
    );
    // ---- game type (8-ball / 9-ball), remembered across the three setups
    const gameNotes = {
      eight: 'WPA 8-ball. Only the 8-ball is called. Fouls give ball in hand anywhere.',
      nine: 'WPA 9-ball. Hit the lowest ball first; pot the 9 to win. Fouls give ball in hand, three in a row lose.',
    };
    this.showGame = (g) => {
      document.querySelectorAll('.game-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.game === g)));
      document.querySelectorAll('.game-note').forEach((n) => (n.textContent = gameNotes[g]));
    };
    document.querySelectorAll('.game-seg button').forEach((b) =>
      b.addEventListener('click', () => {
        this.showGame(b.dataset.game);
        this.cb.onSettingsChange({ gameType: b.dataset.game });
      })
    );
    this.selectedGame = () => document.querySelector('.game-seg button[aria-pressed="true"]')?.dataset.game || 'eight';
    on('menu-play', () => {
      this.showGame(this.cb.getSettings().gameType || 'eight');
      const me = this.cb.getSettings().playerName;
      if (me && $('name-0').value === 'Player 1') $('name-0').value = me;
      $('setup').hidden = false;
      setTimeout(() => $('name-0').focus(), 50);
    });
    on('setup-close', () => ($('setup').hidden = true));
    // ---- vs computer
    const levelNotes = {
      easy: 'Rookie: picks simple shots and misses now and then.',
      medium: 'Pro: plans its shots like a solid club player, sometimes leaves you a chance.',
      hard: 'Legend: checks dozens of shots on the real physics, uses spin for position and rarely misses.',
    };
    const showLevel = (lv) => {
      document.querySelectorAll('.ai-levels button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === lv)));
      $('ai-level-note').textContent = levelNotes[lv];
    };
    on('menu-ai', () => {
      const s = this.cb.getSettings();
      $('ai-name').value = s.playerName || 'Player 1';
      showLevel(s.aiLevel || 'medium');
      this.showGame(s.gameType || 'eight');
      $('ai-setup').hidden = false;
    });
    on('ai-close', () => ($('ai-setup').hidden = true));
    document.querySelectorAll('.ai-levels button').forEach((b) => b.addEventListener('click', () => showLevel(b.dataset.level)));
    $('ai-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('ai-name').value.trim() || 'Player 1';
      const level = document.querySelector('.ai-levels button[aria-pressed="true"]')?.dataset.level || 'medium';
      this.cb.onSettingsChange({ aiLevel: level, playerName: name });
      $('ai-setup').hidden = true;
      this.cb.onStartAiMatch(name, level, this.selectedGame());
    });
    $('setup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const n0 = $('name-0').value.trim() || 'Player 1';
      const n1 = $('name-1').value.trim() || 'Player 2';
      $('setup').hidden = true;
      this.cb.onStartMatch([n0, n1], this.selectedGame());
    });
    on('go-menu', () => {
      $('gameover').hidden = true;
      this.cb.onMainMenu();
    });
    on('menu-settings', () => this.openSettings());
    if ($('menu-stats')) on('menu-stats', () => this.openStats());
    on('stats-close', () => ($('stats').hidden = true));
    on('stats-done', () => ($('stats').hidden = true));
    on('stats-reset', () => {
      const b = $('stats-reset');
      if (b.dataset.armed) {
        delete b.dataset.armed;
        b.textContent = 'Reset stats';
        this.cb.resetStats();
        this.openStats();
        return;
      }
      b.dataset.armed = '1';
      b.textContent = 'Tap again to reset';
      setTimeout(() => {
        delete b.dataset.armed;
        b.textContent = 'Reset stats';
      }, 3000);
    });
    on('pause-resume', () => this.cb.onResume());
    on('pause-settings', () => this.openSettings());
    on('pause-menu', () => {
      // Leaving a live match throws it away: ask first (practice just goes).
      const live = this.cb.matchLive && this.cb.matchLive();
      if (!live) return this.cb.onMainMenu();
      $('pause-confirm-text').textContent =
        live === 'online' ? 'Leave the online match? Your friend will see that you left.' : 'Leave this match? It will not be saved.';
      $('pause-main').hidden = true;
      $('pause-confirm').hidden = false;
      $('pause-stay').focus();
    });
    on('pause-stay', () => {
      $('pause-confirm').hidden = true;
      $('pause-main').hidden = false;
    });
    on('pause-leave', () => this.cb.onMainMenu());
    on('settings-close', () => this.closeSettings());
    on('settings-done', () => this.closeSettings());
    on('rotate-dismiss', () => document.body.classList.add('allow-portrait'));
    const settingsTabs = document.querySelectorAll('#settings .tab[data-tab]');
    settingsTabs.forEach((t) =>
      t.addEventListener('click', () => {
        settingsTabs.forEach((x) => x.setAttribute('aria-selected', String(x === t)));
        this.renderSettings(t.dataset.tab);
      })
    );
  }

  showReplayButton(v, replaying = false) {
    this._replaying = replaying;
    $('btn-replay').hidden = !v;
    // the phone chip is a shortcut, not a fixture: it goes after a few seconds
    // or at the next touch (Replay stays in the ... menu)
    clearTimeout(this._replayT);
    $('replay-chip').hidden = !v;
    if (v && !replaying) this._replayT = setTimeout(() => this.hideReplayChip(), 6000);
  }

  hideReplayChip() {
    clearTimeout(this._replayT);
    if (!this._replaying) $('replay-chip').hidden = true; // during a replay it is the stop button
  }

  // ------------------------------------------------- compact layout: More menu
  /** Practice tools and less used actions, in one menu on phones. */
  openMore() {
    const sheet = $('more-sheet');
    sheet.innerHTML = '';
    const icon = (id) => {
      const svg = $(id) && $(id).querySelector('svg');
      return svg ? svg.cloneNode(true) : null;
    };
    const item = (label, iconId, action, { disabled = false, pressed = null } = {}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      const svg = icon(iconId);
      if (svg) b.append(svg);
      b.append(el('span', '', label));
      b.disabled = disabled;
      if (pressed !== null) b.setAttribute('aria-pressed', String(pressed));
      b.addEventListener('click', () => {
        this.closeMore();
        action();
      });
      sheet.append(b);
    };
    const click = (id) => () => $(id).click();
    const pressed = (id) => $(id).getAttribute('aria-pressed') === 'true';
    if (this.cb.isPractice()) {
      item('Drills', 'btn-drills', click('btn-drills'));
      item('Re-rack', 'btn-rerack', click('btn-rerack'));
      item('Repeat shot', 'btn-undo', click('btn-undo'));
      item('Move cue ball', 'btn-place', click('btn-place'), { pressed: pressed('btn-place') });
      item('Arrange balls', 'btn-edit', click('btn-edit'), { pressed: pressed('btn-edit') });
    }
    item('Replay', 'btn-replay', () => this.cb.onReplay(), { disabled: !this.cb.canReplay() });
    item('360° view', 'btn-orbit', click('btn-orbit'), { pressed: pressed('btn-orbit') });
    item('Spin & elevation', 'spin-ico', () => $('spin').click());
    item('Settings', 'settings-ico', () => this.openSettings());
    if (!this.cb.isPractice()) item('How to play', 'guide-ico', () => this.showGuide());
    sheet.hidden = false;
    $('btn-more').setAttribute('aria-expanded', 'true');
  }

  closeMore() {
    $('more-sheet').hidden = true;
    $('btn-more').setAttribute('aria-expanded', 'false');
  }

  /** Small label at the left of the compact scoreboard: game / online / 2 players. */
  setMatchTag(text, online = false) {
    const t = $('sb-tag');
    t.textContent = text;
    t.classList.toggle('online', online);
  }

  /** The AI or the friend is playing: the local controls step back. */
  setWaiting(v) {
    document.body.classList.toggle('waiting', v);
  }

  setPressed(id, v) {
    $(id).setAttribute('aria-pressed', String(!!v));
  }

  showHud(v) {
    $('hud').hidden = !v;
  }

  showMenu(v) {
    $('menu').hidden = !v;
    if (v && this.onHome) this.onHome();
  }

  showPause(v) {
    $('pause').hidden = !v;
    $('pause-main').hidden = false;
    $('pause-confirm').hidden = true;
  }

  /**
   * Hint line above the aim wheel. It clears itself after `ms` (default 6 s)
   * or as soon as the player touches the table, so nothing stays on screen
   * longer than it helps. ms = 0 keeps it (waiting states, a required action).
   */
  setHint(t, ms = 6000) {
    clearTimeout(this._hintT);
    $('hint').textContent = t || '';
    this._hintSticky = !!t && ms === 0;
    if (t && ms > 0) this._hintT = setTimeout(() => ($('hint').textContent = ''), ms);
  }

  /** The player started doing something: a passing hint has done its job. */
  dismissHint() {
    if (!this._hintSticky && $('hint').textContent) {
      clearTimeout(this._hintT);
      $('hint').textContent = '';
    }
    this.hideReplayChip();
  }

  toast(text, ms = 1800) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------------------------------------------------------------- guide
  /** Controls guide, written for the input the player is actually using. */
  showGuide() {
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const rows = touch
      ? [
          ['Aim', 'Drag on the table. Double-tap a spot to aim straight at it.'],
          ['Fine aim', 'Drag the ridged wheel at the bottom.'],
          ['Shoot', 'Pull the power bar down to draw the cue back, release to strike. Slide sideways off the bar to cancel.'],
          ['Spin', 'Tap the cue ball at the bottom corner to set the tip position and cue elevation.'],
          ['Camera', 'Pinch to zoom. The View button (top right) switches aim, table and 360° view; in 360°, drag to look around, double-tap to go back.'],
          ['More', 'The ⋯ button (top right): replay the last shot, 360° view, spin, settings, and in practice drills, re-rack, move or arrange balls and repeat the shot.'],
        ]
      : [
          ['Aim', 'Drag on the table, or <kbd>←</kbd> <kbd>→</kbd> (hold <kbd>Shift</kbd> for fine steps). Double-click a spot to aim at it.'],
          ['Fine aim', 'Drag the ridged wheel at the bottom.'],
          ['Shoot', 'Drag the power bar down and release, or set power with <kbd>W</kbd> <kbd>S</kbd> and press <kbd>Space</kbd>.'],
          ['Spin', 'Click the cue ball at the bottom left to set the tip position and cue elevation.'],
          ['Camera', 'Scroll or <kbd>↑</kbd> <kbd>↓</kbd> to zoom. <kbd>C</kbd> table view · <kbd>O</kbd> 360° view (or right-drag) · <kbd>P</kbd> replay the last shot.'],
          ['Practice', '<kbd>R</kbd> reset · <kbd>U</kbd> repeat shot · <kbd>B</kbd> move cue ball · <kbd>E</kbd> arrange balls · <kbd>N</kbd> next drill · <kbd>?</kbd> this guide'],
        ];
    const dl = $('guide-list');
    dl.innerHTML = '';
    for (const [k, v] of rows) {
      dl.append(el('dt', '', k));
      const dd = el('dd');
      dd.innerHTML = v; // static, trusted strings above
      dl.append(dd);
    }
    $('guide').hidden = false;
    try {
      localStorage.setItem('pool-sim-guide-seen', '1');
    } catch {
      /* ignore */
    }
  }

  maybeShowGuide() {
    let seen = false;
    try {
      seen = localStorage.getItem('pool-sim-guide-seen') === '1';
    } catch {
      seen = false;
    }
    if (!seen) this.showGuide();
  }

  // --------------------------------------------------------------- drills
  showDrillBar(prep, stat) {
    const bar = $('drillbar');
    bar.hidden = !prep;
    if (!prep) return;
    $('db-name').textContent = prep.drill.name;
    $('db-var').textContent = prep.label;
    $('db-next').hidden = false;
    $('db-reset').hidden = false;
    const s = stat || { attempts: 0, made: 0, streak: 0, best: 0 };
    const pct = s.attempts ? ` (${Math.round((s.made / s.attempts) * 100)}%)` : '';
    $('db-stats').textContent = `${s.made}/${s.attempts} made${pct} · streak ${s.streak} · best ${s.best}`;
    this.setHint(prep.drill.tip);
  }

  /** The drill bar during the daily challenge: no next-variation button. */
  setDailyBar(name, text) {
    $('drillbar').hidden = false;
    $('db-reset').hidden = false;
    $('db-name').textContent = name;
    $('db-var').textContent = '';
    $('db-stats').textContent = text;
    $('db-next').hidden = true;
  }

  /** The drill bar for Trick Shots and Speed Pool. next: show the next-level button. */
  setArcadeBar(name, text, next) {
    $('drillbar').hidden = false;
    $('db-name').textContent = name;
    $('db-var').textContent = '';
    $('db-stats').textContent = text;
    $('db-next').hidden = !next;
    $('db-reset').hidden = !!this.cb.isSpeed && this.cb.isSpeed();
  }

  openDrills(tab = 'drills') {
    if (!this.cb.canEditTable()) return;
    $('drills').hidden = false;
    document.querySelectorAll('.dtab').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.dtab === tab)));
    this.renderDrills(tab);
  }

  renderDrills(tab) {
    const body = $('drills-body');
    body.innerHTML = '';
    const close = () => ($('drills').hidden = true);
    if (tab === 'drills') {
      const stats = getStats();
      for (const d of DRILLS) {
        const row = el('div', 'drill-row');
        row.append(el('h3', '', d.name), el('p', '', d.tip));
        const chips = el('div', 'chips');
        d.variations.forEach((v, i) => {
          const s = stats[drillKey(d.id, i)];
          const chip = el('button', 'chip');
          chip.type = 'button';
          chip.append(el('b', '', v.label), el('span', '', s ? `${s.made}/${s.attempts}` : 'Not tried'));
          chip.addEventListener('click', () => {
            close();
            this.toast('Setting up…', 600);
            // let the toast paint before the zone is simulated
            setTimeout(() => this.cb.onDrill(d.id, i), 30);
          });
          chips.append(chip);
        });
        row.append(chips);
        body.append(row);
      }
      const reset = el('button', 'small-btn', 'Clear all drill stats');
      reset.type = 'button';
      reset.addEventListener('click', () => {
        if (reset.classList.contains('armed')) {
          resetStats();
          this.renderDrills('drills');
        } else {
          reset.classList.add('armed');
          reset.textContent = 'Tap again to clear all stats';
        }
      });
      body.append(reset);
      body.append(el('p', 'note', 'Stats are kept in this browser only.'));
    } else {
      const form = el('form', 'setup-save');
      const input = el('input');
      input.id = 'setup-name';
      input.placeholder = 'Name this table layout';
      input.maxLength = 40;
      const save = el('button', 'btn primary', 'Save');
      save.type = 'submit';
      form.append(input, save);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = input.value.trim() || `Setup ${getSetups().length + 1}`;
        const item = this.cb.onSaveSetup(name);
        if (item) this.toast(`Saved "${item.name}"`);
        else this.toast('Put the cue ball on the table first');
        this.renderDrills('setups');
      });
      body.append(form, el('p', 'note', 'Saves where every ball is right now. Arrange balls with the hand tool first.'));
      const list = getSetups();
      if (!list.length) body.append(el('p', 'note', 'No saved setups yet.'));
      for (const s of list) {
        const item = el('div', 'setup-item');
        const meta = el('div', 'meta');
        meta.append(el('b', '', s.name), el('span', '', `${s.balls.length} object ball${s.balls.length === 1 ? '' : 's'} · ${new Date(s.created).toLocaleDateString()}`));
        const load = el('button', 'small-btn gold', 'Load');
        load.type = 'button';
        load.addEventListener('click', () => {
          close();
          this.cb.onLoadSetup(s);
        });
        const del = el('button', 'small-btn', 'Delete');
        del.type = 'button';
        del.addEventListener('click', () => {
          if (del.classList.contains('armed')) {
            deleteSetup(s.id);
            this.renderDrills('setups');
          } else {
            del.classList.add('armed');
            del.textContent = 'Confirm';
          }
        });
        item.append(meta, load, del);
        body.append(item);
      }
    }
  }

  // ---------------------------------------------------------------- match
  // ------------------------------------------------- icon labels on phones
  /** Name of an icon button for its label: the tooltip text without the keyboard key. */
  iconName(btn) {
    return (btn.getAttribute('title') || btn.getAttribute('aria-label') || '').replace(/\s*\([^)]*\)\s*$/, '');
  }

  /** Touch screens have no hover tooltips: a long press on an icon shows its name (and does not press it). */
  bindLongPressLabels() {
    let timer = 0;
    let start = null;
    let suppress = null;
    const tip = document.createElement('div');
    tip.className = 'icon-tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.append(tip);
    this._iconTip = tip;
    const hideSoon = () => {
      clearTimeout(this._tipHide);
      this._tipHide = setTimeout(() => (tip.hidden = true), 1400);
    };
    document.querySelectorAll('.top-left .icon-btn, .top-right .icon-btn, .drillbar .icon-btn').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') return;
        start = { x: e.clientX, y: e.clientY };
        clearTimeout(timer);
        timer = setTimeout(() => {
          suppress = btn;
          this.placeTip(tip, btn, this.iconName(btn));
          if (navigator.vibrate) navigator.vibrate(8);
        }, 450);
      });
      btn.addEventListener('pointermove', (e) => {
        if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) clearTimeout(timer);
      });
      const end = () => {
        clearTimeout(timer);
        start = null;
        if (!tip.hidden) hideSoon();
      };
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', end);
      btn.addEventListener('pointerleave', end);
      btn.addEventListener('contextmenu', (e) => e.preventDefault()); // no system menu on a long press
      // the long press only showed the name: swallow the click that follows
      btn.addEventListener(
        'click',
        (e) => {
          if (suppress === btn) {
            suppress = null;
            e.stopImmediatePropagation();
            e.preventDefault();
          }
        },
        true
      );
    });
  }

  placeTip(tip, btn, text) {
    tip.textContent = text;
    tip.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = tip.offsetWidth;
    const x = Math.min(window.innerWidth - w - 6, Math.max(6, r.left + r.width / 2 - w / 2));
    tip.style.left = `${x}px`;
    tip.style.top = `${r.bottom + 6}px`;
  }

  /**
   * First time in practice on a touch screen: show every toolbar icon's name
   * for a few seconds, so the icons are learnt once.
   */
  maybeIntroIconLabels() {
    if (!matchMedia('(pointer: coarse)').matches) return;
    try {
      if (localStorage.getItem('pool-sim-icon-labels-seen')) return;
      localStorage.setItem('pool-sim-icon-labels-seen', '1');
    } catch {
      /* storage blocked: show them this time anyway */
    }
    setTimeout(() => {
      // not over the tutorial, a trick or speed pool: keep it for the next plain practice
      if (document.body.classList.contains('arcade')) {
        try {
          localStorage.removeItem('pool-sim-icon-labels-seen');
        } catch {
          /* storage blocked */
        }
        return;
      }
      this.showIconLegend();
    }, 500);
  }

  /** A small card under the toolbar: every visible icon with its name. Tap or wait to close. */
  showIconLegend() {
    document.querySelectorAll('.icon-legend').forEach((n) => n.remove());
    const card = document.createElement('div');
    card.className = 'icon-legend glass';
    card.append(el('p', 'il-head', 'Long-press any icon to see its name'));
    const grid = el('div', 'il-grid');
    document.querySelectorAll('.top-right .icon-btn').forEach((btn) => {
      if (btn.hidden || !btn.offsetParent) return;
      const item = el('div', 'il-item');
      const svg = btn.querySelector('svg');
      if (svg) item.append(svg.cloneNode(true));
      item.append(el('span', '', this.iconName(btn)));
      grid.append(item);
    });
    card.append(grid);
    document.body.append(card);
    const bar = document.querySelector('.top-right').getBoundingClientRect();
    const power = $('power').getBoundingClientRect();
    const right = power.width ? window.innerWidth - power.left + 8 : window.innerWidth - bar.right;
    card.style.top = `${bar.bottom + 8}px`;
    card.style.right = `${Math.max(8, right)}px`;
    const close = () => card.remove();
    card.addEventListener('pointerdown', close);
    setTimeout(close, 6000);
  }

  setMode(mode, game = 'eight') {
    this.closeMore();
    document.body.classList.toggle('body-2p', mode === '2p');
    $('scoreboard').hidden = mode !== '2p';
    $('mode-chip').textContent = mode === '2p' ? (game === 'nine' ? '9-Ball' : '8-Ball') : 'Practice';
    // on phones the mode label shows for a moment, then gets out of the way
    const chip = $('mode-chip');
    chip.classList.remove('gone');
    clearTimeout(this._chipT);
    this._chipT = setTimeout(() => chip.classList.add('gone'), 3500);
    if (mode === 'practice') this.maybeIntroIconLabels();
    this.setHint('');
  }

  updateScoreboard(rules, onTable) {
    if (rules.type === 'nine') return this.updateNineScoreboard(rules, onTable);
    rules.players.forEach((p, i) => {
      const card = $(`p${i}`);
      card.classList.toggle('active', rules.current === i);
      card.querySelector('.p-name').textContent = p.name;
      const onEight = rules.isOnEight(i, onTable);
      card.querySelector('.p-group').textContent = p.group ? (onEight ? 'On the 8' : p.group === 'solids' ? 'Solids' : 'Stripes') : 'Open table';
      const wrap = card.querySelector('.p-balls');
      wrap.innerHTML = '';
      if (!p.group) return;
      const ids = p.group === 'solids' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
      for (const id of ids) {
        const dot = document.createElement('span');
        const color = BALL_DOT[id > 8 ? id - 8 : id];
        dot.className = `pb${id > 8 ? ' stripe' : ''}${onTable.has(id) ? '' : ' gone'}`;
        dot.style.background = id > 8 ? IVORY : color; // stripes: white ball, coloured band
        dot.style.setProperty('--c', color);
        dot.title = `Ball ${id}${onTable.has(id) ? '' : ' (pocketed)'}`;
        wrap.append(dot);
      }
      if (onEight) {
        const e = document.createElement('span');
        e.className = 'pb eight';
        e.title = '8-ball';
        wrap.append(e);
      }
    });
  }

  /** 9-ball: no groups. The shooter's card shows the ball to hit and what is left. */
  updateNineScoreboard(rules, onTable) {
    const low = rules.lowest(onTable);
    rules.players.forEach((p, i) => {
      const card = $(`p${i}`);
      const active = rules.current === i;
      card.classList.toggle('active', active);
      card.querySelector('.p-name').textContent = p.name;
      const fouls = (rules.fouls && rules.fouls[i]) || 0;
      card.querySelector('.p-group').textContent = fouls === 2 ? '2 fouls' : active && low ? `On the ${low}` : '';
      const wrap = card.querySelector('.p-balls');
      wrap.innerHTML = '';
      if (!active) return;
      for (let id = 1; id <= 9; id++) {
        const dot = document.createElement('span');
        const color = BALL_DOT[id > 8 ? id - 8 : id];
        dot.className = `pb${id > 8 ? ' stripe' : ''}${onTable.has(id) ? '' : ' gone'}${id === low ? ' next' : ''}`;
        dot.style.background = id > 8 ? IVORY : color; // stripes: white ball, coloured band
        dot.style.setProperty('--c', color);
        dot.title = `Ball ${id}${onTable.has(id) ? '' : ' (pocketed)'}`;
        wrap.append(dot);
      }
    });
  }

  showHandover(name, reason, sub, onReady) {
    $('ho-name').textContent = name;
    $('ho-reason').textContent = reason;
    $('ho-sub').textContent = reason.toLowerCase().includes(sub.toLowerCase()) ? '' : sub;
    $('handover').hidden = false;
    const btn = $('ho-ready');
    btn.onclick = () => {
      $('handover').hidden = true;
      onReady();
    };
    setTimeout(() => btn.focus(), 50);
  }

  showDecision(who, title, reason, options, onPick) {
    $('dc-who').textContent = `${who} decides`;
    $('dc-title').textContent = title;
    $('dc-reason').textContent = reason;
    const wrap = $('dc-options');
    wrap.innerHTML = '';
    options.forEach(([key, label], i) => {
      const b = el('button', `btn${i === 0 ? ' primary' : ''}`, label);
      b.type = 'button';
      b.addEventListener('click', () => {
        $('decision').hidden = true;
        onPick(key);
      });
      wrap.append(b);
    });
    $('decision').hidden = false;
  }

  showGameOver(winner, reason, onRematch) {
    $('go-name').textContent = `${winner} wins`;
    $('go-reason').textContent = reason;
    $('gameover').hidden = false;
    $('go-rematch').onclick = () => {
      $('gameover').hidden = true;
      onRematch();
    };
  }

  hideMatchOverlays() {
    for (const id of ['handover', 'decision', 'gameover', 'setup', 'ai-setup', 'online', 'netlost', 'pg-pop']) $(id).hidden = true;
  }

  setFps(text) {
    const el = $('fps');
    el.hidden = text === null;
    if (text !== null) el.textContent = text;
  }

  // ---------------------------------------------------------------- stats
  openStats() {
    const s = this.cb.getStats();
    const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '–');
    const wl = (x) => (x.played ? `${x.won}–${x.played - x.won}` : '–');
    const levels = [['easy', 'Rookie'], ['medium', 'Pro'], ['hard', 'Legend']];
    const aiPlayed = levels.reduce((n, [k]) => n + s.ai[k].played, 0);
    const aiWon = levels.reduce((n, [k]) => n + s.ai[k].won, 0);
    const played = aiPlayed + s.online.played;
    const won = aiWon + s.online.won;
    const body = $('stats-body');
    body.innerHTML = '';
    if (!played && !s.local.played && !s.shots) {
      body.append(el('p', 'stat-empty', 'No games yet. Finish a match against the AI or online and your record shows up here.'));
    }
    const tiles = el('div', 'stat-tiles');
    const tile = (value, label) => {
      const t = el('div', 'stat-tile');
      t.append(el('b', '', String(value)), el('span', '', label));
      tiles.append(t);
    };
    tile(played + s.local.played, 'Games played');
    tile(pct(won, played), 'Win rate');
    tile(s.bestStreak, 'Best win streak');
    tile(s.bestRun, 'Best run (balls)');
    tile(s.shots ? (s.pots / s.shots).toFixed(2) : '–', 'Balls per shot');
    tile(s.breaks ? (s.breakPots / s.breaks).toFixed(1) : '–', 'Balls per break');
    body.append(tiles);
    const table = el('table', 'stat-rows');
    const row = (cells, head = false) => {
      const tr = document.createElement('tr');
      for (const c of cells) tr.append(el(head ? 'th' : 'td', '', c));
      table.append(tr);
    };
    row(['Opponent', 'Won–lost', 'Win rate'], true);
    for (const [k, name] of levels) row([`AI · ${name}`, wl(s.ai[k]), pct(s.ai[k].won, s.ai[k].played)]);
    row(['Online friends', wl(s.online), pct(s.online.won, s.online.played)]);
    row(['8-Ball', wl(s.byGame.eight), pct(s.byGame.eight.won, s.byGame.eight.played)]);
    row(['9-Ball', wl(s.byGame.nine), pct(s.byGame.nine.won, s.byGame.nine.played)]);
    row(['2 players, same device', `${s.local.played} played`, '']);
    body.append(table);
    const foot = el('p', 'note', `${s.shots} shots · ${s.fouls} fouls (${pct(s.fouls, s.shots)}) · kept on this device`);
    body.append(foot);
    $('stats').hidden = false;
  }

  // ------------------------------------------------------------- settings
  openSettings() {
    $('settings').hidden = false;
    // Scope to the settings tabs: the practice panel also has .tab buttons
    // (data-dtab), and matching one of those rendered an empty panel.
    const sel = document.querySelector('#settings .tab[data-tab][aria-selected="true"]');
    this.renderSettings(sel ? sel.dataset.tab : 'graphics');
  }

  closeSettings() {
    $('settings').hidden = true;
    this.cb.onSettingsClosed();
  }

  renderSettings(tab) {
    const s = this.cb.getSettings();
    const body = $('settings-body');
    body.innerHTML = '';
    const set = (patch) => this.cb.onSettingsChange(patch);

    const seg = (label, key, options) => {
      const row = el('div', 'row');
      row.append(el('label', '', label));
      const g = el('div', 'seg');
      for (const [val, text] of options) {
        const b = el('button', '', text);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(s[key] === val));
        b.addEventListener('click', () => {
          set({ [key]: val });
          this.renderSettings(tab);
        });
        g.append(b);
      }
      row.append(g);
      body.append(row);
    };
    const range = (label, value, min, max, step, fmt, onInput, id) => {
      const row = el('div', 'row');
      const lab = el('label', '', label);
      lab.htmlFor = id;
      const val = el('span', 'val', fmt(value));
      const inp = el('input');
      inp.type = 'range';
      inp.id = id;
      Object.assign(inp, { min, max, step, value });
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        val.textContent = fmt(v);
        onInput(v);
      });
      row.append(lab, val, inp);
      body.append(row);
    };
    const pct = (v) => `${Math.round(v * 100)}%`;
    const mult = (v) => `${v.toFixed(2)}×`;

    if (tab === 'graphics') {
      seg('Graphics quality', 'quality', [
        ['low', 'Low'],
        ['medium', 'Medium'],
        ['high', 'High'],
      ]);
      body.append(el('p', 'note', 'High: full detail (phones get a mobile-tuned version of it). Medium: lighter materials. Low: no shadows, lowest resolution. The game reloads to apply.'));
      seg('Frame rate limit', 'frameCap', [
        [30, '30'],
        [60, '60'],
        [0, 'Max'],
      ]);
      body.append(el('p', 'note', '60 is the smoothest choice on phones: a 90/120 Hz screen at Max heats the phone until it slows down. 30 saves battery.'));
      seg('Adjust resolution to keep the frame rate smooth', 'autoQuality', [
        [true, 'On'],
        [false, 'Off'],
      ]);
      seg('Frame rate counter', 'showFps', [
        [false, 'Off'],
        [true, 'On'],
      ]);
      seg('Shot speed readout', 'showShotSpeed', [
        [true, 'On'],
        [false, 'Off'],
      ]);
    } else if (tab === 'audio') {
      const onOff = [
        [true, 'On'],
        [false, 'Off'],
      ];
      seg('Sound effects (balls, cue, cushions)', 'sfxOn', onOff);
      if (s.sfxOn !== false) range('Sound effects level', s.sfxVolume, 0, 1, 0.05, pct, (v) => set({ sfxVolume: v }), 'set-sfx');
      seg('Music (lounge jazz)', 'musicOn', onOff);
      if (s.musicOn !== false) range('Music level', s.musicVolume, 0, 1, 0.05, pct, (v) => set({ musicVolume: v }), 'set-music');
      seg('Crowd (applause, reactions)', 'crowdOn', onOff);
      if (s.crowdOn !== false) range('Crowd level', s.crowdVolume, 0, 1, 0.05, pct, (v) => set({ crowdVolume: v }), 'set-crowd');
      seg('Vibration (phones)', 'vibration', [
        [true, 'On'],
        [false, 'Off'],
      ]);
    } else if (tab === 'controls') {
      seg('Aim guide', 'aimGuide', [
        ['none', 'None'],
        ['standard', 'Standard'],
        ['guide', 'Guideline'],
      ]);
      body.append(el('p', 'note', 'None: no line at all, aim by eye like on a real table. Standard: a line to the first ball or cushion. Guideline: also shows the ghost ball, where the object ball goes and where the cue ball glances off (straight-line geometry: spin and speed are up to you).'));
      range('Aim sensitivity (drag on table)', s.aimSensitivity, 0.25, 2.5, 0.05, mult, (v) => set({ aimSensitivity: v }), 'set-aim');
      range('Fine aim sensitivity', s.fineAimSensitivity, 0.25, 3, 0.05, mult, (v) => set({ fineAimSensitivity: v }), 'set-fine');
      range('Camera zoom sensitivity', s.zoomSensitivity, 0.25, 2.5, 0.05, mult, (v) => set({ zoomSensitivity: v }), 'set-zoom');
      seg('Pocket cam (slow-motion close-up when a ball is about to drop)', 'pocketCam', [
        [true, 'On'],
        [false, 'Off'],
      ]);
      seg('Switch to table view after the shot', 'afterShotCamera', [
        ['stay', 'Off'],
        ['overview', 'On'],
      ]);
      seg('Turn handover screen (2 players)', 'turnHandover', [
        [true, 'On'],
        [false, 'Off'],
      ]);
      seg('Power control side', 'powerSide', [
        ['right', 'Right'],
        ['left', 'Left'],
      ]);
      range('Default cue elevation', s.defaultElevation, 0, 15, 0.5, (v) => `${v}°`, (v) => set({ defaultElevation: v }), 'set-elev');
      body.append(el('p', 'note', 'Spin and elevation go back to centre and the default after every shot. "Repeat shot" restores the settings of that shot.'));
      body.append(
        el(
          'p',
          'note',
          'Mouse: drag the table to aim, scroll to zoom, double-click a spot to aim at it. Keys: ← → aim (Shift = fine), W / S power, Space shoot, C table view, U repeat shot, R re-rack, Esc pause. Touch: drag to aim, pinch to zoom, double-tap to aim at a spot.'
        )
      );
    } else if (tab === 'physics') {
      body.append(el('p', 'note', 'Starting values come from published billiards research (see the validation page). Calibrate them on the table you play on with the two tests below, or adjust the sliders by hand.'));
      this.renderCalibration(body, s, set, tab);
      for (const m of PARAM_META) {
        const v = s.physics[m.key];
        const digits = m.step < 0.001 ? 4 : m.step < 0.01 ? 3 : 2;
        range(`${m.label}${m.unit ? ` (${m.unit})` : ''}`, v, m.min, m.max, m.step, (x) => x.toFixed(digits), (x) => set({ physics: { ...this.cb.getSettings().physics, [m.key]: x } }), `phys-${m.key}`);
      }
      const reset = el('button', 'btn', 'Reset physics to defaults');
      reset.type = 'button';
      reset.style.justifyContent = 'center';
      reset.addEventListener('click', () => {
        set({ physics: { ...DEFAULT_PARAMS } });
        this.renderSettings('physics');
      });
      body.append(reset);
    } else if (tab === 'backup') {
      this.renderBackup(body);
    }
  }

  /** Backup tab: copy / share a code with everything saved here, or restore one. */
  renderBackup(body) {
    const p = profile();
    const mine = profileSummary(p, levelFromXp);
    const last = p.backup && p.backup.last ? new Date(p.backup.last).toLocaleDateString() : 'never';
    const wrap = el('div', 'backup');
    wrap.innerHTML = `
      <p class="note">Everything lives only on this phone. Save a backup code (send it to yourself on WhatsApp) and paste it on a new phone to get it all back.</p>
      <div class="backup-actions"><button class="btn primary" type="button" id="bk-copy">Copy backup code</button>${navigator.share ? '<button class="btn" type="button" id="bk-share">Share</button>' : ''}</div>
      <textarea id="bk-code" class="backup-code" readonly rows="2" placeholder="Your code appears here" hidden></textarea>
      <p class="backup-msg" id="bk-msg" role="status"></p>
      <div class="backup-now"><span>On this device</span><b>Level ${mine.level} · ${mine.coins.toLocaleString()} coins · ${mine.stars}★</b><span>Last backup: ${last}</span></div>
      <div class="backup-restore">
        <label for="bk-paste">Restore from a code</label>
        <textarea id="bk-paste" class="backup-code" rows="2" placeholder="Paste a code that starts with PB1-" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
        <button class="btn" type="button" id="bk-restore">Restore</button>
        <div class="backup-confirm" id="bk-confirm" hidden></div>
      </div>`;
    body.append(wrap);
    const msg = (t, bad = false) => {
      const m = wrap.querySelector('#bk-msg');
      m.textContent = t;
      m.classList.toggle('bad', bad);
    };
    const codeBox = wrap.querySelector('#bk-code');
    const getCode = async () => {
      const code = await makeBackupCode();
      codeBox.value = code;
      codeBox.hidden = false;
      markBackedUp();
      return code;
    };
    wrap.querySelector('#bk-copy').addEventListener('click', async () => {
      const code = await getCode();
      let copied = false;
      try {
        await navigator.clipboard.writeText(code);
        copied = true;
      } catch {
        codeBox.select();
        try {
          copied = document.execCommand('copy');
        } catch {
          copied = false;
        }
      }
      msg(copied ? 'Copied. Paste it somewhere safe, like a message to yourself.' : 'Select the code above and copy it.');
    });
    const share = wrap.querySelector('#bk-share');
    if (share)
      share.addEventListener('click', async () => {
        const code = await getCode();
        try {
          await navigator.share({ title: '8 Ball Pool backup', text: `My 8 Ball Pool backup code:\n${code}` });
        } catch {
          /* closed the share sheet */
        }
      });
    wrap.querySelector('#bk-restore').addEventListener('click', async () => {
      const box = wrap.querySelector('#bk-confirm');
      const res = await readBackupCode(wrap.querySelector('#bk-paste').value);
      if (!res.ok) {
        box.hidden = true;
        msg(res.error, true);
        return;
      }
      msg('');
      const now = profileSummary(profile(), levelFromXp);
      const theirs = profileSummary(res.backup.data['pool-sim-profile-v1'], levelFromXp);
      const when = res.backup.at ? new Date(res.backup.at).toLocaleDateString() : '';
      box.innerHTML = `<p>Replace this device's progress (Level ${now.level}, ${now.coins.toLocaleString()} coins) with the backup${when ? ` from ${when}` : ''} (<b>Level ${theirs.level}, ${theirs.coins.toLocaleString()} coins, ${theirs.stars}★</b>)?</p>
        <div class="backup-actions"><button class="btn ghost" type="button" data-bk="no">Cancel</button><button class="btn primary" type="button" data-bk="yes">Restore</button></div>`;
      box.hidden = false;
      box.querySelector('[data-bk=no]').onclick = () => (box.hidden = true);
      box.querySelector('[data-bk=yes]').onclick = () => {
        applyBackup(res.backup);
        box.innerHTML = '<p>Restored. Reloading…</p>';
        setTimeout(() => location.reload(), 400);
      };
    });
  }
}

/** Guided calibration against a real table (stopwatch + tape measure). */
Hud.prototype.renderCalibration = function (body, s, set, tab) {
  const geom = this.cb.getGeometry();
  const box = el('div', 'calib');
  box.append(el('h3', 'calib-h', 'Calibrate from your table'));

  const test = (title, steps, fields, compute) => {
    const card = el('form', 'calib-card');
    card.append(el('b', '', title));
    const ol = el('ol');
    for (const st of steps) ol.append(el('li', '', st));
    card.append(ol);
    const row = el('div', 'calib-inputs');
    const inputs = fields.map(([id, label, unit, step]) => {
      const lab = el('label', 'field');
      lab.append(el('span', '', `${label} (${unit})`));
      const inp = el('input');
      inp.type = 'number';
      inp.inputMode = 'decimal';
      inp.step = step;
      inp.min = '0';
      inp.id = id;
      lab.append(inp);
      row.append(lab);
      return inp;
    });
    card.append(row);
    const out = el('p', 'calib-out');
    const actions = el('div', 'calib-actions');
    const calc = el('button', 'small-btn', 'Calculate');
    calc.type = 'submit';
    const apply = el('button', 'small-btn gold', 'Apply');
    apply.type = 'button';
    apply.hidden = true;
    actions.append(calc, apply);
    card.append(actions, out);
    let pending = null;
    card.addEventListener('submit', (e) => {
      e.preventDefault();
      const vals = inputs.map((i) => parseFloat(i.value));
      if (vals.some((v) => !(v > 0))) {
        out.textContent = 'Enter both measurements first.';
        apply.hidden = true;
        return;
      }
      const r = compute(vals);
      out.textContent = r.text;
      pending = r.patch;
      apply.hidden = !r.patch;
    });
    apply.addEventListener('click', () => {
      if (!pending) return;
      set({ physics: { ...this.cb.getSettings().physics, ...pending } });
      this.toast('Calibration applied');
      this.renderSettings(tab);
    });
    box.append(card);
  };

  test(
    '1 · Roll test → rolling resistance',
    [
      'Roll the cue ball gently by hand (no cue) along the table so it stops before reaching a cushion.',
      'Time it from release until it stops, and measure how far it travelled.',
      'Repeat 3 times and enter the averages.',
    ],
    [
      ['cal-roll-d', 'Distance', 'cm', '1'],
      ['cal-roll-t', 'Time', 's', '0.1'],
    ],
    ([dCm, t]) => {
      const mu = fitRollingResistance(dCm / 100, t, s.physics.gravity);
      const typical = mu >= 0.004 && mu <= 0.02;
      return {
        text: `Rolling resistance ${mu.toFixed(4)} (now ${s.physics.muRoll.toFixed(4)}).${typical ? '' : ' This is outside the usual 0.004–0.02 range — please measure again.'}`,
        patch: typical ? { muRoll: Math.round(mu * 10000) / 10000 } : null,
      };
    }
  );

  test(
    '2 · Cushion test → cushion liveliness',
    [
      'Do the roll test first. Freeze the cue ball against the head cushion.',
      'Roll it by hand straight down the table to the foot cushion, gently enough that it comes back less than half the table.',
      'Time it from release until it hits the foot cushion, then measure from the foot cushion to the near edge of the stopped ball.',
    ],
    [
      ['cal-cush-t', 'Time to cushion', 's', '0.1'],
      ['cal-cush-d', 'Came back', 'cm', '1'],
    ],
    ([t, dCm]) => {
      const fit = fitCushionRestitution(geom, s.physics, t, dCm / 100);
      if (!fit) return { text: 'The ball could not reach the cushion that slowly with the current rolling resistance. Check the time, or redo the roll test.', patch: null };
      const v = `${(fit.arrival * 3.6).toFixed(1)} km/h`;
      return {
        text: fit.clamped
          ? `Arrival speed ${v}. The return distance is outside what any realistic cushion gives — please measure again.`
          : `Arrival speed ${v}. Cushion restitution ${fit.value.toFixed(3)} (now ${s.physics.cushionRestitution.toFixed(3)}).`,
        patch: fit.clamped ? null : { cushionRestitution: Math.round(fit.value * 1000) / 1000 },
      };
    }
  );
  body.append(box);
};

function el(tag, cls = '', text = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function describeTip(x, y) {
  if (Math.hypot(x, y) < 0.04) return 'Centre';
  const parts = [];
  if (y > 0.04) parts.push(`Top ${y.toFixed(2)}`);
  if (y < -0.04) parts.push(`Draw ${(-y).toFixed(2)}`);
  if (x > 0.04) parts.push(`Right ${x.toFixed(2)}`);
  if (x < -0.04) parts.push(`Left ${(-x).toFixed(2)}`);
  return parts.join(' · ');
}
