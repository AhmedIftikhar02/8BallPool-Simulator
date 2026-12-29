/**
 * Synthesised sound effects (no audio files).
 *
 * Every impact sound is built once, when audio unlocks, by modal synthesis:
 * a real phenolic ball, rubber cushion or leather pocket rings at a handful
 * of resonant frequencies that each die away at their own rate, started by a
 * very short contact "click". A few variants of each are rendered into
 * buffers, so a hit at play time is just one buffer playback (cheap on phones)
 * shaped by impact speed: harder hits are louder AND brighter, the way a real
 * collision's shorter contact time excites more high frequencies.
 *
 * On top: stereo position from where on the table the hit happened, the
 * physics timing of each collision kept inside a frame (so a break sounds
 * like a cascade, not one chord), a continuous cloth-rolling sound that
 * follows how fast the balls are moving, a small room reverb and a limiter.
 *
 * Audio starts only after the first user gesture, as browsers require.
 */

// Short buffers (most clacks are under 100 ms) free their voice quickly; the
// cap only guards against pathological pile-ups. Hits that would be inaudible
// in a cluster are skipped before they take a voice (see play()).
const MAX_VOICES = 64;
// Ball-ball contact time for a hard hit and its range (s). Measured contact
// times for phenolic balls are 0.1-0.6 ms, about 0.25-0.3 ms typically, and
// shorter for faster hits (Hertz contact: tau ~ v^-1/5).
const CLACK_TAUS = [0.00052, 0.00041, 0.00033, 0.00027, 0.00022];

