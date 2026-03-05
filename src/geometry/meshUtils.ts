import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Extract a clean indexed geometry from a Three.js Group (loaded from 3MF).
 * Merges all child meshes, deduplicates vertices, and returns
 * positions + indices suitable for Manifold.
 */
export function extractMeshData(group: THREE.Group): {
  positions: Float32Array;
  indices: Uint32Array;
} {
  const geometries: THREE.BufferGeometry[] = [];

  group.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry) {
      // Clone and apply world transform
      const geo = child.geometry.clone();
      geo.applyMatrix4(child.matrixWorld);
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
    // Ensure all have index
    for (const geo of geometries) {
      if (!geo.index) {
        const positions = geo.attributes.position;
        const indices = new Uint32Array(positions.count);
        for (let i = 0; i < positions.count; i++) indices[i] = i;
        geo.setIndex(new THREE.BufferAttribute(indices, 1));
      }
    }
    merged = mergeVertices(
      THREE.BufferGeometryUtils
        ? THREE.BufferGeometryUtils.mergeGeometries(geometries)
        : mergeGeometriesManual(geometries)
    );
  }

  // Ensure indexed
  if (!merged.index) {
    const count = merged.attributes.position.count;
    const idx = new Uint32Array(count);
    for (let i = 0; i < count; i++) idx[i] = i;
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
  }

  // Merge vertices to remove duplicates (critical for watertight mesh)
  // Use tolerance 1e-4 (default), but for 3MF data from ThreeMFLoader
  // we may need a slightly higher tolerance to handle floating-point mismatches
  merged = mergeVertices(merged, 1e-4);
  merged.computeVertexNormals();

  console.log(`Mesh extracted: ${merged.attributes.position.count} verts, ${merged.index ? merged.index.count / 3 : '?'} tris`);

  const posAttr = merged.attributes.position;
  const positions = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    positions[i * 3] = posAttr.getX(i);
    positions[i * 3 + 1] = posAttr.getY(i);
    positions[i * 3 + 2] = posAttr.getZ(i);
  }

  const indexAttr = merged.index!;
  const indices = new Uint32Array(indexAttr.count);
  for (let i = 0; i < indexAttr.count; i++) {
    indices[i] = indexAttr.getComponent(i);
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
      for (let i = 0; i < geo.index.count; i++) {
        indices.push(geo.index.getComponent(i) + vertexOffset);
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
