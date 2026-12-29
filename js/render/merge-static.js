import * as THREE from 'three';

/**
 * Merge every static mesh that shares a material (and shadow / draw-order
 * flags) into one mesh in world space. The table and room are ~100 small
 * meshes (cushions, jaws, diamonds, pocket parts, occlusion strips, walls);
 * each one costs a draw call plus three.js bookkeeping every frame and again
 * in the shadow pass. On phones that per-call CPU cost, not the pixel work,
 * is what limits the frame rate. Geometry and materials are unchanged, so
 * the picture is identical.
 *
 * @param {THREE.Object3D} root   scene to optimise
 * @param {string[]} skipPrefixes names of dynamic objects to leave alone
 * @returns {{before:number, after:number}} mesh counts
 */
export function mergeStaticMeshes(root, skipPrefixes = []) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  let before = 0;
  const skipped = (o) => {
    for (let p = o; p; p = p.parent) {
      if (p.name && skipPrefixes.some((s) => p.name.startsWith(s))) return true;
    }
    return false;
  };
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || !o.visible) return;
    if (skipped(o)) return;
    before++;
    const key = `${o.material.uuid}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}|${o.renderOrder}|${o.layers.mask}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });

  let after = before;
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((m) => {
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.applyMatrix4(m.matrixWorld);
      return g;
    });
    let count = 0;
    for (const g of parts) count += g.attributes.position.count;
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    let o3 = 0;
    let o2 = 0;
    for (const g of parts) {
      pos.set(g.attributes.position.array, o3);
      nor.set(g.attributes.normal.array, o3);
      uv.set(g.attributes.uv.array, o2);
      o3 += g.attributes.position.count * 3;
      o2 += g.attributes.uv.count * 2;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.computeBoundingSphere();
    const first = meshes[0];
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    mesh.layers.mask = first.layers.mask; // e.g. drawn into the floor reflection
    mesh.name = 'static-merged';
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    const geos = new Set();
    for (const m of meshes) {
      m.parent.remove(m);
      geos.add(m.geometry);
    }
    // Geometry shared with a mesh we did not merge must survive.
    const stillUsed = new Set();
    root.traverse((o) => o.isMesh && stillUsed.add(o.geometry));
    for (const g of geos) if (!stillUsed.has(g)) g.dispose();
    after -= meshes.length - 1;
  }
  return { before, after };
}
