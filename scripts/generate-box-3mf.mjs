// Generate a simple box 3MF file (50x30x50 mm)
import JSZip from 'jszip';
import { writeFileSync } from 'fs';

const W = 50, H = 30, D = 50; // width, height, depth in mm

// 8 vertices of a box at origin
const vertices = [
  [0, 0, 0], [W, 0, 0], [W, H, 0], [0, H, 0],
  [0, 0, D], [W, 0, D], [W, H, D], [0, H, D],
];

// 12 triangles (2 per face, CCW winding from outside)
const triangles = [
  // front (z=D)
  [4, 5, 6], [4, 6, 7],
  // back (z=0)
  [1, 0, 3], [1, 3, 2],
  // top (y=H)
  [3, 7, 6], [3, 6, 2],
  // bottom (y=0)
  [0, 1, 5], [0, 5, 4],
  // right (x=W)
  [1, 2, 6], [1, 6, 5],
  // left (x=0)
  [0, 4, 7], [0, 7, 3],
];

const vertexXml = vertices.map(v =>
  `          <vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`
).join('\n');

const triangleXml = triangles.map(t =>
  `          <triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`
).join('\n');

const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter">
  <resources>
    <object id="1" type="model" name="sample-box">
      <mesh>
        <vertices>
${vertexXml}
        </vertices>
        <triangles>
${triangleXml}
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="1"/>
  </build>
</model>`;

const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/3dmodel.model" Id="rel0"/>
</Relationships>`;

const zip = new JSZip();
zip.file('[Content_Types].xml', contentTypes);
zip.file('_rels/.rels', rels);
zip.file('3D/3dmodel.model', modelXml);

const buffer = await zip.generateAsync({ type: 'nodebuffer' });
writeFileSync('public/templates/sample-box/box.3mf', buffer);
console.log('Generated public/templates/sample-box/box.3mf');
