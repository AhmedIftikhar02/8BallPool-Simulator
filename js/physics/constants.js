/**
 * Physical constants and tunable simulation parameters.
 *
 * Units: SI throughout (metres, kilograms, seconds, radians).
 * Physics frame: x = along the table length, y = across the width, z = up.
 * The table bed (slate surface) is z = 0, so a resting ball has z = R.
 *
 * Every value below is a documented *starting estimate*, not a measured
 * calibration of a specific table. Use the calibration panel (Settings →
 * Physics) to adjust them against a real table, e.g. by timing how far a
 * rolling ball travels or measuring rebound angles.
 */

/** Ball specification (WPA equipment specifications). */
export const BALL = Object.freeze({
  radius: 0.028575, // 2 1/4 in diameter
  mass: 0.17, // 6 oz (WPA allows 5.5–6 oz)
});

/** 9-ft American pool table (WPA equipment specifications). */
export const TABLE = Object.freeze({
  length: 2.54, // playing surface 100 in, nose to nose
  width: 1.27, // 50 in
  cornerMouth: 0.1168, // 4.6 in (WPA: 4.5–4.625 in)
  sideMouth: 0.13, // 5.1 in (WPA: 5–5.125 in)
  cornerJawAngle: 142, // degrees, cut angle of corner jaws (WPA 142° ±1)
  sideJawAngle: 104, // degrees, cut angle of side jaws (WPA 104° ±1)
  cornerShelf: 0.04, // mouth line to slate edge (WPA 1–2.25 in)
  sideShelf: 0.006, // (WPA 0–0.375 in)
  cornerHoleRadius: 0.058, // radius of the slate cut-out (drop point)
  sideHoleRadius: 0.064,
  cushionNoseHeight: 0.0363, // 63.5 % of ball diameter (WPA 62.5–64.5 %)
  cushionDepth: 0.05, // nose to back of rubber, visual + jaw length
  railWidth: 0.12, // wooden rail top width (visual)
  railHeight: 0.046, // rail top above the slate (visual + cue clearance)
  bedHeight: 0.775, // slate surface above the floor (WPA 29.25–31 in)
});

/**
 * Default simulation parameters with sources. Kept as plain data so the
 * calibration UI can edit, store and restore them.
 */
export const DEFAULT_PARAMS = Object.freeze({
  gravity: 9.81,
  // Ball–cloth sliding friction. Alciatore, "Pool and billiards physics
  // principles" (TP 4.x) and pooltool default u_s = 0.2.
  muSlide: 0.2,
  // Rolling resistance (literature range ~0.005–0.015; pooltool uses 0.01).
  // 0.013 matches an average club cloth; a new fast tournament cloth is lower.
  // Use Settings → Physics → Roll test to match your own table.
  muRoll: 0.013,
  // Deceleration of spin about the vertical axis (side spin), rad/s².
  // Derived from pooltool's spinning-friction default (u_sp ≈ 0.444·R): 5·u_sp·g/(2R) ≈ 10.9.
  spinDecel: 10.9,
  // Ball–ball coefficient of restitution (phenolic resin balls ≈ 0.92–0.98).
  ballRestitution: 0.95,
  // Ball–ball friction as a function of sliding speed: mu = a + b·exp(−c·v).
  // Fit from Alciatore, "Mathematical model of throw" (TP A.14).
  ballFrictionA: 9.951e-3,
  ballFrictionB: 0.108,
  ballFrictionC: 1.088,
  // Ball–cushion restitution and friction, Han (2005) cushion model.
  // e ≈ 0.85 from van Balen (2008); friction 0.2 is pooltool's default.
  cushionRestitution: 0.85,
  cushionFriction: 0.2,
  // Cue stick. Typical playing cue 18–21 oz.
  cueMass: 0.54,
  // Effective cue-tip / ball restitution (leather tip), ~0.7–0.8.
  cueTipRestitution: 0.75,
  // Effective "end mass" of the shaft that governs squirt (Alciatore TP A.31).
  // Standard shafts ≈ 10–15 g, low-squirt shafts ≈ 5–8 g.
  cueEndMass: 0.011,
  // Largest usable tip offset as a fraction of R before a miscue becomes likely.
  maxTipOffset: 0.5,
  // Cue stick speed range mapped from the power control (m/s).
  minCueSpeed: 0.12,
  maxCueSpeed: 8.0,
  // Fixed simulation step (s). Collisions inside a step are resolved at
  // their exact time of impact, so this only bounds integration error.
  timeStep: 1 / 1000,
});

/** Labels, ranges and units for the calibration panel. */
export const PARAM_META = [
  { key: 'muSlide', label: 'Cloth sliding friction', min: 0.1, max: 0.35, step: 0.005, unit: '' },
  { key: 'muRoll', label: 'Rolling resistance', min: 0.003, max: 0.025, step: 0.0005, unit: '' },
  { key: 'spinDecel', label: 'Side-spin decay', min: 2, max: 25, step: 0.1, unit: 'rad/s²' },
  { key: 'ballRestitution', label: 'Ball–ball restitution', min: 0.85, max: 1, step: 0.005, unit: '' },
  { key: 'ballFrictionB', label: 'Ball–ball friction (throw)', min: 0, max: 0.2, step: 0.002, unit: '' },
  { key: 'cushionRestitution', label: 'Cushion restitution', min: 0.6, max: 0.95, step: 0.005, unit: '' },
  { key: 'cushionFriction', label: 'Cushion friction', min: 0, max: 0.4, step: 0.005, unit: '' },
  { key: 'cueMass', label: 'Cue mass', min: 0.45, max: 0.6, step: 0.005, unit: 'kg' },
  { key: 'cueTipRestitution', label: 'Cue tip restitution', min: 0.5, max: 0.9, step: 0.01, unit: '' },
  { key: 'cueEndMass', label: 'Shaft end mass (squirt)', min: 0.003, max: 0.02, step: 0.0005, unit: 'kg' },
  { key: 'maxCueSpeed', label: 'Max cue speed', min: 4, max: 11, step: 0.1, unit: 'm/s' },
];

export const STATE = Object.freeze({
  STATIONARY: 0,
  SPINNING: 1, // only spinning about the vertical axis
  SLIDING: 2,
  ROLLING: 3,
  FALLING: 4, // dropping into a pocket
  POCKETED: 5,
});
