import * as THREE from 'three';
import { ANISO } from './device.js';

/**
 * Procedural PBR map sets (albedo + roughness + normal) generated on the
 * client, so the game ships no image files. Each generator builds a height
 * field and a colour field from tileable fractal noise, then derives the
 * normal map from the height field.
 */

// ---------------------------------------------------------------- noise
function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable value noise with period (px, py) lattice cells. */
function valueNoise(x, y, px, py, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px;
  const y0 = ((yi % py) + py) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const a = hash(x0, y0, seed);
  const b = hash(x1, y0, seed);
  const c = hash(x0, y1, seed);
  const d = hash(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal noise over a unit tile: (s, t) in [0,1). */
function fbm(s, t, fx, fy, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const k = 1 << o;
    sum += amp * valueNoise(s * fx * k, t * fy * k, fx * k, fy * k, seed + o * 17);
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Tileable cellular (Worley) distance for leather pores/grain. */
function cellular(s, t, cells, seed) {
  const x = s * cells;
  const y = t * cells;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let d1 = 9;
  let d2 = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = xi + i;
      const cy = yi + j;
      const wx = ((cx % cells) + cells) % cells;
      const wy = ((cy % cells) + cells) % cells;
      const px = cx + hash(wx, wy, seed);
      const py = cy + hash(wx, wy, seed + 9);
      const d = Math.hypot(px - x, py - y);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) d2 = d;
    }
  }
  return { d1, d2 };
}

// ---------------------------------------------------------------- helpers
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas, srgb, repeat) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}

/** Normal map from a height array (tileable Sobel). */
function normalFromHeight(height, w, h, strength) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const H = (x, y) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y - 1) + 2 * H(x + 1, y) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x - 1, y) - H(x - 1, y + 1)) * strength;
      const dy = (H(x - 1, y + 1) + 2 * H(x, y + 1) + H(x + 1, y + 1) - H(x - 1, y - 1) - 2 * H(x, y - 1) - H(x + 1, y - 1)) * strength;
      const n = 1 / Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      img.data[i] = (-dx * n * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * n * 0.5 + 0.5) * 255;
      img.data[i + 2] = (n * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function fillCanvas(w, h, fn) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, gg, b] = fn(x, y);
      const i = (y * w + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = gg;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

const mix = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- wood
/**
 * Quarter-sawn hardwood (walnut / rosewood tones). Grain runs along u.
 * Growth rings are warped by low-frequency noise; open pores are fine
 * dark streaks that also cut into the height field; the lacquer gives a
 * fairly even, slightly varied roughness.
 */
export function woodMaps({ size = 1024, dark = [38, 22, 14], light = [84, 52, 32], seed = 3 } = {}) {
  const w = size;
  const h = size / 4;
  const height = new Float32Array(w * h);
  const tone = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const t = y / h;
    for (let x = 0; x < w; x++) {
      const s = x / w;
      const warp = fbm(s, t, 3, 2, 3, seed) * 4;
      const rings = 0.5 + 0.5 * Math.sin((t * 34 + warp) * Math.PI * 2);
      const figure = fbm(s, t, 6, 24, 4, seed + 5);
      const pores = fbm(s, t, 64, 128, 2, seed + 11);
      const pore = pores < 0.33 ? (0.33 - pores) * 3 : 0;
      const v = Math.pow(rings, 2.2) * 0.45 + figure * 0.55;
      tone[y * w + x] = Math.max(0, Math.min(1, v - pore * 0.5));
      height[y * w + x] = rings * 0.25 + figure * 0.15 - pore * 0.6;
    }
  }
  const map = fillCanvas(w, h, (x, y) => {
    const v = tone[y * w + x];
    return [mix(dark[0], light[0], v), mix(dark[1], light[1], v), mix(dark[2], light[2], v)];
  });
  const rough = fillCanvas(w, h, (x, y) => {
    const r = 0.32 + (1 - tone[y * w + x]) * 0.12 + (height[y * w + x] < -0.1 ? 0.25 : 0);
    const v = Math.min(255, r * 255);
    return [v, v, v];
  });
  const normal = normalFromHeight(height, w, h, 1.4);
  return { map: toTexture(map, true), roughnessMap: toTexture(rough, false), normalMap: toTexture(normal, false) };
}

// ---------------------------------------------------------------- leather
/** Pebbled, slightly worn leather for the pocket drops. */
export function leatherMaps({ size = 512, base = [40, 26, 18], seed = 21 } = {}) {
  const w = size;
  const h = size;
  const height = new Float32Array(w * h);
  const shade = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = x / w;
      const t = y / h;
      const { d1, d2 } = cellular(s, t, 48, seed);
      const crease = Math.min(1, (d2 - d1) * 3);
      const wear = fbm(s, t, 4, 4, 4, seed + 3);
      height[y * w + x] = crease * 0.8 + wear * 0.2;
      shade[y * w + x] = 0.75 + crease * 0.2 + (wear - 0.5) * 0.3;
    }
  }
  const map = fillCanvas(w, h, (x, y) => {
    const k = shade[y * w + x];
    return [base[0] * k, base[1] * k, base[2] * k];
  });
  const rough = fillCanvas(w, h, (x, y) => {
    const v = (0.55 + (1 - height[y * w + x]) * 0.25) * 255;
    return [v, v, v];
  });
  const normal = normalFromHeight(height, w, h, 2.5);
  return { map: toTexture(map, true), roughnessMap: toTexture(rough, false), normalMap: toTexture(normal, false) };
}

// ---------------------------------------------------------------- brushed metal
/** Fine linear brushing for the pocket castings. */
export function brushedMetalMaps({ size = 256, seed = 31 } = {}) {
  const w = size;
  const h = size;
  const height = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      height[y * w + x] = fbm(x / w, y / h, 2, 96, 3, seed);
    }
  }
  const rough = fillCanvas(w, h, (x, y) => {
    const v = (0.22 + height[y * w + x] * 0.18) * 255;
    return [v, v, v];
  });
  const normal = normalFromHeight(height, w, h, 0.6);
  return { roughnessMap: toTexture(rough, false), normalMap: toTexture(normal, false) };
}

// ---------------------------------------------------------------- cue wrap
/** Irish-linen style wrap: tightly wound dark thread with a cross weave. */
export function linenWrapMaps({ size = 512, seed = 41 } = {}) {
  const w = size;
  const h = size;
  const height = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = x / w;
      const t = y / h;
      const thread = 0.5 + 0.5 * Math.sin((t * 90 + s * 2) * Math.PI * 2);
      const cross = 0.5 + 0.5 * Math.sin(s * 60 * Math.PI * 2);
      const n = fbm(s, t, 32, 32, 2, seed);
      height[y * w + x] = thread * 0.7 + cross * 0.15 + n * 0.15;
    }
  }
  const map = fillCanvas(w, h, (x, y) => {
    const v = 14 + height[y * w + x] * 22;
    return [v, v, v * 1.05];
  });
  const normal = normalFromHeight(height, w, h, 2);
  return { map: toTexture(map, true), normalMap: toTexture(normal, false) };
}
