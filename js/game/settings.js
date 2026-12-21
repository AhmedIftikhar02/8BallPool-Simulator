import { DEFAULT_PARAMS } from '../physics/constants.js';

const KEY = 'pool-sim-settings-v1';

export const DEFAULT_SETTINGS = {
  quality: 'high',
  autoQuality: true, // lower resolution, then shadows, if the frame rate drops
  sfxVolume: 0.8,
  musicVolume: 0,
  aimSensitivity: 1, // multiplier for drag aiming
  fineAimSensitivity: 1,
  zoomSensitivity: 1,
  afterShotCamera: 'stay', // 'stay' | 'overview'
  powerSide: 'right', // which edge holds the power control on touch screens
  showShotSpeed: true,
  turnHandover: true, // hide the table between players in a local match
  showFps: false,
  defaultElevation: 4, // degrees
  physics: { ...DEFAULT_PARAMS },
};

export function loadSettings() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    stored = null;
  }
  const s = { ...DEFAULT_SETTINGS, ...(stored || {}) };
  s.physics = { ...DEFAULT_PARAMS, ...((stored && stored.physics) || {}) };
  if (!stored) {
    // Sensible first-run default for phones and small tablets.
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (coarse) s.quality = 'medium';
  }
  return s;
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: settings last for this session only */
  }
}
