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
    this.crowdVolume = 0.7;
    this.music = null;
    this.voices = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      // Phones: a slightly larger audio buffer (40 ms) so the audio thread
      // never runs dry while the GPU and physics are busy (that underrun was
      // heard as stutter). Desktop keeps the lowest latency.
      const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      let ctx;
      try {
        ctx = new AC({ latencyHint: coarse || window.Capacitor ? 0.04 : 'interactive' });
      } catch {
        ctx = new AC();
      }
      this.ctx = ctx;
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
      soft.oversample = 'none'; // 4x oversampling cost audio-thread time on phones (stutter); the curve is smooth enough
      this.master.connect(comp).connect(pre).connect(soft).connect(ctx.destination);
      this.recent = []; // start times of recent impacts (density control)

      this.sfx = ctx.createGain();
      this.sfx.gain.value = this.sfxVolume;
      this.sfx.connect(this.master);
      // Small, warm room: the lounge around the table.
      this.reverb = ctx.createConvolver();
      // short impulse: convolution cost grows with its length (phones underran)
      this.reverb.buffer = this.roomImpulse(0.42);
      const send = ctx.createGain();
      send.gain.value = 0.12;
      this.sfx.connect(send).connect(this.reverb).connect(this.master);

      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = this.musicVolume * 0.25;
      this.musicBus.connect(this.master);
      // a little of the lounge's room on the music too
      const musicSend = ctx.createGain();
      musicSend.gain.value = 0.35;
      this.musicBus.connect(musicSend).connect(this.reverb);

      // Crowd reactions (applause, "ooh"): their own level, more room.
      this.crowdBus = ctx.createGain();
      this.crowdBus.gain.value = this.crowdVolume;
      this.crowdBus.connect(this.master);
      const crowdSend = ctx.createGain();
      crowdSend.gain.value = 0.45;
      this.crowdBus.connect(crowdSend).connect(this.reverb);

      this.buildSamples();
      this.startRolling();
      this.prepareCrowd();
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
    else if (v <= 0 && this.music) this.stopMusic();
  }

  setCrowdVolume(v) {
    this.crowdVolume = v;
    if (this.crowdBus) this.crowdBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1);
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
   * Ball-on-ball "tok", built from the physics of the collision.
   *
   * Phenolic snooker / pool balls sound crisp but solid - a short, dense tap,
   * not a ringing "tink" (the old version rang pure 5-10 kHz tones, which is
   * what made it sound like glass balls). So:
   *  1. excitation: the Hertz contact force F(t) = sin(pi t / tau)^1.5 lasting
   *     tau (0.22-0.52 ms, shorter for harder hits); the air pressure follows
   *     dF/dt, a sharp two-sided pulse, one from each ball, plus a whisper of
   *     friction noise;
   *  2. that pulse drives a few broad, heavily damped resonances (wooden /
   *     resin body, 1.2-3.9 kHz, 2-5 ms) and a low "weight" (550 Hz body,
   *     170 Hz thump of two 170 g balls on the slate). The filters pass
   *     exactly what the pulse contains, so a soft touch is naturally dull
   *     and a hard hit crisp - no hand-tuned brightness;
   *  3. a gentle top roll-off and the reflection off the slate under the
   *     balls (a dark echo ~1 ms later) give it a solid, close-by feel.
   */
  renderClack(tau) {
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(0.08 * sr);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    // 1. excitation
    const e = new Float32Array(n);
    const pn = Math.max(4, Math.round(tau * sr));
    const F = new Float32Array(pn + 2);
    for (let i = 0; i <= pn; i++) F[i] = Math.pow(Math.max(0, Math.sin((Math.PI * i) / pn)), 1.5); // max: sin(pi) can round below 0
    let pk = 0;
    for (let i = 0; i <= pn; i++) pk = Math.max(pk, Math.abs(F[i + 1] - F[i]));
    const addPulse = (o, a) => {
      for (let i = 0; i <= pn && o + i < n; i++) e[o + i] += (a * (F[i + 1] - F[i])) / pk;
    };
    addPulse(0, 1);
    addPulse(Math.round((0.00003 + Math.random() * 0.00005) * sr), 0.75);
    const nn = Math.round(0.0007 * sr);
    let nlp = 0;
    for (let i = 0; i < nn; i++) {
      nlp += 0.5 * (Math.random() * 2 - 1 - nlp);
      e[i] += 0.12 * nlp * Math.exp(-i / (nn / 3));
    }
    // 2. resonators: unity-peak two-pole band-pass, [Hz, decay s, gain]
    const j = () => 1 + (Math.random() * 2 - 1) * 0.05;
    // Tuned low and short: a dense, heavy resin tap rather than a bright
    // click; most energy at 0.5-2.5 kHz, almost nothing ringing above 3.5 kHz.
    const res = [
      [880 * j(), 0.0048, 1.0],
      [1450 * j(), 0.004, 1.0],
      [2150 * j(), 0.003, 0.7],
      [3100 * j(), 0.0018, 0.3],
      // the pulse holds little energy this low, so these get more gain
      [520 * j(), 0.0075, 3.2],
      [165 * j(), 0.014, 7.0],
    ];
    for (const [f, decay, gain] of res) {
      const r = Math.exp(-1 / (decay * sr));
      const a1 = 2 * r * Math.cos((2 * Math.PI * f) / sr);
      const a2 = -r * r;
      const b0 = (1 - r * r) / 2;
      let y1 = 0;
      let y2 = 0;
      let x1 = 0;
      let x2 = 0;
      for (let i = 0; i < n; i++) {
        const x = e[i];
        const y = b0 * (x - x2) + a1 * y1 + a2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        d[i] += gain * y;
        if (i > pn * 4 && Math.abs(y) < 1e-7 && Math.abs(y2) < 1e-7) break;
      }
    }
    // the bare contact crack, softened (keeps the attack crisp, not sizzly)
    let clp = 0;
    for (let i = 0; i < n; i++) {
      clp += 0.35 * (e[i] - clp);
      d[i] += 0.04 * clp;
    }
    // 3. top roll-off (two poles, ~4.5 kHz), then the slate reflection
    let tlp = 0;
    let tlp2 = 0;
    for (let i = 0; i < n; i++) {
      tlp += 0.45 * (d[i] - tlp);
      tlp2 += 0.45 * (tlp - tlp2);
      d[i] = tlp2;
    }
    const er = Math.round((0.0008 + Math.random() * 0.0004) * sr);
    const len = Math.round(0.004 * sr);
    const src = d.slice(0, len); // a copy, so the echo does not feed itself
    let lp = 0;
    for (let i = 0; i < len && er + i < n; i++) {
      lp += 0.3 * (src[i] - lp);
      d[er + i] += -0.3 * lp;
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

  /**
   * Short synthesized cues for the arcade features.
   * kind: streak (x2/x3) | fire (On Fire) | star | coin | tick (timer) | wheel (wheel click) | fail
   */
  chime(kind, level = 1) {
    if (!this.ctx || this.sfxVolume <= 0) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + 0.01;
    const note = (f, at, dur, type = 'sine', gain = 0.16) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(gain * level, t0 + at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + at + dur);
      o.connect(g).connect(this.sfx);
      o.start(t0 + at);
      o.stop(t0 + at + dur + 0.02);
      o.onended = () => o.disconnect();
    };
    if (kind === 'streak') [659, 880].forEach((f, i) => note(f, i * 0.07, 0.35, 'triangle', 0.14));
    else if (kind === 'fire') {
      [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.06, 0.5, 'triangle', 0.13));
      note(1568, 0.26, 0.6, 'sine', 0.06);
    } else if (kind === 'star') note(1175 + 220 * (level - 1), 0, 0.5, 'sine', 0.15);
    else if (kind === 'coin') {
      note(988, 0, 0.12, 'square', 0.05);
      note(1319, 0.07, 0.35, 'square', 0.05);
    } else if (kind === 'tick') note(1400, 0, 0.05, 'square', 0.04);
    else if (kind === 'wheel') note(2200, 0, 0.025, 'square', 0.03);
    else if (kind === 'fail') [392, 311].forEach((f, i) => note(f, i * 0.12, 0.3, 'triangle', 0.1));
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
  // --------------------------------------------------------------- music
  /**
   * Quiet lounge jazz, generated live (no audio files): an electric piano
   * (two-operator FM, the classic tine-piano recipe) comping a ii-V-I loop in
   * F, a walking upright bass, and brushes on the snare. A small look-ahead
   * scheduler queues notes a few hundred milliseconds ahead.
   */
  startMusic() {
    const ctx = this.ctx;
    if (this.music) return;
    const bpm = 84;
    const beat = 60 / bpm;
    const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
    // [bass root, piano voicing] per bar (MIDI numbers)
    const bars = [
      [43, [53, 57, 58, 62]], // Gm9
      [36, [52, 57, 58, 62]], // C13
      [41, [52, 55, 57, 60]], // Fmaj9
      [38, [53, 57, 60, 64]], // Dm9
      [46, [53, 57, 58, 62]], // Bbmaj7
      [45, [55, 57, 60, 64]], // Am7
      [43, [53, 58, 62, 65]], // Gm7
      [36, [52, 55, 58, 61]], // C7b9
    ];
    if (!this.noiseBuf) {
      const n = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    const out = ctx.createGain();
    out.gain.value = 0.9;
    out.connect(this.musicBus);

    const piano = (note, t, vel, len) => {
      const f = midi(note);
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const amp = ctx.createGain();
      car.frequency.value = f;
      mod.frequency.value = f; // 1:1 ratio: warm, bell-free body
      modGain.gain.setValueAtTime(f * 1.6 * vel, t);
      modGain.gain.exponentialRampToValueAtTime(f * 0.15, t + 0.7);
      mod.connect(modGain).connect(car.frequency);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(0.09 * vel, t + 0.006);
      amp.gain.exponentialRampToValueAtTime(0.032 * vel, t + 0.5);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + len);
      car.connect(amp).connect(out);
      car.start(t);
      mod.start(t);
      car.stop(t + len + 0.05);
      mod.stop(t + len + 0.05);
    };
    const bassLp = ctx.createBiquadFilter();
    bassLp.type = 'lowpass';
    bassLp.frequency.value = 520;
    bassLp.connect(out);
    const bass = (note, t) => {
      const f = midi(note);
      const o = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      o.type = 'sine';
      o2.type = 'triangle';
      o.frequency.value = f;
      o2.frequency.value = f * 2;
      const g = ctx.createGain();
      const g2 = ctx.createGain();
      g2.gain.value = 0.25;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.11, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.035, t + 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + beat * 0.95);
      o.connect(g);
      o2.connect(g2).connect(g);
      g.connect(bassLp);
      o.start(t);
      o2.start(t);
      o.stop(t + beat);
      o2.stop(t + beat);
    };
    const brush = (t, level, long) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = long ? 3800 : 6000;
      bp.Q.value = 0.7;
      const g = ctx.createGain();
      const len = long ? 0.22 : 0.06;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(level, t + (long ? 0.05 : 0.004));
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      src.connect(bp).connect(g).connect(out);
      src.start(t, Math.random() * 0.8);
      src.stop(t + len + 0.02);
    };
    const tones = (root, voicing) => [root + 12, ...voicing.map((n) => n - 12)];
    let bar = 0;
    let next = ctx.currentTime + 0.15;
    const schedule = () => {
      while (next < ctx.currentTime + 0.4) {
        const [root, voicing] = bars[bar % bars.length];
        const [nextRoot] = bars[(bar + 1) % bars.length];
        const t0 = next;
        // walking bass: root, chord tone, chord tone, chromatic approach
        const ct = tones(root, voicing).filter((n) => n >= root && n <= root + 14);
        const walk = [root, ct[1 + ((Math.random() * (ct.length - 1)) | 0)] || root + 7, ct[1 + ((Math.random() * (ct.length - 1)) | 0)] || root + 4, nextRoot + (Math.random() < 0.5 ? 1 : -1)];
        walk.forEach((n, k) => bass(Math.max(28, Math.min(52, n)), t0 + k * beat));
        // piano comping: a held chord on 1 and a light push on the and of 2 or 3
        const vel = 0.7 + Math.random() * 0.3;
        voicing.forEach((n, k) => piano(n, t0 + k * 0.012, vel, beat * 3.2));
        if (Math.random() < 0.6) {
          const at = t0 + beat * (Math.random() < 0.5 ? 1.5 : 2.5);
          voicing.forEach((n, k) => piano(n, at + k * 0.01, vel * 0.55, beat * 1.4));
        }
        // brushes: a sweep every beat, a tap on 2 and 4
        for (let k = 0; k < 4; k++) {
          brush(t0 + k * beat, 0.12, true);
          if (k % 2 === 1) brush(t0 + k * beat, 0.17, false);
        }
        next += beat * 4;
        bar++;
      }
    };
    schedule();
    this.music = setInterval(schedule, 120);
  }

  stopMusic() {
    clearInterval(this.music);
    this.music = null;
  }

  // ---------------------------------------------------------------- crowd
  /**
   * Applause rendered from scratch: a few dozen people clapping, each clap a
   * short burst of noise through a resonance (the cupped hands), at random
   * times under a swell-and-fade envelope, spread across the stereo field.
   */
  /** Scale a rendered buffer so its loudest sample sits at `peak`. */
  normalize(buf, peak) {
    let m = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
    }
    if (m > 0) {
      const k = peak / m;
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < d.length; i++) d[i] *= k;
      }
    }
    return buf;
  }

  renderApplause(dur = 3.4) {
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(dur * sr);
    const buf = this.ctx.createBuffer(2, n, sr);
    const L = buf.getChannelData(0);
    const Rch = buf.getChannelData(1);
    const env = (t) => Math.min(1, t / 0.35) * (t < 1.4 ? 1 : Math.exp(-(t - 1.4) / 0.7));
    const claps = Math.round(dur * 110);
    for (let c = 0; c < claps; c++) {
      let t;
      do t = Math.random() * dur;
      while (Math.random() > env(t));
      const start = Math.floor(t * sr);
      const fc = 900 + Math.random() * 1900;
      const q = 1.1 + Math.random() * 0.8;
      const w = (2 * Math.PI * fc) / sr;
      const alpha = Math.sin(w) / (2 * q);
      const b0 = alpha;
      const a0 = 1 + alpha;
      const a1 = -2 * Math.cos(w);
      const a2 = 1 - alpha;
      const amp = (0.25 + Math.random() * 0.75) * 0.22;
      const pan = Math.random() * 2 - 1;
      const gl = amp * Math.sqrt((1 - pan) / 2);
      const gr = amp * Math.sqrt((1 + pan) / 2);
      const len = Math.floor(sr * 0.018);
      let x1 = 0;
      let x2 = 0;
      let y1 = 0;
      let y2 = 0;
      for (let i = 0; i < len && start + i < n; i++) {
        const x = (Math.random() * 2 - 1) * Math.exp(-i / (sr * 0.0032));
        const y = (b0 * x - b0 * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        L[start + i] += y * gl;
        Rch[start + i] += y * gr;
      }
    }
    return this.normalize(buf, 0.55);
  }

  /**
   * A crowd's "ooh": many voices singing the vowel at slightly different
   * pitches, built additively: each harmonic of each voice is weighted by the
   * vowel's formant resonances (F1 about 400 Hz, F2 about 800 Hz for "oo/oh"),
   * which is what makes it sound like people rather than a synth. The pitch
   * rises a little, then falls as the "ooh" fades.
   */
  renderOoh(dur = 1.7) {
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(dur * sr);
    const buf = this.ctx.createBuffer(2, n, sr);
    const L = buf.getChannelData(0);
    const Rch = buf.getChannelData(1);
    const TBL = 4096;
    const sine = new Float32Array(TBL);
    for (let i = 0; i < TBL; i++) sine[i] = Math.sin((2 * Math.PI * i) / TBL);
    const formants = [
      [420, 90, 1],
      [820, 110, 0.55],
      [2600, 180, 0.08],
    ];
    const weight = (f) => {
      let a = 0;
      for (const [F, bw, A] of formants) a += A / (1 + ((f - F) / (bw / 2)) ** 2);
      return a;
    };
    const voices = 14;
    for (let v = 0; v < voices; v++) {
      const high = Math.random() < 0.4;
      const f0 = high ? 190 + Math.random() * 70 : 100 + Math.random() * 45;
      const delay = Math.random() * 0.12;
      const pan = Math.random() * 1.6 - 0.8;
      const gl = Math.sqrt((1 - pan) / 2) / voices;
      const gr = Math.sqrt((1 + pan) / 2) / voices;
      const H = Math.min(18, Math.floor(3200 / f0));
      const amps = new Float32Array(H + 1);
      let phase = 0;
      const vib = 4.5 + Math.random() * 1.5;
      for (let i = Math.floor(delay * sr); i < n; i++) {
        const t = i / sr - delay;
        // pitch: up ~6 % in the first quarter second, then down ~14 %
        const contour = t < 0.25 ? 1 + 0.06 * (t / 0.25) : 1.06 - 0.2 * Math.min(1, (t - 0.25) / (dur - 0.3));
        const f = f0 * contour * (1 + 0.006 * Math.sin(2 * Math.PI * vib * t));
        if ((i & 127) === 0) for (let k = 1; k <= H; k++) amps[k] = (weight(k * f) / Math.pow(k, 0.35)) * 0.5;
        phase += f / sr;
        if (phase > 1) phase -= 1;
        let y = 0;
        for (let k = 1; k <= H; k++) y += amps[k] * sine[((phase * k * TBL) | 0) & (TBL - 1)];
        const env = Math.min(1, t / 0.14) * Math.exp(-Math.max(0, t - 0.4) / 0.45);
        y *= env;
        L[i] += y * gl;
        Rch[i] += y * gr;
      }
    }
    // breath: a whisper of filtered noise under the voices
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      lp += 0.08 * (Math.random() * 2 - 1 - lp);
      const b = lp * 0.05 * Math.min(1, t / 0.14) * Math.exp(-Math.max(0, t - 0.4) / 0.45);
      L[i] += b;
      Rch[i] += b;
    }
    return this.normalize(buf, 0.5);
  }

  /** Render the crowd sounds once, when the browser is idle. */
  prepareCrowd() {
    if (!this.ctx || this.crowdSamples || this._crowdPending) return;
    this._crowdPending = true;
    const go = () => {
      this.crowdSamples = { applause: [this.renderApplause(), this.renderApplause()], ooh: [this.renderOoh(), this.renderOoh()] };
      this._crowdPending = false;
    };
    if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 2000 });
    else setTimeout(go, 400);
  }

  /** kind: 'applause' | 'ooh'. level: 0..1. */
  crowd(kind, level = 1) {
    if (!this.ctx || this.crowdVolume <= 0) return;
    if (!this.crowdSamples) return this.prepareCrowd();
    const list = this.crowdSamples[kind];
    if (!list) return;
    const now = this.ctx.currentTime;
    if (this._lastCrowd && now - this._lastCrowd < 0.6) return; // one reaction at a time
    this._lastCrowd = now;
    const src = this.ctx.createBufferSource();
    src.buffer = list[(Math.random() * list.length) | 0];
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = this.ctx.createGain();
    g.gain.value = level;
    src.connect(g).connect(this.crowdBus);
    src.start(now + 0.03);
    src.onended = () => src.disconnect();
  }
}
