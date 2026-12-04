import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { Adjustment } from '../core/adjust'
import { canvasToPng, createCanvas, getCtx, pngToCanvas } from '../core/bitmap'
import type { Doc, Layer, ShapeLayer, TextLayer } from '../core/types'
import { emptyStyles } from '../core/types'

interface JsonLayer {
  id: string
  name: string
  kind: Layer['kind']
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
  styles: Layer['styles']
  mask?: string
  src?: string
  text?: string
  fontFamily?: string
  fontSize?: number
  fontWeight?: TextLayer['fontWeight']
  fontStyle?: TextLayer['fontStyle']
  fill?: string
  align?: CanvasTextAlign
  textWidth?: number
  shape?: ShapeLayer['shape']
  width?: number
  height?: number
  stroke?: string
  strokeWidth?: number
  path?: ShapeLayer['path']
  closed?: boolean
  adjustment?: Adjustment
  children?: JsonLayer[]
}

interface ProjectFile {
  version: 1
  name: string
  width: number
  height: number
  fg: string
  bg: string
  gridSize: number
  showRulers: boolean
  showGrid: boolean
  showGuides: boolean
  snap: boolean
  checker: boolean
  guides: Doc['guides']
  paths: Doc['paths']
  activeId: string | null
  layers: JsonLayer[]
  selection?: string
}

export interface ProjectBundle {
  doc: Doc
  fg: string
  bg: string
}

function layerToJson(layer: Layer, files: Record<string, Uint8Array>, pending: Promise<void>[]): JsonLayer {
  const json: JsonLayer = {
    id: layer.id,
    name: layer.name,
    kind: layer.kind,
    visible: layer.visible,
    locked: layer.locked,
    opacity: layer.opacity,
    blend: layer.blend,
    clipping: layer.clipping,
    x: layer.x,
    y: layer.y,
    rotation: layer.rotation,
    scaleX: layer.scaleX,
    scaleY: layer.scaleY,
    styles: layer.styles,
  }
  if (layer.mask) {
    const path = `masks/${layer.id}.png`
    json.mask = path
    pending.push(canvasToPng(layer.mask).then((bytes) => { files[path] = bytes }))
  }
  if (layer.kind === 'raster') {
    const path = `layers/${layer.id}.png`
    json.src = path
    pending.push(canvasToPng(layer.canvas).then((bytes) => { files[path] = bytes }))
  } else if (layer.kind === 'text') {
    Object.assign(json, {
      text: layer.text,
      fontFamily: layer.fontFamily,
      fontSize: layer.fontSize,
      fontWeight: layer.fontWeight,
      fontStyle: layer.fontStyle,
      fill: layer.fill,
      align: layer.align,
      textWidth: layer.textWidth,
    })
  } else if (layer.kind === 'shape') {
    Object.assign(json, {
      shape: layer.shape,
      width: layer.width,
      height: layer.height,
      fill: layer.fill,
      stroke: layer.stroke,
      strokeWidth: layer.strokeWidth,
      path: layer.path,
      closed: layer.closed,
    })
  } else if (layer.kind === 'adjustment') json.adjustment = layer.adjustment
  else json.children = layer.children.map((child) => layerToJson(child, files, pending))
  return json
}

export async function serializeProject(doc: Doc, fg: string, bg: string): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  const pending: Promise<void>[] = []
  const project: ProjectFile = {
    version: 1,
    name: doc.name,
    width: doc.width,
    height: doc.height,
    fg,
    bg,
    gridSize: doc.gridSize,
    showRulers: doc.showRulers,
    showGrid: doc.showGrid,
    showGuides: doc.showGuides,
    snap: doc.snap,
    checker: doc.checker,
    guides: doc.guides,
    paths: doc.paths,
    activeId: doc.activeId,
    layers: doc.layers.map((layer) => layerToJson(layer, files, pending)),
  }
  if (doc.selection) {
    project.selection = 'selection.png'
    pending.push(canvasToPng(doc.selection).then((bytes) => { files['selection.png'] = bytes }))
  }
  await Promise.all(pending)
  files['project.json'] = strToU8(JSON.stringify(project))
  return zipSync(files)
}

async function layerFromJson(json: JsonLayer, files: Record<string, Uint8Array>): Promise<Layer> {
  const mask = json.mask && files[json.mask] ? await pngToCanvas(files[json.mask]) : null
  const common = {
    id: json.id,
    name: json.name,
    visible: json.visible,
    locked: json.locked,
    opacity: json.opacity,
    blend: json.blend,
    clipping: json.clipping,
    x: json.x,
    y: json.y,
    rotation: json.rotation,
    scaleX: json.scaleX,
    scaleY: json.scaleY,
    styles: json.styles ?? emptyStyles(),
    mask,
    maskEnabled: true,
  }
  if (json.kind === 'raster') {
    const canvas = json.src && files[json.src] ? await pngToCanvas(files[json.src]) : createCanvas(1, 1)
    return { ...common, kind: 'raster', canvas }
  }
  if (json.kind === 'text') {
    return {
      ...common,
      kind: 'text',
      text: json.text ?? '',
      fontFamily: json.fontFamily ?? 'Source Sans 3',
      fontSize: json.fontSize ?? 48,
      fontWeight: json.fontWeight ?? 'normal',
      fontStyle: json.fontStyle ?? 'normal',
      fill: json.fill ?? '#000000',
      align: json.align ?? 'left',
      textWidth: json.textWidth ?? 0,
    }
  }
  if (json.kind === 'shape') {
    return {
      ...common,
      kind: 'shape',
      shape: json.shape ?? 'rect',
      width: json.width ?? 10,
      height: json.height ?? 10,
      fill: json.fill ?? '#000000',
      stroke: json.stroke ?? '#000000',
      strokeWidth: json.strokeWidth ?? 2,
      path: json.path,
      closed: json.closed,
    }
  }
  if (json.kind === 'adjustment' && json.adjustment) return { ...common, kind: 'adjustment', adjustment: json.adjustment }
  const children = json.children ? await Promise.all(json.children.map((child) => layerFromJson(child, files))) : []
  return { ...common, kind: 'group', children }
}

export async function deserializeProject(bytes: Uint8Array): Promise<ProjectBundle> {
  const files = unzipSync(bytes)
  const project = JSON.parse(strFromU8(files['project.json'])) as ProjectFile
  const layers = await Promise.all(project.layers.map((layer) => layerFromJson(layer, files)))
  const selection = project.selection && files[project.selection] ? await pngToCanvas(files[project.selection]) : null
  const doc: Doc = {
    name: project.name,
    width: project.width,
    height: project.height,
    layers,
    activeId: project.activeId,
    selectedIds: project.activeId ? [project.activeId] : [],
    maskEditing: false,
    selection,
    selectionKind: 'pixels',
    selectionRect: null,
    selectionCache: null,
    guides: project.guides ?? [],
    showRulers: project.showRulers,
    showGrid: project.showGrid,
    showGuides: project.showGuides,
    snap: project.snap,
    gridSize: project.gridSize,
    paths: project.paths ?? [],
    activePathId: null,
    version: 1,
    checker: project.checker,
  }
  return { doc, fg: project.fg, bg: project.bg }
}

export async function canvasFromImageData(data: Uint8ClampedArray, width: number, height: number): Promise<HTMLCanvasElement> {
  const canvas = createCanvas(width, height)
  const image = getCtx(canvas).createImageData(width, height)
  image.data.set(data)
  getCtx(canvas).putImageData(image, 0, 0)
  return canvas
}
