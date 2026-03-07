export type SlitDirection = 'x' | 'y' | 'grid';

export interface SlitParams {
  depth: number;    // mm, 0.1-5.0, default 1.0
  width: number;    // mm, 0.4-10.0, default 0.6
  spacing: number;  // mm, 3.0-100.0, default 30.0
  margin: number;   // mm, 0.0-20.0, default 0.0
  direction: SlitDirection;
}

export const SLIT_DEFAULTS: SlitParams = {
  depth: 1.0,
  width: 0.6,
  spacing: 25.0,
  margin: 0.0,
  direction: 'grid',
};

export const SLIT_RANGES = {
  depth:   { min: 0.1, max: 5.0,   step: 0.1 },
  width:   { min: 0.4, max: 10.0,  step: 0.1 },
  spacing: { min: 3.0, max: 100.0, step: 1.0 },
  margin:  { min: 0.0, max: 20.0,  step: 0.5 },
} as const;
