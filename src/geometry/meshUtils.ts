import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Extract a clean indexed geometry from a Three.js Group.
 * Merges all child meshes, deduplicates vertices for non-indexed (STL) geometry,
 * and returns positions + indices suitable for Manifold.
 */
export function extractMeshData(group: THREE.Group): {
  positions: Float32Array;
  indices: Uint32Array;
} {
  const geometries: THREE.BufferGeometry[] = [];
  let needsMergeVertices = false;

  group.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry) {
      const geo = child.geometry.clone();
      geo.applyMatrix4(child.matrixWorld);
      if (!geo.index) needsMergeVertices = true;
      geometries.push(geo);
    }
  });

  if (geometries.length === 0) {
    throw new Error('No mesh geometries found in group');
  }

  // Merge all geometries into one
  let merged: THREE.BufferGeometry;
  if (geometries.length === 1) {
    merged = geometries[0];
  } else {
    // Ensure all have index for merging
    for (const geo of geometries) {
      if (!geo.index) {
        const count = geo.attributes.position.count;
        const idx = new Uint32Array(count);
        for (let i = 0; i < count; i++) idx[i] = i;
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
      }
    }
    const mergedRaw = mergeGeometries(geometries) ?? mergeGeometriesManual(geometries);
    if (needsMergeVertices) {
      const attrs = Object.keys(mergedRaw.attributes).filter(k => k !== 'position');
      for (const attr of attrs) mergedRaw.deleteAttribute(attr);
      merged = mergeVertices(mergedRaw, 1e-4);
      needsMergeVertices = false;
    } else {
      merged = mergedRaw;
    }
  }

  // Ensure indexed
  if (!merged.index) {
    const count = merged.attributes.position.count;
    const idx = new Uint32Array(count);
    for (let i = 0; i < count; i++) idx[i] = i;
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    needsMergeVertices = true;
  }

  // Only merge vertices for non-indexed geometries (STL).
  // Already-indexed geometries (3MF) don't need this.
  if (needsMergeVertices) {
    const attrs = Object.keys(merged.attributes).filter(k => k !== 'position');
    for (const attr of attrs) merged.deleteAttribute(attr);
    merged = mergeVertices(merged, 1e-4);
  }

  const posAttr = merged.attributes.position;
  const indexAttr = merged.index!;

  const positions = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    positions[i * 3] = posAttr.getX(i);
    positions[i * 3 + 1] = posAttr.getY(i);
    positions[i * 3 + 2] = posAttr.getZ(i);
  }

  // Use direct array access — BufferAttribute.getComponent(i) requires 2 args;
  // with 1 arg it silently returns undefined, which Uint32Array converts to 0.
  const rawIndices = indexAttr.array;
  const indices = new Uint32Array(indexAttr.count);
  for (let i = 0; i < indexAttr.count; i++) {
    indices[i] = rawIndices[i];
  }

  return { positions, indices };
}

/**
 * Manual merge geometries fallback (concatenate vertex/index buffers).
 */
function mergeGeometriesManual(
  geometries: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const geo of geometries) {
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    }

    if (geo.index) {
      const idxArray = geo.index.array;
      for (let i = 0; i < geo.index.count; i++) {
        indices.push(idxArray[i] + vertexOffset);
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        indices.push(i + vertexOffset);
      }
    }

    vertexOffset += posAttr.count;
  }

  const result = new THREE.BufferGeometry();
  result.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3)
  );
  result.setIndex(indices);
  return result;
}

/**
 * Convert Manifold getMesh() output back to Three.js BufferGeometry.
 */
export function manifoldMeshToGeometry(
  vertProperties: Float32Array,
  triVerts: Uint32Array,
  numProp: number
): THREE.BufferGeometry {
  const vertCount = vertProperties.length / numProp;
  const positions = new Float32Array(vertCount * 3);

  for (let i = 0; i < vertCount; i++) {
    positions[i * 3] = vertProperties[i * numProp];
    positions[i * 3 + 1] = vertProperties[i * numProp + 1];
    positions[i * 3 + 2] = vertProperties[i * numProp + 2];
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(triVerts, 1));
  geometry.computeVertexNormals();

  return geometry;
}