export class Sound {
  constructor() {
    this.ctx = null;
    this.sfxVolume = 0.8;
    this.musicVolume = 0.0;
    this.music = null;
    this.voices = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
      // Mix bus with real headroom. A hard break fires dozens of clacks in a
      // few milliseconds; summed at full level they went past 0 dBFS before
      // the old compressor (2 ms attack) could react, and the output clipped:
      // the cracked, stuttering sound on big collisions. Now: lower bus level,
      // a fast limiter, and a soft-saturation stage that rounds any peak that
      // still gets through instead of hard-clipping it.
      this.master = ctx.createGain();
      this.master.gain.value = 0.95;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 4;
      comp.ratio.value = 14;
      comp.attack.value = 0.0005;
      comp.release.value = 0.09;
      // A wave shaper clamps input beyond ±1, so feed it half level and let
      // its curve (tanh, unity gain for small signals) cover ±2: anything
      // up to twice full scale is rounded off smoothly, never hard-clipped.
      const pre = ctx.createGain();
      pre.gain.value = 0.5;
      const soft = ctx.createWaveShaper();
      const curve = new Float32Array(4097);
      for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(2 * ((i / (curve.length - 1)) * 2 - 1));
      soft.curve = curve;
      soft.oversample = '4x';
      this.master.connect(comp).connect(pre).connect(soft).connect(ctx.destination);
      this.recent = []; // start times of recent impacts (density control)

      this.sfx = ctx.createGain();
      this.sfx.gain.value = this.sfxVolume;
      this.sfx.connect(this.master);
      // Small, warm room: the lounge around the table.
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this.roomImpulse(0.75);
      const send = ctx.createGain();
      send.gain.value = 0.12;
      this.sfx.connect(send).connect(this.reverb).connect(this.master);

      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = this.musicVolume * 0.25;
      this.musicBus.connect(this.master);

      this.buildSamples();
      this.startRolling();
      if (this.musicVolume > 0) this.startMusic();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setSfxVolume(v) {
    this.sfxVolume = v;
    if (this.sfx) this.sfx.gain.value = v;
  }

  setMusicVolume(v) {
    this.musicVolume = v;
    if (!this.ctx) return;
    this.musicBus.gain.setTargetAtTime(v * 0.25, this.ctx.currentTime, 0.3);
    if (v > 0 && !this.music) this.startMusic();
  }

  // ------------------------------------------------------------ synthesis
  /**
   * Render one impact into a buffer.
   * modes: [freq Hz, amplitude, decay s][]; click: contact transient
   * { amp, dur, tone } where tone 0..1 is how bright the click is.
   */
  render(dur, modes, click, jitter = 0.03) {
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(dur * sr);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    for (const [f0, a, decay] of modes) {
      const f = f0 * (1 + (Math.random() * 2 - 1) * jitter);
      const w = (2 * Math.PI * f) / sr;
      const k = Math.exp(-1 / (decay * sr));
      const ph = Math.random() * Math.PI * 2;
      let env = a;
      // 0.3 ms attack so the mode does not start with a step
      const att = Math.max(1, Math.round(0.0003 * sr));
      for (let i = 0; i < n && env > 1e-5; i++) {
        d[i] += env * Math.min(1, i / att) * Math.sin(w * i + ph);
        env *= k;
      }
    }
    if (click && click.pulse) {
      // Contact pulse: while two hard balls touch (a fraction of a
      // millisecond, shorter for harder hits, per Hertz contact theory) the
      // balls' acceleration radiates one sharp two-sided pressure pulse.
      // That pulse, not any ringing, is most of the real "clack".
      const pw = click.pulse;
      for (const [delay, amp] of click.pulses || [[0, 1]]) {
        const o = Math.round(delay * sr);
        const pn = Math.max(2, Math.round(pw * sr));
        for (let i = 0; i < pn && o + i < n; i++) d[o + i] += click.amp * amp * Math.cos((Math.PI * i) / pn) * Math.sin((Math.PI * i) / pn + 0.35);
      }
    } else if (click) {
      const cn = Math.ceil(click.dur * sr);
      const kk = Math.exp(-1 / ((click.dur / 4) * sr));
      let env = click.amp;
      let lp = 0;
      const c = 0.15 + 0.8 * click.tone; // one-pole low-pass coefficient
      for (let i = 0; i < cn && i < n; i++) {
        lp += c * (Math.random() * 2 - 1 - lp);
        d[i] += env * lp;
        env *= kk;
      }
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < n; i++) d[i] *= 0.9 / peak;
    return buf;
  }

  /**
   * Ball-on-ball clack, built from the physics of the collision:
   *  1. the contact force is a Hertz pulse F(t) = sin(pi t / tau)^1.5 lasting
   *     tau (0.2-0.5 ms); each ball's sudden acceleration radiates a pressure
   *     wave that follows dF/dt, a sharp two-sided pulse - the "crack";
   *  2. the pulse rings the resin balls' high modes (2.5-10 kHz), which phenolic
   *     damps within a few milliseconds - the "clack" pitch;
   *  3. how strongly each mode rings follows the force spectrum, so a soft
   *     touch (long contact) is naturally dull and a hard hit bright;
   *  4. a faint low "tock" and the reflection off the slate right under the
   *     balls (a lowpassed echo ~1 ms later) give it body and place.
   */
  renderClack(tau) {
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(0.09 * sr);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    // Smooth envelope of a half-sine force spectrum (1 at 0 Hz, falling as
    // 1/(f tau)^2): a real contact is not a perfect half-sine, so its
    // spectral nulls are filled in and only the overall roll-off matters.
    const W = (f) => {
      const x = 2 * f * tau;
      return 1 / (1 + 0.6 * x * x);
    };
    // 1. contact pulses: dF/dt of the Hertz force, one per ball
    const pn = Math.max(4, Math.round(tau * sr));
    const F = new Float32Array(pn + 2);
    for (let i = 0; i <= pn; i++) F[i] = Math.pow(Math.max(0, Math.sin((Math.PI * i) / pn)), 1.5); // max: sin(pi) can round below 0
    const pulse = new Float32Array(pn + 1);
    let pk = 0;
    for (let i = 0; i <= pn; i++) {
      pulse[i] = F[i + 1] - F[i];
      pk = Math.max(pk, Math.abs(pulse[i]));
    }
    const addPulse = (o, a) => {
      for (let i = 0; i <= pn && o + i < n; i++) d[o + i] += (a * pulse[i]) / pk;
    };
    const o2 = Math.round((0.00003 + Math.random() * 0.00005) * sr);
    addPulse(0, 1);
    addPulse(o2, 0.7);
    // 2-3. resin ring, weighted by the force spectrum
    const j = () => 1 + (Math.random() * 2 - 1) * 0.04;
    const modes = [
      [2900 * j(), 0.42, 0.0034],
      [3950 * j(), 0.5, 0.003],
      [5300 * j(), 0.46, 0.0026],
      [7500 * j(), 0.36, 0.0019],
      [10400 * j(), 0.22, 0.0012],
      [640 * j(), 0.025, 0.005],
      [205 * j(), 0.012, 0.01],
    ];
    const att = Math.max(1, Math.round(tau * sr));
    for (const [f, a0, decay] of modes) {
      // radiated pressure follows dF/dt, so the drive at f is f * |F(f)|
      const a = a0 * (f > 1000 ? (f / 3000) * W(f) : 1);
      const w = (2 * Math.PI * f) / sr;
      const k = Math.exp(-1 / (decay * sr));
      const ph = Math.random() * Math.PI * 2;
      let env = a;
      for (let i = 0; i < n && env > 1e-5; i++) {
        d[i] += env * Math.min(1, i / att) * Math.sin(w * i + ph);
        env *= k;
      }
    }
    // 4. slate reflection: the first 3 ms again, ~1 ms later, softer and darker
    const er = Math.round((0.0008 + Math.random() * 0.0004) * sr);
    const len = Math.round(0.003 * sr);
    let lp = 0;
    // filtered from a copy so the echo does not feed itself
    const src = d.slice(0, len);
    for (let i = 0; i < len && er + i < n; i++) {
      lp += 0.35 * (src[i] - lp);
      d[er + i] += -0.28 * lp;
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < n; i++) d[i] *= 0.9 / peak;
    return buf;
  }

  /** Several hits joined in time into one buffer (ball dropping into a pocket). */
  sequence(dur, parts) {
    const sr = this.ctx.sampleRate;
    const out = this.ctx.createBuffer(1, Math.ceil(dur * sr), sr);
    const d = out.getChannelData(0);
    for (const [at, gain, b] of parts) {
      const s = b.getChannelData(0);
      const o = Math.round(at * sr);
      for (let i = 0; i < s.length && o + i < d.length; i++) d[o + i] += s[i] * gain;
    }
    let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) for (let i = 0; i < d.length; i++) d[i] *= 0.9 / peak;
    return out;
  }

