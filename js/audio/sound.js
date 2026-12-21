/**
 * Synthesised sound effects (no audio files). Loudness follows impact speed.
 * Audio starts only after the first user gesture, as browsers require.
 */
export class Sound {
  constructor() {
    this.ctx = null;
    this.sfxVolume = 0.8;
    this.musicVolume = 0.0;
    this.music = null;
    this._noise = null;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.sfx = this.ctx.createGain();
      this.sfx.gain.value = this.sfxVolume;
      this.sfx.connect(this.master);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this.musicVolume * 0.25;
      this.musicBus.connect(this.master);
      this._noise = this.makeNoise();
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

  makeNoise() {
    const len = this.ctx.sampleRate * 0.5;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  hit(kind, speed) {
    if (!this.ctx || this.sfxVolume <= 0) return;
    const t = this.ctx.currentTime;
    const amp = Math.min(1, Math.pow(Math.max(0, speed) / 4, 0.8));
    if (amp < 0.01) return;
    if (kind === 'ball') this.click(t, amp, 3400 + Math.random() * 500, 0.035);
    else if (kind === 'cue') this.click(t, amp * 0.6, 1500, 0.03, 900);
    else if (kind === 'cushion') this.thump(t, amp * 0.8, 120, 0.09);
    else if (kind === 'pocket') {
      this.thump(t, 0.5, 90, 0.16);
      this.click(t + 0.05, 0.25, 900, 0.06, 500);
    }
  }

  click(t, amp, freq, dur, low = 2000) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp * 0.9, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 0.3, dur + 0.02);

    const osc = ctx.createOscillator();
    osc.frequency.value = low + Math.random() * 200;
    const og = ctx.createGain();
    og.gain.setValueAtTime(amp * 0.25, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.8);
    osc.connect(og).connect(this.sfx);
    osc.start(t);
    osc.stop(t + dur);
  }

  thump(t, amp, freq, dur) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.6, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp * 0.7, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.sfx);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(amp * 0.3, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.6);
    src.connect(lp).connect(ng).connect(this.sfx);
    src.start(t, Math.random() * 0.3, dur);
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
