import * as THREE from 'three';
import type { PrintPlane } from '../types/template';

/**
 * Detect a flat face region on a mesh from a raycast hit.
 *
 * Algorithm:
 * 1. Get the hit triangle's face normal
 * 2. Flood-fill to neighboring triangles whose normals are within angleTolerance
 * 3. Compute a PrintPlane from the collected region (origin, u/v axes, bounds)
 * 4. Reject if area is below minAreaMm2
 */

interface FaceDetectorOptions {
  /** Max angle difference (degrees) for a triangle to be considered coplanar */
  angleTolerance: number;
  /** Minimum face region area in mm² to be selectable */
  minAreaMm2: number;
}

const DEFAULT_OPTIONS: FaceDetectorOptions = {
  angleTolerance: 5,
  minAreaMm2: 100, // 10mm x 10mm
};

/**
 * Build an adjacency map: for each triangle index, list its neighboring triangle indices.
 * Two triangles are neighbors if they share an edge (2 vertices).
 */
function buildAdjacency(index: THREE.BufferAttribute, triCount: number): Map<number, number[]> {
  // Map from edge key to list of triangle indices that share this edge
  const edgeToTris = new Map<string, number[]>();

  const edgeKey = (a: number, b: number): string => {
    return a < b ? `${a}_${b}` : `${b}_${a}`;
  };

  for (let i = 0; i < triCount; i++) {
    const i0 = index.getX(i * 3);
    const i1 = index.getX(i * 3 + 1);
    const i2 = index.getX(i * 3 + 2);

    for (const key of [edgeKey(i0, i1), edgeKey(i1, i2), edgeKey(i2, i0)]) {
      let list = edgeToTris.get(key);
      if (!list) {
        list = [];
        edgeToTris.set(key, list);
      }
      list.push(i);
    }
  }

  const adjacency = new Map<number, number[]>();
  for (let i = 0; i < triCount; i++) {
    adjacency.set(i, []);
  }

  for (const tris of edgeToTris.values()) {
    // Each edge can be shared by at most 2 triangles (manifold mesh)
    if (tris.length === 2) {
      adjacency.get(tris[0])!.push(tris[1]);
      adjacency.get(tris[1])!.push(tris[0]);
    }
  }

  return adjacency;
}

/**
 * Build adjacency for non-indexed geometry using vertex position proximity.
 * Each triangle is 3 consecutive vertices. Two triangles share an edge if
 * they have 2 vertices at the same position.
 */
function buildAdjacencyNonIndexed(position: THREE.BufferAttribute, triCount: number): Map<number, number[]> {
  const edgeToTris = new Map<string, number[]>();

  // Round position to avoid floating point issues
  const posKey = (idx: number): string => {
    const x = position.getX(idx);
    const y = position.getY(idx);
    const z = position.getZ(idx);
    return `${x.toFixed(4)}_${y.toFixed(4)}_${z.toFixed(4)}`;
  };

  const edgeKey = (a: string, b: string): string => {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  };

  for (let i = 0; i < triCount; i++) {
    const base = i * 3;
    const k0 = posKey(base);
    const k1 = posKey(base + 1);
    const k2 = posKey(base + 2);

    for (const key of [edgeKey(k0, k1), edgeKey(k1, k2), edgeKey(k2, k0)]) {
      let list = edgeToTris.get(key);
      if (!list) {
        list = [];
        edgeToTris.set(key, list);
      }
      list.push(i);
    }
  }

  const adjacency = new Map<number, number[]>();
  for (let i = 0; i < triCount; i++) {
    adjacency.set(i, []);
  }

  for (const tris of edgeToTris.values()) {
    if (tris.length === 2) {
      adjacency.get(tris[0])!.push(tris[1]);
      adjacency.get(tris[1])!.push(tris[0]);
    }
  }

  return adjacency;
}

/**
 * Get triangle normal from a BufferGeometry.
 */
function getTriangleNormal(
  position: THREE.BufferAttribute,
  index: THREE.BufferAttribute | null,
  triIndex: number
): THREE.Vector3 {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  if (index) {
    const i0 = index.getX(triIndex * 3);
    const i1 = index.getX(triIndex * 3 + 1);
    const i2 = index.getX(triIndex * 3 + 2);
    a.fromBufferAttribute(position, i0);
    b.fromBufferAttribute(position, i1);
    c.fromBufferAttribute(position, i2);
  } else {
    const base = triIndex * 3;
    a.fromBufferAttribute(position, base);
    b.fromBufferAttribute(position, base + 1);
    c.fromBufferAttribute(position, base + 2);
  }

  const edge1 = new THREE.Vector3().subVectors(b, a);
  const edge2 = new THREE.Vector3().subVectors(c, a);
  return new THREE.Vector3().crossVectors(edge1, edge2).normalize();
}

/**
 * Get triangle vertex positions.
 */
