import { SceneView, QUALITY } from './render/scene.js';
import { Particles } from './render/particles.js';
import { buildTableMesh } from './render/table-mesh.js';
import { BallsView } from './render/balls-view.js';
import { CueView } from './render/cue-view.js';
import { AimLine } from './render/aim-line.js';
import { CameraRig } from './render/camera-rig.js';
import { TableInput } from './input/table-input.js';
import { Hud } from './ui/hud.js';
import { Sound } from './audio/sound.js';
import { GameController } from './game/controller.js';
import { loadSettings, saveSettings } from './game/settings.js';
import { BALL } from './physics/constants.js';
import * as THREE from 'three';
import { IS_MOBILE } from './render/device.js';
import { mergeStaticMeshes } from './render/merge-static.js';
import { lockLandscape, landscapeHeld } from './ui/orientation.js';
import { Haptics } from './ui/haptics.js';
import { OnlineUI } from './ui/online-ui.js';
import { getStats, resetStats } from './game/stats-store.js';
import { equippedLook, profile, markTutorialOffered } from './game/progress.js';
import { ProgressUI } from './ui/progress-ui.js';

function start(saved = {}) {
  document.body.classList.toggle('mobile', IS_MOBILE);
  // Compact layout (phones, short screens): see the "Compact layout" CSS block.
  const compactMQ = matchMedia('(pointer: coarse), (max-height: 520px)');
  const applyCompact = () => {
    document.body.classList.toggle('compact', compactMQ.matches);
    const cam = document.getElementById('btn-camera');
    cam.title = compactMQ.matches ? 'View: aim · table · 360° (C)' : 'Table view (C)';
  };
  applyCompact();
  const settings = loadSettings();
  const stage = document.getElementById('stage');
  const view = new SceneView(stage, settings.quality);
  const sound = new Sound();
  // an On/Off switch per sound group; the slider keeps its level while off
  const vol = (on, v) => (settings[on] === false ? 0 : v);
  sound.setSfxVolume(vol('sfxOn', settings.sfxVolume));
  sound.musicVolume = vol('musicOn', settings.musicVolume);
  sound.crowdVolume = vol('crowdOn', settings.crowdVolume);
  const haptics = new Haptics(settings);

  let game = null;
  const hud = new Hud({
    canShoot: () => game.canShoot(),
    canEditSpin: () => game.phase === 'aim' && !game.inputLocked,
    onPowerStart: () => game.powerStart(),
    onPowerChange: (p, cancel) => !cancel && haptics.powerTick(p),
    onPowerRelease: (cancel) => game.powerRelease(cancel),
    onTipChange: () => {},
    onElevationChange: (deg) => (game.userElevation = deg),
    onFineAim: (dx) => game.fineAim(dx),
    onPause: () => pause(true),
    onResume: () => pause(false),
    onRerack: () => resetTable(),
    onDrill: (id, v) => game.startDrill(id, v),
    onDrillReset: () => game.resetDrill(),
    onDrillNext: () => game.nextVariation(1),
    onDrillExit: () => (game.trick || game.speed || game.tutorial ? hud.cb.onMainMenu() : game.exitDrill()),
    onSaveSetup: (name) => game.saveCurrentSetup(name),
    onLoadSetup: (s) => game.loadSetup(s),
    canEditTable: () => game.mode === 'practice' && game.phase === 'aim' && !game.trick && !game.speed && !game.tutorial,
    isSpeed: () => !!game.speed,
    onUndo: () => game.undo(),
    onTogglePlace: () => game.toggleTool('place'),
    onToggleEdit: () => game.toggleTool('edit'),
    onToggleCamera: () => (document.body.classList.contains('compact') ? game.cycleView() : game.toggleOverview()),
    canReplay: () => game.canReplay() || game.phase === 'replay',
    isPractice: () => game.mode === 'practice',
    onToggleOrbit: () => game.toggleOrbit(),
    onReplay: () => game.toggleReplay(),
    onStartPractice: () => {
      game.career = null;
      game.tourney = null;
      sound.unlock();
      hud.showMenu(false);
      hud.showHud(true);
      game.startPractice();
      rig.setMode(game.overview ? 'overview' : 'aim');
      hud.maybeShowGuide();
    },
    onStartMatch: (names, gameType = 'eight') => {
      game.career = null;
      game.tourney = null;
      sound.unlock();
      hud.showMenu(false);
      hud.showHud(true);
      game.startMatch(names, 0, null, gameType);
      rig.setMode(game.overview ? 'overview' : 'aim');
      hud.maybeShowGuide();
    },
    onStartAiMatch: (name, level, gameType = 'eight') => {
      game.career = null;
      game.tourney = null;
      sound.unlock();
      hud.showMenu(false);
      hud.showHud(true);
      game.startMatch([name, `AI · ${{ easy: 'Rookie', medium: 'Pro', hard: 'Legend' }[level]}`], 0, level, gameType);
      rig.setMode(game.overview ? 'overview' : 'aim');
      hud.maybeShowGuide();
    },
    onMainMenu: () => {
      pause(false);
      game.endReplay();
      game.exitOrbit();
      game.career = null;
      game.tourney = null;
      game.daily = null;
      hud.setWaiting(false);
      hud.closeMore();
      if (game.pocketCam) game.endPocketCam();
      hud.hideMatchOverlays();
      game.blocked = false;
      game.leaveOnline();
      game.aiToken++;
      game.aiAim = null;
      game.ai = null;
      marker.visible = false;
      game.drill = null;
      game.trick = null;
      game.speed = null;
      game.tutorial = null;
      game.tourney = null;
      game.coach(null);
      game.setFire(0);
      document.body.classList.remove('arcade');
      game.drillVisual(null);
      hud.showDrillBar(null);
      hud.showHud(false);
      hud.showMenu(true);
      game.phase = 'menu';
      sound.rolling(0);
    },
    // 'online' | 'match' while a game is being played, false otherwise
    matchLive: () => {
      if (game.mode !== '2p' || !game.rules || game.rules.winner !== null) return false;
      return game.net ? 'online' : 'match';
    },
    getStats: () => getStats(),
    resetStats: () => resetStats(),
    getSettings: () => settings,
    getGeometry: () => game.geom,
    onSettingsChange: (patch) => {
      Object.assign(settings, patch);
      saveSettings(settings);
      applySettings(patch);
    },
    onSettingsClosed: () => {},
  });
  const balls = new BallsView(view.scene, BALL.radius, settings.quality);
  const look = equippedLook(); // Locker: cloth, cue and table wood (applied at load)
  const cue = new CueView(view.scene, look.cue);
  const aimLine = new AimLine(view.scene);
  const rig = new CameraRig(view.camera);
  // phones: stand a little further back so the whole table is in view
  if (document.body.classList.contains('compact')) rig.zoomT = 0.6;
  compactMQ.addEventListener('change', () => {
    applyCompact();
    view.resize && view.resize();
  });
  game = new GameController({ view, balls, cue, aimLine, rig, hud, sound, settings, haptics });
  const particles = new Particles(view.scene, { motes: (QUALITY[settings.quality] || QUALITY.high).motes });
  game.particles = particles;
  view.onResize = (heightPx) => particles.setViewport(heightPx, view.camera);
  view.scene.add(buildTableMesh(game.geom, settings.quality, look));
  // ~100 static table/room meshes → one per material (same picture, far fewer draw calls).
  const merged = mergeStaticMeshes(view.scene, ['ball-', 'contact-', 'cue', 'aim-line', 'cloth-bed', 'floor']);
  console.info(`Static meshes merged: ${merged.before} → ${merged.after}`);
  // GPU-side bakes. They are redone if the WebGL context is lost and
  // restored (phones do this when the app goes to the background), which
  // otherwise leaves black environment and cloth textures behind.
  let ballEnv = null;
  function bakeGpu(restored) {
    if (restored) view.rebuildEnvironment();
    if (IS_MOBILE) {
      // Phones: the cloth's lighting is computed once here instead of every frame.
      const bed = view.scene.getObjectByName('cloth-bed');
      if (bed) {
        const t0 = performance.now();
        view.bakeSurface(bed, ...bed.userData.bakeExtent);
        console.info(`Cloth lighting baked in ${Math.round(performance.now() - t0)} ms`);
      }
    }
    // Balls reflect a probe baked on the table (cloth below, lamp above);
    // everything else keeps the hall HDRI.
    if (ballEnv) ballEnv.dispose();
    ballEnv = view.bakeEnvironment(['ball-', 'contact-', 'cue', 'aim-line', 'particles']);
    balls.setEnvMap(ballEnv);
  }
  bakeGpu(false);
  const canvasEl = view.renderer.domElement;
  canvasEl.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); // allow the browser to restore it
    console.warn('WebGL context lost');
  });
  canvasEl.addEventListener('webglcontextrestored', () => {
    console.info('WebGL context restored: re-baking lighting');
    bakeGpu(true);
    view.renderer.shadowMap.needsUpdate = true;
    markDirty(2000);
  });

  // Gold ring on the rail marking the pocket called for the 8-ball.
  const marker = new THREE.Mesh(
    new THREE.RingGeometry(1, 1.18, 48),
    new THREE.MeshBasicMaterial({ color: 0xd9b46a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
  );
  marker.rotation.x = -Math.PI / 2;
  marker.visible = false;
  view.scene.add(marker);
  // Drill target ring on the cloth (where the cue ball should finish).
  const zoneRing = new THREE.Mesh(
    new THREE.RingGeometry(0.94, 1, 72),
    new THREE.MeshBasicMaterial({ color: 0xd9b46a, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false })
  );
  zoneRing.rotation.x = -Math.PI / 2;
  zoneRing.visible = false;
  zoneRing.renderOrder = 1;
  view.scene.add(zoneRing);
  game.drillVisual = (prep) => {
    zoneRing.visible = !!(prep && prep.zone);
    if (prep && prep.zone) {
      zoneRing.scale.setScalar(prep.zone.r);
      zoneRing.position.set(prep.zone.x, 0.0008, -prep.zone.y);
    }
    game.pocketMarker(prep && prep.pocket !== null ? game.geom.pockets[prep.pocket] : null);
  };
  game.pocketMarker = (p) => {
    marker.visible = !!p;
    if (!p) return;
    marker.scale.setScalar(p.radius + 0.008);
    marker.position.set(p.x, game.geom.table.railHeight + 0.003, -p.y);
  };
  hud.maxTip = settings.physics.maxTipOffset;
  hud.setElevation(settings.defaultElevation);

  // Idle attract view behind the menu: racked table from the overview.
  game.rerack();
  game.phase = 'menu';
  rig.setMode('overview');

  if (saved && saved.inGame) {
    hud.showMenu(false);
    hud.showHud(true);
    game.phase = 'aim';
    rig.setMode('aim');
    if (saved.snap) game.world.restore(saved.snap);
    if (typeof saved.heading === 'number') game.heading = saved.heading;
  }

  new TableInput(view.renderer.domElement, view.camera, {
    onAnyInput: () => {
      sound.unlock();
      hud.dismissHint();
    },
    canAim: () => game.canAim(),
    onAimDrag: (dx, fine, type) => game.aimDrag(dx, fine, type),
    onAimAt: (p) => game.aimAt(p),
    onZoom: (d) => {
      if (rig.orbit) return rig.orbitZoom(d * settings.zoomSensitivity);
      if (game.overview) return;
      rig.zoomBy(d * settings.zoomSensitivity);
    },
    orbitActive: () => !!rig.orbit,
    onOrbitStart: () => game.enterOrbit(),
    onOrbitExit: () => game.exitOrbit(),
    onOrbitDrag: (dx, dy) => rig.orbitDrag(dx, dy),
    pickBall: (p) => game.pickBall(p),
    onBallDragStart: (id) => game.dragStart(id),
    onBallDrag: (id, p) => game.dragBall(id, p),
    onBallDragEnd: (id) => game.dragEnd(id),
    onKey: (e) => handleKey(e),
  });

  // Career, daily challenge, achievements, locker, match summary, celebrations
  const enterTable = () => {
    sound.unlock();
    hud.showMenu(false);
    hud.showHud(true);
    rig.setMode(game.overview ? 'overview' : 'aim');
  };
  const progressUI = new ProgressUI({
    playerName: () => settings.playerName || 'You',
    startDaily: (practice) => {
      enterTable();
      game.career = null;
      game.tourney = null;
      game.startDaily(practice);
      hud.maybeShowGuide();
    },
    startCareer: (id) => {
      enterTable();
      game.startCareer(id);
      hud.maybeShowGuide();
    },
    applyLook: () => {
      // cloth, cue and table wood are built at load: reload to show the new look
      hud.toast('Applying the new look…', 3000);
      setTimeout(() => location.reload(), 350);
    },
    toMenu: () => hud.cb.onMainMenu(),
    rematch: () => game.rematch(),
    sound,
    startTrick: (i) => {
      enterTable();
      game.career = null;
      game.tourney = null;
      game.blocked = false;
      game.startTrick(i);
      hud.maybeShowGuide();
    },
    retryTrick: () => game.resetTrick(),
    startTutorial: () => {
      enterTable();
      game.career = null;
      game.tourney = null;
      game.blocked = false;
      game.startTutorial();
    },
    openAiSetup: () => document.getElementById('menu-ai').click(),
    openStats: () => hud.openStats(),
    startTourneyMatch: () => {
      enterTable();
      game.blocked = false;
      game.startTourneyMatch();
      hud.maybeShowGuide();
    },
    renderBackup: (el) => hud.renderBackup(el),
    setPlayerName: (name) => {
      Object.assign(settings, { playerName: name });
      saveSettings(settings);
      progressUI.renderHome();
    },
    startSpeed: () => {
      enterTable();
      game.career = null;
      game.tourney = null;
      game.blocked = false;
      game.startSpeed();
      hud.maybeShowGuide();
    },
  });
  game.ui = progressUI;
  // Tutorial from the pause menu and the controls guide (not in the middle of a match)
  const tutorialFromOverlay = () => {
    document.getElementById('guide').hidden = true;
    pause(false);
    progressUI.cb.startTutorial();
  };
  document.getElementById('pause-tutorial').addEventListener('click', tutorialFromOverlay);
  document.getElementById('guide-tutorial').addEventListener('click', tutorialFromOverlay);
  const syncTutorialButtons = () => {
    const live = !!hud.cb.matchLive();
    document.getElementById('pause-tutorial').hidden = live;
    document.getElementById('guide-tutorial').hidden = live;
  };
  new MutationObserver(syncTutorialButtons).observe(document.getElementById('pause'), { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(syncTutorialButtons).observe(document.getElementById('guide'), { attributes: true, attributeFilter: ['hidden'] });
  // First visit: offer the tutorial once
  {
    const p = profile();
    if (!p.tutorial.done && !p.tutorial.offered && p.xp === 0 && p.counters.matches === 0 && !(saved && saved.inGame)) {
      markTutorialOffered();
      progressUI.offerTutorial();
    } else progressUI.maybeRemindBackup();
  }
  hud.onHome = () => {
    progressUI.renderHome();
    // back in the menu after playing: a good moment for the backup reminder
    setTimeout(() => progressUI.maybeRemindBackup(), 600);
  };
  progressUI.renderHome();

  new OnlineUI({
    game,
    hud,
    settings,
    sound,
    saveSettings: (patch) => {
      Object.assign(settings, patch);
      saveSettings(settings);
    },
    enterGame: () => {
      game.career = null;
      game.tourney = null;
      hud.showMenu(false);
      hud.showHud(true);
      rig.setMode(game.overview ? 'overview' : 'aim');
    },
    goMenu: () => hud.cb.onMainMenu(),
  });

  // Soft click on every menu / HUD button.
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('button, .icon-btn, [role="button"], input[type="checkbox"], select')) {
      sound.unlock();
      sound.ui();
    }
  }, true);

  if (IS_MOBILE) {
    // Fullscreen + landscape lock need a user gesture: take the first tap.
    // Re-arms after the player leaves fullscreen (e.g. the back gesture).
    window.addEventListener('pointerup', () => {
      if (!landscapeHeld()) lockLandscape();
    }, true);
  }

  function handleKey(e) {
    if (game.phase === 'menu') return false;
    sound.unlock();
    const k = e.key;
    if (k === 'Escape') {
      const paused = !document.getElementById('pause').hidden;
      if (!document.getElementById('guide').hidden) document.getElementById('guide').hidden = true;
      else if (!document.getElementById('drills').hidden) document.getElementById('drills').hidden = true;
      else if (!document.getElementById('settings').hidden) hud.closeSettings();
      else if (!document.getElementById('spin-editor').hidden) document.getElementById('spin-editor').hidden = true;
      else if (!document.getElementById('more-sheet').hidden) hud.closeMore();
      else if (game.phase === 'replay') game.toggleReplay();
      else if (rig.orbit) game.exitOrbit();
      else pause(!paused);
      return true;
    }
    if (k === '?') return hud.showGuide(), true;
    // looking around and replays work while the friend or the computer plays too
    if ((k === 'o' || k === 'O') && document.getElementById('pause').hidden) return game.toggleOrbit(), true;
    if ((k === 'p' || k === 'P') && document.getElementById('pause').hidden) return game.toggleReplay(), true;
    if (game.inputLocked) return false; // the computer or the friend is at the table
    if (!document.getElementById('pause').hidden || !document.getElementById('drills').hidden || !document.getElementById('guide').hidden || game.blocked) return false;
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (game.phase !== 'aim') return true; // the shot is already on its way
      const step = e.shiftKey ? 0.02 : 0.2;
      game.heading += (k === 'ArrowLeft' ? 1 : -1) * step * (Math.PI / 180);
      return true;
    }
    if (k === 'ArrowUp') return rig.orbit ? rig.orbitZoom(-0.05) : rig.zoomBy(-0.05), true;
    if (k === 'ArrowDown') return rig.orbit ? rig.orbitZoom(0.05) : rig.zoomBy(0.05), true;
    if (k === 'w' || k === 'W') return hud.nudgePower(0.02), true;
    if (k === 's' || k === 'S') return hud.nudgePower(-0.02), true;
    if (k === ' ') return game.shoot(), true;
    if (k === 'c' || k === 'C') return game.toggleOverview(), true;
    if (k === 'u' || k === 'U') return game.undo(), true;
    if (k === 'r' || k === 'R') return resetTable(), true;
    if (k === 'n' || k === 'N') return game.nextVariation(1), true;
    if (k === 'b' || k === 'B') return game.toggleTool('place'), true;
    if (k === 'e' || k === 'E') return game.toggleTool('edit'), true;
    return false;
  }

  function resetTable() {
    if (game.mode !== 'practice' || game.phase === 'stroke') return;
    if (game.speed) return; // no re-rack against the clock
    if (game.drill || game.trick || game.tutorial) game.resetDrill();
    else game.rerack();
  }

  let paused = false;
  function pause(v) {
    paused = v;
    hud.showPause(v);
    // the loop stops updating the table while paused, so silence the cloth
    // roll here or it hisses for the whole pause (it comes back on resume)
    if (v) sound.rolling(0);
  }

  function applySettings(patch) {
    if ('quality' in patch) {
      // Materials and lights are chosen per quality level at start-up, so
      // reload once the choice is safely stored (otherwise apply what we can live).
      let stored = false;
      try {
        stored = JSON.parse(localStorage.getItem('pool-sim-settings-v1') || '{}').quality === settings.quality;
      } catch {
        stored = false;
      }
      if (stored) {
        hud.toast('Applying graphics quality…', 1200);
        setTimeout(() => location.reload(), 500);
      } else view.setQuality(settings.quality);
    }
    if ('sfxVolume' in patch || 'sfxOn' in patch) sound.setSfxVolume(vol('sfxOn', settings.sfxVolume));
    if ('crowdVolume' in patch || 'crowdOn' in patch) sound.setCrowdVolume(vol('crowdOn', settings.crowdVolume));
    if ('musicVolume' in patch || 'musicOn' in patch) {
      sound.unlock();
      sound.setMusicVolume(vol('musicOn', settings.musicVolume));
    }
    if ('physics' in patch) {
      game.applyPhysicsSettings();
      hud.maxTip = settings.physics.maxTipOffset;
    }
    if ('powerSide' in patch) document.body.classList.toggle('power-left', settings.powerSide === 'left');
    if ('showFps' in patch && !settings.showFps) hud.setFps(null);
  }
  applySettings({ powerSide: 1 });

  const onResize = () => {
    view.resize();
    aimLine.setResolution(stage.clientWidth || window.innerWidth, stage.clientHeight || window.innerHeight);
  };
  onResize();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 200));

  // Live-update support for the artifact viewer: keep the table between edits.
  window.claude?.hot?.snapshot?.(() => ({
    inGame: game.phase !== 'menu' && game.mode === 'practice',
    snap: game.world.snapshot(),
    heading: game.heading,
  }));

  let last = performance.now();
  let fpsT = 0;
  let frames = 0;

  // ---- Frame pacing --------------------------------------------------------
  // Measure the display refresh (60/90/120/144 Hz) over the first frames, then
  // render every Nth vsync so the frame-rate cap holds with even spacing.
  // Rendering 120 fps on a phone doubles GPU load and makes it throttle.
  let refreshHz = 60;
  const vsyncSamples = [];
  let lastTick = performance.now();
  let lastFrameAt = 0;
  function frameDivisor() {
    const cap = settings.frameCap || 0;
    if (!cap) return 1;
    return Math.max(1, Math.floor(refreshHz / cap + 0.25));
  }
  function targetFps() {
    return refreshHz / frameDivisor();
  }

  // ---- Adaptive resolution ---------------------------------------------------
  // 2 s windows of rendered frames; scale the render resolution down when
  // frames are missed and back up when there is headroom.
  let perfT = 0;
  let perfFrames = 0;
  let perfGrace = 3; // seconds to settle after load before judging
  function watchPerformance(rawDt) {
    if (!settings.autoQuality || rawDt > 0.25 || document.hidden) return;
    if (perfGrace > 0) {
      perfGrace -= rawDt;
      return;
    }
    perfT += rawDt;
    perfFrames++;
    if (perfT < 2) return;
    const fps = perfFrames / perfT;
    perfT = 0;
    perfFrames = 0;
    // When the main thread already uses most of the frame budget, a lower
    // resolution cannot help (it only blurs the picture): keep it sharp.
    const cpuBound = cpuMs > 0.75 * (1000 / targetFps());
    const what = view.adapt(fps, targetFps(), cpuBound);
    if (what) {
      perfGrace = 1;
      console.info(`Auto quality: ${Math.round(fps)} fps → ${what}`);
    }
  }

  // Change detection without building strings each frame (no garbage, so
  // no garbage-collection pauses on phones).
  const SIG_EPS = 1e-5;
  const sceneSig = new Float64Array(8 + 16 * 3);
  const lastScene = new Float64Array(sceneSig.length).fill(NaN);
  const camSig = new Float64Array(7);
  const lastCam = new Float64Array(7).fill(NaN);
  let lastPhase = '';
  let dirtyUntil = performance.now() + 1500;
  const markDirty = (ms = 400) => (dirtyUntil = Math.max(dirtyUntil, performance.now() + (typeof ms === 'number' ? ms : 400)));
  for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'resize']) window.addEventListener(ev, () => markDirty(), { passive: true });
  // Coming back to the app (task switcher, lock screen, another tab) the
  // browser may hand the canvas back empty. The idle table is not redrawn
  // until something changes, so without this it stayed black until the
  // player touched the screen.
  const wake = () => markDirty(1500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sound.rolling(0); // no frames run in a hidden tab
    else wake();
  });
  window.addEventListener('pageshow', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('orientationchange', wake);
  view.renderer.shadowMap.autoUpdate = false;
  function changed(cur, prev) {
    let diff = false;
    for (let i = 0; i < cur.length; i++) {
      if (!(Math.abs(cur[i] - prev[i]) <= SIG_EPS)) diff = true;
      prev[i] = cur[i];
    }
    return diff;
  }
  function sceneChangedNow() {
    let k = 0;
    sceneSig[k++] = game.heading;
    sceneSig[k++] = hud.power;
    sceneSig[k++] = game.pulling ? 1 : 0;
    sceneSig[k++] = hud.tipX;
    sceneSig[k++] = hud.tipY;
    sceneSig[k++] = game.elevation;
    sceneSig[k++] = 0;
    sceneSig[k++] = 0;
    const balls = game.world.balls;
    for (let i = 0; i < 16; i++) {
      const b = balls[i];
      sceneSig[k++] = b ? b.state : -1;
      sceneSig[k++] = b ? b.x : 0;
      sceneSig[k++] = b ? b.y : 0;
    }
    const phaseChanged = game.phase !== lastPhase;
    lastPhase = game.phase;
    const diff = changed(sceneSig, lastScene);
    return diff || phaseChanged || game.world.isMoving() || game.phase !== 'aim' || game.particles.active;
  }
  function cameraChangedNow() {
    const c = view.camera;
    camSig[0] = c.position.x;
    camSig[1] = c.position.y;
    camSig[2] = c.position.z;
    camSig[3] = c.quaternion.x;
    camSig[4] = c.quaternion.y;
    camSig[5] = c.quaternion.z;
    camSig[6] = c.aspect;
    return changed(camSig, lastCam);
  }
  let cpuMs = 0; // smoothed main-thread time per drawn frame (update + render submit)
  function frame(now) {
    requestAnimationFrame(frame);
    const tick = now - lastTick;
    lastTick = now;
    // Re-estimate continuously (the page may start hidden or throttled):
    // a low percentile of recent intervals is the vsync period, since slow
    // frames only ever add whole periods.
    if (!document.hidden && tick > 4 && tick < 50) {
      vsyncSamples.push(tick);
      if (vsyncSamples.length === 60) {
        const sorted = vsyncSamples.sort((x, y) => x - y);
        const hz = 1000 / sorted[12];
        refreshHz = hz > 105 ? Math.round(hz / 30) * 30 : hz > 80 ? 90 : hz > 50 ? 60 : Math.round(hz);
        vsyncSamples.length = 0;
      }
    }
    // Time-based (not tick-counting): a slow frame that delays the next
    // vsync callback must not push the following frame out by a whole
    // extra vsync, which is what made 60 fps on 120 Hz feel uneven.
    const div = frameDivisor();
    if (div > 1 && now - lastFrameAt < (div - 0.5) * (1000 / refreshHz)) return;
    lastFrameAt = now;
    const rawDt = (now - last) / 1000;
    const dt = Math.min(0.1, rawDt);
    last = now;
    const t0 = performance.now();
    if (!paused) game.update(dt);
    else game.rig.update(dt, game.cueBall || { x: 0, y: 0 }, game.heading, view.camera.aspect);
    // Draw only when something on screen changed. An idle table stops
    // costing GPU time, so phones stay cool and do not throttle.
    const sceneChanged = sceneChangedNow();
    const camChanged = cameraChangedNow();
    const drawing = sceneChanged || camChanged || now < dirtyUntil;
    particles.update(dt, drawing);
    if (drawing) {
      // the floor reflection only shows static objects: redo it when the camera moves
      if (view.reflection && (camChanged || !view.reflection.valid)) view.updateReflection();
      // shadows only move when objects move, not when the camera does
      view.renderer.shadowMap.needsUpdate = sceneChanged || now < dirtyUntil;
      view.render();
      cpuMs += (performance.now() - t0 - cpuMs) * 0.1;
      watchPerformance(rawDt);
    } else {
      perfT = 0;
      perfFrames = 0;
    }
    if (settings.showFps) {
      frames++;
      fpsT += dt;
      if (fpsT >= 0.5) {
        hud.setFps(`${Math.round(frames / fpsT)} fps · ${view.renderer.getPixelRatio().toFixed(2)}× · ${refreshHz} Hz · cpu ${cpuMs.toFixed(1)} ms`);
        frames = 0;
        fpsT = 0;
      }
    }
  }
  requestAnimationFrame(frame);
  window.__game = game;
  window.__booted = true;
  const loading = document.getElementById('loading');
  if (loading) loading.hidden = true;
}

if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start(window.claude?.hot?.data ?? {});
