import * as THREE from 'three';
import { ANISO } from './device.js';

/**
 * Procedural textures drawn on canvases, so the game needs no image downloads.
 */

export const BALL_COLORS = {
  // Tournament-set colours, chosen so every pair stays easy to tell apart on
  // a phone under the lamp: a clean yellow (not orange), a true crimson red
  // (not orange), a pure orange, and a burgundy 7 with a blue lean so it is
  // never mistaken for the red 3. Green and purple are kept light enough not
  // to read as black.
  1: '#ffcc00',
  2: '#1747c9',
  3: '#d0141f',
  4: '#5a2d91',
  5: '#ff6400',
  6: '#0b7a43',
  7: '#7d1f2b',
  8: '#0d0d0d',
};

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Equirectangular texture for a numbered ball. */
export function ballTexture(num, size = 1024) {
  const w = size;
  const h = size / 2;
  const c = canvas(w, h);
  const g = c.getContext('2d');
  const ivory = '#f8f5ec';
  const pxPerRad = w / (2 * Math.PI);

  if (num === 0) {
    g.fillStyle = ivory;
    g.fillRect(0, 0, w, h);
    // Six red measle dots (like a pro cue ball) make spin readable.
    const dots = [
      [0, 0],
      [Math.PI / 2, 0],
      [Math.PI, 0],
      [-Math.PI / 2, 0],
      [0, Math.PI / 2],
      [0, -Math.PI / 2],
    ];
    g.fillStyle = '#b3262c';
    for (const [lon, lat] of dots) {
      const x = ((lon + Math.PI) / (2 * Math.PI)) * w;
      const y = ((Math.PI / 2 - lat) / Math.PI) * h;
      if (Math.abs(lat) > 1.5) {
        g.fillRect(0, lat > 0 ? 0 : h - 7, w, 7);
      } else {
        g.beginPath();
        g.ellipse(x, y, 0.09 * pxPerRad, 0.09 * pxPerRad, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else {
    const col = BALL_COLORS[num > 8 ? num - 8 : num];
    const stripe = num > 8;
    g.fillStyle = stripe ? ivory : col;
    g.fillRect(0, 0, w, h);
    if (stripe) {
      const band = 0.58 * pxPerRad; // stripe half-height (latitude ≈ ±33°)
      g.fillStyle = col;
      g.fillRect(0, h / 2 - band, w, band * 2);
    }
    // Two number circles, opposite sides on the equator.
    for (const u of [0.25, 0.75]) {
      const x = u * w;
      const y = h / 2;
      const r = 0.36 * pxPerRad;
      g.fillStyle = ivory;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#141414';
      g.font = `700 ${Math.round(r * (num > 9 ? 1.05 : 1.25))}px "Helvetica Neue", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(num), x, y + r * 0.06);
      if (num === 6 || num === 9) {
        g.fillRect(x - r * 0.3, y + r * 0.55, r * 0.6, r * 0.08);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = ANISO;
  return tex;
}

/** Fine woven-cloth noise, tiled across the bed. */
export function clothTexture(base = '#1c6b47') {
  const s = 256;
  const c = canvas(s, s);
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, s, s);
  const img = g.getImageData(0, 0, s, s);
  const rnd = seeded(11);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n * 1.2));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = ANISO;
  return tex;
}

/**
 * Normal map of worsted billiard cloth: a fine twill weave plus loose
 * fibres, converted from a height field. Tiled many times across the bed.
 */
export function clothNormalMap(size = 256) {
  const c = canvas(size, size);
  const g = c.getContext('2d');
  const rnd = seeded(77);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  // diagonal twill ridges
  const pitch = 4;
  for (let i = -size; i < size * 2; i += pitch) {
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + size, size);
    g.stroke();
  }
  // stray fibres
  for (let k = 0; k < 900; k++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const a = rnd() * Math.PI * 2;
    const l = 2 + rnd() * 6;
    g.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)';
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // height → normals (wrap-around Sobel)
  const src = g.getImageData(0, 0, size, size).data;
  const out = g.createImageData(size, size);
  const h = (x, y) => src[(((y + size) % size) * size + ((x + size) % size)) * 4] / 255;
  const strength = 2.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const nz = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out.data[i] = (-dx * nz * 0.5 + 0.5) * 255;
      out.data[i + 1] = (dy * nz * 0.5 + 0.5) * 255;
      out.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = ANISO;
  return tex;
}

/** Soft round shadow used under each ball (contact occlusion). */
export function contactShadowTexture() {
  const s = 128;
  const c = canvas(s, s);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  // tight occlusion core, then a long soft penumbra (smooth, no banding)
  grad.addColorStop(0, 'rgba(0,0,0,0.9)');
  grad.addColorStop(0.1, 'rgba(0,0,0,0.72)');
  grad.addColorStop(0.22, 'rgba(0,0,0,0.38)');
  grad.addColorStop(0.4, 'rgba(0,0,0,0.16)');
  grad.addColorStop(0.65, 'rgba(0,0,0,0.05)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(c);
}

/** 1-D falloff (dark → clear) for occlusion strips along the cushion base. */
export function edgeShadowTexture() {
  const c = canvas(4, 64);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.35, 'rgba(0,0,0,0.2)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 64);
  return new THREE.CanvasTexture(c);
}

/** Walnut-like wood grain. */
export function woodTexture(base = '#3b2215', seed = 5, w = 1024, h = 256) {
  const c = canvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const rnd = seeded(seed);
  for (let i = 0; i < 140; i++) {
    const y = rnd() * h;
    const amp = 2 + rnd() * 6;
    const freq = 0.002 + rnd() * 0.01;
    const phase = rnd() * 10;
    const light = rnd() < 0.5;
    g.strokeStyle = light ? `rgba(255,214,170,${0.03 + rnd() * 0.05})` : `rgba(10,4,0,${0.08 + rnd() * 0.12})`;
    g.lineWidth = 0.6 + rnd() * 2.2;
    g.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const yy = y + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1) * amp * 0.3;
      if (x === 0) g.moveTo(x, yy);
      else g.lineTo(x, yy);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = ANISO;
  return tex;
}

/**
 * Lounge wall: dark panelled surface with warm pools of light from two
 * sconces. Used as an emissive map so it reads without extra scene lights.
 */
export function wallTexture() {
  const w = 1024;
  const h = 512;
  const c = canvas(w, h);
  const g = c.getContext('2d');
  const base = g.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#0e1110');
  base.addColorStop(0.55, '#2a2f2c');
  base.addColorStop(1, '#1a1e1c');
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  // vertical panel seams
  for (let x = 0; x < w; x += w / 8) {
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(x, 0, 2, h);
    g.fillStyle = 'rgba(255,255,255,0.025)';
    g.fillRect(x + 2, 0, 1, h);
  }
  // sconce glow (sconces at 20 % and 80 % of the width, ~59 % up the wall)
  for (const u of [0.2, 0.8]) {
    const gx = u * w;
    const gy = h * (1 - 0.59);
    const glow = g.createRadialGradient(gx, gy, 4, gx, gy, h * 0.8);
    glow.addColorStop(0, 'rgba(255,196,120,0.7)');
    glow.addColorStop(0.3, 'rgba(190,120,60,0.28)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Dark plank floor. */
export function floorTexture() {
  const w = 1024;
  const h = 1024;
  const c = canvas(w, h);
  const g = c.getContext('2d');
  const rnd = seeded(21);
  const plank = h / 8;
  for (let i = 0; i < 8; i++) {
    const shade = 18 + Math.floor(rnd() * 10);
    g.fillStyle = `rgb(${shade + 10},${shade + 4},${shade})`;
    g.fillRect(0, i * plank, w, plank);
    for (let k = 0; k < 30; k++) {
      g.strokeStyle = `rgba(0,0,0,${0.08 + rnd() * 0.1})`;
      g.lineWidth = 1;
      const y = i * plank + rnd() * plank;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(w * 0.3, y + rnd() * 6 - 3, w * 0.6, y + rnd() * 6 - 3, w, y + rnd() * 4 - 2);
      g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.55)';
    g.fillRect(0, i * plank, w, 2);
    const seam = rnd() * w;
    g.fillRect(seam, i * plank, 2, plank);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