function getTriangleVertices(
  position: THREE.BufferAttribute,
  index: THREE.BufferAttribute | null,
  triIndex: number
): [THREE.Vector3, THREE.Vector3, THREE.Vector3] {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  if (index) {
    const i0 = index.getX(triIndex * 3);
    const i1 = index.getX(triIndex * 3 + 1);
    const i2 = index.getX(triIndex * 3 + 2);
    a.fromBufferAttribute(position, i0);
    b.fromBufferAttribute(position, i1);
    c.fromBufferAttribute(position, i2);
  } else {
    const base = triIndex * 3;
    a.fromBufferAttribute(position, base);
    b.fromBufferAttribute(position, base + 1);
    c.fromBufferAttribute(position, base + 2);
  }

  return [a, b, c];
}

/**
 * Compute triangle area.
 */
function triangleArea(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number {
  const edge1 = new THREE.Vector3().subVectors(b, a);
  const edge2 = new THREE.Vector3().subVectors(c, a);
  return new THREE.Vector3().crossVectors(edge1, edge2).length() * 0.5;
}

/**
 * Detect a coplanar face region from a hit triangle and build a PrintPlane.
 *
 * @param geometry - The mesh's BufferGeometry (should already have world transform applied)
 * @param hitFaceIndex - The triangle index that was hit by raycast
 * @param options - Detection options
 * @returns PrintPlane if face is large enough, or null with a reason message
 */
export function detectFaceRegion(
  geometry: THREE.BufferGeometry,
  hitFaceIndex: number,
  options: Partial<FaceDetectorOptions> = {}
): { plane: PrintPlane; area: number } | { plane: null; reason: string } {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const cosThreshold = Math.cos((opts.angleTolerance * Math.PI) / 180);

  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const index = geometry.getIndex();
  const triCount = index ? index.count / 3 : position.count / 3;

  // 1. Get the seed triangle's normal
  const seedNormal = getTriangleNormal(position, index, hitFaceIndex);

  if (seedNormal.lengthSq() < 0.01) {
    return { plane: null, reason: 'Degenerate triangle' };
  }

  // 2. Build adjacency
  const adjacency = index
    ? buildAdjacency(index, triCount)
    : buildAdjacencyNonIndexed(position, triCount);

  // 3. Flood-fill: collect coplanar neighboring triangles
  const visited = new Set<number>();
  const region: number[] = [];
  const queue: number[] = [hitFaceIndex];
  visited.add(hitFaceIndex);

  while (queue.length > 0) {
    const current = queue.pop()!;
    const normal = getTriangleNormal(position, index, current);

    // Check angle between this normal and seed normal
    const dot = normal.dot(seedNormal);
    if (dot < cosThreshold) continue;

    region.push(current);

    // Visit neighbors
    const neighbors = adjacency.get(current) ?? [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  // 4. Collect all vertices in the region and compute total area
  const regionVertices: THREE.Vector3[] = [];
  let totalArea = 0;

  for (const triIdx of region) {
    const [a, b, c] = getTriangleVertices(position, index, triIdx);
    regionVertices.push(a, b, c);
    totalArea += triangleArea(a, b, c);
  }

  if (totalArea < opts.minAreaMm2) {
    return {
      plane: null,
      reason: `Face area too small: ${totalArea.toFixed(1)}mm² (minimum: ${opts.minAreaMm2}mm²)`,
    };
  }

  // 5. Compute centroid of the region (weighted by triangle area would be better,
  //    but simple average is fine for flat regions)
  const centroid = new THREE.Vector3();
  for (const v of regionVertices) {
    centroid.add(v);
  }
  centroid.divideScalar(regionVertices.length);

  // 6. Compute u/v axes from the normal
  // Choose u as the direction most perpendicular to normal
  const normal = seedNormal.clone().normalize();
  let u: THREE.Vector3;
  if (Math.abs(normal.y) < 0.9) {
    // Use world Y to derive u
    u = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
  } else {
    // Normal is near Y-axis, use world X instead
    u = new THREE.Vector3().crossVectors(new THREE.Vector3(1, 0, 0), normal).normalize();
  }
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();

  // 7. Project all vertices onto the u/v plane to get bounds
  let minU = Infinity, maxU = -Infinity;
  let minV = Infinity, maxV = -Infinity;

  for (const vert of regionVertices) {
    const diff = new THREE.Vector3().subVectors(vert, centroid);
    const pu = diff.dot(u);
    const pv = diff.dot(v);
    minU = Math.min(minU, pu);
    maxU = Math.max(maxU, pu);
    minV = Math.min(minV, pv);
    maxV = Math.max(maxV, pv);
  }

  // 8. Build PrintPlane
  // Origin at the min corner of the bounds (so bounds start at [0,0])
  const origin = centroid
    .clone()
    .addScaledVector(u, minU)
    .addScaledVector(v, minV);

  const plane: PrintPlane = {
    id: `face-${hitFaceIndex}`,
    label: `Detected face (${totalArea.toFixed(0)}mm²)`,
    origin: [origin.x, origin.y, origin.z],
    u_axis: [u.x, u.y, u.z],
    v_axis: [v.x, v.y, v.z],
    bounds: {
      type: 'rect',
      min: [0, 0],
      max: [maxU - minU, maxV - minV],
    },
    safe_margin_mm: 1.0,
    default_depth_mm: 1.0,
    default_height_mm: 1.0,
    z_embed_mm: 0.2,
  };

  return { plane, area: totalArea };
}

/**
 * Automatically detect the largest flat face on a geometry.
 * Iterates through all triangles, flood-fills coplanar regions,
 * and returns the PrintPlane of the largest region.
 */
export function autoDetectLargestFace(
  geometry: THREE.BufferGeometry,
  options: Partial<FaceDetectorOptions> = {}
): { plane: PrintPlane; area: number } | null {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const cosThreshold = Math.cos((opts.angleTolerance * Math.PI) / 180);

  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const index = geometry.getIndex();
  const triCount = index ? index.count / 3 : position.count / 3;

  if (triCount === 0) return null;

  // Build adjacency once
  const adjacency = index
    ? buildAdjacency(index, triCount)
    : buildAdjacencyNonIndexed(position, triCount);

  const claimed = new Set<number>(); // triangles already assigned to a region
  let bestRegion: number[] | null = null;
  let bestArea = 0;
  let bestSeedNormal: THREE.Vector3 | null = null;

  for (let seedIdx = 0; seedIdx < triCount; seedIdx++) {
    if (claimed.has(seedIdx)) continue;

    const seedNormal = getTriangleNormal(position, index, seedIdx);
    if (seedNormal.lengthSq() < 0.01) {
      claimed.add(seedIdx);
      continue;
    }

    // Flood-fill from this seed
    const region: number[] = [];
    const localVisited = new Set<number>([seedIdx]);
    const queue: number[] = [seedIdx];

    while (queue.length > 0) {
      const current = queue.pop()!;
      const normal = getTriangleNormal(position, index, current);
      const dot = normal.dot(seedNormal);
      if (dot < cosThreshold) continue;

      region.push(current);
      claimed.add(current);

      const neighbors = adjacency.get(current) ?? [];
      for (const neighbor of neighbors) {
        if (!localVisited.has(neighbor)) {
          localVisited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }

    // Compute area of this region
    let totalArea = 0;
    for (const triIdx of region) {
      const [a, b, c] = getTriangleVertices(position, index, triIdx);
      totalArea += triangleArea(a, b, c);
    }

    if (totalArea > bestArea && totalArea >= opts.minAreaMm2) {
      bestArea = totalArea;
      bestRegion = region;
      bestSeedNormal = seedNormal;
    }
  }

  if (!bestRegion || !bestSeedNormal) return null;

  // Build PrintPlane from the best region (same logic as detectFaceRegion)
  const regionVertices: THREE.Vector3[] = [];
  for (const triIdx of bestRegion) {
    const [a, b, c] = getTriangleVertices(position, index, triIdx);
    regionVertices.push(a, b, c);
  }

  const centroid = new THREE.Vector3();
  for (const v of regionVertices) centroid.add(v);
  centroid.divideScalar(regionVertices.length);

  const normal = bestSeedNormal.clone().normalize();
  let u: THREE.Vector3;
  if (Math.abs(normal.y) < 0.9) {
    u = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
  } else {
    u = new THREE.Vector3().crossVectors(new THREE.Vector3(1, 0, 0), normal).normalize();
  }
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();

  let minU = Infinity, maxU = -Infinity;
  let minV = Infinity, maxV = -Infinity;
  for (const vert of regionVertices) {
    const diff = new THREE.Vector3().subVectors(vert, centroid);
    const pu = diff.dot(u);
    const pv = diff.dot(v);
    minU = Math.min(minU, pu); maxU = Math.max(maxU, pu);
    minV = Math.min(minV, pv); maxV = Math.max(maxV, pv);
  }

  const origin = centroid.clone().addScaledVector(u, minU).addScaledVector(v, minV);

  const plane: PrintPlane = {
    id: `auto-face`,
    label: `Auto-detected face (${bestArea.toFixed(0)}mm²)`,
    origin: [origin.x, origin.y, origin.z],
    u_axis: [u.x, u.y, u.z],
    v_axis: [v.x, v.y, v.z],
    bounds: {
      type: 'rect',
      min: [0, 0],
      max: [maxU - minU, maxV - minV],
    },
    safe_margin_mm: 1.0,
    default_depth_mm: 1.0,
    default_height_mm: 1.0,
    z_embed_mm: 0.2,
  };

  return { plane, area: bestArea };
}

/**
 * Find the triangle index from a raycast intersection.
 * Works with both indexed and non-indexed geometry.
 */
export function getHitTriangleIndex(intersection: THREE.Intersection): number | null {
  if (intersection.faceIndex !== undefined && intersection.faceIndex !== null) {
    return intersection.faceIndex;
  }
  if (intersection.face) {
    // face.a is the first vertex index; for indexed geometry, faceIndex = face index
    // For non-indexed, the face index = a / 3
    return Math.floor(intersection.face.a / 3);
  }
  return null;
}