  buildSamples() {
    const v = (count, make) => Array.from({ length: count }, make);
    // Ball on ball: five hardness levels (contact times), four variants each.
    this.samples = {
      clack: CLACK_TAUS.map((tau) => v(4, () => this.renderClack(tau))),
      // Leather tip on the cue ball: a duller, woody "tock" plus the cue
      // ball's own ring, quieter.
      cue: v(4, () =>
        this.render(0.12, [
          [330, 0.35, 0.022],
          [580, 0.6, 0.014],
          [1220, 0.4, 0.007],
          [2300, 0.2, 0.003],
          [3300, 0.12, 0.0018],
        ], { pulse: 0.0011, amp: 1.5 })
      ),
      // Ball into a rubber cushion: a soft, low thud with the wooden rail
      // resonating behind it and a faint tick of the ball itself.
      cushion: v(4, () =>
        this.render(0.3, [
          [92, 1.0, 0.07],
          [158, 0.65, 0.05],
          [255, 0.4, 0.035],
          [420, 0.25, 0.04],
          [3180, 0.06, 0.008],
        ], { amp: 0.9, dur: 0.02, tone: 0.12 }, 0.06)
      ),
      // Ball knocking around the pocket jaws / leather liner.
      rattle: v(4, () =>
        this.render(0.08, [
          [690, 0.5, 0.012],
          [1340, 0.35, 0.006],
          [3300, 0.15, 0.0018],
        ], { pulse: 0.0006, amp: 1.4 }, 0.08)
      ),
      ui: [
        this.render(0.05, [
          [1850, 0.7, 0.008],
          [3300, 0.35, 0.005],
        ], { amp: 0.6, dur: 0.0015, tone: 0.7 }),
      ],
    };
    // Ball dropping into the pocket: a deep landing thud, then a few
    // smaller, quicker bounces as it settles.
    const land = () =>
      this.render(0.3, [
        [82, 1.0, 0.09],
        [136, 0.6, 0.06],
        [228, 0.35, 0.04],
        [560, 0.15, 0.02],
      ], { amp: 0.8, dur: 0.018, tone: 0.15 }, 0.08);
    this.samples.drop = v(3, () => {
      const g1 = 0.1 + Math.random() * 0.03;
      const g2 = g1 + 0.065 + Math.random() * 0.02;
      const g3 = g2 + 0.045;
      return this.sequence(0.7, [
        [0, 1, land()],
        [g1, 0.38, land()],
        [g2, 0.16, land()],
        [g3, 0.07, land()],
      ]);
    });
  }

