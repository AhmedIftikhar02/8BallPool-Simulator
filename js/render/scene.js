import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { floorTexture, wallTexture } from './textures.js';
import { IS_MOBILE } from './device.js';
import { hallEnvironment } from './environment.js';
import { installGrading } from './grading.js';
import { PlanarReflection, REFLECT_LAYER } from './reflector.js';

// minPixelRatio: the floor the adaptive resolution may drop to to hold the frame rate.
// reflect: planar floor reflection render scale (0 = off); motes: dust motes in the lamp light.
const DESKTOP_QUALITY = {
  low: { pixelRatio: 1, minPixelRatio: 0.75, shadows: false, shadowSize: 512, antialias: false, reflect: 0, motes: 0, envSize: 256 },
  medium: { pixelRatio: 1.5, minPixelRatio: 1, shadows: true, shadowSize: 1024, antialias: true, reflect: 0.25, motes: 40, envSize: 512 },
  high: { pixelRatio: 2, minPixelRatio: 1, shadows: true, shadowSize: 2048, antialias: true, reflect: 0.33, motes: 70, envSize: 512 },
};
// Phones: no real-time shadow map at all (each ball has a contact shadow and
// the cloth lighting is baked once at load, see bakeSurface), and a fixed
// render scale. Mobile GPUs pay for every pixel, so High keeps full PBR
// materials and MSAA but renders at 1.75× instead of the screen's 2.5-3×.
// The reflection only re-renders when the camera moves and draws a few merged
// meshes at a fifth of the screen size, so phones keep it on High only.
const MOBILE_QUALITY = {
  low: { pixelRatio: 1, minPixelRatio: 0.75, shadows: false, shadowSize: 512, antialias: false, reflect: 0, motes: 0, envSize: 256 },
  medium: { pixelRatio: 1.4, minPixelRatio: 1, shadows: false, shadowSize: 512, antialias: true, reflect: 0, motes: 24, envSize: 256 },
  high: { pixelRatio: 1.75, minPixelRatio: 1.25, shadows: false, shadowSize: 512, antialias: true, reflect: 0.2, motes: 36, envSize: 256 },
};
export const QUALITY = IS_MOBILE ? MOBILE_QUALITY : DESKTOP_QUALITY;

/**
 * Renderer, lounge environment and lighting. The room is intentionally
 * dark and quiet so the lit table stays the focus.
 */
