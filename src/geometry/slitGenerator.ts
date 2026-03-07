import type { ManifoldToplevel, Manifold } from 'manifold-3d';
import * as THREE from 'three';
import type { PrintPlane } from '../types/template';
import type { SlitParams } from '../types/slit';
import { buildPlaneTransform } from './manifoldAdapter';

/**
 * Compute center-based slit positions along an axis.
 * Places one slit at center, then adds slits at ±spacing, ±2*spacing, etc.
 * Only includes slits within [regionMin, regionMax].
 *
 * Example: length=90mm, spacing=30mm
 *   center = 45mm
 *   positions: 15, 45, 75 (center ± 30)
 */
function computeSlitPositions(
  regionMin: number,
  regionMax: number,
  spacing: number
): number[] {
  const center = (regionMin + regionMax) / 2;
  const positions: number[] = [center];

  for (let offset = spacing; ; offset += spacing) {
    const lo = center - offset;
    const hi = center + offset;
    const loIn = lo >= regionMin;
    const hiIn = hi <= regionMax;
    if (!loIn && !hiIn) break;
    if (loIn) positions.push(lo);
    if (hiIn) positions.push(hi);
  }

  positions.sort((a, b) => a - b);
  return positions;
}

/**
 * Compute 3D line segments for slit preview (lightweight, no WASM).
 * Uses center-based placement with user-selected direction.
 */
export function computeSlitPreviewLines(
  plane: PrintPlane,
  params: SlitParams
): THREE.BufferGeometry {
  const { min, max } = plane.bounds;
  const regionMinU = min[0] + params.margin;
  const regionMaxU = max[0] - params.margin;
  const regionMinV = min[1] + params.margin;
  const regionMaxV = max[1] - params.margin;

  if (regionMinU >= regionMaxU || regionMinV >= regionMaxV) {
    return new THREE.BufferGeometry();
  }

  const [ox, oy, oz] = plane.origin;
  const [ux, uy, uz] = plane.u_axis;
  const [vx, vy, vz] = plane.v_axis;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const nOffset = 0.15;

  const points: number[] = [];

  const toWorld = (u: number, v: number): [number, number, number] => [
    ox + u * ux + v * vx + nOffset * nx,
    oy + u * uy + v * vy + nOffset * ny,
    oz + u * uz + v * vz + nOffset * nz,
  ];

  const halfW = params.width / 2;

  const addRect = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number]
  ) => {
    points.push(...p0, ...p1);
    points.push(...p1, ...p2);
    points.push(...p2, ...p3);
    points.push(...p3, ...p0);
  };

  // U-direction slits (cuts along U axis, running in V direction)
  if (params.direction === 'x' || params.direction === 'grid') {
    const positions = computeSlitPositions(regionMinU, regionMaxU, params.spacing);
    for (const u of positions) {
      addRect(
        toWorld(u - halfW, regionMinV),
        toWorld(u + halfW, regionMinV),
        toWorld(u + halfW, regionMaxV),
        toWorld(u - halfW, regionMaxV)
      );
    }
  }

  // V-direction slits (cuts along V axis, running in U direction)
  if (params.direction === 'y' || params.direction === 'grid') {
    const positions = computeSlitPositions(regionMinV, regionMaxV, params.spacing);
    for (const v of positions) {
      addRect(
        toWorld(regionMinU, v - halfW),
        toWorld(regionMaxU, v - halfW),
        toWorld(regionMaxU, v + halfW),
        toWorld(regionMinU, v + halfW)
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  if (points.length > 0) {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  }
  return geometry;
}

/**
 * Create a Manifold representing all slits for boolean subtraction.
 * Uses center-based placement with user-selected direction.
 */
export function createSlitManifold(
  mod: ManifoldToplevel,
  plane: PrintPlane,
  params: SlitParams
): Manifold {
  const { min, max } = plane.bounds;
  const regionMinU = min[0] + params.margin;
  const regionMaxU = max[0] - params.margin;
  const regionMinV = min[1] + params.margin;
  const regionMaxV = max[1] - params.margin;

  const regionW = regionMaxU - regionMinU;
  const regionH = regionMaxV - regionMinV;

  if (regionW <= 0 || regionH <= 0) {
    throw new Error('Margin too large: no space for slits');
  }

  const slitBoxes: Manifold[] = [];
  const zEmbed = plane.z_embed_mm ?? 0.2;
  const zOffset = -(params.depth - zEmbed);
  const halfW = params.width / 2;

  // U-direction slits
  if (params.direction === 'x' || params.direction === 'grid') {
    const slitLength = regionH;
    const midV = (regionMinV + regionMaxV) / 2;
    const positions = computeSlitPositions(regionMinU, regionMaxU, params.spacing);

    for (const u of positions) {
      const box = mod.Manifold.cube([params.width, slitLength, params.depth + zEmbed])
        .translate([-halfW, -slitLength / 2, 0]);
      const mat = buildPlaneTransform(plane, 1.0, 0, u, midV, zOffset);
      slitBoxes.push(box.transform(mat));
    }
  }

  // V-direction slits
  if (params.direction === 'y' || params.direction === 'grid') {
    const slitLength = regionW;
    const midU = (regionMinU + regionMaxU) / 2;
    const positions = computeSlitPositions(regionMinV, regionMaxV, params.spacing);

    for (const v of positions) {
      const box = mod.Manifold.cube([slitLength, params.width, params.depth + zEmbed])
        .translate([-slitLength / 2, -halfW, 0]);
      const mat = buildPlaneTransform(plane, 1.0, 0, midU, v, zOffset);
      slitBoxes.push(box.transform(mat));
    }
  }

  if (slitBoxes.length === 0) {
    throw new Error('No slits generated. Try smaller spacing or margin.');
  }

  let result = slitBoxes[0];
  for (let i = 1; i < slitBoxes.length; i++) {
    result = result.add(slitBoxes[i]);
  }

  return result;
}
