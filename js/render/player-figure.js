import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * The player at the table: a full human model (made in Blender with MPFB /
 * MakeHuman CC0 assets) in a shooting stance, bridge hand on the cloth and
 * the cue resting in the V between the thumb and the index knuckle.
 *
 * The model is one fixed pose exported with its origin at that V and the
 * cue running along its +Z axis (toward the ball). Each frame it is placed
 * under the game cue: the V at the bridge point, turned to the aim, and
 * tilted a little for the cue elevation.
 *
 * Views: the whole body in the 360° / overview / replay / pocket cameras;
 * in the aim camera (which sits where the player's head is) only the arms.
 * When the stance does not fit (the player would stand inside the table,
 * or the bridge is on the rail) the game falls back to the bridge hand.
 */
const URL_GLB = 'assets/player.glb';
const SCALE = 0.95; // model is built for a 0.80 m table; ours is 0.775 m
const BRIDGE = 0.2; // same bridge length as the bridge hand (m)
const MODEL_ELEV = (4.1 * Math.PI) / 180; // cue elevation the pose was made for
const REACH = 0.65; // V → front of the legs (model metres): table edge must be within this
const RAIL_OUT = 0.17; // cushion + rail beyond the cushion nose (m)

export class PlayerFigure {
  constructor(scene) {
    this.group = new THREE.Group(); // at the bridge V, turned to the aim
    this.group.name = 'player-figure';
    this.pitch = new THREE.Group(); // cue elevation tilt about the V
    this.model = new THREE.Group(); // model frame: +Z (forward) → +X (aim)
    this.model.rotation.y = Math.PI / 2;
    this.model.scale.setScalar(SCALE);
    this.group.add(this.pitch);
    this.pitch.add(this.model);
    this.group.visible = false;
    scene.add(this.group);
    this.body = null;
    this.arms = null;
    this.ready = false;
    this.fits = false;
    this._want = false;
    this.armsOnly = true;
    this.enabled = true;
  }

  /** Load the model (about 4 MB) in the background; the bridge hand is used until it arrives. */
  load() {
    if (this._loading) return this._loading;
    this._loading = new GLTFLoader()
      .loadAsync(URL_GLB)
      .then((gltf) => {
        gltf.scene.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = true;
          o.receiveShadow = true;
          o.frustumCulled = false; // placed every frame; bounds are small anyway
          const m = o.material;
          // eyebrows, lashes and hair cards: cut-out (no sorting), both sides
          if (/eyebrow|eyelash|short/i.test(m.name)) {
            m.transparent = false;
            m.alphaTest = 0.12;
            m.depthWrite = true;
            m.side = THREE.DoubleSide;
          }
          // the arms are cut from the body: the inside of the sleeve must not show as a hole
          if (/suit/i.test(m.name)) m.side = THREE.DoubleSide;
          if (m.map) m.map.anisotropy = 4;
          m.envMapIntensity = 0.6;
        });
        this.body = gltf.scene.getObjectByName('player_body');
        this.arms = gltf.scene.getObjectByName('player_arms');
        this.model.add(gltf.scene);
        this.ready = true;
        this.sync();
      })
      .catch((e) => console.warn('Player model not loaded', e));
    return this._loading;
  }

  /**
   * Place for the current cue (same arguments as BridgeHand.place).
   * @returns {boolean} true when the figure stands there (the bridge hand should hide)
   */
  place(contact, heading, elevation, geom, cueRadius = 0.0068) {
    const ch = Math.cos(heading);
    const sh = Math.sin(heading);
    const gx = contact[0] - ch * BRIDGE;
    const gy = contact[1] - sh * BRIDGE;
    const onCloth = Math.abs(gx) < geom.halfLength - 0.012 && Math.abs(gy) < geom.halfWidth - 0.012;
    // distance from the bridge, backward along the aim, to the outside of the rail
    const ex = geom.halfLength + RAIL_OUT;
    const ey = geom.halfWidth + RAIL_OUT;
    let t = Infinity;
    if (ch > 1e-6) t = Math.min(t, (ex + gx) / ch);
    else if (ch < -1e-6) t = Math.min(t, (ex - gx) / -ch);
    if (sh > 1e-6) t = Math.min(t, (ey + gy) / sh);
    else if (sh < -1e-6) t = Math.min(t, (ey - gy) / -sh);
    this.fits = this.enabled && this.ready && onCloth && t <= REACH * SCALE + 0.03;
    const axisZ = contact[2] + Math.tan(elevation) * BRIDGE;
    this.group.position.set(gx, axisZ - cueRadius, -gy);
    this.group.rotation.set(0, heading, 0);
    const tilt = THREE.MathUtils.clamp(elevation - MODEL_ELEV, -0.1, 0.1);
    this.pitch.rotation.set(0, 0, -tilt); // −Z lifts the butt end (−X) for a steeper cue
    this.sync();
    return this.fits;
  }

  /** Arms only in the aim camera (it is where the player's head would be). */
  setView(armsOnly) {
    if (armsOnly === this.armsOnly) return;
    this.armsOnly = armsOnly;
    this.sync();
  }

  sync() {
    const show = this._want && this.fits;
    this.group.visible = show;
    if (this.body) this.body.visible = !this.armsOnly;
  }

  set visible(v) {
    this._want = v;
    this.sync();
  }

  get visible() {
    return this.group.visible;
  }
}
