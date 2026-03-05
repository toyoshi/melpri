import * as THREE from 'three';
import type { PrintPlane } from '../types/template';

/**
 * Compute the normal of a print plane (u_axis x v_axis).
 */
export function planeNormal(plane: PrintPlane): THREE.Vector3 {
  const u = new THREE.Vector3(...plane.u_axis);
  const v = new THREE.Vector3(...plane.v_axis);
  return new THREE.Vector3().crossVectors(u, v).normalize();
}

/**
 * Project a 3D point onto a plane's local 2D coordinate system.
 * Returns [x, y] in plane-local coordinates.
 */
export function projectOntoPlane(
  point: THREE.Vector3,
  plane: PrintPlane
): [number, number] {
  const origin = new THREE.Vector3(...plane.origin);
  const u = new THREE.Vector3(...plane.u_axis);
  const v = new THREE.Vector3(...plane.v_axis);
  const diff = new THREE.Vector3().subVectors(point, origin);
  return [diff.dot(u), diff.dot(v)];
}

/**
 * Check if a 2D point is within the plane's rectangular bounds.
 */
export function isInBounds(
  x: number,
  y: number,
  plane: PrintPlane
): boolean {
  const { min, max } = plane.bounds;
  return x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1];
}

/**
 * Find the best matching print plane for a raycast hit.
 * Returns the plane id or null if no match.
 *
 * Criteria:
 * 1. Hit point projects inside bounds
 * 2. Distance from hit point to plane < threshold (1.0mm)
 * 3. Hit normal aligns with plane normal (dot > 0.8)
 * 4. Among all matching planes, pick the one with smallest distance
 */
export function findHitPlane(
  hitPoint: THREE.Vector3,
  hitNormal: THREE.Vector3,
  planes: PrintPlane[],
  distanceThreshold = 1.0,
  normalThreshold = 0.8
): PrintPlane | null {
  let bestPlane: PrintPlane | null = null;
  let bestDistance = Infinity;

  for (const plane of planes) {
    const normal = planeNormal(plane);
    const origin = new THREE.Vector3(...plane.origin);

    // Distance from point to plane
    const diff = new THREE.Vector3().subVectors(hitPoint, origin);
    const distance = Math.abs(diff.dot(normal));

    if (distance > distanceThreshold) continue;

    // Normal alignment check
    const dot = hitNormal.dot(normal);
    if (dot < normalThreshold) continue;

    // Bounds check
    const [x, y] = projectOntoPlane(hitPoint, plane);
    if (!isInBounds(x, y, plane)) continue;

    if (distance < bestDistance) {
      bestDistance = distance;
      bestPlane = plane;
    }
  }

  return bestPlane;
}

/**
 * Create a Three.js mesh that visualizes a plane's bounds rectangle.
 */
export function createBoundsHelper(
  plane: PrintPlane,
  color: number = 0x00ff88,
  opacity: number = 0.3
): THREE.Mesh {
  const { min, max } = plane.bounds;
  const width = max[0] - min[0];
  const height = max[1] - min[1];
  const centerX = (min[0] + max[0]) / 2;
  const centerY = (min[1] + max[1]) / 2;

  const geometry = new THREE.PlaneGeometry(width, height);
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);

  // Position the plane in 3D using the plane's coordinate system
  const origin = new THREE.Vector3(...plane.origin);
  const u = new THREE.Vector3(...plane.u_axis);
  const v = new THREE.Vector3(...plane.v_axis);
  const normal = planeNormal(plane);

  // Set position: origin + centerX*u + centerY*v, slightly offset along normal
  const position = origin
    .clone()
    .addScaledVector(u, centerX)
    .addScaledVector(v, centerY)
    .addScaledVector(normal, 0.05); // tiny offset to avoid z-fighting

  mesh.position.copy(position);

  // Set orientation using a rotation matrix from u, v, normal
  const rotMatrix = new THREE.Matrix4().makeBasis(u, v, normal);
  mesh.quaternion.setFromRotationMatrix(rotMatrix);

  return mesh;
}

/**
 * Create a wireframe outline of a plane's bounds.
 */
export function createBoundsOutline(
  plane: PrintPlane,
  color: number = 0x00ff88
): THREE.LineLoop {
  const { min, max } = plane.bounds;

  const origin = new THREE.Vector3(...plane.origin);
  const u = new THREE.Vector3(...plane.u_axis);
  const v = new THREE.Vector3(...plane.v_axis);
  const normal = planeNormal(plane);

  // 4 corners of the bounds rectangle in 3D
  const corners = [
    [min[0], min[1]],
    [max[0], min[1]],
    [max[0], max[1]],
    [min[0], max[1]],
  ].map(([x, y]) =>
    origin
      .clone()
      .addScaledVector(u, x)
      .addScaledVector(v, y)
      .addScaledVector(normal, 0.06)
  );

  const geometry = new THREE.BufferGeometry().setFromPoints(corners);
  const material = new THREE.LineBasicMaterial({ color });

  return new THREE.LineLoop(geometry, material);
}
