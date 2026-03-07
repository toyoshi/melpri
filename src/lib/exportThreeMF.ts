import JSZip from 'jszip';

interface MeshData {
  vertProperties: Float32Array;
  triVerts: Uint32Array;
  numProp: number;
}

/**
 * Build XML for a single mesh object.
 */
function buildMeshObjectXml(
  mesh: MeshData,
  objectId: number,
  materialId?: number,
  materialIndex?: number
): string {
  const { vertProperties, triVerts, numProp } = mesh;
  const vertCount = vertProperties.length / numProp;
  const triCount = triVerts.length / 3;

  const verticesXml: string[] = [];
  for (let i = 0; i < vertCount; i++) {
    let x = vertProperties[i * numProp];
    let y = vertProperties[i * numProp + 1];
    let z = vertProperties[i * numProp + 2];
    // Replace non-finite values with 0 to maintain index alignment.
    // Skipping vertices would shift indices and corrupt triangle references.
    if (!isFinite(x) || !isFinite(y) || !isFinite(z)) {
      console.warn(`Replacing non-finite vertex ${i}: ${x}, ${y}, ${z} → 0,0,0`);
      x = 0; y = 0; z = 0;
    }
    verticesXml.push(`        <vertex x="${x.toFixed(6)}" y="${y.toFixed(6)}" z="${z.toFixed(6)}" />`);
  }

  const trianglesXml: string[] = [];
  const pidAttr = materialId !== undefined && materialIndex !== undefined
    ? ` pid="${materialId}" p1="${materialIndex}"`
    : '';
  for (let i = 0; i < triCount; i++) {
    const v1 = triVerts[i * 3];
    const v2 = triVerts[i * 3 + 1];
    const v3 = triVerts[i * 3 + 2];
    trianglesXml.push(`        <triangle v1="${v1}" v2="${v2}" v3="${v3}"${pidAttr} />`);
  }

  return `    <object id="${objectId}" type="model">
      <mesh>
        <vertices>
${verticesXml.join('\n')}
        </vertices>
        <triangles>
${trianglesXml.join('\n')}
        </triangles>
      </mesh>
    </object>`;
}

/**
 * Generate a single-object 3MF file (boolean-merged result).
 */
export async function exportThreeMF(
  vertProperties: Float32Array,
  triVerts: Uint32Array,
  numProp: number
): Promise<Blob> {
  const mesh: MeshData = { vertProperties, triVerts, numProp };
  const objectXml = buildMeshObjectXml(mesh, 1);

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US"
  xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
${objectXml}
  </resources>
  <build>
    <item objectid="1" />
  </build>
</model>`;

  return buildZip(modelXml);
}

/**
 * Generate a multi-body 3MF file with two objects and separate colors.
 * Compatible with Bambu Studio, PrusaSlicer for multi-color printing.
 */
export async function exportThreeMFMultiBody(
  templateMesh: MeshData,
  logoMesh: MeshData,
  templateColor: string,
  logoColor: string
): Promise<Blob> {
  // basematerials id=1, template=index 0, logo=index 1
  const templateObj = buildMeshObjectXml(templateMesh, 2, 1, 0);
  const logoObj = buildMeshObjectXml(logoMesh, 3, 1, 1);

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US"
  xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
  xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
  <resources>
    <basematerials id="1">
      <base name="Body" displaycolor="${templateColor}" />
      <base name="Logo" displaycolor="${logoColor}" />
    </basematerials>
${templateObj}
${logoObj}
  </resources>
  <build>
    <item objectid="2" />
    <item objectid="3" />
  </build>
</model>`;

  return buildZip(modelXml);
}

function buildZip(modelXml: string): Promise<Blob> {
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0"
    Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>`;

  const zip = new JSZip();
  zip.file('3D/3dmodel.model', modelXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('[Content_Types].xml', contentTypesXml);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml',
  });
}

/**
 * Trigger a file download in the browser.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