export class SceneView {
  constructor(container, quality = 'high') {
    this.container = container;
    this.qualityName = quality;
    const q = QUALITY[quality];
    this.renderer = new THREE.WebGLRenderer({ antialias: q.antialias, stencil: false, powerPreference: 'high-performance' });
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.minPixelRatio = Math.min(this.maxPixelRatio, q.minPixelRatio);
    this.ceilingPixelRatio = this.maxPixelRatio;
    this.slowWindows = 0;
    this.renderer.setPixelRatio(this.maxPixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // ACES filmic + colour grading in the same shader step (see grading.js).
    installGrading();
    this.renderer.toneMapping = THREE.CustomToneMapping;
    this.renderer.toneMappingExposure = 0.86;
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = IS_MOBILE ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0d0c);
    this.scene.fog = new THREE.Fog(0x0b0d0c, 6, 14);

    // HDRI image-based lighting of the hall (generated on the device).
    this.envSize = q.envSize;
    this.scene.environment = hallEnvironment(this.renderer, q.envSize).env;

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 40);
    this.reflection = null;
    this.buildRoom();
    this.buildLights(q);
    if (q.reflect > 0) this.reflection = new PlanarReflection(this.renderer, this.floor, { scale: q.reflect, strength: IS_MOBILE ? 0.3 : 0.38 });
    this.resize();
  }

  buildRoom() {
    const floorY = -0.775;
    const ftex = floorTexture();
    ftex.repeat.set(4, 4);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      IS_MOBILE
        ? new THREE.MeshLambertMaterial({ map: ftex })
        : new THREE.MeshStandardMaterial({ map: ftex, roughness: 0.55, metalness: 0, envMapIntensity: 0.25 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = floorY;
    floor.receiveShadow = true;
    floor.name = 'floor';
    this.floor = floor;
    this.scene.add(floor);

    // Walls with low wainscot panels
    const wallTex = wallTexture();
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1f2624, map: wallTex, emissive: 0xffffff, emissiveMap: wallTex, emissiveIntensity: 0.9, roughness: 0.95, envMapIntensity: 0.05, fog: false });
    const panelMat = new THREE.MeshStandardMaterial({ color: 0x2a1a10, emissive: 0x120a05, roughness: 0.6, envMapIntensity: 0.15, fog: false });
    const roomW = 9;
    const roomD = 7;
    const h = 3.2;
    const walls = [
      [0, -roomD / 2, 0],
      [0, roomD / 2, Math.PI],
      [-roomW / 2, 0, Math.PI / 2],
      [roomW / 2, 0, -Math.PI / 2],
    ];
    for (const [x, z, ry] of walls) {
      const len = Math.abs(ry) === Math.PI / 2 ? roomD : roomW;
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, h), wallMat);
      wall.position.set(x, floorY + h / 2, z);
      wall.rotation.y = ry;
      wall.layers.enable(REFLECT_LAYER);
      this.scene.add(wall);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, 1.0), panelMat);
      panel.position.set(x, floorY + 0.5, z);
      panel.rotation.y = ry;
      panel.translateZ(0.01);
      panel.layers.enable(REFLECT_LAYER);
      this.scene.add(panel);
      // warm wall sconces for depth
      for (const k of [-1, 1]) {
        const lamp = new THREE.Mesh(this._lampGeo || (this._lampGeo = new THREE.SphereGeometry(0.05, 16, 12)), this._lampMat || (this._lampMat = new THREE.MeshBasicMaterial({ color: 0xffcf8a })));
        lamp.position.set(x, floorY + 1.9, z);
        lamp.rotation.y = ry;
        lamp.translateX(k * len * 0.3);
        lamp.translateZ(0.08);
        lamp.layers.enable(REFLECT_LAYER);
        this.scene.add(lamp);
      }
    }
  }

  buildLights(q) {
    // Desktop High only: the area light and extra shadow lights are evaluated
    // per pixel on every lit surface, far too costly for phone GPUs.
    const full = this.qualityName === 'high' && !IS_MOBILE;
    // The HDRI supplies the ambient light now; a weak hemisphere keeps the
    // shadowed sides of the table from going flat black on Lambert surfaces.
    this.scene.add(new THREE.HemisphereLight(0xcfd6ff, 0x1a120c, full ? 0.2 : 0.35));

    // Rectangular billiard lamp above the table
    const lampY = 0.95;
    const shade = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.09, 0.42),
      new THREE.MeshStandardMaterial({ color: 0x111312, roughness: 0.45, metalness: 0.6 })
    );
    shade.position.y = lampY + 0.05;
    shade.layers.enable(REFLECT_LAYER);
    this.scene.add(shade);
    const diffuser = new THREE.Mesh(new THREE.PlaneGeometry(1.84, 0.36), new THREE.MeshBasicMaterial({ color: 0xfff3dc }));
    diffuser.rotation.x = Math.PI / 2;
    diffuser.position.y = lampY + 0.004;
    diffuser.layers.enable(REFLECT_LAYER);
    this.scene.add(diffuser);
    const rodMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8, roughness: 0.4 });
    for (const x of [-0.8, 0.8]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1.5), rodMat);
      rod.position.set(x, lampY + 0.8, 0);
      this.scene.add(rod);
    }

    // The lamp's diffuser as a real area light: soft even light on the cloth
    // and the rectangular lamp reflection you see on real balls.
    // It is evaluated per pixel on every lit surface, which is the single
    // most expensive light for phone GPUs, so it is used on High only.
    if (full) {
      RectAreaLightUniformsLib.init();
      const panel = new THREE.RectAreaLight(0xfff3e2, 3.2, 1.84, 0.36);
      panel.position.set(0, lampY, 0);
      panel.rotation.x = -Math.PI / 2;
      this.scene.add(panel);
    }

    this.spots = [];
    const xs = [-0.75, 0, 0.75];
    xs.forEach((x, i) => {
      // Spots supply the shadows and the falloff toward the rails.
      const s = new THREE.SpotLight(0xfff1dd, full ? 10 : 14, 4, Math.PI / 2.7, 0.9, 1.5);
      s.position.set(x, lampY, 0);
      s.target.position.set(x, 0, 0);
      // Only the centre light casts shadows on lower settings.
      s.castShadow = q.shadows && (i === 1 || (full && q.shadowSize >= 2048));
      s.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      s.shadow.bias = -0.0002;
      s.shadow.normalBias = 0.01;
      s.shadow.radius = 4;
      s.shadow.camera.near = 0.3;
      s.shadow.camera.far = 3;
      this.scene.add(s, s.target);
      this.spots.push(s);
    });
  }

  setQuality(name) {
    // Pixel ratio and shadows can change live; antialias needs a reload.
    this.qualityName = name;
    const q = QUALITY[name];
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.minPixelRatio = Math.min(this.maxPixelRatio, q.minPixelRatio);
    this.ceilingPixelRatio = this.maxPixelRatio;
    this.slowWindows = 0;
    this.renderer.setPixelRatio(this.maxPixelRatio);
    this.renderer.shadowMap.enabled = q.shadows;
    this.spots.forEach((s, i) => {
      s.castShadow = q.shadows && (i === 1 || (!IS_MOBILE && name === 'high' && q.shadowSize >= 2048));
      s.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      if (s.shadow.map) {
        s.shadow.map.dispose();
        s.shadow.map = null;
      }
    });
    this.scene.traverse((o) => {
      if (o.material) o.material.needsUpdate = true;
    });
    this.resize();
  }

  /**
   * Replace the generic studio reflections with the lounge itself: render a
   * cube map from just above the cloth (balls, cue and HUD meshes hidden) so
   * balls reflect the real lamp, the green bed and the dark room around them.
   */
  bakeEnvironment(hideNames = [], apply = false) {
    const hidden = [];
    this.scene.traverse((o) => {
      if (o.visible && hideNames.some((n) => o.name.startsWith(n))) {
        o.visible = false;
        hidden.push(o);
      }
    });
    const fog = this.scene.fog;
    this.scene.fog = null;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    // fromScene renders from the origin; lift the room so the probe sits 12 cm above the cloth
    this.scene.position.y = -0.12;
    this.scene.updateMatrixWorld(true);
    const env = pmrem.fromScene(this.scene, 0.015, 0.02, 30).texture;
    this.scene.position.y = 0;
    this.scene.updateMatrixWorld(true);
    pmrem.dispose();
    this.scene.fog = fog;
    for (const o of hidden) o.visible = true;
    // The probe sees the green cloth all round its lower half: right for the
    // balls sitting on it, wrong for the rails, apron and cue (they would
    // mirror green). So it is returned for the balls only; everything else
    // keeps the hall HDRI.
    if (apply) {
      if (this.scene.environment) this.scene.environment.dispose();
      this.scene.environment = env;
    }
    return env;
  }

  /**
   * Rebuild everything that lives only in GPU memory (render targets): the
   * HDRI environment. Needed after a WebGL context loss - phones drop the
   * context when the app goes to the background, and textures that were
   * rendered on the GPU come back black (the "black boxes" glitch).
   */
  rebuildEnvironment() {
    const old = this.scene.environment;
    this.scene.environment = hallEnvironment(this.renderer, this.envSize).env;
    if (old) old.dispose();
    if (this.reflection) this.reflection.valid = false;
  }

  /** Re-render the floor reflection (call when the camera has moved). */
  updateReflection() {
    if (this.reflection) this.reflection.update(this.scene, this.camera);
  }

  /**
   * Adaptive resolution: called with the measured frame rate of the last
   * window and the target. Lowers the render scale quickly when frames are
   * missed and raises it again slowly once there is headroom, so the game
   * keeps the sharpest picture the device can hold at a steady frame rate.
   * Returns a description of the change, or false.
   */
  adapt(fps, target, cpuBound = false) {
    // Every change resizes the canvas, which reallocates the (multisampled)
    // framebuffer: a visible hitch, worst on phones. The old version raised
    // and lowered the scale every few seconds (1.88× ↔ 2×), so it stuttered
    // all the time. Now: lower only after two slow windows in a row, never
    // go back above a scale that was too slow, and on phones never go up.
    const pr = this.renderer.getPixelRatio();
    if (fps < target * 0.85 && !cpuBound) {
      if (++this.slowWindows < 2 || pr <= this.minPixelRatio + 0.01) return false;
      this.slowWindows = 0;
      const next = Math.max(this.minPixelRatio, pr - (fps < target * 0.7 ? 0.25 : 0.125));
      this.ceilingPixelRatio = next;
      this.renderer.setPixelRatio(next);
      this.resize();
      return `resolution ${next.toFixed(2)}×`;
    }
    this.slowWindows = 0;
    if (!IS_MOBILE && fps >= target * 0.97 && pr < this.ceilingPixelRatio - 0.01) {
      const next = Math.min(this.ceilingPixelRatio, pr + 0.125);
      this.renderer.setPixelRatio(next);
      this.resize();
      return `resolution ${next.toFixed(2)}×`;
    }
    return false;
  }

  /**
   * Bake the lighting of a flat, upward-facing surface (the cloth bed) into a
   * texture once, and draw it from then on with an unlit material. The cloth
   * is the biggest surface on screen and almost purely diffuse (roughness
   * 0.9), so the baked picture looks the same from any camera angle, but it
   * costs one texture read per pixel instead of three spot lights, the
   * environment map and a normal map.
   * mesh: the surface; ex, ey: half extents of its area (three x and -z).
   */
  bakeSurface(mesh, ex, ey, size = 2048) {
    const r = this.renderer;
    // Re-bake (after a context loss): start again from the lit material and
    // the original texture coordinates.
    const ud = mesh.userData;
    if (ud.litMaterial) {
      if (ud.bakeTarget) ud.bakeTarget.dispose();
      if (mesh.material !== ud.litMaterial) mesh.material.dispose();
      mesh.material = ud.litMaterial;
      mesh.geometry.setAttribute('uv', ud.litUv);
    } else {
      ud.litMaterial = mesh.material;
      ud.litUv = mesh.geometry.attributes.uv;
    }
    const ext = r.extensions;
    const hdr = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    const rt = new THREE.WebGLRenderTarget(size, Math.round((size * ey) / ex), {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      colorSpace: hdr ? THREE.NoColorSpace : THREE.SRGBColorSpace,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    rt.texture.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy());
    const cam = new THREE.OrthographicCamera(-ex, ex, ey, -ey, 0.01, 4);
    cam.position.set(0, 2, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    // Only the surface (and the lights) are drawn.
    const hidden = [];
    this.scene.traverse((o) => {
      if (o !== mesh && o.visible && (o.isMesh || o.isLine || o.isPoints || o.isSprite)) {
        o.visible = false;
        hidden.push(o);
      }
    });
    const fog = this.scene.fog;
    const bg = this.scene.background;
    this.scene.fog = null;
    this.scene.background = null;
    const prevTarget = r.getRenderTarget();
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(this.scene, cam);
    r.setRenderTarget(prevTarget);
    this.scene.fog = fog;
    this.scene.background = bg;
    for (const o of hidden) o.visible = true;

    // Planar UVs that match the top-down bake (world x → u, world −z → v).
    mesh.updateMatrixWorld(true);
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      uv[i * 2] = (v.x + ex) / (2 * ex);
      uv[i * 2 + 1] = (-v.z + ey) / (2 * ey);
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    mesh.material = new THREE.MeshBasicMaterial({ map: rt.texture });
    mesh.receiveShadow = false;
    ud.bakeTarget = rt;
    return rt;
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    // Keep the table framed on narrow screens by widening the vertical FOV.
    // compact (phone) layout: a little wider so the far end of the table is not tiny
    this.camera.fov = this.camera.aspect < 1.3 ? 52 : document.body.classList.contains('compact') ? 47 : 42;
    this.camera.updateProjectionMatrix();
    if (this.reflection) {
      const pr = this.renderer.getPixelRatio();
      this.reflection.setSize(w * pr, h * pr);
    }
    if (this.onResize) this.onResize(h * this.renderer.getPixelRatio());
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