  roomImpulse(seconds) {
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(seconds * sr);
    const buf = this.ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        // walls and furniture soak up highs: darker as it decays
        const c = 0.55 * Math.exp(-t / 0.25) + 0.05;
        lp += c * (Math.random() * 2 - 1 - lp);
        d[i] = lp * Math.exp(-t / 0.17) * (t < 0.012 ? t / 0.012 : 1);
      }
    }
    return buf;
  }

  // ------------------------------------------------------------ playback
  play(list, { when = 0, gain = 1, bright = 1, pan = 0, rate = 1 } = {}) {
    if (!list || this.voices >= MAX_VOICES || gain < 0.02) return;
    const ctx = this.ctx;
    const t = Math.max(ctx.currentTime, when || ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = list[(Math.random() * list.length) | 0];
    src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
    const g = ctx.createGain();
    g.gain.value = gain;
    let node = src;
    // Darken softer hits; a full-brightness hit (the clacks carry their own
    // brightness) skips the filter, one node less per voice.
    if (bright < 0.98) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700 + 15000 * bright * bright;
      lp.Q.value = 0.5;
      node = node.connect(lp);
    }
    node = node.connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.8, Math.min(0.8, pan));
      node = node.connect(p);
    }
    node.connect(this.sfx);
    this.voices++;
    src.onended = () => {
      this.voices--;
      src.disconnect();
    };
    src.start(t);
  }

  /**
   * kind: ball | cue | cushion | pocket | pocketWall | pocketed
   * speed: impact speed (m/s); opts: { x: table position for panning,
   * offset: seconds relative to now (≤ 0 for collisions earlier in the frame) }
   */
  hit(kind, speed, opts = {}) {
    if (!this.ctx || this.sfxVolume <= 0) return;
    // ~20 ms of look-ahead keeps the spacing between collisions that the
    // physics computed within one frame.
    const when = this.ctx.currentTime + 0.02 + Math.min(0, opts.offset || 0);
    const pan = (opts.x || 0) / 1.6;
    const s = Math.max(0, speed);
    if (kind === 'ball') {
      if (s < 0.02) return;
      // loudness ~ impact speed (perceptually compressed); contact time picks the sample
      const a = Math.min(1, Math.pow(s / 3.5, 0.7));
      const level = Math.min(CLACK_TAUS.length - 1, Math.max(0, Math.round(Math.log2(Math.max(s, 0.05) / 0.15) * 1.05)));
      this.play(this.samples.clack[level], { when, gain: (0.06 + 0.62 * a) * this.density(when), bright: 1, pan });
    } else if (kind === 'cue') {
      const a = Math.min(1, Math.pow(s / 6, 0.7));
      this.play(this.samples.cue, { when, gain: 0.2 + 0.7 * a, bright: 0.3 + 0.7 * a, pan });
    } else if (kind === 'cushion') {
      if (s < 0.05) return;
      const a = Math.min(1, Math.pow(s / 3, 0.8));
      this.play(this.samples.cushion, { when, gain: (0.08 + 0.55 * a) * this.density(when), bright: 0.25 + 0.5 * a, pan });
    } else if (kind === 'pocketWall') {
      const a = Math.min(1, s / 2.5);
      this.play(this.samples.rattle, { when, gain: 0.15 + 0.6 * a, bright: 0.4 + 0.6 * a, pan });
    } else if (kind === 'pocketed') {
      this.play(this.samples.drop, { when, gain: 0.75, bright: 0.6, pan });
    }
    // 'pocket' (crossing into the opening) is silent: the jaw rattle and the
    // drop carry the sound.
  }

  /**
   * Gain factor for an impact at time t: when many land together (a break),
   * each one is played a little softer, the way the ear hears a cluster as
   * one bigger event, so the sum stays clean instead of piling up.
   */
  density(t) {
    const r = this.recent;
    while (r.length && r[0] < t - 0.035) r.shift();
    r.push(t);
    const k = r.length;
    return k <= 2 ? 1 : 1 / Math.sqrt(1 + 0.45 * (k - 2));
  }

  /** Soft click for menu and HUD buttons. */
  ui() {
    if (!this.ctx || this.sfxVolume <= 0) return;
    this.play(this.samples.ui, { gain: 0.22, bright: 0.8 });
  }

  // ------------------------------------------------------------ rolling
  /** Continuous cloth noise; its level and colour follow ball speed. */
  startRolling() {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const n = Math.ceil(2 * sr);
    const buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    // Brown-ish noise with slow grain, so it reads as felt, not hiss.
    let b = 0;
    for (let i = 0; i < n; i++) {
      b = 0.985 * b + 0.15 * (Math.random() * 2 - 1);
      d[i] = b;
    }
    // Seamless loop: crossfade the last 50 ms into the start.
    const f = Math.round(0.05 * sr);
    for (let i = 0; i < f; i++) {
      const u = i / f;
      d[i] = d[i] * u + d[n - f + i] * (1 - u);
    }
    let peak = 0;
    for (let i = 0; i < n - f; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] /= peak || 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopEnd = (n - f) / sr;
    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = 'lowpass';
    this.rollFilter.frequency.value = 300;
    this.rollFilter.Q.value = 0.7;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    let node = src.connect(this.rollFilter).connect(this.rollGain);
    if (ctx.createStereoPanner) {
      this.rollPan = ctx.createStereoPanner();
      node = node.connect(this.rollPan);
    }
    node.connect(this.sfx);
    src.start();
    this._roll = -1;
  }

  /**
   * Called every frame with the summed speed of balls rolling on the cloth
   * (m/s) and their speed-weighted mean x position.
   */
  rolling(speedSum, x = 0) {
    if (!this.ctx || !this.rollGain) return;
    const target = speedSum < 0.02 ? 0 : Math.min(0.32, 0.075 * Math.pow(speedSum, 0.8));
    if (Math.abs(target - this._roll) < 0.002) return;
    this._roll = target;
    const t = this.ctx.currentTime;
    this.rollGain.gain.setTargetAtTime(target, t, 0.06);
    this.rollFilter.frequency.setTargetAtTime(220 + 650 * Math.min(1, speedSum / 3), t, 0.08);
    if (this.rollPan) this.rollPan.pan.setTargetAtTime(Math.max(-0.6, Math.min(0.6, x / 1.6)), t, 0.1);
  }

  /** Quiet, slowly evolving lounge pad. */
  startMusic() {
    const ctx = this.ctx;
    const chords = [
      [146.83, 220.0, 277.18, 329.63],
      [130.81, 196.0, 246.94, 329.63],
      [110.0, 164.81, 220.0, 261.63],
      [123.47, 185.0, 233.08, 293.66],
    ];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.connect(this.musicBus);
    const voices = chords[0].map(() => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      const g = ctx.createGain();
      g.gain.value = 0.06;
      o.connect(g).connect(lp);
      o.start();
      return o;
    });
    let i = 0;
    const next = () => {
      const t = ctx.currentTime;
      chords[i % chords.length].forEach((f, k) => voices[k].frequency.setTargetAtTime(f, t, 1.2));
      i++;
    };
    next();
    this.music = setInterval(next, 8000);
  }
}
