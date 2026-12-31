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
  afterShotCamera: 'overview', // 'stay' | 'overview'
  aimGuide: 'standard', // 'none' | 'standard' | 'guide'
  powerSide: 'right', // which edge holds the power control on touch screens
  showShotSpeed: true,
  turnHandover: false, // hide the table between players in a local match
  showFps: false,
  vibration: true, // haptic feedback on hits, pots and fouls (phones)
  aiLevel: 'medium', // last difficulty picked against the computer
  gameType: 'eight', // last game picked: 'eight' | 'nine'
  playerName: 'Player 1',
  frameCap: 0, // fps limit: 0 = display refresh rate; phones default to 60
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
  // Revision 2 changed two defaults: table view after the shot on, the
  // "Ready?" handover screen off. Apply them once to saved settings too.
  if (stored && !(stored.rev >= 2)) {
    s.afterShotCamera = 'overview';
    s.turnHandover = false;
  }
  s.rev = 2;
  if (!stored || !('frameCap' in stored)) {
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    s.frameCap = coarse || window.Capacitor ? 60 : 0;
  }
  if (!stored) {
    // Sensible first-run default for phones and small tablets.
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    // The mobile render path (see render/device.js) keeps High smooth on
    // phones; adaptive resolution handles slower devices.
    if (coarse) s.quality = 'high';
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
