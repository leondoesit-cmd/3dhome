// Cache precise vertex extrema along world axes. A translation adds the same
// offset to every vertex; rotation, scaling or new geometry changes the extrema.
export function createPreciseBoundsCache(THREE) {
  const entries = new WeakMap();
  const stats = { hits: 0, scans: 0 };
  const point = new THREE.Vector3(), offset = new THREE.Vector3();
  const linear = new THREE.Matrix4(), translated = new THREE.Box3();
  function bounds(root) {
    root.updateWorldMatrix(true, true);
    const result = new THREE.Box3();
    let scanned = false, fallback = false;
    root.traverse(object => {
      const geometry = object.geometry;
      if (!geometry || fallback) return;
      const position = geometry.getAttribute('position'), m = object.matrixWorld.elements;
      if (!position || object.isSkinnedMesh || object.isInstancedMesh ||
          geometry.morphAttributes.position?.length || m[3] || m[7] || m[11] || m[15] !== 1 ||
          (object.isMesh && object.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition)) {
        fallback = true;
        entries.delete(object);
        return;
      }
      const key = [geometry, position, position.array, position.version,
        position.data, position.data?.array, position.data?.version, position.count,
        position.itemSize, position.normalized, position.offset, position.data?.stride,
        m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
      let entry = entries.get(object);
      if (!entry || !key.every((value, i) => value === entry.key[i])) {
        scanned = true;
        const box = new THREE.Box3();
        linear.copy(object.matrixWorld).setPosition(0, 0, 0);
        for (let i = 0; i < position.count; i++)
          box.expandByPoint(point.fromBufferAttribute(position, i).applyMatrix4(linear));
        entry = { key, box };
        entries.set(object, entry);
      }
      offset.setFromMatrixPosition(object.matrixWorld);
      result.union(translated.copy(entry.box).translate(offset));
    });
    if (fallback || scanned) stats.scans++;
    else stats.hits++;
    return fallback ? new THREE.Box3().expandByObject(root, true) : result;
  }
  return { bounds, stats };
}
