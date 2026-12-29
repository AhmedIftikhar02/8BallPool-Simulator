import * as THREE from 'three';

/**
 * HDRI lighting for the billiard hall.
 *
 * A high-dynamic-range equirectangular image of the room is generated on the
 * device (no download, works offline in the Android app) and prefiltered
 * with PMREM into the image-based lighting every PBR material uses:
 * diffuse ambient from the dark walls and floor, and the bright rectangular
 * table lamp, the wall sconces and the lit ceiling patch as sharp, real
 * reflections on the lacquered rails, the cue and the brass.
 *
 * The image matches the modelled room (same lamp, room size and sconce
 * positions), so reflections line up with what is on screen.
 * Values are linear radiance: the lamp is ~40× brighter than white paper,
 * which is what makes highlights look like a light instead of a white patch.
 *
 * Cost: one-off ~10-30 ms at start-up, then a single texture lookup per
 * pixel, exactly like the previous generic studio environment.
 */

// Scene layout (three.js units, metres; the cloth is at y = 0).
const PROBE_Y = 0.3; // eye height the image is taken from
const LAMP_Y = 0.95;
const LAMP = { hx: 0.92, hz: 0.18 }; // diffuser half size
const SHADE = { hx: 0.95, hz: 0.21 };
// The lamp fills ~1 sr of the probe's sky, so its radiance sets the ambient
// level of everything: bright enough to read as a light in reflections
// (tone mapping clips it to white), dim enough to keep the room dark.
const LAMP_RADIANCE = [9, 8.2, 6.8];
const FLOOR_Y = -0.775;
const CEIL_Y = FLOOR_Y + 3.2;
const ROOM = { hx: 4.5, hz: 3.5 };

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Linear RGB radiance seen from the probe in direction (dx, dy, dz). */
function radiance(dx, dy, dz, out) {
  // ---- the table lamp (diffuser + dark shade around it)
  if (dy > 0) {
    const t = (LAMP_Y - PROBE_Y) / dy;
    const x = dx * t;
    const z = dz * t;
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax < SHADE.hx && az < SHADE.hz) {
      // soft edge across ~1.5 cm so the reflection is not aliased
      const k = (1 - smooth(LAMP.hx - 0.015, LAMP.hx, ax)) * (1 - smooth(LAMP.hz - 0.015, LAMP.hz, az));
      // slightly brighter centre, like a real diffuser over tubes
      const hot = 1 + 0.25 * Math.cos((z / LAMP.hz) * Math.PI * 0.5);
      out[0] = 0.01 + k * LAMP_RADIANCE[0] * hot;
      out[1] = 0.01 + k * LAMP_RADIANCE[1] * hot;
      out[2] = 0.01 + k * LAMP_RADIANCE[2] * hot;
      return out;
    }
  }
  // ---- the room box
  let t = Infinity;
  let face = 0;
  const test = (tt, f) => {
    if (tt > 0 && tt < t) {
      t = tt;
      face = f;
    }
  };
  if (dx > 0) test(ROOM.hx / dx, 1);
  else if (dx < 0) test(-ROOM.hx / dx, 1);
  if (dz > 0) test(ROOM.hz / dz, 2);
  else if (dz < 0) test(-ROOM.hz / dz, 2);
  if (dy > 0) test((CEIL_Y - PROBE_Y) / dy, 3);
  else if (dy < 0) test((FLOOR_Y - PROBE_Y) / dy, 4);
  const x = dx * t;
  const y = PROBE_Y + dy * t;
  const z = dz * t;

  if (face === 4) {
    // Dark varnished plank floor, lit in a pool under the lamp.
    const plank = Math.floor((z + 10) / 0.14);
    const v = 0.75 + 0.5 * hash2(plank, Math.floor((x + 10) / 1.2 + plank * 0.37));
    const pool = Math.exp(-(x * x) / 3.2 - (z * z) / 1.6);
    out[0] = (0.028 + pool * 0.16) * v;
    out[1] = (0.018 + pool * 0.11) * v;
    out[2] = (0.011 + pool * 0.07) * v;
    return out;
  }
  if (face === 3) {
    // Ceiling: almost black, faint warm bounce above the lamp.
    const glow = Math.exp(-(x * x) / 2 - (z * z) / 1);
    out[0] = 0.006 + glow * 0.05;
    out[1] = 0.006 + glow * 0.04;
    out[2] = 0.006 + glow * 0.03;
    return out;
  }
  // Walls: coordinate along the wall and height above the floor.
  const along = face === 1 ? z : x;
  const len = face === 1 ? 2 * ROOM.hz : 2 * ROOM.hx;
  const h = y - FLOOR_Y;
  let r;
  let g;
  let b;
  if (h < 1.0) {
    // wainscot panels (dark walnut) with a lighter cap rail
    const cap = h > 0.96 ? 1.6 : 1;
    const panel = Math.abs(((along + 20) % 0.9) - 0.45) < 0.4 ? 1 : 0.7;
    r = 0.022 * cap * panel;
    g = 0.013 * cap * panel;
    b = 0.008 * cap * panel;
  } else {
    // muted green-grey plaster
    r = 0.02;
    g = 0.026;
    b = 0.023;
  }
  // Warm sconces at 1.9 m, ±30 % of the wall length (as modelled in the scene).
  for (const k of [-0.3, 0.3]) {
    const du = along - k * len;
    const dv = h - 1.9;
    const d2 = du * du + dv * dv;
    if (d2 < 0.0036) {
      // bulb
      r += 22;
      g += 15;
      b += 7.5;
    } else {
      // glow on the plaster: a soft halo, stretched downward like a shade throws it
      const halo = Math.exp(-d2 / 0.05) * 0.9 + Math.exp(-(du * du) / 0.18 - ((dv + 0.3) * (dv + 0.3)) / 0.9) * 0.35;
      r += halo * 1.0;
      g += halo * 0.72;
      b += halo * 0.42;
    }
  }
  // Framed pictures between the sconces on the long walls, dimly lit.
  if (face === 2 && Math.abs(along) < 0.55 && h > 1.45 && h < 2.15) {
    const inner = Math.abs(along) < 0.49 && h > 1.51 && h < 2.09;
    const f = inner ? 0.05 : 0.012;
    r = f * 1.1;
    g = f;
    b = f * 0.8;
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
  return out;
}

