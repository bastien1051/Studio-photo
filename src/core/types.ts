import type { Adjustment } from './adjust'

export type ToolId =
  | 'move' | 'marquee' | 'lasso' | 'wand' | 'crop'
  | 'eyedropper' | 'brush' | 'eraser' | 'clone' | 'heal'
  | 'bucket' | 'gradient' | 'dodge' | 'blur'
  | 'text' | 'shape' | 'pen' | 'hand' | 'zoom'

export interface LayerStyleShadow {
  color: string
  opacity: number
  angle: number
  distance: number
  size: number
}

export interface LayerStyleStroke {
  color: string
  size: number
  opacity: number
  position: 'outside' | 'center' | 'inside'
}

export interface LayerStyleGlow {
  color: string
  opacity: number
  size: number
}

export interface LayerStyleBevel {
  size: number
  softness: number
  angle: number
}

export interface LayerStyleColor {
  color: string
  opacity: number
}

export interface LayerStyleGradient {
  from: string
  to: string
  angle: number
  opacity: number
}

export interface LayerStyles {
  dropShadow?: LayerStyleShadow
  stroke?: LayerStyleStroke
  outerGlow?: LayerStyleGlow
  innerGlow?: LayerStyleGlow
  bevel?: LayerStyleBevel
  colorOverlay?: LayerStyleColor
  gradientOverlay?: LayerStyleGradient
}

export interface LayerBase {
  id: string
  name: string
  visible: boolean
  locked: boolean
  opacity: number
  blend: GlobalCompositeOperation
  clipping: boolean
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
  styles: LayerStyles
  mask: HTMLCanvasElement | null
  maskEnabled: boolean
}

export interface RasterLayer extends LayerBase {
  kind: 'raster'
  canvas: HTMLCanvasElement
}

export interface TextLayer extends LayerBase {
  kind: 'text'
  text: string
  fontFamily: string
  fontSize: number
  fontWeight: 'normal' | 'bold'
  fontStyle: 'normal' | 'italic'
  fill: string
  align: CanvasTextAlign
  textWidth: number
}

export interface ShapeNode {
  x: number
  y: number
  inX: number
  inY: number
  outX: number
  outY: number
}

export interface ShapeLayer extends LayerBase {
  kind: 'shape'
  shape: 'rect' | 'ellipse' | 'line' | 'path'
  width: number
  height: number
  fill: string
  stroke: string
  strokeWidth: number
  path?: ShapeNode[]
  closed?: boolean
}

export interface AdjustmentLayer extends LayerBase {
  kind: 'adjustment'
  adjustment: Adjustment
}

export interface GroupLayer extends LayerBase {
  kind: 'group'
  children: Layer[]
}

export type Layer = RasterLayer | TextLayer | ShapeLayer | AdjustmentLayer | GroupLayer

export interface Guide {
  id: string
  axis: 'h' | 'v'
  pos: number
}

export interface DocPath {
  id: string
  closed: boolean
  nodes: ShapeNode[]
}

export interface SelectionRect {
  x: number
  y: number
  w: number
  h: number
}

export interface Doc {
  name: string
  width: number
  height: number
  layers: Layer[]
  activeId: string | null
  selectedIds: string[]
  maskEditing: boolean
  selection: HTMLCanvasElement | null
  selectionKind: 'rect' | 'ellipse' | 'pixels'
  selectionRect: SelectionRect | null
  selectionCache: Uint8Array | null
  guides: Guide[]
  showRulers: boolean
  showGrid: boolean
  showGuides: boolean
  snap: boolean
  gridSize: number
  paths: DocPath[]
  activePathId: string | null
  version: number
  checker: boolean
}

export interface ToolOptions {
  marqueeMode: 'rect' | 'ellipse'
  lassoMode: 'free' | 'poly'
  wandMode: 'wand' | 'quick'
  cropMode: 'crop' | 'perspective' | 'straighten'
  tolerance: number
  contiguous: boolean
  feather: number
  size: number
  hardness: number
  opacity: number
  cloneAligned: boolean
  healMode: 'spot' | 'heal'
  dodgeMode: 'dodge' | 'burn' | 'sponge'
  dodgeRange: 'shadows' | 'midtones' | 'highlights'
  exposure: number
  blurMode: 'blur' | 'sharpen' | 'smudge'
  strength: number
  gradientMode: 'linear' | 'radial'
  fontFamily: string
  fontSize: number
  fontWeight: 'normal' | 'bold'
  fontStyle: 'normal' | 'italic'
  textAlign: CanvasTextAlign
  shapeKind: 'rect' | 'ellipse' | 'line'
  shapeStrokeWidth: number
  cropRatio: string
}

export const BLEND_MODES: { id: GlobalCompositeOperation; label: string }[] = [
  { id: 'source-over', label: 'Normal' },
  { id: 'darken', label: 'Obscurcir' },
  { id: 'multiply', label: 'Produit' },
  { id: 'color-burn', label: 'Densité couleur +' },
  { id: 'lighten', label: 'Éclaircir' },
  { id: 'screen', label: 'Superposition' },
  { id: 'color-dodge', label: 'Densité couleur −' },
  { id: 'overlay', label: 'Incrustation' },
  { id: 'soft-light', label: 'Lumière tamisée' },
  { id: 'hard-light', label: 'Lumière crue' },
  { id: 'difference', label: 'Différence' },
  { id: 'exclusion', label: 'Exclusion' },
  { id: 'hue', label: 'Teinte' },
  { id: 'saturation', label: 'Saturation' },
  { id: 'color', label: 'Couleur' },
  { id: 'luminosity', label: 'Luminosité' },
]

export function emptyStyles(): LayerStyles {
  return {}
}
