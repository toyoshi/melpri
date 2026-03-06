import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Viewer3D } from './components/Viewer3D';
import { SvgUploader } from './components/SvgUploader';
import type { TemplateMeta, PrintPlane } from './types/template';
import type { ValidationResult } from './lib/validation';
import { svgToPolygons } from './geometry/svgSampler';
import { useManifold } from './hooks/useManifold';
import {
  createLogoManifold,
  bufferGeometryToManifold,
  booleanOp,
  type LogoMeshParams,
} from './geometry/manifoldAdapter';
import { extractMeshData, manifoldMeshToGeometry } from './geometry/meshUtils';
import {
  exportThreeMF,
  exportThreeMFMultiBody,
  downloadBlob,
} from './lib/exportThreeMF';

const TEMPLATE_BASE = '/templates/sample-box';

type SourceMode = 'template' | 'custom';

export interface LogoData {
  svgText: string;
  polygons: [number, number][][];
  width: number;
  height: number;
}

export interface LogoParams {
  mode: 'emboss' | 'deboss';
  heightMm: number;
  scalePercent: number;
  rotationDeg: number;
  offsetX: number;
  offsetY: number;
}

function App() {
  // Source mode
  const [sourceMode, setSourceMode] = useState<SourceMode>('template');
  const [customGeometry, setCustomGeometry] = useState<THREE.BufferGeometry | null>(null);
  const [customFileName, setCustomFileName] = useState<string>('');

  const [meta, setMeta] = useState<TemplateMeta | null>(null);
  const [selectedPlane, setSelectedPlane] = useState<PrintPlane | null>(null);
  const [faceError, setFaceError] = useState<string | null>(null);
  const [logo, setLogo] = useState<LogoData | null>(null);
  const [svgErrors, setSvgErrors] = useState<string[]>([]);
  const [svgWarnings, setSvgWarnings] = useState<string[]>([]);
  const [logoPreviewGeometry, setLogoPreviewGeometry] =
    useState<THREE.BufferGeometry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [mergedPreviewGeometry, setMergedPreviewGeometry] =
    useState<THREE.BufferGeometry | null>(null);

  const { manifold: mod, loading: manifoldLoading, error: manifoldError } = useManifold();
  const templateGroupRef = useRef<THREE.Group | null>(null);

  const [params, setParams] = useState<LogoParams>({
    mode: 'emboss',
    heightMm: 1.0,
    scalePercent: 100,
    rotationDeg: 0,
    offsetX: 0,
    offsetY: 0,
  });

  const planeLocked = !!selectedPlane;

  const autoScale = useMemo(() => {
    if (!logo || !selectedPlane) return 1.0;
    const { min, max } = selectedPlane.bounds;
    const margin = selectedPlane.safe_margin_mm;
    const planeW = max[0] - min[0] - margin * 2;
    const planeH = max[1] - min[1] - margin * 2;
    return Math.min(planeW / logo.width, planeH / logo.height);
  }, [logo, selectedPlane]);

  const actualScaleMm = autoScale * params.scalePercent / 100;

  // Load template meta (template mode)
  useEffect(() => {
    if (sourceMode !== 'template') return;
    fetch(`${TEMPLATE_BASE}/meta.json`)
      .then((res) => res.json())
      .then((data: TemplateMeta) => setMeta(data))
      .catch((err) => console.error('Failed to load meta:', err));
  }, [sourceMode]);

  const handleMeshLoaded = useCallback((group: THREE.Group) => {
    templateGroupRef.current = group;
  }, []);

  const handlePlaneSelect = useCallback((plane: PrintPlane | null) => {
    if (plane !== null) {
      setSelectedPlane(plane);
      setFaceError(null);
    }
  }, []);

  const handleFaceDetectError = useCallback((message: string) => {
    setFaceError(message);
  }, []);

  const handleSvgLoaded = useCallback(
    (svgText: string, validation: ValidationResult) => {
      setSvgErrors(validation.errors);
      setSvgWarnings(validation.warnings);

      if (!validation.valid) {
        setLogo(null);
        return;
      }

      const { polygons, width, height } = svgToPolygons(svgText, 0.5);

      if (polygons.length === 0) {
        setSvgErrors(['Could not extract any shapes from SVG']);
        setLogo(null);
        return;
      }

      setLogo({ svgText, polygons, width, height });
      setParams((p) => ({ ...p, scalePercent: 100 }));
    },
    []
  );

  // Handle STL/3MF file upload
  const handleModelUpload = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext !== 'stl' && ext !== '3mf') {
      setFaceError('Unsupported file format. Please upload .stl or .3mf');
      return;
    }

    setCustomFileName(file.name);
    setSelectedPlane(null);
    setFaceError(null);
    setLogoPreviewGeometry(null);
    setMergedPreviewGeometry(null);

    const reader = new FileReader();
    reader.onload = (e) => {
      const buffer = e.target?.result as ArrayBuffer;

      if (ext === '3mf') {
        const loader = new ThreeMFLoader();
        const group = loader.parse(buffer);
        // Merge all meshes in the group into a single BufferGeometry
        const geometries: THREE.BufferGeometry[] = [];
        group.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            const geom = child.geometry.clone();
            geom.applyMatrix4(child.matrixWorld);
            geometries.push(geom);
          }
        });
        if (geometries.length === 0) {
          setFaceError('No mesh found in 3MF file');
          return;
        }
        const merged = geometries.length === 1
          ? geometries[0]
          : mergeGeometries(geometries);
        merged.computeVertexNormals();
        setCustomGeometry(merged);
        console.log(`3MF loaded: ${file.name}, ${merged.getAttribute('position').count} vertices`);
      } else {
        const loader = new STLLoader();
        const geometry = loader.parse(buffer);
        if (!geometry.index) {
          geometry.computeBoundingBox();
        }
        geometry.computeVertexNormals();
        setCustomGeometry(geometry);
        console.log(`STL loaded: ${file.name}, ${geometry.getAttribute('position').count} vertices`);
      }
    };
    reader.readAsArrayBuffer(file);
  }, []);

  // Switch source mode
  const handleModeSwitch = useCallback((mode: SourceMode) => {
    setSourceMode(mode);
    // Reset everything
    setSelectedPlane(null);
    setFaceError(null);
    setLogo(null);
    setLogoPreviewGeometry(null);
    setMergedPreviewGeometry(null);
    setCustomGeometry(null);
    setCustomFileName('');
    setError(null);
    setParams({
      mode: 'emboss',
      heightMm: 1.0,
      scalePercent: 100,
      rotationDeg: 0,
      offsetX: 0,
      offsetY: 0,
    });
  }, []);

  // Fast logo preview (no boolean)
  useEffect(() => {
    if (!mod || !logo || !selectedPlane) {
      setLogoPreviewGeometry(null);
    setMergedPreviewGeometry(null);
      setError(null);
      return;
    }

    try {
      const logoMeshParams: LogoMeshParams = {
        polygons: logo.polygons,
        plane: selectedPlane,
        heightMm: params.heightMm,
        scaleMm: actualScaleMm,
        rotationDeg: params.rotationDeg,
        offsetX: params.offsetX,
        offsetY: params.offsetY,
        mode: params.mode,
      };
      const logoManifold = createLogoManifold(mod, logoMeshParams);
      const mesh = logoManifold.getMesh();
      const geometry = manifoldMeshToGeometry(
        mesh.vertProperties,
        mesh.triVerts,
        mesh.numProp
      );
      setLogoPreviewGeometry(geometry);
      setError(null);
    } catch (err) {
      console.error('Logo preview failed:', err);
      setError(err instanceof Error ? err.message : 'Logo preview failed');
      setLogoPreviewGeometry(null);
    setMergedPreviewGeometry(null);
    }
  }, [mod, logo, selectedPlane, params, actualScaleMm]);

  // Debounced boolean preview: only for deboss (emboss stays as separate meshes)
  useEffect(() => {
    // Only merge preview for deboss mode
    if (params.mode === 'emboss' || isAdjusting || !mod || !logo || !selectedPlane || !templateGroupRef.current) {
      setMergedPreviewGeometry(null);
      return;
    }

    const timer = setTimeout(() => {
      try {
        templateGroupRef.current!.updateMatrixWorld(true);
        const { positions, indices } = extractMeshData(templateGroupRef.current!);
        const templateManifold = bufferGeometryToManifold(mod, positions, indices);

        const logoMeshParams: LogoMeshParams = {
          polygons: logo.polygons,
          plane: selectedPlane,
          heightMm: params.heightMm,
          scaleMm: actualScaleMm,
          rotationDeg: params.rotationDeg,
          offsetX: params.offsetX,
          offsetY: params.offsetY,
          mode: params.mode,
        };
        const logoManifold = createLogoManifold(mod, logoMeshParams);
        const result = booleanOp(templateManifold, logoManifold, params.mode);

        const mesh = result.getMesh();
        const geometry = manifoldMeshToGeometry(
          mesh.vertProperties,
          mesh.triVerts,
          mesh.numProp
        );
        setMergedPreviewGeometry(geometry);
      } catch (err) {
        console.error('Boolean preview failed:', err);
        // Keep showing separate meshes on failure
        setMergedPreviewGeometry(null);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [isAdjusting, mod, logo, selectedPlane, params, actualScaleMm]);

  const canGenerate = !!selectedPlane && !!logo && !!mod;

  // Download: boolean merge
  const handleDownloadMerged = useCallback(async () => {
    if (!mod || !logo || !selectedPlane || !templateGroupRef.current) return;

    setExporting(true);
    setError(null);

    try {
      templateGroupRef.current.updateMatrixWorld(true);
      const { positions, indices } = extractMeshData(templateGroupRef.current);
      const templateManifold = bufferGeometryToManifold(mod, positions, indices);

      const logoMeshParams: LogoMeshParams = {
        polygons: logo.polygons,
        plane: selectedPlane,
        heightMm: params.heightMm,
        scaleMm: actualScaleMm,
        rotationDeg: params.rotationDeg,
        offsetX: params.offsetX,
        offsetY: params.offsetY,
        mode: params.mode,
      };
      const logoManifold = createLogoManifold(mod, logoMeshParams);
      const result = booleanOp(templateManifold, logoManifold, params.mode);

      const mesh = result.getMesh();
      const blob = await exportThreeMF(
        new Float32Array(mesh.vertProperties),
        new Uint32Array(mesh.triVerts),
        mesh.numProp
      );
      downloadBlob(blob, `melpri-${params.mode}-${Date.now()}.3mf`);
    } catch (err) {
      console.error('Merged export failed:', err);
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }, [mod, logo, selectedPlane, params, actualScaleMm]);

  // Download: multi-body (emboss only; deboss falls back to merged single)
  const handleDownloadMultiColor = useCallback(async () => {
    if (!mod || !logo || !selectedPlane || !templateGroupRef.current) return;

    setExporting(true);
    setError(null);

    try {
      templateGroupRef.current.updateMatrixWorld(true);
      const { positions, indices } = extractMeshData(templateGroupRef.current);
      const templateManifold = bufferGeometryToManifold(mod, positions, indices);

      const logoMeshParams: LogoMeshParams = {
        polygons: logo.polygons,
        plane: selectedPlane,
        heightMm: params.heightMm,
        scaleMm: actualScaleMm,
        rotationDeg: params.rotationDeg,
        offsetX: params.offsetX,
        offsetY: params.offsetY,
        mode: params.mode,
      };
      const logoManifold = createLogoManifold(mod, logoMeshParams);

      if (params.mode === 'deboss') {
        // Deboss: single merged result (same as single-color)
        const result = booleanOp(templateManifold, logoManifold, 'deboss');
        const mesh = result.getMesh();
        const blob = await exportThreeMF(
          new Float32Array(mesh.vertProperties),
          new Uint32Array(mesh.triVerts),
          mesh.numProp
        );
        downloadBlob(blob, `melpri-deboss-${Date.now()}.3mf`);
      } else {
        // Emboss: two separate objects with colors
        const tMesh = templateManifold.getMesh();
        const lMesh = logoManifold.getMesh();

        const blob = await exportThreeMFMultiBody(
          {
            vertProperties: new Float32Array(tMesh.vertProperties),
            triVerts: new Uint32Array(tMesh.triVerts),
            numProp: tMesh.numProp,
          },
          {
            vertProperties: new Float32Array(lMesh.vertProperties),
            triVerts: new Uint32Array(lMesh.triVerts),
            numProp: lMesh.numProp,
          },
          '#4A90D9',
          '#44BB77'
        );
        downloadBlob(blob, `melpri-emboss-multicolor-${Date.now()}.3mf`);
      }
    } catch (err) {
      console.error('Multi-color export failed:', err);
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  }, [mod, logo, selectedPlane, params, actualScaleMm]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <header
        style={{
          padding: '12px 20px',
          backgroundColor: '#1a1a2e',
          color: '#fff',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 600 }}>Melpri</h1>
        <span style={{ fontSize: '13px', opacity: 0.7 }}>3D Logo Customizer</span>
        {manifoldLoading && (
          <span style={{ fontSize: '12px', color: '#ffd700' }}>Loading WASM...</span>
        )}
        {manifoldError && (
          <span style={{ fontSize: '12px', color: '#ff4444' }}>WASM Error: {manifoldError}</span>
        )}
      </header>

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <aside
          style={{
            width: '300px',
            padding: '16px',
            backgroundColor: '#fafafa',
            borderRight: '1px solid #e0e0e0',
            overflowY: 'auto',
          }}
        >
          {/* Source mode toggle */}
          <div style={{ marginBottom: '16px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
              Model source
            </div>
            <div style={{ display: 'flex', gap: '4px' }}>
              {([
                ['template', 'Template'],
                ['custom', 'Upload 3D'],
              ] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => handleModeSwitch(mode)}
                  style={{
                    flex: 1,
                    padding: '6px',
                    fontSize: '12px',
                    border: sourceMode === mode ? '2px solid #1976d2' : '1px solid #ccc',
                    borderRadius: '4px',
                    backgroundColor: sourceMode === mode ? '#e3f2fd' : '#fff',
                    cursor: 'pointer',
                    fontWeight: sourceMode === mode ? 600 : 400,
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom model upload */}
          {sourceMode === 'custom' && (
            <div style={{ marginBottom: '16px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
                3D Model File
              </div>
              <input
                type="file"
                accept=".stl,.3mf"
                onChange={handleModelUpload}
                style={{ fontSize: '12px', width: '100%' }}
              />
              {customFileName && (
                <div
                  style={{
                    marginTop: '6px',
                    padding: '6px 8px',
                    backgroundColor: '#e8f5e9',
                    borderRadius: '4px',
                    fontSize: '12px',
                  }}
                >
                  ✓ {customFileName}
                </div>
              )}
            </div>
          )}

          {/* Step 1: SVG upload */}
          <div style={{ marginBottom: '16px' }}>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 600,
                marginBottom: '6px',
                color: logo ? '#00aa55' : '#333',
              }}
            >
              1. Upload SVG logo
            </div>
            <SvgUploader disabled={false} onSvgLoaded={handleSvgLoaded} />
            {svgErrors.length > 0 && (
              <div style={{ marginTop: '8px' }}>
                {svgErrors.map((err, i) => (
                  <div
                    key={i}
                    style={{
                      fontSize: '12px',
                      color: '#d32f2f',
                      padding: '4px 8px',
                      backgroundColor: '#ffebee',
                      borderRadius: '3px',
                      marginBottom: '4px',
                    }}
                  >
                    {err}
                  </div>
                ))}
              </div>
            )}
            {svgWarnings.length > 0 && (
              <div style={{ marginTop: '8px' }}>
                {svgWarnings.map((w, i) => (
                  <div
                    key={i}
                    style={{
                      fontSize: '12px',
                      color: '#f57c00',
                      padding: '4px 8px',
                      backgroundColor: '#fff3e0',
                      borderRadius: '3px',
                      marginBottom: '4px',
                    }}
                  >
                    {w}
                  </div>
                ))}
              </div>
            )}
            {logo && (
              <div
                style={{
                  marginTop: '8px',
                  padding: '8px',
                  backgroundColor: '#e8f5e9',
                  borderRadius: '4px',
                  fontSize: '12px',
                }}
              >
                {logo.polygons.length} shape(s), {logo.width.toFixed(1)} x {logo.height.toFixed(1)}
              </div>
            )}
          </div>

          {/* Step 2: Face selection */}
          <div style={{ marginBottom: '16px' }}>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 600,
                marginBottom: '6px',
                color: selectedPlane ? '#00aa55' : '#333',
              }}
            >
              2. Select a face
            </div>
            {selectedPlane ? (
              <div
                style={{
                  padding: '8px',
                  backgroundColor: '#e8f5e9',
                  borderRadius: '4px',
                  fontSize: '13px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>✓ <strong>{selectedPlane.label}</strong></span>
                <button
                  onClick={() => setSelectedPlane(null)}
                  style={{
                    padding: '2px 8px',
                    fontSize: '11px',
                    cursor: 'pointer',
                    border: '1px solid #999',
                    borderRadius: '3px',
                    backgroundColor: '#fff',
                  }}
                >
                  Re-select
                </button>
              </div>
            ) : (
              <div style={{ fontSize: '12px', color: '#888' }}>
                {sourceMode === 'custom' && !customGeometry
                  ? 'Upload a 3D model first (.stl / .3mf)'
                  : 'Click a flat face on the 3D model'}
              </div>
            )}
            {faceError && (
              <div
                style={{
                  marginTop: '6px',
                  fontSize: '12px',
                  color: '#d32f2f',
                  padding: '4px 8px',
                  backgroundColor: '#ffebee',
                  borderRadius: '3px',
                }}
              >
                {faceError}
              </div>
            )}
          </div>

          {/* Step 3: Parameters */}
          <div style={{ marginBottom: '16px' }}>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 600,
                marginBottom: '6px',
                color: canGenerate ? '#00aa55' : '#ccc',
              }}
            >
              3. Adjust parameters
            </div>
            {canGenerate && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', gap: '4px' }}>
                  {(['emboss', 'deboss'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setParams((p) => ({ ...p, mode: m }))}
                      style={{
                        flex: 1,
                        padding: '6px',
                        fontSize: '12px',
                        border: params.mode === m ? '2px solid #1976d2' : '1px solid #ccc',
                        borderRadius: '4px',
                        backgroundColor: params.mode === m ? '#e3f2fd' : '#fff',
                        cursor: 'pointer',
                        fontWeight: params.mode === m ? 600 : 400,
                      }}
                    >
                      {m === 'emboss' ? 'Emboss (凸)' : 'Deboss (凹)'}
                    </button>
                  ))}
                </div>

                <ParamSlider
                  label={params.mode === 'emboss' ? 'Height' : 'Depth'}
                  value={params.heightMm}
                  min={params.mode === 'emboss' ? -5.0 : 0.2}
                  max={5.0}
                  step={0.1}
                  unit="mm"
                  onChange={(v) => setParams((p) => ({ ...p, heightMm: v }))}
                  onAdjustStart={() => setIsAdjusting(true)}
                  onAdjustEnd={() => setIsAdjusting(false)}
                />

                <ParamSlider
                  label="Scale"
                  value={params.scalePercent}
                  min={1}
                  max={300}
                  step={1}
                  unit="%"
                  onChange={(v) => setParams((p) => ({ ...p, scalePercent: v }))}
                  onAdjustStart={() => setIsAdjusting(true)}
                  onAdjustEnd={() => setIsAdjusting(false)}
                />

                <ParamSlider
                  label="Rotation"
                  value={params.rotationDeg}
                  min={-180}
                  max={180}
                  step={1}
                  unit="°"
                  onChange={(v) => setParams((p) => ({ ...p, rotationDeg: v }))}
                  onAdjustStart={() => setIsAdjusting(true)}
                  onAdjustEnd={() => setIsAdjusting(false)}
                />

                <ParamSlider
                  label="X offset"
                  value={params.offsetX}
                  min={-20}
                  max={20}
                  step={0.5}
                  unit="mm"
                  onChange={(v) => setParams((p) => ({ ...p, offsetX: v }))}
                  onAdjustStart={() => setIsAdjusting(true)}
                  onAdjustEnd={() => setIsAdjusting(false)}
                />

                <ParamSlider
                  label="Y offset"
                  value={params.offsetY}
                  min={-20}
                  max={20}
                  step={0.5}
                  unit="mm"
                  onChange={(v) => setParams((p) => ({ ...p, offsetY: v }))}
                  onAdjustStart={() => setIsAdjusting(true)}
                  onAdjustEnd={() => setIsAdjusting(false)}
                />

                {error && (
                  <div
                    style={{
                      fontSize: '11px',
                      color: '#d32f2f',
                      padding: '4px 8px',
                      backgroundColor: '#ffebee',
                      borderRadius: '3px',
                    }}
                  >
                    {error}
                  </div>
                )}
                {logoPreviewGeometry && !error && (
                  <div style={{ fontSize: '11px', color: '#00aa55' }}>✓ Logo preview ready</div>
                )}
              </div>
            )}
          </div>

          {/* Step 4: Download */}
          <div style={{ marginBottom: '16px' }}>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 600,
                marginBottom: '6px',
                color: logoPreviewGeometry ? '#00aa55' : '#ccc',
              }}
            >
              4. Download 3MF
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <button
                disabled={!logoPreviewGeometry || exporting}
                onClick={handleDownloadMerged}
                style={{
                  width: '100%',
                  padding: '10px',
                  fontSize: '14px',
                  fontWeight: 600,
                  border: 'none',
                  borderRadius: '6px',
                  backgroundColor: logoPreviewGeometry ? '#1976d2' : '#e0e0e0',
                  color: logoPreviewGeometry ? '#fff' : '#999',
                  cursor: logoPreviewGeometry ? 'pointer' : 'default',
                }}
              >
                {exporting ? 'Exporting...' : 'Download 3MF (single color)'}
              </button>
              <button
                disabled={!logoPreviewGeometry || exporting}
                onClick={handleDownloadMultiColor}
                style={{
                  width: '100%',
                  padding: '8px',
                  fontSize: '12px',
                  fontWeight: 500,
                  border: logoPreviewGeometry ? '1px solid #1976d2' : '1px solid #e0e0e0',
                  borderRadius: '6px',
                  backgroundColor: '#fff',
                  color: logoPreviewGeometry ? '#1976d2' : '#999',
                  cursor: logoPreviewGeometry ? 'pointer' : 'default',
                }}
              >
                {exporting ? 'Exporting...' : 'Download 3MF (multi-color)'}
              </button>
            </div>
          </div>
        </aside>

        <main style={{ flex: 1, position: 'relative' }}>
          <Viewer3D
            templateUrl={sourceMode === 'template' ? `${TEMPLATE_BASE}/box.3mf` : undefined}
            customGeometry={sourceMode === 'custom' ? customGeometry : undefined}
            meta={sourceMode === 'template' ? meta : null}
            selectedPlane={selectedPlane}
            planeLocked={planeLocked}
            onPlaneSelect={handlePlaneSelect}
            onFaceDetectError={handleFaceDetectError}
            onMeshLoaded={handleMeshLoaded}
            logoPolygons={isAdjusting ? (logo?.polygons ?? null) : null}
            logoParams={
              logo
                ? {
                    scaleMm: actualScaleMm,
                    rotationDeg: params.rotationDeg,
                    offsetX: params.offsetX,
                    offsetY: params.offsetY,
                    mode: params.mode,
                  }
                : null
            }
            logoGeometry={logoPreviewGeometry}
            mergedGeometry={mergedPreviewGeometry}
          />
        </main>
      </div>
    </div>
  );
}

function ParamSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  onAdjustStart,
  onAdjustEnd,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
  onAdjustStart?: () => void;
  onAdjustEnd?: () => void;
}) {
  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '12px',
          marginBottom: '2px',
        }}
      >
        <span>{label}</span>
        <span style={{ fontWeight: 600 }}>
          {value.toFixed(step < 1 ? (step < 0.1 ? 2 : 1) : 0)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onPointerDown={onAdjustStart}
        onPointerUp={onAdjustEnd}
        onPointerCancel={onAdjustEnd}
        style={{ width: '100%', margin: 0 }}
      />
    </div>
  );
}

export default App;
