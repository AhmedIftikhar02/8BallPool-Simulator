/**
 * Landscape on phones.
 *  - Android app: locked by the manifest (sensorLandscape), nothing to do here.
 *  - Installed web app: the web manifest asks for landscape.
 *  - Phone browser: the Screen Orientation API only locks in fullscreen, and
 *    fullscreen needs a tap, so main.js calls this on taps until it holds.
 *  - iPhone Safari has no lock API; the "rotate your device" card remains.
 */
const native = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

let busy = false;

export async function lockLandscape() {
  if (busy || native()) return false;
  const o = screen.orientation;
  if (!o || typeof o.lock !== 'function') return false;
  busy = true;
  try {
    try {
      await o.lock('landscape');
      return true;
    } catch {
      /* needs fullscreen first */
    }
    const el = document.documentElement;
    const request = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!document.fullscreenElement && request) {
      try {
        await request.call(el, { navigationUI: 'hide' });
        await o.lock('landscape');
        return true;
      } catch {
        /* not allowed outside a user gesture, or unsupported */
      }
    }
    return false;
  } finally {
    busy = false;
  }
}

/** True when the screen is already locked/held in landscape fullscreen. */
export function landscapeHeld() {
  const t = (screen.orientation && screen.orientation.type) || '';
  return t.startsWith('landscape') && (native() || !!document.fullscreenElement || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches);
}
