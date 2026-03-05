import SvgPath from 'svgpath';
import { svgPathProperties as SVGPathProperties } from 'svg-path-properties';

export interface Polygon2D {
  points: [number, number][];
  isHole: boolean;
}

/**
 * Extract all path 'd' attributes from an SVG string,
 * applying all transforms from parent groups.
 */
export function extractPaths(svgText: string): {
  d: string;
  fillRule: string;
}[] {
  // Clean up broken XML declarations (e.g. <!--?xml ...?-->)
  let cleanedSvg = svgText
    .replace(/<!--\?xml[^>]*\?-->/g, '')
    .replace(/<\?xml[^>]*\?>/g, '')
    .trim();

  const parser = new DOMParser();
  const doc = parser.parseFromString(cleanedSvg, 'image/svg+xml');
  const svg = doc.querySelector('svg')!;
  const results: { d: string; fillRule: string }[] = [];

  function getTransform(el: Element): string {
    const transforms: string[] = [];
    let current: Element | null = el;
    while (current && current !== svg) {
      const t = current.getAttribute('transform');
      if (t) transforms.unshift(t);
      current = current.parentElement;
    }
    return transforms.join(' ');
  }

  // Convert basic shapes to path data
  function shapeToPath(el: Element): string | null {
    const tag = el.tagName.toLowerCase();
    if (tag === 'rect') {
      const x = parseFloat(el.getAttribute('x') || '0');
      const y = parseFloat(el.getAttribute('y') || '0');
      const w = parseFloat(el.getAttribute('width') || '0');
      const h = parseFloat(el.getAttribute('height') || '0');
      return `M${x},${y} L${x + w},${y} L${x + w},${y + h} L${x},${y + h} Z`;
    }
    if (tag === 'circle') {
      const cx = parseFloat(el.getAttribute('cx') || '0');
      const cy = parseFloat(el.getAttribute('cy') || '0');
      const r = parseFloat(el.getAttribute('r') || '0');
      return `M${cx - r},${cy} A${r},${r} 0 1 0 ${cx + r},${cy} A${r},${r} 0 1 0 ${cx - r},${cy} Z`;
    }
    if (tag === 'ellipse') {
      const cx = parseFloat(el.getAttribute('cx') || '0');
      const cy = parseFloat(el.getAttribute('cy') || '0');
      const rx = parseFloat(el.getAttribute('rx') || '0');
      const ry = parseFloat(el.getAttribute('ry') || '0');
      return `M${cx - rx},${cy} A${rx},${ry} 0 1 0 ${cx + rx},${cy} A${rx},${ry} 0 1 0 ${cx - rx},${cy} Z`;
    }
    if (tag === 'polygon') {
      const pts = el.getAttribute('points') || '';
      return `M${pts} Z`;
    }
    if (tag === 'polyline') {
      const pts = el.getAttribute('points') || '';
      return `M${pts}`;
    }
    return null;
  }

  // Collect all shape elements
  const shapeSelectors = 'path, rect, circle, ellipse, polygon, polyline';
  svg.querySelectorAll(shapeSelectors).forEach((el) => {
    let d: string | null = null;
    if (el.tagName.toLowerCase() === 'path') {
      d = el.getAttribute('d');
    } else {
      d = shapeToPath(el);
    }
    if (!d) return;

    const transform = getTransform(el);
    const fillRule =
      el.getAttribute('fill-rule') ||
      (el as HTMLElement).style?.fillRule ||
      'nonzero';

    // Apply transforms and normalize
    let normalized = SvgPath(d).abs().unshort().unarc();
    if (transform) {
      normalized = normalized.transform(transform);
    }
    const normalizedD = normalized.toString();

    results.push({ d: normalizedD, fillRule });
  });

  return results;
}

/**
 * Convert a single SVG path 'd' string to polyline polygons
 * using svg-path-properties for uniform sampling.
 */
export function pathToPolygons(
  d: string,
  sampleStep: number = 0.5 // in SVG units
): [number, number][][] {
  // Split path into subpaths at M commands
  const subpathStrings = splitSubpaths(d);
  const polygons: [number, number][][] = [];

  for (const subD of subpathStrings) {
    try {
      const props = new SVGPathProperties(subD);
      const totalLength = props.getTotalLength();

      if (totalLength < 0.01) continue;

      const points: [number, number][] = [];
      const numSamples = Math.max(4, Math.ceil(totalLength / sampleStep));

      for (let i = 0; i < numSamples; i++) {
        const t = (i / numSamples) * totalLength;
        const pt = props.getPointAtLength(t);
        points.push([pt.x, pt.y]);
      }

      // Remove duplicate consecutive points
      const cleaned = removeDuplicates(points, 0.01);
      if (cleaned.length >= 3) {
        polygons.push(cleaned);
      }
    } catch {
      // Skip invalid subpath
      console.warn('Failed to process subpath:', subD);
    }
  }

  return polygons;
}

/**
 * Split a path 'd' string into subpaths (separated by M commands).
 */
function splitSubpaths(d: string): string[] {
  const parts: string[] = [];
  // Match each M/m command and everything until the next M/m
  const regex = /[Mm][^Mm]*/g;
  let match;
  while ((match = regex.exec(d)) !== null) {
    parts.push(match[0].trim());
  }
  return parts.length > 0 ? parts : [d];
}

/**
 * Remove consecutive duplicate points within tolerance.
 */
function removeDuplicates(
  points: [number, number][],
  tolerance: number
): [number, number][] {
  if (points.length === 0) return [];
  const result: [number, number][] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = result[result.length - 1];
    const dx = points[i][0] - prev[0];
    const dy = points[i][1] - prev[1];
    if (Math.sqrt(dx * dx + dy * dy) > tolerance) {
      result.push(points[i]);
    }
  }
  return result;
}

/**
 * Compute signed area of a polygon (positive = CCW, negative = CW).
 */
export function signedArea(polygon: [number, number][]): number {
  let area = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    area +=
      (polygon[j][0] - polygon[i][0]) * (polygon[j][1] + polygon[i][1]);
  }
  return area / 2;
}

/**
 * Center polygons around (0,0) based on bounding box.
 * Returns centered polygons and the offset applied.
 */
export function centerPolygons(
  polygons: [number, number][][]
): {
  polygons: [number, number][][];
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
} {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;

  for (const poly of polygons) {
    for (const [x, y] of poly) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const centered = polygons.map((poly) =>
    poly.map(([x, y]) => [x - cx, y - cy] as [number, number])
  );

  return {
    polygons: centered,
    offsetX: cx,
    offsetY: cy,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Full SVG to polygon pipeline:
 * SVG text → extract paths → sample → center → return polygons
 */
export function svgToPolygons(
  svgText: string,
  sampleStep: number = 0.5
): {
  polygons: [number, number][][];
  width: number;
  height: number;
} {
  const paths = extractPaths(svgText);
  const allPolygons: [number, number][][] = [];

  for (const { d } of paths) {
    const polys = pathToPolygons(d, sampleStep);
    allPolygons.push(...polys);
  }

  if (allPolygons.length === 0) {
    return { polygons: [], width: 0, height: 0 };
  }

  const { polygons, width, height } = centerPolygons(allPolygons);
  return { polygons, width, height };
}
