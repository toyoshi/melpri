import { useState, useEffect, useCallback, useRef } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Viewer3D } from '../components/Viewer3D';
import { FileDropZone } from '../components/FileDropZone';
import { ParamSlider } from '../components/ParamSlider';
import type { PrintPlane } from '../types/template';
import { SLIT_RANGES, type SlitDirection } from '../types/slit';
import { useSlitParams } from '../hooks/useSlitParams';
import { useManifold } from '../hooks/useManifold';
import { computeSlitPreviewLines, createSlitManifold } from '../geometry/slitGenerator';
import { bufferGeometryToManifold } from '../geometry/manifoldAdapter';
import { extractMeshData, manifoldMeshToGeometry } from '../geometry/meshUtils';
import { exportThreeMF, downloadBlob } from '../lib/exportThreeMF';
import { autoDetectLargestFace } from '../geometry/faceDetector';

const DEFAULT_MODEL_URL = '/default-model.stl';

const directionOptions: { value: SlitDirection; label: string }[] = [
  { value: 'x', label: 'X only' },
  { value: 'y', label: 'Y only' },
  { value: 'grid', label: 'Grid' },
];

export function SlitGeneratorPage() {
  const [customGeometry, setCustomGeometry] = useState<THREE.BufferGeometry | null>(null);
  const [customFileName, setCustomFileName] = useState<string>('');
  const [selectedPlane, setSelectedPlane] = useState<PrintPlane | null>(null);
  const [faceError, setFaceError] = useState<string | null>(null);
  const [params, setParams] = useSlitParams();
  const [previewLines, setPreviewLines] = useState<THREE.BufferGeometry | null>(null);
  const [resultGeometry, setResultGeometry] = useState<THREE.BufferGeometry | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { manifold: mod } = useManifold();
  const templateGroupRef = useRef<THREE.Group | null>(null);

  const handleMeshLoaded = useCallback((group: THREE.Group) => {
    templateGroupRef.current = group;
  }, []);

  // Auto-load default STL model on startup
  useEffect(() => {
    fetch(DEFAULT_MODEL_URL)
      .then((res) => res.arrayBuffer())
      .then((buffer) => {
        const loader = new STLLoader();
        const geometry = loader.parse(buffer);
        geometry.rotateX(-Math.PI / 2);
        if (!geometry.index) {
          geometry.computeBoundingBox();
        }
        geometry.computeVertexNormals();
        setCustomGeometry(geometry);
        setCustomFileName('default-model.stl');
      })
      .catch((err) => console.error('Failed to load default model:', err));
  }, []);

  // Auto-detect largest face when geometry changes
  useEffect(() => {
    if (!customGeometry || selectedPlane) return;
    const result = autoDetectLargestFace(customGeometry);
    if (result) {
      console.log(`[Slit] Auto-detected face: ${result.area.toFixed(0)}mm²`);
      setSelectedPlane(result.plane);
    }
  }, [customGeometry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset to default model
  const handleResetToDefault = useCallback(() => {
    setSelectedPlane(null);
    setFaceError(null);
    setPreviewLines(null);
    setResultGeometry(null);
    setError(null);
    fetch(DEFAULT_MODEL_URL)
      .then((res) => res.arrayBuffer())
      .then((buffer) => {
        const loader = new STLLoader();
        const geometry = loader.parse(buffer);
        geometry.rotateX(-Math.PI / 2);
        if (!geometry.index) {
          geometry.computeBoundingBox();
        }
        geometry.computeVertexNormals();
        setCustomGeometry(geometry);
        setCustomFileName('default-model.stl');
      })
      .catch((err) => console.error('Failed to load default model:', err));
  }, []);

  const handlePlaneSelect = useCallback((plane: PrintPlane | null) => {
    if (plane !== null) {
      setSelectedPlane(plane);
      setFaceError(null);
      setResultGeometry(null);
    }
  }, []);

  const handleFaceDetectError = useCallback((message: string) => {
    setFaceError(message);
  }, []);

  // Handle STL/3MF file upload
  const handleModelUpload = useCallback((file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext !== 'stl' && ext !== '3mf') {
      setFaceError('Unsupported file format. Please upload .stl or .3mf');
      return;
    }

    setCustomFileName(file.name);
    setSelectedPlane(null);
    setFaceError(null);
    setPreviewLines(null);
    setResultGeometry(null);
    setError(null);

    const reader = new FileReader();
    reader.onload = (e) => {
      const buffer = e.target?.result as ArrayBuffer;

      if (ext === '3mf') {
        const loader = new ThreeMFLoader();
        const group = loader.parse(buffer);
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
      } else {
        const loader = new STLLoader();
        const geometry = loader.parse(buffer);
        if (!geometry.index) {
          geometry.computeBoundingBox();
        }
        geometry.computeVertexNormals();
        setCustomGeometry(geometry);
      }
    };
    reader.readAsArrayBuffer(file);
  }, []);

  // Update preview lines when plane or params change
  useEffect(() => {
    if (!selectedPlane) {
      setPreviewLines(null);
      return;
    }

    try {
      const lines = computeSlitPreviewLines(selectedPlane, params);
      setPreviewLines(lines);
      setError(null);
    } catch (err) {
      console.error('Preview lines failed:', err);
      setPreviewLines(null);
    }
  }, [selectedPlane, params]);

  // Clear result when params change
  useEffect(() => {
    setResultGeometry(null);
  }, [params]);

  // Download 3MF (generates slits + exports in one step)
  const handleDownload = useCallback(async () => {
    if (!mod || !selectedPlane || !templateGroupRef.current) return;

    setIsProcessing(true);
    setError(null);

    try {
      templateGroupRef.current.updateMatrixWorld(true);
      const { positions, indices } = extractMeshData(templateGroupRef.current);
      const templateManifold = bufferGeometryToManifold(mod, positions, indices);

      const slitManifold = createSlitManifold(mod, selectedPlane, params);
      const result = templateManifold.subtract(slitManifold);

      // Show result in viewer
      const mesh = result.getMesh();
      const geometry = manifoldMeshToGeometry(
        mesh.vertProperties,
        mesh.triVerts,
        mesh.numProp
      );
      setResultGeometry(geometry);

      // Export 3MF
      const blob = await exportThreeMF(
        new Float32Array(mesh.vertProperties),
        new Uint32Array(mesh.triVerts),
        mesh.numProp
      );
      downloadBlob(blob, `slit-${Date.now()}.3mf`);
    } catch (err) {
      console.error('Export failed:', err);
      setError(err instanceof Error ? err.message : 'Export failed');
      setResultGeometry(null);
    } finally {
      setIsProcessing(false);
    }
  }, [mod, selectedPlane, params]);

  const canGenerate = !!selectedPlane && !!mod && !!customGeometry;

  return (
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
        {/* Tool description */}
        <div
          style={{
            marginBottom: '16px',
            padding: '10px',
            backgroundColor: '#e3f2fd',
            borderRadius: '6px',
            fontSize: '12px',
            lineHeight: '1.5',
            color: '#333',
          }}
        >
          Generate grid or directional slit patterns on flat faces of 3D models.
          Slits help prevent warping during FDM 3D printing. Upload a model, select a face, adjust parameters, and download the result as 3MF.
        </div>

        {/* 3D Model */}
        <div style={{ marginBottom: '16px' }}>
          <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
            3D Model
          </div>
          <FileDropZone
            accept=".stl,.3mf"
            label="Drop STL/3MF or click to browse"
            onFile={handleModelUpload}
          />
          {customFileName && (
            <div
              style={{
                marginTop: '6px',
                padding: '6px 8px',
                backgroundColor: '#e8f5e9',
                borderRadius: '4px',
                fontSize: '12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>{customFileName}</span>
              <button
                onClick={handleResetToDefault}
                style={{
                  padding: '2px 8px',
                  fontSize: '11px',
                  cursor: 'pointer',
                  border: '1px solid #999',
                  borderRadius: '3px',
                  backgroundColor: '#fff',
                }}
              >
                Reset
              </button>
            </div>
          )}
        </div>

        {/* Face selection */}
        <div style={{ marginBottom: '16px' }}>
          <div
            style={{
              fontSize: '13px',
              fontWeight: 600,
              marginBottom: '6px',
              color: selectedPlane ? '#00aa55' : '#333',
            }}
          >
            Face
          </div>
          {!customGeometry ? (
            <div style={{ fontSize: '12px', color: '#888' }}>
              Upload a 3D model first
            </div>
          ) : selectedPlane ? (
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
              <span><strong>{selectedPlane.label}</strong></span>
              <button
                onClick={() => {
                  setSelectedPlane(null);
                  setResultGeometry(null);
                }}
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
              Click a flat face on the 3D model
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

        {/* Slit Parameters */}
        <div style={{ marginBottom: '16px' }}>
          <div
            style={{
              fontSize: '13px',
              fontWeight: 600,
              marginBottom: '6px',
              color: canGenerate ? '#00aa55' : '#ccc',
            }}
          >
            Slit Parameters
          </div>
          {canGenerate && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {/* Direction toggle */}
              <div style={{ display: 'flex', gap: '4px' }}>
                {directionOptions.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => setParams((p) => ({ ...p, direction: opt.value }))}
                    style={{
                      flex: 1,
                      padding: '6px',
                      fontSize: '11px',
                      border: params.direction === opt.value ? '2px solid #1976d2' : '1px solid #ccc',
                      borderRadius: '4px',
                      backgroundColor: params.direction === opt.value ? '#e3f2fd' : '#fff',
                      cursor: 'pointer',
                      fontWeight: params.direction === opt.value ? 600 : 400,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <ParamSlider
                label="Depth"
                value={params.depth}
                min={SLIT_RANGES.depth.min}
                max={SLIT_RANGES.depth.max}
                step={SLIT_RANGES.depth.step}
                unit="mm"
                onChange={(v) => setParams((p) => ({ ...p, depth: v }))}
              />

              <ParamSlider
                label="Width"
                value={params.width}
                min={SLIT_RANGES.width.min}
                max={SLIT_RANGES.width.max}
                step={SLIT_RANGES.width.step}
                unit="mm"
                onChange={(v) => setParams((p) => ({ ...p, width: v }))}
              />

              <ParamSlider
                label="Spacing"
                value={params.spacing}
                min={SLIT_RANGES.spacing.min}
                max={SLIT_RANGES.spacing.max}
                step={SLIT_RANGES.spacing.step}
                unit="mm"
                onChange={(v) => setParams((p) => ({ ...p, spacing: v }))}
              />

              <ParamSlider
                label="Margin"
                value={params.margin}
                min={SLIT_RANGES.margin.min}
                max={SLIT_RANGES.margin.max}
                step={SLIT_RANGES.margin.step}
                unit="mm"
                onChange={(v) => setParams((p) => ({ ...p, margin: v }))}
              />
            </div>
          )}
        </div>

        {/* Download */}
        <div style={{ marginBottom: '16px' }}>
          <div
            style={{
              fontSize: '13px',
              fontWeight: 600,
              marginBottom: '6px',
              color: canGenerate ? '#00aa55' : '#ccc',
            }}
          >
            Download
          </div>
          <button
            disabled={!canGenerate || isProcessing}
            onClick={handleDownload}
            style={{
              width: '100%',
              padding: '10px',
              fontSize: '14px',
              fontWeight: 600,
              border: 'none',
              borderRadius: '6px',
              backgroundColor: canGenerate ? '#1976d2' : '#e0e0e0',
              color: canGenerate ? '#fff' : '#999',
              cursor: canGenerate ? 'pointer' : 'default',
            }}
          >
            {isProcessing ? 'Processing...' : 'Download 3MF'}
          </button>
          {error && (
            <div
              style={{
                marginTop: '6px',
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
          {resultGeometry && !error && (
            <div style={{ marginTop: '6px', fontSize: '11px', color: '#00aa55' }}>
              Download complete
            </div>
          )}
        </div>
      </aside>

      <main style={{ flex: 1, position: 'relative' }}>
        <Viewer3D
          customGeometry={customGeometry}
          meta={null}
          selectedPlane={selectedPlane}
          planeLocked={!!selectedPlane}
          onPlaneSelect={handlePlaneSelect}
          onFaceDetectError={handleFaceDetectError}
          onMeshLoaded={handleMeshLoaded}
          logoPolygons={null}
          logoParams={null}
          logoGeometry={null}
          mergedGeometry={resultGeometry}
          previewLines={previewLines}
        />
      </main>
    </div>
  );
}
