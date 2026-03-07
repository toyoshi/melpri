import { useEffect, useRef, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import type { PrintPlane, TemplateMeta } from '../types/template';
import {
  findHitPlane,
  createBoundsHelper,
  createBoundsOutline,
  planeNormal,
} from '../geometry/planeMath';
import { detectFaceRegion, getHitTriangleIndex } from '../geometry/faceDetector';

export interface LogoPreviewParams {
  scaleMm: number;
  rotationDeg: number;
  offsetX: number;
  offsetY: number;
  mode: 'emboss' | 'deboss';
}

interface Viewer3DProps {
  /** URL for template 3MF (template mode) */
  templateUrl?: string;
  /** User-uploaded STL geometry (custom mode) */
  customGeometry?: THREE.BufferGeometry | null;
  meta: TemplateMeta | null;
  selectedPlane: PrintPlane | null;
  planeLocked: boolean;
  onPlaneSelect: (plane: PrintPlane | null) => void;
  onFaceDetectError?: (message: string) => void;
  onMeshLoaded?: (mesh: THREE.Group) => void;
  logoPolygons: [number, number][][] | null;
  logoParams: LogoPreviewParams | null;
  logoGeometry: THREE.BufferGeometry | null;
  /** Boolean-merged geometry (shown after adjustment settles) */
  mergedGeometry?: THREE.BufferGeometry | null;
}

export function Viewer3D({
  templateUrl,
  customGeometry,
  meta,
  selectedPlane,
  planeLocked,
  onPlaneSelect,
  onFaceDetectError,
  onMeshLoaded,
  logoPolygons,
  logoParams,
  logoGeometry,
  mergedGeometry,
}: Viewer3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    templateGroup: THREE.Group | null;
    boundsHelpers: THREE.Object3D[];
    selectedHelpers: THREE.Object3D[];
    logoHelpers: THREE.Object3D[];
    logoMesh: THREE.Mesh | null;
    mergedMesh: THREE.Mesh | null;
    mergedEdges: THREE.LineSegments | null;
    raycaster: THREE.Raycaster;
    mouse: THREE.Vector2;
  } | null>(null);

  const isCustomMode = !!customGeometry;

  // Scene initialization
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf5f5f5);

    const camera = new THREE.PerspectiveCamera(
      45,
      container.clientWidth / container.clientHeight,
      0.1,
      1000
    );
    camera.position.set(80, 60, 80);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.target.set(0, 0, 0);
    controls.update();

    // Lights
    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(50, 100, 50);
    scene.add(dirLight);

    // Grid
    scene.add(new THREE.GridHelper(100, 10, 0xcccccc, 0xe0e0e0));

    sceneRef.current = {
      scene,
      camera,
      renderer,
      controls,
      templateGroup: null,
      boundsHelpers: [],
      selectedHelpers: [],
      logoHelpers: [],
      logoMesh: null,
      mergedMesh: null,
      mergedEdges: null,
      raycaster: new THREE.Raycaster(),
      mouse: new THREE.Vector2(),
    };

    let frameId: number;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, []);

  // Load 3MF template (template mode)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || !templateUrl || isCustomMode) return;

    if (ctx.templateGroup) {
      ctx.scene.remove(ctx.templateGroup);
      ctx.templateGroup = null;
    }

    const loader = new ThreeMFLoader();
    loader.load(
      templateUrl,
      (group) => {
        group.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.material = new THREE.MeshPhongMaterial({
              color: 0xf0f0f0,
              specular: 0x666666,
              shininess: 80,
              flatShading: true,
              polygonOffset: true,
              polygonOffsetFactor: 1,
              polygonOffsetUnits: 1,
            });
            // Add subtle edge lines
            const edgesGeom = new THREE.EdgesGeometry(child.geometry, 20);
            const edgesMat = new THREE.LineBasicMaterial({ color: 0xcccccc });
            const edges = new THREE.LineSegments(edgesGeom, edgesMat);
            child.add(edges);
          }
        });
        ctx.scene.add(group);
        ctx.templateGroup = group;
        onMeshLoaded?.(group);

        // Auto-fit camera
        fitCameraToObject(ctx.camera, ctx.controls, group);
      },
      undefined,
      (error) => console.error('3MF load error:', error)
    );
  }, [templateUrl, onMeshLoaded, isCustomMode]);

  // Load custom STL geometry (custom mode)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || !customGeometry) return;

    // Remove old
    if (ctx.templateGroup) {
      ctx.scene.remove(ctx.templateGroup);
      ctx.templateGroup = null;
    }

    const material = new THREE.MeshPhongMaterial({
      color: 0xf0f0f0,
      specular: 0x666666,
      shininess: 80,
      flatShading: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const mesh = new THREE.Mesh(customGeometry, material);

    // Add subtle edge lines as child of mesh (stays in sync)
    const edgesGeometry = new THREE.EdgesGeometry(customGeometry, 20);
    const edgesMaterial = new THREE.LineBasicMaterial({ color: 0xcccccc });
    const edges = new THREE.LineSegments(edgesGeometry, edgesMaterial);
    mesh.add(edges);

    const group = new THREE.Group();
    group.add(mesh);
    ctx.scene.add(group);
    ctx.templateGroup = group;
    onMeshLoaded?.(group);

    // Auto-fit camera
    fitCameraToObject(ctx.camera, ctx.controls, group);
  }, [customGeometry, onMeshLoaded]);

  // Show plane bounds only when not locked (template mode only)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    ctx.boundsHelpers.forEach((h) => ctx.scene.remove(h));
    ctx.boundsHelpers = [];

    if (!meta || planeLocked || isCustomMode) return;

    for (const plane of meta.print_planes) {
      const outline = createBoundsOutline(plane, 0x888888);
      ctx.scene.add(outline);
      ctx.boundsHelpers.push(outline);
    }
  }, [meta, planeLocked, isCustomMode]);

  // Highlight selected plane — auto-hide after 1.5s
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    ctx.selectedHelpers.forEach((h) => ctx.scene.remove(h));
    ctx.selectedHelpers = [];

    if (!selectedPlane) return;

    const helper = createBoundsHelper(selectedPlane, 0x00ff88, 0.25);
    const outline = createBoundsOutline(selectedPlane, 0x00ff88);
    ctx.scene.add(helper);
    ctx.scene.add(outline);
    ctx.selectedHelpers.push(helper, outline);

    const timer = setTimeout(() => {
      ctx.selectedHelpers.forEach((h) => ctx.scene.remove(h));
      ctx.selectedHelpers = [];
    }, 1500);

    return () => clearTimeout(timer);
  }, [selectedPlane]);

  // Render logo polygon outlines on the selected plane (only during slider drag)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    ctx.logoHelpers.forEach((h) => ctx.scene.remove(h));
    ctx.logoHelpers = [];

    if (!selectedPlane || !logoPolygons || logoPolygons.length === 0 || !logoParams) return;

    const origin = new THREE.Vector3(...selectedPlane.origin);
    const u = new THREE.Vector3(...selectedPlane.u_axis);
    const v = new THREE.Vector3(...selectedPlane.v_axis);
    const n = planeNormal(selectedPlane);

    const { scaleMm, rotationDeg, offsetX, offsetY } = logoParams;
    const rad = (rotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    for (const polygon of logoPolygons) {
      const points3D = polygon.map(([x, y]) => {
        const sx = (x * cosR + y * sinR) * scaleMm;
        const sy = (x * sinR - y * cosR) * scaleMm;

        return origin
          .clone()
          .addScaledVector(u, sx + offsetX)
          .addScaledVector(v, sy + offsetY)
          .addScaledVector(n, 0.15);
      });

      if (points3D.length > 0) {
        points3D.push(points3D[0].clone());
      }

      const geometry = new THREE.BufferGeometry().setFromPoints(points3D);
      const outlineColor = logoParams.mode === 'emboss' ? 0x00cc66 : 0xff8800;
      const material = new THREE.LineBasicMaterial({
        color: outlineColor,
        linewidth: 2,
        depthTest: false,
      });
      const line = new THREE.Line(geometry, material);
      line.renderOrder = 999;
      ctx.scene.add(line);
      ctx.logoHelpers.push(line);
    }
  }, [selectedPlane, logoPolygons, logoParams]);

  // Show logo as separate colored mesh
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (ctx.logoMesh) {
      ctx.scene.remove(ctx.logoMesh);
      ctx.logoMesh = null;
    }

    if (logoGeometry && logoParams) {
      const isDeboss = logoParams.mode === 'deboss';
      const color = isDeboss ? 0xff6600 : 0xff6600; // Vivid orange for both modes
      const material = new THREE.MeshPhongMaterial({
        color,
        specular: 0x222222,
        shininess: 40,
        // For deboss: use polygonOffset to render logo in front of template
        polygonOffset: isDeboss,
        polygonOffsetFactor: isDeboss ? -1 : 0,
        polygonOffsetUnits: isDeboss ? -1 : 0,
      });
      const mesh = new THREE.Mesh(logoGeometry, material);
      if (isDeboss) {
        mesh.renderOrder = 1;
      }
      ctx.scene.add(mesh);
      ctx.logoMesh = mesh;

      // For deboss: make template slightly transparent so carved area is visible
      if (isDeboss && ctx.templateGroup) {
        ctx.templateGroup.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            (child.material as THREE.MeshPhongMaterial).transparent = true;
            (child.material as THREE.MeshPhongMaterial).opacity = 0.85;
          }
        });
      }
    }

    // Restore template opacity when no logo or emboss mode
    if (ctx.templateGroup && (!logoGeometry || logoParams?.mode === 'emboss')) {
      ctx.templateGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          (child.material as THREE.MeshPhongMaterial).transparent = false;
          (child.material as THREE.MeshPhongMaterial).opacity = 1.0;
        }
      });
    }

    if (ctx.templateGroup) ctx.templateGroup.visible = true;
  }, [logoGeometry, logoParams?.mode]);

  // Show boolean-merged geometry (after adjustment settles)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    // Remove previous merged mesh + edges
    if (ctx.mergedMesh) {
      ctx.scene.remove(ctx.mergedMesh);
      ctx.mergedMesh = null;
    }
    if (ctx.mergedEdges) {
      ctx.scene.remove(ctx.mergedEdges);
      ctx.mergedEdges = null;
    }

    if (mergedGeometry) {
      // Flat shading for clear facets
      const material = new THREE.MeshPhongMaterial({
        color: 0xf0f0f0,
        specular: 0x666666,
        shininess: 80,
        flatShading: true,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(mergedGeometry, material);
      ctx.scene.add(mesh);
      ctx.mergedMesh = mesh;

      // Subtle edge lines matching template style
      const edgesGeometry = new THREE.EdgesGeometry(mergedGeometry, 20);
      const edgesMaterial = new THREE.LineBasicMaterial({
        color: 0xcccccc,
      });
      const edges = new THREE.LineSegments(edgesGeometry, edgesMaterial);
      ctx.scene.add(edges);
      ctx.mergedEdges = edges;

      // Hide template and logo — merged replaces both
      if (ctx.templateGroup) ctx.templateGroup.visible = false;
      if (ctx.logoMesh) ctx.logoMesh.visible = false;
    } else {
      // No merged geometry — show template and logo again
      if (ctx.templateGroup) ctx.templateGroup.visible = true;
      if (ctx.logoMesh) ctx.logoMesh.visible = true;
    }
  }, [mergedGeometry]);

  // Click handler
  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (planeLocked) return;

      const ctx = sceneRef.current;
      if (!ctx || !ctx.templateGroup) return;

      const rect = containerRef.current!.getBoundingClientRect();
      ctx.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      ctx.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

      ctx.raycaster.setFromCamera(ctx.mouse, ctx.camera);

      const meshes: THREE.Mesh[] = [];
      ctx.templateGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) meshes.push(child);
      });

      const intersects = ctx.raycaster.intersectObjects(meshes, false);
      if (intersects.length === 0) {
        onPlaneSelect(null);
        return;
      }

      const hit = intersects[0];

      if (isCustomMode) {
        // Custom mode: detect face region from hit triangle
        const hitMesh = hit.object as THREE.Mesh;
        const geom = hitMesh.geometry;

        // Apply world transform to get geometry in world space
        const worldGeom = geom.clone();
        worldGeom.applyMatrix4(hitMesh.matrixWorld);

        const triIndex = getHitTriangleIndex(hit);
        if (triIndex === null) {
          onFaceDetectError?.('Could not determine hit triangle');
          return;
        }

        const result = detectFaceRegion(worldGeom, triIndex);
        if (result.plane) {
          console.log(`Face detected: ${result.area.toFixed(0)}mm², ${result.plane.label}`);
          onPlaneSelect(result.plane);
        } else {
          console.warn('Face rejected:', result.reason);
          onFaceDetectError?.(result.reason);
        }
      } else {
        // Template mode: use predefined planes from meta.json
        if (!meta) return;

        const hitPoint = hit.point;
        const hitNormal = hit.face?.normal
          ? hit.face.normal
              .clone()
              .transformDirection(hit.object.matrixWorld)
              .normalize()
          : new THREE.Vector3(0, 1, 0);

        const plane = findHitPlane(hitPoint, hitNormal, meta.print_planes);
        onPlaneSelect(plane);
      }
    },
    [meta, onPlaneSelect, onFaceDetectError, planeLocked, isCustomMode]
  );

  const canClick = !planeLocked && (isCustomMode || !!meta);

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      style={{
        width: '100%',
        height: '100%',
        minHeight: '500px',
        cursor: canClick ? 'crosshair' : 'default',
      }}
    />
  );
}

/**
 * Auto-fit camera to show the loaded object.
 */
function fitCameraToObject(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  object: THREE.Object3D
) {
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const distance = maxDim * 2;

  controls.target.copy(center);
  camera.position.set(
    center.x + distance * 0.7,
    center.y + distance * 0.5,
    center.z + distance * 0.7
  );
  camera.updateProjectionMatrix();
  controls.update();
}
