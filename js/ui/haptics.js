/**
 * Vibration feedback. In the Android app it uses the Capacitor Haptics
 * plugin (real haptic engine); in a mobile browser it falls back to the
 * Vibration API. Silently does nothing where neither exists.
 */
export class Haptics {
  constructor(settings) {
    this.settings = settings;
    this.last = 0;
    const C = window.Capacitor;
    this.native = null;
    try {
      if (C && C.isNativePlatform && C.isNativePlatform()) this.native = (C.Plugins && C.Plugins.Haptics) || (C.registerPlugin && C.registerPlugin('Haptics')) || null;
    } catch {
      this.native = null;
    }
    // Browser fallback only on touch screens (desktop Chrome has the API too).
    const touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    this.canVibrate = touch && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  get on() {
    return this.settings.vibration !== false && (this.native || this.canVibrate);
  }

  /** One tap. strength: 'light' | 'medium' | 'heavy'. */
  tap(strength = 'light', minGapMs = 45) {
    if (!this.on) return;
    const now = performance.now();
    if (now - this.last < minGapMs) return;
    this.last = now;
    const ms = strength === 'heavy' ? 38 : strength === 'medium' ? 22 : 10;
    if (this.native) {
      this.native.impact({ style: strength.toUpperCase() }).catch(() => this.vibrate(ms));
    } else this.vibrate(ms);
  }

  /** A pattern of taps, e.g. [heavy, 90ms, medium]. */
  pattern(steps) {
    if (!this.on) return;
    let t = 0;
    for (const s of steps) {
      if (typeof s === 'number') t += s;
      else setTimeout(() => this.tap(s, 0), t);
    }
  }

  vibrate(ms) {
    try {
      // Browsers only allow vibration after the player has touched the page.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      if (this.canVibrate) navigator.vibrate(ms);
    } catch {
      /* not allowed here */
    }
  }

  /**
   * Pulling the power bar: a tick at every tenth of power, firmer as the cue
   * goes back further, like tension building in the arm.
   */
  powerTick(power) {
    const step = Math.floor(power * 10);
    if (step === this._powerStep) return;
    const up = step > (this._powerStep ?? -1);
    this._powerStep = step;
    if (!up || step <= 0) return;
    this.tap(step >= 8 ? 'heavy' : step >= 4 ? 'medium' : 'light', 30);
  }

  /** Physics event of the running shot. */
  event(e) {
    const v = e.speed || 0;
    if (e.type === 'ball' && v > 0.9) this.tap(v > 3 ? 'medium' : 'light', 70);
    else if (e.type === 'cushion' && v > 2.2) this.tap('light', 90);
    else if (e.type === 'pocketed') {
      // the drop: a firm thud, then the ball settling in the pocket
      this.tap('heavy', 60);
      setTimeout(() => this.tap('light', 0), 70);
    }
  }

  strike(power) {
    this._powerStep = -1;
    this.tap(power > 0.75 ? 'heavy' : power > 0.35 ? 'medium' : 'light', 0);
  }
}
