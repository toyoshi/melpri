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

export interface LogoPreviewParams {
  scaleMm: number;
  rotationDeg: number;
  offsetX: number;
  offsetY: number;
  mode: 'emboss' | 'deboss';
}

interface Viewer3DProps {
  templateUrl: string;
  meta: TemplateMeta | null;
  selectedPlane: PrintPlane | null;
  planeLocked: boolean;
  onPlaneSelect: (plane: PrintPlane | null) => void;
  onMeshLoaded?: (mesh: THREE.Group) => void;
  logoPolygons: [number, number][][] | null;
  logoParams: LogoPreviewParams | null;
  logoGeometry: THREE.BufferGeometry | null;
}

export function Viewer3D({
  templateUrl,
  meta,
  selectedPlane,
  planeLocked,
  onPlaneSelect,
  onMeshLoaded,
  logoPolygons,
  logoParams,
  logoGeometry,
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
    raycaster: THREE.Raycaster;
    mouse: THREE.Vector2;
  } | null>(null);

  // Scene initialization
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf0f0f0);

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
    controls.target.set(25, 15, 25);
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

  // Load 3MF template
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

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
              color: 0x4a90d9,
              specular: 0x111111,
              shininess: 30,
            });
          }
        });
        ctx.scene.add(group);
        ctx.templateGroup = group;
        onMeshLoaded?.(group);
      },
      undefined,
      (error) => console.error('3MF load error:', error)
    );
  }, [templateUrl, onMeshLoaded]);

  // Show plane bounds only when not locked (during face selection)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    ctx.boundsHelpers.forEach((h) => ctx.scene.remove(h));
    ctx.boundsHelpers = [];

    // Hide bounds once plane is locked
    if (!meta || planeLocked) return;

    for (const plane of meta.print_planes) {
      const outline = createBoundsOutline(plane, 0x888888);
      ctx.scene.add(outline);
      ctx.boundsHelpers.push(outline);
    }
  }, [meta, planeLocked]);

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

    // Auto-hide after 1.5 seconds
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

  // Show logo as separate colored mesh (no boolean — fast preview)
  // Template stays visible, logo overlays with a different color
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    // Remove old logo mesh
    if (ctx.logoMesh) {
      ctx.scene.remove(ctx.logoMesh);
      ctx.logoMesh = null;
    }

    if (logoGeometry && logoParams) {
      // Emboss = green, Deboss = orange
      const color = logoParams.mode === 'emboss' ? 0x44bb77 : 0xdd7744;
      const material = new THREE.MeshPhongMaterial({
        color,
        specular: 0x222222,
        shininess: 40,
      });
      const mesh = new THREE.Mesh(logoGeometry, material);
      ctx.scene.add(mesh);
      ctx.logoMesh = mesh;
    }

    // Template always visible
    if (ctx.templateGroup) ctx.templateGroup.visible = true;
  }, [logoGeometry, logoParams?.mode]);

  // Click handler for plane selection (disabled when locked)
  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (planeLocked) return;

      const ctx = sceneRef.current;
      if (!ctx || !ctx.templateGroup || !meta) return;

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
      const hitPoint = hit.point;
      const hitNormal = hit.face?.normal
        ? hit.face.normal
            .clone()
            .transformDirection(hit.object.matrixWorld)
            .normalize()
        : new THREE.Vector3(0, 1, 0);

      const plane = findHitPlane(hitPoint, hitNormal, meta.print_planes);
      onPlaneSelect(plane);
    },
    [meta, onPlaneSelect, planeLocked]
  );

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      style={{
        width: '100%',
        height: '100%',
        minHeight: '500px',
        cursor: !planeLocked && meta ? 'crosshair' : 'default',
      }}
    />
  );
}
