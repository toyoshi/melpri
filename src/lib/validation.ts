export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate an SVG string for use in 3D logo generation.
 */
export function validateSvg(svgText: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Clean up broken XML declarations (e.g. <!--?xml ...?-->)
  const cleanedSvg = svgText
    .replace(/<!--\?xml[^>]*\?-->/g, '')
    .replace(/<\?xml[^>]*\?>/g, '')
    .trim();

  const parser = new DOMParser();
  const doc = parser.parseFromString(cleanedSvg, 'image/svg+xml');

  // Check for parse errors
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    return { valid: false, errors: ['SVG parse error: invalid XML'], warnings };
  }

  const svg = doc.querySelector('svg');
  if (!svg) {
    return { valid: false, errors: ['No <svg> element found'], warnings };
  }

  // Check for text elements (must be outlined)
  const textElements = svg.querySelectorAll('text, tspan');
  if (textElements.length > 0) {
    errors.push(
      'SVG contains <text> elements. Please convert text to outlines/paths before uploading.'
    );
  }

  // Check for path elements
  const paths = svg.querySelectorAll('path');
  const rects = svg.querySelectorAll('rect');
  const circles = svg.querySelectorAll('circle');
  const ellipses = svg.querySelectorAll('ellipse');
  const polygons = svg.querySelectorAll('polygon');
  const polylines = svg.querySelectorAll('polyline');

  const shapeCount =
    paths.length +
    rects.length +
    circles.length +
    ellipses.length +
    polygons.length +
    polylines.length;

  if (shapeCount === 0) {
    errors.push('SVG contains no drawable shapes (path, rect, circle, etc.)');
  }

  // Check for stroke-only paths (no fill)
  paths.forEach((path, i) => {
    const fill = path.getAttribute('fill');
    const style = path.getAttribute('style') || '';
    const hasFillNone =
      fill === 'none' || style.includes('fill:none') || style.includes('fill: none');
    const hasStroke =
      path.getAttribute('stroke') ||
      style.includes('stroke:') ||
      style.includes('stroke :');

    if (hasFillNone && hasStroke) {
      warnings.push(
        `Path #${i + 1} has stroke only (no fill). It may not produce a solid shape.`
      );
    }
  });

  // Check viewBox
  const viewBox = svg.getAttribute('viewBox');
  const width = svg.getAttribute('width');
  const height = svg.getAttribute('height');

  if (!viewBox && !width && !height) {
    warnings.push(
      'SVG has no viewBox or width/height. Size may be unpredictable.'
    );
  }

  // Check for image elements (not supported)
  const images = svg.querySelectorAll('image');
  if (images.length > 0) {
    errors.push('SVG contains embedded images. Only vector shapes are supported.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Extract the viewBox dimensions from an SVG, falling back to width/height.
 */
export function getSvgDimensions(svgText: string): {
  width: number;
  height: number;
  viewBox: { x: number; y: number; w: number; h: number } | null;
} {
  const cleanedSvg = svgText
    .replace(/<!--\?xml[^>]*\?-->/g, '')
    .replace(/<\?xml[^>]*\?>/g, '')
    .trim();
  const parser = new DOMParser();
  const doc = parser.parseFromString(cleanedSvg, 'image/svg+xml');
  const svg = doc.querySelector('svg')!;

  const viewBoxAttr = svg.getAttribute('viewBox');
  if (viewBoxAttr) {
    const parts = viewBoxAttr.split(/[\s,]+/).map(Number);
    if (parts.length === 4) {
      return {
        width: parts[2],
        height: parts[3],
        viewBox: { x: parts[0], y: parts[1], w: parts[2], h: parts[3] },
      };
    }
  }

  const width = parseFloat(svg.getAttribute('width') || '100');
  const height = parseFloat(svg.getAttribute('height') || '100');
  return { width, height, viewBox: null };
}
