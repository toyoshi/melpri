import type { ManifoldToplevel, Manifold, CrossSection } from 'manifold-3d';
import type { Vec2, SimplePolygon, Mat4 } from 'manifold-3d';
import type { PrintPlane } from '../types/template';

/**
 * Create a CrossSection from 2D polygons (already centered around origin).
 * Uses Positive fill rule to handle overlapping shapes correctly.
 */
export function polygonsToCrossSection(
  mod: ManifoldToplevel,
  polygons: [number, number][][]
): CrossSection {
  // Negate Y to convert SVG coords (Y-down) to standard math (Y-up).
  // This ensures correct winding direction for Manifold's fill rules.
  const simplePolygons: SimplePolygon[] = polygons.map((poly) =>
    poly.map(([x, y]) => [x, -y] as Vec2)
  );
  return new mod.CrossSection(simplePolygons, 'Positive');
}

/**
 * Extrude a CrossSection to create a 3D Manifold.
 * The extrusion goes from z=0 to z=height along the Z axis.
 */
export function extrudeCrossSection(
  _mod: ManifoldToplevel,
  crossSection: CrossSection,
  height: number
): Manifold {
  return crossSection.extrude(height);
}

/**
 * Build a 4x4 transformation matrix that places an object from the
 * XY-plane (z=0..height) onto a PrintPlane's coordinate system.
 *
 * The logo's local coordinates:
 *   X → plane's u_axis
 *   Y → plane's v_axis
 *   Z → plane's normal (u × v)
 *
 * Parameters:
 *   scale: uniform scale factor (mm per SVG unit)
 *   rotation: degrees around the normal axis (Z in local space)
 *   offsetX, offsetY: translation on the plane (in mm)
 *   zOffset: offset along normal (for z_embed_mm)
 */
export function buildPlaneTransform(
  plane: PrintPlane,
  scale: number,
  rotation: number,
  offsetX: number,
  offsetY: number,
  zOffset: number
): Mat4 {
  const [ox, oy, oz] = plane.origin;
  const [ux, uy, uz] = plane.u_axis;
  const [vx, vy, vz] = plane.v_axis;

  // Normal = u × v
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;

  // Apply rotation (around Z in local space, which maps to normal)
  const rad = (rotation * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);

  // Rotated u and v axes
  const ruX = ux * cosR + vx * sinR;
  const ruY = uy * cosR + vy * sinR;
  const ruZ = uz * cosR + vz * sinR;
  const rvX = -ux * sinR + vx * cosR;
  const rvY = -uy * sinR + vy * cosR;
  const rvZ = -uz * sinR + vz * cosR;

  // Scale
  const sruX = ruX * scale,
    sruY = ruY * scale,
    sruZ = ruZ * scale;
  const srvX = rvX * scale,
    srvY = rvY * scale,
    srvZ = rvZ * scale;

  // Translation: origin + offsetX * u + offsetY * v + zOffset * normal
  const tx = ox + offsetX * ux + offsetY * vx + zOffset * nx;
  const ty = oy + offsetX * uy + offsetY * vy + zOffset * ny;
  const tz = oz + offsetX * uz + offsetY * vz + zOffset * nz;

  // Column-major 4x4 matrix
  // Column 0: scaled rotated u (maps local X)
  // Column 1: scaled rotated v (maps local Y)
  // Column 2: normal (maps local Z - extrusion direction)
  // Column 3: translation
  return [
    sruX, sruY, sruZ, 0,
    srvX, srvY, srvZ, 0,
    nx,   ny,   nz,   0,
    tx,   ty,   tz,   1,
  ];
}

export interface LogoMeshParams {
  polygons: [number, number][][];
  plane: PrintPlane;
  heightMm: number;
  scaleMm: number; // mm per SVG unit
  rotationDeg: number;
  offsetX: number; // mm offset on plane
  offsetY: number; // mm offset on plane
  mode: 'emboss' | 'deboss';
}

/**
 * Create an extruded 3D logo Manifold positioned on the given plane.
 */