/**
 * Build the equirectangular HDR image (half float, linear).
 * Row 0 is straight down, matching three.js' equirect lookup with flipY off.
 */
export function hallHDRI(width = 512) {
  const w = width;
  const h = width / 2;
  const data = new Uint16Array(w * h * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  const c = [0, 0, 0];
  const acc = [0, 0, 0];
  // 2×2 supersampling near the bright lamp and bulbs keeps their edges clean
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      acc[0] = acc[1] = acc[2] = 0;
      for (let s = 0; s < 4; s++) {
        const u = (i + 0.25 + 0.5 * (s & 1)) / w;
        const v = (j + 0.25 + 0.5 * (s >> 1)) / h;
        const phi = (u - 0.5) * Math.PI * 2; // atan2(z, x)
        const theta = (v - 0.5) * Math.PI; // asin(y)
        const cy = Math.cos(theta);
        radiance(cy * Math.cos(phi), Math.sin(theta), cy * Math.sin(phi), c);
        acc[0] += c[0];
        acc[1] += c[1];
        acc[2] += c[2];
      }
      const k = (j * w + i) * 4;
      data[k] = toHalf(acc[0] / 4);
      data[k + 1] = toHalf(acc[1] / 4);
      data[k + 2] = toHalf(acc[2] / 4);
      data[k + 3] = 15360; // 1.0
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Prefiltered (PMREM) environment from the hall HDRI, ready for scene.environment. */
export function hallEnvironment(renderer, width = 512) {
  const hdr = hallHDRI(width);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(hdr).texture;
  pmrem.dispose();
  return { env, hdr };
}
