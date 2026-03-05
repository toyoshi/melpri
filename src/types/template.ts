export interface RectBounds {
  type: 'rect';
  min: [number, number];
  max: [number, number];
}

export interface PrintPlane {
  id: string;
  label: string;
  origin: [number, number, number];
  u_axis: [number, number, number];
  v_axis: [number, number, number];
  bounds: RectBounds;
  safe_margin_mm: number;
  default_depth_mm: number;
  default_height_mm: number;
  z_embed_mm: number;
}

export interface TemplateMeta {
  template_id: string;
  unit: string;
  print_planes: PrintPlane[];
}