export function createLogoManifold(
  mod: ManifoldToplevel,
  params: LogoMeshParams
): Manifold {
  const {
    polygons,
    plane,
    heightMm,
    scaleMm,
    rotationDeg,
    offsetX,
    offsetY,
    mode,
  } = params;

  // 1. Create 2D cross section from polygons
  const crossSection = polygonsToCrossSection(mod, polygons);

  const area = crossSection.area();
  if (area < 0.001) {
    throw new Error(
      `Logo cross section has zero area (${area.toFixed(4)}). ` +
      `The SVG may contain only strokes or invisible shapes. ` +
      `${polygons.length} polygons provided.`
    );
  }

  // 2. Extrude along Z (use absolute height; direction handled by zOffset)
  // Ensure minimum extrusion height so the logo remains visible at height≈0
  const absHeight = Math.max(Math.abs(heightMm), 0.05);
  const extruded = extrudeCrossSection(mod, crossSection, absHeight);

  // 3. Compute z offset for boolean stability
  const zEmbed = plane.z_embed_mm || 0.2;
  let zOffset: number;
  if (mode === 'emboss') {
    if (heightMm >= 0) {
      // Normal emboss: logo sits on surface, slightly embedded
      zOffset = -zEmbed;
    } else {
      // Inset emboss: logo top is slightly below surface
      zOffset = -absHeight - zEmbed;
    }
  } else {
    // Deboss: logo carves into surface
    zOffset = -(absHeight - zEmbed);
  }

  // 4. Build transform matrix to place on the plane
  const mat = buildPlaneTransform(
    plane,
    scaleMm,
    rotationDeg,
    offsetX,
    offsetY,
    zOffset
  );

  // 5. Apply transform
  return extruded.transform(mat);
}

/**
 * Remove degenerate triangles (where two or more vertex indices are equal,
 * or the triangle has zero area) from the index buffer.
 */
function cleanTriangles(
  positions: Float32Array,
  indices: Uint32Array
): Uint32Array {
  const triCount = indices.length / 3;
  const cleanIndices: number[] = [];

  for (let i = 0; i < triCount; i++) {
    const a = indices[i * 3];
    const b = indices[i * 3 + 1];
    const c = indices[i * 3 + 2];

    // Skip degenerate: duplicate indices
    if (a === b || b === c || a === c) continue;

    // Skip degenerate: zero-area triangle
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];

    // Cross product of (b-a) x (c-a)
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const areaSq = nx * nx + ny * ny + nz * nz;

    if (areaSq < 1e-20) continue; // Near-zero area

    // Skip non-finite vertices
    if (!isFinite(ax) || !isFinite(ay) || !isFinite(az) ||
        !isFinite(bx) || !isFinite(by) || !isFinite(bz) ||
        !isFinite(cx) || !isFinite(cy) || !isFinite(cz)) continue;

    cleanIndices.push(a, b, c);
  }

  return new Uint32Array(cleanIndices);
}

/**
 * Convert a Three.js BufferGeometry (after mergeVertices) to a Manifold.
 * Attempts mesh cleanup before ofMesh, falls back to bounding-box cube if it still fails.
 */
export function bufferGeometryToManifold(
  mod: ManifoldToplevel,
  positions: Float32Array,
  indices: Uint32Array
): Manifold {
  // Clean up the mesh: remove degenerate and zero-area triangles
  const cleanedIndices = cleanTriangles(positions, indices);
  const removedTris = (indices.length - cleanedIndices.length) / 3;
  if (removedTris > 0) {
    console.log(`Mesh cleanup: removed ${removedTris} degenerate triangles (${indices.length / 3} → ${cleanedIndices.length / 3})`);
  }

  // Try ofMesh with cleaned data
  try {
    const mesh = new mod.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(positions),
      triVerts: cleanedIndices,
    });
    const manifold = mod.Manifold.ofMesh(mesh);
    console.log(`ofMesh succeeded: ${cleanedIndices.length / 3} triangles, ${positions.length / 3} vertices`);
    return manifold;
  } catch (e1) {
    const msg1 = e1 instanceof Error ? e1.message : String(e1);
    console.warn('ofMesh with cleaned mesh failed:', msg1);
  }

  // Try with original (uncleaned) data as fallback
  try {
    const mesh = new mod.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(positions),
      triVerts: new Uint32Array(indices),
    });
    const manifold = mod.Manifold.ofMesh(mesh);
    console.log(`ofMesh (original) succeeded: ${indices.length / 3} triangles`);
    return manifold;
  } catch (e2) {
    const msg2 = e2 instanceof Error ? e2.message : String(e2);
    console.warn('ofMesh with original mesh also failed:', msg2);
  }

  // Final fallback: compute bounding box and create a Manifold.cube()
  console.warn('Using bounding-box fallback for template mesh');
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const vertCount = positions.length / 3;
  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (!isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }

  const sx = maxX - minX;
  const sy = maxY - minY;
  const sz = maxZ - minZ;
  console.log(`Bounding box: [${minX.toFixed(2)},${minY.toFixed(2)},${minZ.toFixed(2)}] → [${maxX.toFixed(2)},${maxY.toFixed(2)},${maxZ.toFixed(2)}] size=[${sx.toFixed(2)},${sy.toFixed(2)},${sz.toFixed(2)}]`);

  return mod.Manifold.cube([sx, sy, sz]).translate([minX, minY, minZ]);
}

/**
 * Perform boolean operation: emboss (union) or deboss (subtract).
 */
export function booleanOp(
  template: Manifold,
  logo: Manifold,
  mode: 'emboss' | 'deboss'
): Manifold {
  if (mode === 'emboss') {
    return template.add(logo);
  } else {
    return template.subtract(logo);
  }
}
