import { useState, useEffect, useCallback } from 'react';
import { SLIT_DEFAULTS, SLIT_RANGES, type SlitParams, type SlitDirection } from '../types/slit';

function parseFloatParam(val: string | null, fallback: number, min: number, max: number): number {
  if (val === null) return fallback;
  const parsed = parseFloat(val);
  if (isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseDirection(val: string | null, fallback: SlitDirection): SlitDirection {
  if (val === 'x' || val === 'y' || val === 'grid') return val;
  return fallback;
}

function readFromUrl(): SlitParams {
  const sp = new URLSearchParams(window.location.search);
  return {
    depth: parseFloatParam(sp.get('depth'), SLIT_DEFAULTS.depth, SLIT_RANGES.depth.min, SLIT_RANGES.depth.max),
    width: parseFloatParam(sp.get('width'), SLIT_DEFAULTS.width, SLIT_RANGES.width.min, SLIT_RANGES.width.max),
    spacing: parseFloatParam(sp.get('spacing'), SLIT_DEFAULTS.spacing, SLIT_RANGES.spacing.min, SLIT_RANGES.spacing.max),
    margin: parseFloatParam(sp.get('margin'), SLIT_DEFAULTS.margin, SLIT_RANGES.margin.min, SLIT_RANGES.margin.max),
    direction: parseDirection(sp.get('dir'), SLIT_DEFAULTS.direction),
  };
}

export function useSlitParams(): [SlitParams, (updater: (p: SlitParams) => SlitParams) => void] {
  const [params, setParamsInternal] = useState<SlitParams>(readFromUrl);

  useEffect(() => {
    const sp = new URLSearchParams();
    if (params.depth !== SLIT_DEFAULTS.depth) sp.set('depth', params.depth.toString());
    if (params.width !== SLIT_DEFAULTS.width) sp.set('width', params.width.toString());
    if (params.spacing !== SLIT_DEFAULTS.spacing) sp.set('spacing', params.spacing.toString());
    if (params.margin !== SLIT_DEFAULTS.margin) sp.set('margin', params.margin.toString());
    if (params.direction !== SLIT_DEFAULTS.direction) sp.set('dir', params.direction);

    const newSearch = sp.toString();
    const newUrl = newSearch
      ? `${window.location.pathname}?${newSearch}`
      : window.location.pathname;
    window.history.replaceState(null, '', newUrl);
  }, [params]);

  const setParams = useCallback((updater: (p: SlitParams) => SlitParams) => {
    setParamsInternal((prev) => updater(prev));
  }, []);

  return [params, setParams];
}
