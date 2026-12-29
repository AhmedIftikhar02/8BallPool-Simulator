import * as THREE from 'three';

/**
 * Planar reflection for a horizontal surface (the varnished hall floor).
 *
 * The scene is rendered once more from the camera mirrored in the floor
 * plane into a small render target (a quarter of the screen size or less),
 * with an oblique near plane so nothing below the floor leaks in. The floor
 * material samples it in screen space, softened with a 5-tap blur, and adds
 * it with a Fresnel weight like a waxed wooden floor.
 *
 * Kept cheap on purpose:
 *  - only objects on REFLECT_LAYER are drawn into it (table body, legs,
 *    lamp, walls and sconces; never the cloth, balls, cue or particles),
 *  - it is re-rendered only when the camera moves (the reflected objects
 *    never move), and the caller can skip it on low quality.
 */
export const REFLECT_LAYER = 1;

export class PlanarReflection {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Mesh} mesh  the reflecting surface (horizontal, normal +y)
   * @param {{scale?:number, strength?:number}} opts
   */
  constructor(renderer, mesh, { scale = 0.25, strength = 0.35 } = {}) {
    this.renderer = renderer;
    this.mesh = mesh;
    this.scale = scale;
    const ext = renderer.extensions;
    const hdr = renderer.capabilities.isWebGL2 && (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'));
    this.target = new THREE.WebGLRenderTarget(4, 4, {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      colorSpace: hdr ? THREE.NoColorSpace : THREE.SRGBColorSpace,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(REFLECT_LAYER);
    this.textureMatrix = new THREE.Matrix4();
    this.uniforms = {
      tReflect: { value: this.target.texture },
      uReflMatrix: { value: this.textureMatrix },
      uReflStrength: { value: strength },
      uReflTexel: { value: new THREE.Vector2(1 / 4, 1 / 4) },
    };
    this.patch(mesh.material);
    this.valid = false;

    this._plane = new THREE.Plane();
    this._normal = new THREE.Vector3();
    this._pos = new THREE.Vector3();
    this._cam = new THREE.Vector3();
    this._rot = new THREE.Matrix4();
    this._look = new THREE.Vector3();
    this._view = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._clip = new THREE.Vector4();
    this._q = new THREE.Vector4();
  }

  /** Inject the reflection lookup into a Standard / Lambert material. */
  patch(material) {
    const u = this.uniforms;
    material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'uniform mat4 uReflMatrix;\nvarying vec4 vReflUv;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n\tvReflUv = uReflMatrix * vec4( transformed, 1.0 );');
      sh.fragmentShader =
        'uniform sampler2D tReflect;\nuniform float uReflStrength;\nuniform vec2 uReflTexel;\nvarying vec4 vReflUv;\n' +
        sh.fragmentShader.replace(
          '#include <opaque_fragment>',
          `{
		vec2 ruv = vReflUv.xy / vReflUv.w;
		vec2 o = uReflTexel * 1.5;
		vec3 refl = texture2D( tReflect, ruv ).rgb * 0.36
			+ ( texture2D( tReflect, ruv + vec2( o.x, o.y ) ).rgb + texture2D( tReflect, ruv + vec2( -o.x, o.y ) ).rgb
			+ texture2D( tReflect, ruv + vec2( o.x, -o.y ) ).rgb + texture2D( tReflect, ruv + vec2( -o.x, -o.y ) ).rgb ) * 0.16;
		float ndv = clamp( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0, 1.0 );
		float fres = 0.18 + 0.82 * pow( 1.0 - ndv, 4.0 );
		outgoingLight += refl * uReflStrength * fres;
	}
	#include <opaque_fragment>`
        );
    };
    material.customProgramCacheKey = () => 'planar-reflection';
    material.needsUpdate = true;
  }

  setSize(width, height) {
    const w = Math.max(16, Math.round(width * this.scale));
    const h = Math.max(16, Math.round(height * this.scale));
    this.target.setSize(w, h);
    this.uniforms.uReflTexel.value.set(1 / w, 1 / h);
    this.valid = false;
  }

  /** Re-render the reflection for the current main camera. */
  update(scene, camera) {
    const mesh = this.mesh;
    const vc = this.camera;
    mesh.updateMatrixWorld();
    camera.updateMatrixWorld();
    this._pos.setFromMatrixPosition(mesh.matrixWorld);
    this._normal.set(0, 1, 0);
    this._cam.setFromMatrixPosition(camera.matrixWorld);
    this._view.subVectors(this._pos, this._cam);
    if (this._view.dot(this._normal) > 0) return; // camera below the floor
    this._view.reflect(this._normal).negate().add(this._pos);
    this._rot.extractRotation(camera.matrixWorld);
    this._look.set(0, 0, -1).applyMatrix4(this._rot).add(this._cam);
    this._target.subVectors(this._pos, this._look).reflect(this._normal).negate().add(this._pos);
    vc.position.copy(this._view);
    vc.up.set(0, 1, 0).applyMatrix4(this._rot).reflect(this._normal);
    vc.lookAt(this._target);
    vc.near = camera.near;
    vc.far = camera.far;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);

    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse).multiply(mesh.matrixWorld);

    // Oblique near plane = the floor (Lengyel), so geometry under it is clipped.
    this._plane.setFromNormalAndCoplanarPoint(this._normal, this._pos).applyMatrix4(vc.matrixWorldInverse);
    const c = this._clip.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);
    const e = vc.projectionMatrix.elements;
    const q = this._q;
    q.x = (Math.sign(c.x) + e[8]) / e[0];
    q.y = (Math.sign(c.y) + e[9]) / e[5];
    q.z = -1;
    q.w = (1 + e[10]) / e[14];
    c.multiplyScalar(2 / c.dot(q));
    e[2] = c.x;
    e[6] = c.y;
    e[10] = c.z + 1 - 0.003;
    e[14] = c.w;

    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevShadow = r.shadowMap.needsUpdate;
    const prevAutoUpdate = r.shadowMap.autoUpdate;
    r.shadowMap.needsUpdate = false;
    r.shadowMap.autoUpdate = false;
    mesh.visible = false;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, vc);
    r.setRenderTarget(prevTarget);
    mesh.visible = true;
    r.shadowMap.needsUpdate = prevShadow;
    r.shadowMap.autoUpdate = prevAutoUpdate;
    this.valid = true;
  }

  dispose() {
    this.target.dispose();
  }
}
