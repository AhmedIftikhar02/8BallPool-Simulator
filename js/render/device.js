/**
 * Device profile, decided once at start-up.
 *
 * Phones and tablets (touch-first screens, or the Android app) get a render
 * path tuned for mobile GPUs: fewer shadow passes, no per-pixel area light,
 * lighter texture filtering, and a 60 fps frame cap so 90/120 Hz screens do
 * not push the GPU into thermal throttling (the main cause of lag that gets
 * worse after a minute of play).
 */
function detectMobile() {
  try {
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) return true;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const ua = navigator.userAgent || '';
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return coarse || mobileUA;
  } catch {
    return false;
  }
}

export const IS_MOBILE = detectMobile();

/** Anisotropic filtering level for every texture (memory bandwidth on phones). */
export const ANISO = IS_MOBILE ? 4 : 8;

/** Largest procedural texture edge to generate on this device. */
export const MAX_TEX = IS_MOBILE ? 1024 : 2048;
