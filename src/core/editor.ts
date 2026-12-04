import { adjustmentLabel, applyAdjustment, type Adjustment } from './adjust'
import {
  canvasFromMask,
  capture,
  cloneCanvas,
  copyInto,
  createCanvas,
  docToLocal,
  fillCanvas,
  getCtx,
  isDocAligned,
  localToDoc,
  maskFromAlpha,
  placedOf,
  restoreSnap,
  type Snap,
} from './bitmap'
import { getComposite, invalidateComposite, renderDocument, renderLayerImage } from './composite'
import type { FilterName, LookName } from './filters'
import { rotatePoint } from './geom'
import { History } from './history'
import { processAdjust, processFilter, processInpaint, processLens, processLook } from './process'
import {
  combineMasks,
  contrastMask,
  featherMask,
  invertMask as invertMaskValues,
  rectMask,
  selectionModifier,
  shiftMask,
  type SelectMode,
} from './select'
import {
  BLEND_MODES,
  emptyStyles,
  type Doc,
  type GroupLayer,
  type Guide,
  type Layer,
  type RasterLayer,
  type ShapeLayer,
  type TextLayer,
  type ToolId,
  type ToolOptions,
} from './types'

export interface ActionStep {
  op: 'adjust' | 'filter' | 'look' | 'fill' | 'geometry' | 'brush'
  adjustment?: Adjustment
  destructive?: boolean
  name?: string
  params?: Record<string, number | boolean>
  color?: string
  kind?: string
  points?: { x: number; y: number; p: number }[]
  size?: number
  hardness?: number
  opacity?: number
  erase?: boolean
}

export interface StoredAction {
  name: string
  steps: ActionStep[]
}

export interface ClipboardImage {
  canvas: HTMLCanvasElement
  cx: number
  cy: number
}

interface Listener {
  (reason: string): void
}

const ACTIONS_KEY = 'studio-photo-actions'
const SWATCH_KEY = 'studio-photo-swatches'

function defaultOptions(): ToolOptions {
  return {
    marqueeMode: 'rect',
    lassoMode: 'free',
    wandMode: 'wand',
    cropMode: 'crop',
    tolerance: 32,
    contiguous: true,
    feather: 0,
    size: 28,
    hardness: 0.85,
    opacity: 1,
    cloneAligned: true,
    healMode: 'spot',
    dodgeMode: 'dodge',
    dodgeRange: 'midtones',
    exposure: 0.5,
    blurMode: 'blur',
    strength: 0.5,
    gradientMode: 'linear',
    fontFamily: 'Source Sans 3',
    fontSize: 64,
    fontWeight: 'normal',
    fontStyle: 'normal',
    textAlign: 'left',
    shapeKind: 'rect',
    shapeStrokeWidth: 4,
    cropRatio: 'libre',
  }
}

let serial = 1
function uid(prefix = 'c'): string {
  serial += 1
  return `${prefix}${serial.toString(36)}${Math.floor(Math.random() * 1e5).toString(36)}`
}

const history = new History()
const listeners = new Set<Listener>()
let notify: (message: string, kind?: 'info' | 'warn' | 'error') => void = () => undefined
let progress: (message: string | null) => void = () => undefined

const state = {
  doc: null as Doc | null,
  tool: 'move' as ToolId,
  options: defaultOptions(),
  fg: '#000000',
  bg: '#ffffff',
  dirty: false,
  suppress: false,
  painting: false,
  paintBase: null as HTMLCanvasElement | null,
  clipboard: null as ClipboardImage | null,
  cloneSource: null as { x: number; y: number } | null,
  recording: null as StoredAction | null,
  actions: loadActions(),
  swatches: loadSwatches(),
  cursor: null as { x: number; y: number } | null,
}

function loadActions(): StoredAction[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACTIONS_KEY) || '[]') as StoredAction[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function loadSwatches(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SWATCH_KEY) || 'null') as string[] | null
    if (Array.isArray(parsed) && parsed.length) return parsed
  } catch { /* valeur ignorée */ }
  return ['#000000', '#ffffff', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#5856d6', '#af52de', '#8e8e93', '#1c1c1e']
}

function emit(reason: string): void {
  listeners.forEach((listener) => listener(reason))
}

function changed(pixels = true): void {
  if (pixels && state.doc) state.doc.version += 1
  if (pixels) state.dirty = true
  invalidateComposite()
  emit(pixels ? 'change' : 'view')
}

function need(): Doc {
  if (!state.doc) throw new Error('Aucun document')
  return state.doc
}

function baseFields(name: string, x: number, y: number): Omit<RasterLayer, 'kind' | 'canvas'> {
  return {
    id: uid(),
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blend: 'source-over',
    clipping: false,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    styles: emptyStyles(),
    mask: null,
    maskEnabled: true,
  }
}

function walk(layers: Layer[], visit: (layer: Layer, parent: Layer[], index: number) => boolean | void): boolean {
  for (let index = 0; index < layers.length; index++) {
    const layer = layers[index]
    if (visit(layer, layers, index)) return true
    if (layer.kind === 'group' && walk(layer.children, visit)) return true
  }
  return false
}

export function findLayer(id: string): { layer: Layer; parent: Layer[]; index: number } | null {
  if (!state.doc) return null
  let found: { layer: Layer; parent: Layer[]; index: number } | null = null
  walk(state.doc.layers, (layer, parent, index) => {
    if (layer.id === id) {
      found = { layer, parent, index }
      return true
    }
  })
  return found
}

function cloneTree(layers: Layer[]): Layer[] {
  return layers.map((layer) => {
    if (layer.kind === 'group') return { ...layer, styles: structuredClone(layer.styles), children: cloneTree(layer.children) }
    if (layer.kind === 'adjustment') return { ...layer, styles: structuredClone(layer.styles), adjustment: structuredClone(layer.adjustment) }
    if (layer.kind === 'shape') return { ...layer, styles: structuredClone(layer.styles), path: structuredClone(layer.path) }
    return { ...layer, styles: structuredClone(layer.styles) }
  })
}

interface DocSnap {
  width: number
  height: number
  layers: Layer[]
  activeId: string | null
  selectedIds: string[]
  maskEditing: boolean
  selection: HTMLCanvasElement | null
  selectionKind: Doc['selectionKind']
  selectionRect: Doc['selectionRect']
  guides: Guide[]
}

function snapDoc(doc: Doc): DocSnap {
  return {
    width: doc.width,
    height: doc.height,
    layers: cloneTree(doc.layers),
    activeId: doc.activeId,
    selectedIds: doc.selectedIds.slice(),
    maskEditing: doc.maskEditing,
    selection: doc.selection ? cloneCanvas(doc.selection) : null,
    selectionKind: doc.selectionKind,
    selectionRect: doc.selectionRect ? { ...doc.selectionRect } : null,
    guides: doc.guides.map((guide) => ({ ...guide })),
  }
}

function restoreDoc(doc: Doc, snap: DocSnap): void {
  doc.width = snap.width
  doc.height = snap.height
  doc.layers = cloneTree(snap.layers)
  doc.activeId = snap.activeId
  doc.selectedIds = snap.selectedIds.slice()
  doc.maskEditing = snap.maskEditing
  doc.selection = snap.selection ? cloneCanvas(snap.selection) : null
  doc.selectionKind = snap.selectionKind
  doc.selectionRect = snap.selectionRect ? { ...snap.selectionRect } : null
  doc.selectionCache = null
  doc.guides = snap.guides.map((guide) => ({ ...guide }))
}

function note(step?: ActionStep): void {
  if (state.suppress || !step || !state.recording) return
  state.recording.steps.push(structuredClone(step))
}

function commitDoc(name: string, mutate: () => void, step?: ActionStep): void {
  const doc = need()
  const before = snapDoc(doc)
  mutate()
  const after = snapDoc(doc)
  history.push({
    name,
    undo: () => { restoreDoc(doc, before); changed() },
    redo: () => { restoreDoc(doc, after); changed() },
  })
  note(step)
  changed()
}

function selectionCache(doc: Doc): Uint8Array | null {
  if (!doc.selection) return null
  if (doc.selectionCache && doc.selectionCache.length === doc.width * doc.height) return doc.selectionCache
  doc.selectionCache = maskFromAlpha(doc.selection)
  return doc.selectionCache
}

function applySelectionPixels(layer: RasterLayer, before: Snap): void {
  const doc = state.doc
  const sel = doc ? selectionCache(doc) : null
  if (!doc || !sel) return
  const context = getCtx(layer.canvas)
  const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
  const oldContext = getCtx(before.canvas)
  const old = oldContext.getImageData(0, 0, before.canvas.width, before.canvas.height)
  const placed = placedOf(layer, layer.canvas.width, layer.canvas.height)
  const oldPlaced = {
    x: before.x, y: before.y, rotation: before.rotation, scaleX: before.scaleX, scaleY: before.scaleY,
    width: before.canvas.width, height: before.canvas.height,
  }
  if (isDocAligned(placed, doc.width, doc.height) && isDocAligned(oldPlaced, doc.width, doc.height)) {
    for (let p = 0, i = 0; p < sel.length; p++, i += 4) {
      const t = sel[p] / 255
      if (t >= 0.999) continue
      for (let c = 0; c < 4; c++) image.data[i + c] = old.data[i + c] * (1 - t) + image.data[i + c] * t
    }
  } else {
    for (let y = 0; y < layer.canvas.height; y++) {
      for (let x = 0; x < layer.canvas.width; x++) {
        const point = localToDoc(placed, x + 0.5, y + 0.5)
        const sx = Math.floor(point.x)
        const sy = Math.floor(point.y)
        const t = sx >= 0 && sy >= 0 && sx < doc.width && sy < doc.height ? sel[sy * doc.width + sx] / 255 : 0
        if (t >= 0.999) continue
        const back = docToLocal(oldPlaced, point.x, point.y)
        const bx = Math.floor(back.x)
        const by = Math.floor(back.y)
        const i = (y * layer.canvas.width + x) * 4
        const has = bx >= 0 && by >= 0 && bx < old.width && by < old.height
        const j = has ? (by * old.width + bx) * 4 : -1
        for (let c = 0; c < 4; c++) {
          const prev = j >= 0 ? old.data[j + c] : 0
          image.data[i + c] = prev * (1 - t) + image.data[i + c] * t
        }
      }
    }
  }
  context.putImageData(image, 0, 0)
}

function commitPixels(name: string, layer: RasterLayer, before: Snap, step?: ActionStep): void {
  applySelectionPixels(layer, before)
  const after = capture(layer)
  const id = layer.id
  history.push({
    name,
    undo: () => {
      const found = findLayer(id)
      if (!found || found.layer.kind !== 'raster') return
      restoreSnap(found.layer, before)
      changed()
    },
    redo: () => {
      const found = findLayer(id)
      if (!found || found.layer.kind !== 'raster') return
      restoreSnap(found.layer, after)
      changed()
    },
  })
  note(step)
  changed()
}

function commitMask(name: string, layer: Layer, before: HTMLCanvasElement): void {
  if (!layer.mask) return
  const doc = state.doc
  const sel = doc ? selectionCache(doc) : null
  if (sel && doc && layer.mask.width === doc.width && layer.mask.height === doc.height) {
    const context = getCtx(layer.mask)
    const image = context.getImageData(0, 0, doc.width, doc.height)
    const old = getCtx(before).getImageData(0, 0, before.width, before.height)
    for (let p = 0, i = 0; p < sel.length && i < image.data.length && i < old.data.length; p++, i += 4) {
      const t = sel[p] / 255
      if (t >= 0.999) continue
      for (let c = 0; c < 4; c++) image.data[i + c] = old.data[i + c] * (1 - t) + image.data[i + c] * t
    }
    context.putImageData(image, 0, 0)
  }
  const after = cloneCanvas(layer.mask)
  const id = layer.id
  history.push({
    name,
    undo: () => {
      const found = findLayer(id)
      if (!found?.layer.mask) return
      copyInto(found.layer.mask, before)
      changed()
    },
    redo: () => {
      const found = findLayer(id)
      if (!found?.layer.mask) return
      copyInto(found.layer.mask, after)
      changed()
    },
  })
  changed()
}

function editableRaster(): RasterLayer | null {
  const layer = activeLayer()
  if (!layer || layer.kind !== 'raster') {
    notify('Choisissez un calque de pixels.', 'warn')
    return null
  }
  if (layer.locked || !layer.visible) {
    notify(layer.locked ? 'Le calque est verrouillé.' : 'Le calque est masqué.', 'warn')
    return null
  }
  return layer
}

function insertAbove(layer: Layer): void {
  const doc = need()
  const current = doc.activeId ? findLayer(doc.activeId) : null
  if (!current) doc.layers.push(layer)
  else current.parent.splice(current.index + 1, 0, layer)
  doc.activeId = layer.id
  doc.selectedIds = [layer.id]
  doc.maskEditing = false
}

function makeRaster(canvas: HTMLCanvasElement, name: string, x: number, y: number): RasterLayer {
  return { ...baseFields(name, x, y), kind: 'raster', canvas }
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setNotifier(fn: typeof notify): void {
  notify = fn
}

export function setProgress(fn: typeof progress): void {
  progress = fn
}

export function getDoc(): Doc | null {
  return state.doc
}

export function isDirty(): boolean {
  return state.dirty
}

export function markClean(): void {
  state.dirty = false
}

export function tool(): ToolId {
  return state.tool
}

export function setTool(id: ToolId): void {
  state.tool = id
  emit('view')
}

export function options(): ToolOptions {
  return state.options
}

export function patchOptions(partial: Partial<ToolOptions>): void {
  Object.assign(state.options, partial)
  emit('view')
}

export function foreground(): string {
  return state.fg
}

export function background(): string {
  return state.bg
}

export function setForeground(color: string): void {
  state.fg = color
  emit('view')
}

export function setBackground(color: string): void {
  state.bg = color
  emit('view')
}

export function swapColors(): void {
  const next = state.fg
  state.fg = state.bg
  state.bg = next
  emit('view')
}

export function resetColors(): void {
  state.fg = '#000000'
  state.bg = '#ffffff'
  emit('view')
}

export function swatches(): string[] {
  return state.swatches
}

export function addSwatch(color: string): void {
  state.swatches = [color, ...state.swatches.filter((item) => item !== color)].slice(0, 24)
  localStorage.setItem(SWATCH_KEY, JSON.stringify(state.swatches))
  emit('view')
}

export function setCursor(point: { x: number; y: number } | null): void {
  state.cursor = point
}

export function cursor(): { x: number; y: number } | null {
  return state.cursor
}

export function setPainting(value: boolean): void {
  state.painting = value
  if (!value) state.paintBase = null
}

export function isPainting(): boolean {
  return state.painting
}

export function paintBase(): HTMLCanvasElement | null {
  return state.paintBase
}

export function beginLivePaint(): void {
  const doc = state.doc
  const layer = activeLayer()
  if (!doc || !layer || layer.kind !== 'raster' || layer.clipping) return
  if (doc.layers[doc.layers.length - 1]?.id !== layer.id) return
  const visible = layer.visible
  layer.visible = false
  state.paintBase = renderDocument(doc)
  layer.visible = visible
  state.painting = true
}

export function activeLayer(): Layer | null {
  if (!state.doc?.activeId) return null
  return findLayer(state.doc.activeId)?.layer ?? null
}

export function setActive(id: string, additive = false): void {
  const doc = state.doc
  if (!doc || !findLayer(id)) return
  doc.activeId = id
  if (additive) {
    const set = new Set(doc.selectedIds)
    if (set.has(id)) set.delete(id)
    else set.add(id)
    if (!set.size) set.add(id)
    doc.selectedIds = [...set]
  } else doc.selectedIds = [id]
  doc.maskEditing = false
  emit('view')
}

export function setMaskEditing(value: boolean): void {
  const layer = activeLayer()
  if (!layer?.mask) {
    notify('Ce calque n’a pas de masque.', 'warn')
    return
  }
  state.doc && (state.doc.maskEditing = value)
  emit('view')
}

export function newDocument(width: number, height: number, fill: string, name = 'Sans titre'): void {
  const canvas = createCanvas(width, height)
  fillCanvas(canvas, fill === 'transparent' ? 'transparent' : fill)
  const layer = makeRaster(canvas, fill === 'transparent' ? 'Calque 1' : 'Arrière-plan', width / 2, height / 2)
  if (fill !== 'transparent') layer.locked = false
  state.doc = {
    name,
    width,
    height,
    layers: [layer],
    activeId: layer.id,
    selectedIds: [layer.id],
    maskEditing: false,
    selection: null,
    selectionKind: 'pixels',
    selectionRect: null,
    selectionCache: null,
    guides: [],
    showRulers: true,
    showGrid: false,
    showGuides: true,
    snap: true,
    gridSize: 50,
    paths: [],
    activePathId: null,
    version: 1,
    checker: fill === 'transparent',
  }
  history.clear()
  state.dirty = false
  emit('change')
}

export function closeDocument(): void {
  state.doc = null
  history.clear()
  state.dirty = false
  emit('change')
}

export function adopt(doc: Doc, fg = state.fg, bg = state.bg): void {
  doc.selectionCache = null
  state.doc = doc
  state.fg = fg
  state.bg = bg
  history.clear()
  state.dirty = false
  emit('change')
}

export function placeImage(canvas: HTMLCanvasElement, name: string, asNew: boolean): void {
  if (asNew || !state.doc) {
    const layer = makeRaster(cloneCanvas(canvas), name, canvas.width / 2, canvas.height / 2)
    state.doc = {
      name,
      width: canvas.width,
      height: canvas.height,
      layers: [layer],
      activeId: layer.id,
      selectedIds: [layer.id],
      maskEditing: false,
      selection: null,
      selectionKind: 'pixels',
      selectionRect: null,
      selectionCache: null,
      guides: [],
      showRulers: true,
      showGrid: false,
      showGuides: true,
      snap: true,
      gridSize: Math.max(20, Math.round(Math.min(canvas.width, canvas.height) / 20)),
      paths: [],
      activePathId: null,
      version: 1,
      checker: true,
    }
    history.clear()
    state.dirty = true
    emit('change')
    return
  }
  commitDoc('Importer une image', () => {
    const doc = need()
    const layer = makeRaster(cloneCanvas(canvas), name, doc.width / 2, doc.height / 2)
    insertAbove(layer)
  })
}

export function addEmptyLayer(): void {
  commitDoc('Nouveau calque', () => {
    const doc = need()
    const canvas = createCanvas(doc.width, doc.height)
    insertAbove(makeRaster(canvas, `Calque ${doc.layers.length + 1}`, doc.width / 2, doc.height / 2))
  })
}

export function addTextLayer(x: number, y: number): TextLayer | null {
  const doc = state.doc
  if (!doc) return null
  const opts = state.options
  let created: TextLayer | null = null
  commitDoc('Texte', () => {
    const layer: TextLayer = {
      ...baseFields('Texte', x, y),
      kind: 'text',
      text: 'Texte',
      fontFamily: opts.fontFamily,
      fontSize: opts.fontSize,
      fontWeight: opts.fontWeight,
      fontStyle: opts.fontStyle,
      fill: state.fg,
      align: opts.textAlign,
      textWidth: 0,
    }
    insertAbove(layer)
    created = layer
  })
  return created
}

export function updateText(id: string, patch: Partial<Pick<TextLayer, 'text' | 'fontFamily' | 'fontSize' | 'fontWeight' | 'fontStyle' | 'fill' | 'align' | 'textWidth'>>): void {
  const found = findLayer(id)
  if (!found || found.layer.kind !== 'text') return
  const before = { ...found.layer }
  Object.assign(found.layer, patch)
  const after = { ...found.layer }
  const layerId = id
  history.push({
    name: 'Texte',
    undo: () => {
      const live = findLayer(layerId)
      if (live?.layer.kind === 'text') Object.assign(live.layer, before)
      changed()
    },
    redo: () => {
      const live = findLayer(layerId)
      if (live?.layer.kind === 'text') Object.assign(live.layer, after)
      changed()
    },
  })
  changed()
}

export function addShape(x: number, y: number, width: number, height: number, rotation = 0): void {
  const opts = state.options
  commitDoc('Forme', () => {
    const layer: ShapeLayer = {
      ...baseFields('Forme', x, y),
      kind: 'shape',
      shape: opts.shapeKind,
      width: Math.max(1, width),
      height: Math.max(1, height),
      fill: opts.shapeKind === 'line' ? 'transparent' : state.fg,
      stroke: opts.shapeKind === 'line' ? state.fg : state.bg,
      strokeWidth: opts.shapeStrokeWidth,
      rotation,
    }
    insertAbove(layer)
  })
}

export function addPathShape(nodes: ShapeLayer['path'], closed: boolean): void {
  if (!nodes?.length || !state.doc) return
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    minX = Math.min(minX, node.x, node.inX, node.outX)
    minY = Math.min(minY, node.y, node.inY, node.outY)
    maxX = Math.max(maxX, node.x, node.inX, node.outX)
    maxY = Math.max(maxY, node.y, node.inY, node.outY)
  }
  const path = nodes.map((node) => ({
    ...node,
    x: node.x - minX,
    y: node.y - minY,
    inX: node.inX - minX,
    inY: node.inY - minY,
    outX: node.outX - minX,
    outY: node.outY - minY,
  }))
  commitDoc('Forme du tracé', () => {
    const layer: ShapeLayer = {
      ...baseFields('Tracé', (minX + maxX) / 2, (minY + maxY) / 2),
      kind: 'shape',
      shape: 'path',
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      fill: closed ? state.fg : 'transparent',
      stroke: state.fg,
      strokeWidth: state.options.shapeStrokeWidth,
      path,
      closed,
    }
    insertAbove(layer)
  })
}

export function addAdjustment(adjustment: Adjustment, useSelection = true): void {
  commitDoc(adjustmentLabel(adjustment), () => {
    const doc = need()
    const layer: Layer = {
      ...baseFields(adjustmentLabel(adjustment), doc.width / 2, doc.height / 2),
      kind: 'adjustment',
      adjustment: structuredClone(adjustment),
    }
    if (useSelection && doc.selection) {
      layer.mask = cloneCanvas(doc.selection)
      layer.maskEnabled = true
    }
    insertAbove(layer)
  }, { op: 'adjust', adjustment: structuredClone(adjustment), destructive: false })
}

export function previewAdjustment(id: string, adjustment: Adjustment): void {
  const found = findLayer(id)
  if (!found || found.layer.kind !== 'adjustment') return
  found.layer.adjustment = adjustment
  changed()
}

export function commitAdjustmentEdit(id: string, before: Adjustment): void {
  const found = findLayer(id)
  if (!found || found.layer.kind !== 'adjustment') return
  const after = structuredClone(found.layer.adjustment)
  const previous = structuredClone(before)
  history.push({
    name: adjustmentLabel(after),
    undo: () => {
      const live = findLayer(id)
      if (live?.layer.kind === 'adjustment') live.layer.adjustment = structuredClone(previous)
      changed()
    },
    redo: () => {
      const live = findLayer(id)
      if (live?.layer.kind === 'adjustment') live.layer.adjustment = structuredClone(after)
      changed()
    },
  })
  note({ op: 'adjust', adjustment: after, destructive: false })
  changed()
}

export function duplicateActive(): void {
  const doc = state.doc
  const layer = activeLayer()
  if (!doc || !layer) return
  commitDoc('Dupliquer le calque', () => {
    const copy = cloneTree([layer])[0]
    copy.id = uid()
    copy.name = `${layer.name} copie`
    copy.x += 16
    copy.y += 16
    if (copy.kind === 'raster') copy.canvas = cloneCanvas(layer.kind === 'raster' ? layer.canvas : copy.canvas)
    if (copy.mask && layer.mask) copy.mask = cloneCanvas(layer.mask)
    insertAbove(copy)
  })
}

export function deleteActive(): void {
  const doc = state.doc
  if (!doc || !doc.selectedIds.length) return
  commitDoc('Supprimer le calque', () => {
    const ids = new Set(doc.selectedIds)
    const removeFrom = (layers: Layer[]): Layer[] => layers.filter((layer) => {
      if (layer.kind === 'group') layer.children = removeFrom(layer.children)
      return !ids.has(layer.id)
    })
    doc.layers = removeFrom(doc.layers)
    const last = doc.layers[doc.layers.length - 1]
    doc.activeId = last?.id ?? null
    doc.selectedIds = last ? [last.id] : []
  })
}

export function renameLayer(id: string, name: string): void {
  const found = findLayer(id)
  if (!found) return
  const previous = found.layer.name
  commitDoc('Renommer', () => {
    const live = findLayer(id)
    if (live) live.layer.name = name || previous
  })
  void previous
}

export function setVisible(id: string, visible: boolean): void {
  const found = findLayer(id)
  if (!found) return
  found.layer.visible = visible
  changed()
}

export function setLocked(id: string, locked: boolean): void {
  const found = findLayer(id)
  if (!found) return
  found.layer.locked = locked
  emit('view')
}

export function setOpacity(id: string, opacity: number): void {
  const found = findLayer(id)
  if (!found) return
  found.layer.opacity = Math.max(0, Math.min(1, opacity))
  changed()
}

export function setBlend(id: string, blend: GlobalCompositeOperation): void {
  const found = findLayer(id)
  if (!found) return
  found.layer.blend = blend
  changed()
}

export function toggleClipping(): void {
  const layer = activeLayer()
  if (!layer) return
  commitDoc('Masque d’écrêtage', () => {
    const live = findLayer(layer.id)
    if (live) live.layer.clipping = !live.layer.clipping
  })
}

export function nudgeLayerOrder(id: string, direction: -1 | 1): void {
  commitDoc(direction < 0 ? 'Reculer le calque' : 'Avancer le calque', () => {
    const found = findLayer(id)
    if (!found) return
    const next = found.index + direction
    if (next < 0 || next >= found.parent.length) return
    const [item] = found.parent.splice(found.index, 1)
    found.parent.splice(next, 0, item)
  })
}

export function moveLayer(id: string, parentId: string | null, index: number): void {
  commitDoc('Réordonner', () => {
    const doc = need()
    const found = findLayer(id)
    if (!found) return
    if (parentId && isDescendant(id, parentId)) return
    const [item] = found.parent.splice(found.index, 1)
    const parent = parentId ? findLayer(parentId) : null
    const list = parent && parent.layer.kind === 'group' ? parent.layer.children : doc.layers
    const at = Math.max(0, Math.min(index, list.length))
    list.splice(at, 0, item)
  })
}

function isDescendant(id: string, parentId: string): boolean {
  const parent = findLayer(parentId)
  if (!parent || parent.layer.kind !== 'group') return false
  let inside = false
  walk(parent.layer.children, (layer) => {
    if (layer.id === id) {
      inside = true
      return true
    }
  })
  return inside
}

export function groupSelected(): void {
  const doc = state.doc
  if (!doc) return
  const ids = doc.selectedIds.length ? doc.selectedIds : doc.activeId ? [doc.activeId] : []
  const found = ids.map((id) => findLayer(id)).filter((item): item is NonNullable<typeof item> => !!item)
  if (!found.length) return
  const parent = found[0].parent
  if (found.some((item) => item.parent !== parent)) {
    notify('Les calques doivent être dans le même groupe.', 'warn')
    return
  }
  commitDoc('Groupe', () => {
    const indexes = found.map((item) => item.index).sort((a, b) => a - b)
    const items: Layer[] = []
    for (const index of [...indexes].reverse()) items.unshift(parent.splice(index, 1)[0])
    const group: GroupLayer = { ...baseFields('Groupe', doc.width / 2, doc.height / 2), kind: 'group', children: items }
    parent.splice(indexes[0], 0, group)
    doc.activeId = group.id
    doc.selectedIds = [group.id]
  })
}

export function ungroup(): void {
  const layer = activeLayer()
  if (!layer || layer.kind !== 'group') {
    notify('Sélectionnez un groupe.', 'warn')
    return
  }
  commitDoc('Dissocier', () => {
    const found = findLayer(layer.id)
    if (!found || found.layer.kind !== 'group') return
    found.parent.splice(found.index, 1, ...found.layer.children)
  })
}

export function addMask(fromSelection = true): void {
  const doc = state.doc
  const layer = activeLayer()
  if (!doc || !layer || layer.kind === 'adjustment') return
  commitDoc('Masque de calque', () => {
    const live = findLayer(layer.id)
    if (!live) return
    if (fromSelection && doc.selection) live.layer.mask = cloneCanvas(doc.selection)
    else {
      const mask = createCanvas(doc.width, doc.height)
      fillCanvas(mask, '#ffffff')
      live.layer.mask = mask
    }
    live.layer.maskEnabled = true
    doc.maskEditing = true
  })
}

export function deleteMask(): void {
  const layer = activeLayer()
  if (!layer?.mask) return
  commitDoc('Supprimer le masque', () => {
    const live = findLayer(layer.id)
    if (!live) return
    live.layer.mask = null
    if (state.doc) state.doc.maskEditing = false
  })
}

export function invertMask(): void {
  const layer = activeLayer()
  if (!layer?.mask) return
  commitDoc('Inverser le masque', () => {
    const live = findLayer(layer.id)
    if (!live?.layer.mask) return
    const mask = maskFromAlpha(live.layer.mask)
    for (let i = 0; i < mask.length; i++) mask[i] = 255 - mask[i]
    live.layer.mask = canvasFromMask(mask, live.layer.mask.width, live.layer.mask.height)
  })
}

export function rasterize(): void {
  const doc = state.doc
  const layer = activeLayer()
  if (!doc || !layer || layer.kind === 'raster') return
  commitDoc('Pixelliser', () => {
    const image = renderLayerImage(layer, doc)
    if (!image) return
    const found = findLayer(layer.id)
    if (!found) return
    const raster = makeRaster(image, layer.name, doc.width / 2, doc.height / 2)
    raster.opacity = 1
    raster.blend = layer.blend
    raster.id = layer.id
    found.parent.splice(found.index, 1, raster)
  })
}

export function mergeDown(): void {
  const doc = state.doc
  const layer = activeLayer()
  if (!doc || !layer) return
  const found = findLayer(layer.id)
  if (!found || found.index === 0) {
    notify('Aucun calque en dessous.', 'warn')
    return
  }
  const below = found.parent[found.index - 1]
  if (below.kind === 'group' || layer.kind === 'group') {
    notify('Dissociez le groupe avant de fusionner.', 'warn')
    return
  }
  commitDoc('Fusionner avec le calque inférieur', () => {
    const canvas = createCanvas(doc.width, doc.height)
    const context = getCtx(canvas)
    const lower = renderLayerImage(below, doc)
    const upper = renderLayerImage(layer, doc)
    if (lower) context.drawImage(lower, 0, 0)
    if (layer.kind === 'adjustment') {
      const image = context.getImageData(0, 0, doc.width, doc.height)
      applyAdjustment(image.data, doc.width, doc.height, layer.adjustment)
      context.putImageData(image, 0, 0)
    } else if (upper) {
      context.save()
      context.globalCompositeOperation = layer.blend
      context.drawImage(upper, 0, 0)
      context.restore()
    }
    const merged = makeRaster(canvas, below.name, doc.width / 2, doc.height / 2)
    merged.blend = below.blend
    const live = findLayer(layer.id)
    if (!live) return
    live.parent.splice(live.index - 1, 2, merged)
    doc.activeId = merged.id
    doc.selectedIds = [merged.id]
  })
}

export function flatten(): void {
  const doc = state.doc
  if (!doc) return
  commitDoc('Aplatir l’image', () => {
    const canvas = renderDocument(doc)
    const layer = makeRaster(canvas, 'Arrière-plan', doc.width / 2, doc.height / 2)
    doc.layers = [layer]
    doc.activeId = layer.id
    doc.selectedIds = [layer.id]
    doc.selection = null
    doc.selectionCache = null
    doc.maskEditing = false
  })
}

export function translateLayer(id: string, x: number, y: number, before?: { x: number; y: number }): void {
  const found = findLayer(id)
  if (!found || found.layer.locked) return
  found.layer.x = x
  found.layer.y = y
  if (!before) {
    emit('paint')
    return
  }
  const after = { x, y }
  history.push({
    name: 'Déplacer',
    undo: () => {
      const live = findLayer(id)
      if (live) { live.layer.x = before.x; live.layer.y = before.y }
      changed()
    },
    redo: () => {
      const live = findLayer(id)
      if (live) { live.layer.x = after.x; live.layer.y = after.y }
      changed()
    },
  })
  changed()
}

export function commitTransform(id: string, before: { x: number; y: number; scaleX: number; scaleY: number; rotation: number }): void {
  const found = findLayer(id)
  if (!found) return
  const after = {
    x: found.layer.x, y: found.layer.y, scaleX: found.layer.scaleX, scaleY: found.layer.scaleY, rotation: found.layer.rotation,
  }
  history.push({
    name: 'Transformation',
    undo: () => {
      const live = findLayer(id)
      if (live) Object.assign(live.layer, before)
      changed()
    },
    redo: () => {
      const live = findLayer(id)
      if (live) Object.assign(live.layer, after)
      changed()
    },
  })
  changed()
}

export function commitStyles(id: string, before: Layer['styles']): void {
  const found = findLayer(id)
  if (!found) return
  const after = structuredClone(found.layer.styles)
  const previous = structuredClone(before)
  history.push({
    name: 'Style de calque',
    undo: () => {
      const live = findLayer(id)
      if (live) live.layer.styles = structuredClone(previous)
      changed()
    },
    redo: () => {
      const live = findLayer(id)
      if (live) live.layer.styles = structuredClone(after)
      changed()
    },
  })
  changed()
}

export function touchPaint(): void {
  if (state.doc) state.doc.version += 1
  invalidateComposite()
  emit('paint')
}

export function setLayerTransform(id: string, patch: Partial<{ x: number; y: number; scaleX: number; scaleY: number; rotation: number }>): void {
  const found = findLayer(id)
  if (!found) return
  Object.assign(found.layer, patch)
  touchPaint()
}

export function captureActive(): { layer: RasterLayer; snap: Snap } | null {
  const layer = editableRaster()
  if (!layer) return null
  return { layer, snap: capture(layer) }
}

export function captureMask(): { layer: Layer; canvas: HTMLCanvasElement } | null {
  const layer = activeLayer()
  if (!layer?.mask || layer.locked) return null
  return { layer, canvas: cloneCanvas(layer.mask) }
}

export function replaceActiveRaster(canvas: HTMLCanvasElement, x: number, y: number, name: string): void {
  const layer = editableRaster()
  if (!layer) return
  const before = capture(layer)
  copyInto(layer.canvas, canvas)
  layer.x = x
  layer.y = y
  layer.scaleX = 1
  layer.scaleY = 1
  layer.rotation = 0
  commitPixels(name, layer, before)
}

export function finishRaster(name: string, layer: RasterLayer, before: Snap, step?: ActionStep): void {
  commitPixels(name, layer, before, step)
  state.painting = false
  state.paintBase = null
}

export function finishMask(name: string, layer: Layer, before: HTMLCanvasElement): void {
  commitMask(name, layer, before)
  state.painting = false
  state.paintBase = null
}

export async function applyFilter(name: FilterName, params: Record<string, number | boolean>, label: string): Promise<void> {
  const layer = editableRaster()
  if (!layer) return
  const before = capture(layer)
  progress(`${label}…`)
  try {
    const context = getCtx(layer.canvas)
    const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
    const processed = await processFilter(image.data, image.width, image.height, name, params)
    image.data.set(processed)
    context.putImageData(image, 0, 0)
    commitPixels(label, layer, before, { op: 'filter', name, params })
  } catch (error) {
    notify(error instanceof Error ? error.message : 'Filtre impossible', 'error')
  } finally {
    progress(null)
  }
}

export async function applyLook(name: LookName, label: string): Promise<void> {
  const layer = editableRaster()
  if (!layer) return
  const before = capture(layer)
  progress(label)
  try {
    const context = getCtx(layer.canvas)
    const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
    const processed = await processLook(image.data, image.width, image.height, name)
    image.data.set(processed)
    context.putImageData(image, 0, 0)
    commitPixels(label, layer, before, { op: 'look', name })
  } finally {
    progress(null)
  }
}

export async function applyDestructiveAdjustment(adjustment: Adjustment): Promise<void> {
  const layer = editableRaster()
  if (!layer) return
  const before = capture(layer)
  progress(adjustmentLabel(adjustment))
  try {
    const context = getCtx(layer.canvas)
    const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
    const processed = await processAdjust(image.data, image.width, image.height, adjustment)
    image.data.set(processed)
    context.putImageData(image, 0, 0)
    commitPixels(adjustmentLabel(adjustment), layer, before, { op: 'adjust', adjustment, destructive: true })
  } finally {
    progress(null)
  }
}

export async function inpaintSelection(radius = 5): Promise<void> {
  const doc = state.doc
  const layer = editableRaster()
  const sel = doc ? selectionCache(doc) : null
  if (!doc || !layer || !sel) {
    notify('Tracez d’abord une sélection.', 'warn')
    return
  }
  const before = capture(layer)
  progress('Remplissage d’après le contenu…')
  try {
    const placed = placedOf(layer, layer.canvas.width, layer.canvas.height)
    const hole = new Uint8Array(layer.canvas.width * layer.canvas.height)
    if (isDocAligned(placed, doc.width, doc.height)) {
      hole.set(sel.map((value) => (value > 16 ? 1 : 0)))
    } else {
      for (let y = 0; y < layer.canvas.height; y++) {
        for (let x = 0; x < layer.canvas.width; x++) {
          const point = localToDoc(placed, x + 0.5, y + 0.5)
          const sx = Math.floor(point.x)
          const sy = Math.floor(point.y)
          if (sx >= 0 && sy >= 0 && sx < doc.width && sy < doc.height && sel[sy * doc.width + sx] > 16) hole[y * layer.canvas.width + x] = 1
        }
      }
    }
    const context = getCtx(layer.canvas)
    const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
    const processed = await processInpaint(image.data, image.width, image.height, hole, radius)
    image.data.set(processed)
    context.putImageData(image, 0, 0)
    commitPixels('Remplissage d’après le contenu', layer, before)
    doc.selection = null
    doc.selectionCache = null
    emit('view')
  } catch (error) {
    notify(error instanceof Error ? error.message : 'Remplissage impossible', 'error')
  } finally {
    progress(null)
  }
}

export function fill(color: string): void {
  const doc = state.doc
  const layer = editableRaster()
  if (!doc || !layer) return
  const before = capture(layer)
  const context = getCtx(layer.canvas)
  const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
  const [r, g, b] = hex(color)
  const sel = selectionCache(doc)
  const placed = placedOf(layer, layer.canvas.width, layer.canvas.height)
  for (let y = 0; y < layer.canvas.height; y++) {
    for (let x = 0; x < layer.canvas.width; x++) {
      let t = 1
      if (sel) {
        const point = isDocAligned(placed, doc.width, doc.height) ? { x, y } : localToDoc(placed, x + 0.5, y + 0.5)
        const sx = Math.floor(point.x)
        const sy = Math.floor(point.y)
        t = sx >= 0 && sy >= 0 && sx < doc.width && sy < doc.height ? sel[sy * doc.width + sx] / 255 : 0
      }
      if (t <= 0) continue
      const i = (y * layer.canvas.width + x) * 4
      image.data[i] = image.data[i] * (1 - t) + r * t
      image.data[i + 1] = image.data[i + 1] * (1 - t) + g * t
      image.data[i + 2] = image.data[i + 2] * (1 - t) + b * t
      image.data[i + 3] = image.data[i + 3] * (1 - t) + 255 * t
    }
  }
  context.putImageData(image, 0, 0)
  commitPixels('Remplir', layer, before, { op: 'fill', color })
}

function hex(color: string): [number, number, number] {
  const h = color.replace('#', '')
  const n = Number.parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function copySelection(): boolean {
  const doc = state.doc
  const layer = activeLayer()
  if (!doc || !layer) return false
  const image = layer.kind === 'raster' ? layer.canvas : renderLayerImage(layer, doc)
  if (!image) return false
  const sel = selectionCache(doc)
  if (!sel) {
    state.clipboard = { canvas: cloneCanvas(image), cx: layer.x, cy: layer.y }
    notify('Calque copié.')
    return true
  }
  let minX = doc.width
  let minY = doc.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < doc.height; y++) {
    for (let x = 0; x < doc.width; x++) {
      if (sel[y * doc.width + x] > 8) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return false
  const width = maxX - minX + 1
  const height = maxY - minY + 1
  const canvas = createCanvas(width, height)
  const context = getCtx(canvas)
  const placed = layer.kind === 'raster'
    ? placedOf(layer, layer.canvas.width, layer.canvas.height)
    : { x: doc.width / 2, y: doc.height / 2, rotation: 0, scaleX: 1, scaleY: 1, width: image.width, height: image.height }
  if (isDocAligned(placed, doc.width, doc.height) || layer.kind !== 'raster') context.drawImage(image, minX, minY, width, height, 0, 0, width, height)
  else {
    context.save()
    context.translate(-minX, -minY)
    context.translate(layer.x, layer.y)
    context.rotate(layer.rotation * Math.PI / 180)
    context.scale(layer.scaleX, layer.scaleY)
    context.drawImage(image, -image.width / 2, -image.height / 2)
    context.restore()
  }
  const mask = createCanvas(width, height)
  const maskContext = getCtx(mask)
  const data = maskContext.createImageData(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = sel[(y + minY) * doc.width + (x + minX)]
      const i = (y * width + x) * 4
      data.data[i] = 255
      data.data[i + 1] = 255
      data.data[i + 2] = 255
      data.data[i + 3] = a
    }
  }
  maskContext.putImageData(data, 0, 0)
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(mask, 0, 0)
  state.clipboard = { canvas, cx: minX + width / 2, cy: minY + height / 2 }
  notify('Sélection copiée.')
  return true
}

export function eraseSelection(): void {
  const layer = editableRaster()
  if (!layer || !state.doc?.selection) {
    notify('Tracez une sélection à effacer.', 'warn')
    return
  }
  const before = capture(layer)
  getCtx(layer.canvas).clearRect(0, 0, layer.canvas.width, layer.canvas.height)
  commitPixels('Effacer', layer, before)
}

export function cutSelection(): void {
  if (!state.doc?.selection) {
    notify('Tracez une sélection à couper.', 'warn')
    return
  }
  if (!copySelection()) return
  const layer = editableRaster()
  if (!layer) return
  const before = capture(layer)
  getCtx(layer.canvas).clearRect(0, 0, layer.canvas.width, layer.canvas.height)
  commitPixels('Couper', layer, before)
}

export function pasteClipboard(): void {
  const doc = state.doc
  const clip = state.clipboard
  if (!doc || !clip) {
    notify('Le presse-papiers est vide.', 'warn')
    return
  }
  commitDoc('Coller', () => {
    const layer = makeRaster(cloneCanvas(clip.canvas), 'Collage', clip.cx, clip.cy)
    insertAbove(layer)
  })
}

export function selectAll(): void {
  const doc = state.doc
  if (!doc) return
  const mask = rectMask(doc.width, doc.height, 0, 0, doc.width, doc.height)
  setSelection(mask, 'rect', { x: 0, y: 0, w: doc.width, h: doc.height })
}

export function deselect(): void {
  if (!state.doc?.selection) return
  setSelection(null, 'pixels', null)
}

export function invertSelection(): void {
  const doc = state.doc
  if (!doc) return
  const current = selectionCache(doc)
  setSelection(invertMaskValues(current, doc.width * doc.height), 'pixels', null)
}

export function featherSelection(radius: number): void {
  const doc = state.doc
  const current = doc ? selectionCache(doc) : null
  if (!doc || !current) return
  setSelection(featherMask(current, doc.width, doc.height, radius), 'pixels', null)
}

export function refineSelection(radius: number, smooth: number, contrast: number, shift: number, feather: number): void {
  const doc = state.doc
  let mask = doc ? selectionCache(doc) : null
  if (!doc || !mask) return
  if (radius > 0) mask = featherMask(mask, doc.width, doc.height, radius)
  if (smooth > 0) mask = featherMask(mask, doc.width, doc.height, smooth)
  if (contrast !== 0) mask = contrastMask(mask, contrast)
  if (shift !== 0) mask = shiftMask(mask, doc.width, doc.height, shift)
  if (feather > 0) mask = featherMask(mask, doc.width, doc.height, feather)
  setSelection(mask, 'pixels', null)
}

export function setSelection(mask: Uint8Array | null, kind: Doc['selectionKind'], rect: Doc['selectionRect'], record = true): void {
  const doc = state.doc
  if (!doc) return
  const apply = () => {
    if (!mask || !mask.some((value) => value > 4)) {
      doc.selection = null
      doc.selectionCache = null
      doc.selectionKind = 'pixels'
      doc.selectionRect = null
      return
    }
    doc.selection = canvasFromMask(mask, doc.width, doc.height)
    doc.selectionCache = mask
    doc.selectionKind = kind
    doc.selectionRect = rect
  }
  if (!record) {
    apply()
    emit('view')
    return
  }
  const before = snapDoc(doc)
  apply()
  const after = snapDoc(doc)
  history.push({
    name: 'Sélection',
    undo: () => { restoreDoc(doc, before); changed(false); state.dirty = true },
    redo: () => { restoreDoc(doc, after); changed(false); state.dirty = true },
  })
  emit('view')
}

export function combineSelection(mask: Uint8Array, mode: SelectMode, kind: Doc['selectionKind'], rect: Doc['selectionRect']): void {
  const doc = need()
  const current = selectionCache(doc)
  const next = combineMasks(current, mask, current ? mode : 'replace')
  setSelection(next, mode === 'replace' ? kind : 'pixels', mode === 'replace' ? rect : null)
}

export function modifierOf(event: { shiftKey: boolean; altKey: boolean }): SelectMode {
  return selectionModifier(event)
}

export function crop(rect: { x: number; y: number; w: number; h: number }): void {
  const doc = state.doc
  if (!doc) return
  const x = Math.max(0, Math.round(rect.x))
  const y = Math.max(0, Math.round(rect.y))
  const w = Math.max(1, Math.round(rect.w))
  const h = Math.max(1, Math.round(rect.h))
  commitDoc('Recadrer', () => {
    const rewrite = (layers: Layer[]) => {
      for (const layer of layers) {
        if (layer.kind === 'group') rewrite(layer.children)
        layer.x -= x
        layer.y -= y
        if (layer.mask) layer.mask = cropCanvas(layer.mask, x, y, w, h)
      }
    }
    rewrite(doc.layers)
    if (doc.selection) {
      doc.selection = cropCanvas(doc.selection, x, y, w, h)
      doc.selectionCache = null
      if (doc.selectionRect) {
        doc.selectionRect = { x: doc.selectionRect.x - x, y: doc.selectionRect.y - y, w: doc.selectionRect.w, h: doc.selectionRect.h }
      }
    }
    doc.guides = doc.guides.map((guide) => ({ ...guide, pos: guide.pos - (guide.axis === 'v' ? x : y) })).filter((guide) => guide.pos >= 0 && guide.pos <= (guide.axis === 'v' ? w : h))
    doc.width = w
    doc.height = h
  })
}

function cropCanvas(source: HTMLCanvasElement, x: number, y: number, w: number, h: number): HTMLCanvasElement {
  const canvas = createCanvas(w, h)
  getCtx(canvas).drawImage(source, x, y, w, h, 0, 0, w, h)
  return canvas
}

export function resizeImage(width: number, height: number): void {
  const doc = state.doc
  if (!doc) return
  const sx = width / doc.width
  const sy = height / doc.height
  commitDoc('Taille de l’image', () => {
    const scaleLayer = (layer: Layer) => {
      layer.x *= sx
      layer.y *= sy
      if (layer.kind === 'raster') {
        const next = createCanvas(Math.max(1, Math.round(layer.canvas.width * sx)), Math.max(1, Math.round(layer.canvas.height * sy)))
        getCtx(next).drawImage(layer.canvas, 0, 0, next.width, next.height)
        layer.canvas = next
      } else if (layer.kind === 'text') {
        layer.fontSize = Math.max(1, layer.fontSize * ((sx + sy) / 2))
        layer.textWidth *= sx
      } else if (layer.kind === 'shape') {
        layer.width = Math.max(1, layer.width * sx)
        layer.height = Math.max(1, layer.height * sy)
        layer.strokeWidth *= (sx + sy) / 2
        layer.path = layer.path?.map((node) => ({
          x: node.x * sx, y: node.y * sy, inX: node.inX * sx, inY: node.inY * sy, outX: node.outX * sx, outY: node.outY * sy,
        }))
      } else if (layer.kind === 'group') layer.children.forEach(scaleLayer)
      if (layer.mask) {
        const next = createCanvas(width, height)
        getCtx(next).drawImage(layer.mask, 0, 0, width, height)
        layer.mask = next
      }
    }
    doc.layers.forEach(scaleLayer)
    if (doc.selection) {
      const next = createCanvas(width, height)
      getCtx(next).drawImage(doc.selection, 0, 0, width, height)
      doc.selection = next
      doc.selectionCache = null
    }
    doc.guides.forEach((guide) => { guide.pos *= guide.axis === 'v' ? sx : sy })
    doc.width = width
    doc.height = height
  })
}

export function resizeCanvas(width: number, height: number, anchor: number): void {
  const doc = state.doc
  if (!doc) return
  const ax = (anchor % 3) / 2
  const ay = Math.floor(anchor / 3) / 2
  const dx = (width - doc.width) * ax
  const dy = (height - doc.height) * ay
  commitDoc('Taille de la zone de travail', () => {
    const shift = (layer: Layer) => {
      layer.x += dx
      layer.y += dy
      if (layer.mask) layer.mask = offsetCanvas(layer.mask, width, height, dx, dy)
      if (layer.kind === 'group') layer.children.forEach(shift)
    }
    doc.layers.forEach(shift)
    if (doc.selection) {
      doc.selection = offsetCanvas(doc.selection, width, height, dx, dy)
      doc.selectionCache = null
    }
    doc.guides.forEach((guide) => { guide.pos += guide.axis === 'v' ? dx : dy })
    doc.width = width
    doc.height = height
  })
}

function offsetCanvas(source: HTMLCanvasElement, width: number, height: number, dx: number, dy: number): HTMLCanvasElement {
  const canvas = createCanvas(width, height)
  getCtx(canvas).drawImage(source, dx, dy)
  return canvas
}

export function rotateDocument(degrees: number): void {
  const doc = state.doc
  if (!doc) return
  const radians = degrees * Math.PI / 180
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  const width = Math.max(1, Math.round(doc.width * cos + doc.height * sin))
  const height = Math.max(1, Math.round(doc.width * sin + doc.height * cos))
  const cx = doc.width / 2
  const cy = doc.height / 2
  commitDoc('Rotation', () => {
    const turn = (layer: Layer) => {
      const point = rotatePoint(layer.x, layer.y, cx, cy, degrees)
      layer.x = point.x - cx + width / 2
      layer.y = point.y - cy + height / 2
      layer.rotation += degrees
      if (layer.mask) layer.mask = rotateCanvas(layer.mask, degrees, width, height)
      if (layer.kind === 'group') layer.children.forEach(turn)
    }
    doc.layers.forEach(turn)
    if (doc.selection) {
      doc.selection = rotateCanvas(doc.selection, degrees, width, height)
      doc.selectionCache = null
      doc.selectionKind = 'pixels'
      doc.selectionRect = null
    }
    doc.guides = []
    doc.width = width
    doc.height = height
  }, { op: 'geometry', kind: degrees === 90 ? 'rotate-cw' : degrees === -90 ? 'rotate-ccw' : degrees === 180 ? 'rotate-180' : 'rotate', name: String(degrees) })
}

function rotateCanvas(source: HTMLCanvasElement, degrees: number, width: number, height: number): HTMLCanvasElement {
  const canvas = createCanvas(width, height)
  const context = getCtx(canvas)
  context.translate(width / 2, height / 2)
  context.rotate(degrees * Math.PI / 180)
  context.drawImage(source, -source.width / 2, -source.height / 2)
  return canvas
}

export function flipDocument(axis: 'h' | 'v'): void {
  const doc = state.doc
  if (!doc) return
  commitDoc(axis === 'h' ? 'Symétrie horizontale' : 'Symétrie verticale', () => {
    const flip = (layer: Layer) => {
      if (axis === 'h') {
        layer.x = doc.width - layer.x
        layer.scaleX *= -1
      } else {
        layer.y = doc.height - layer.y
        layer.scaleY *= -1
      }
      if (layer.mask) layer.mask = flipCanvas(layer.mask, axis)
      if (layer.kind === 'group') layer.children.forEach(flip)
    }
    doc.layers.forEach(flip)
    if (doc.selection) {
      doc.selection = flipCanvas(doc.selection, axis)
      doc.selectionCache = null
    }
  }, { op: 'geometry', kind: axis === 'h' ? 'flip-h' : 'flip-v' })
}

function flipCanvas(source: HTMLCanvasElement, axis: 'h' | 'v'): HTMLCanvasElement {
  const canvas = createCanvas(source.width, source.height)
  const context = getCtx(canvas)
  context.translate(axis === 'h' ? source.width : 0, axis === 'v' ? source.height : 0)
  context.scale(axis === 'h' ? -1 : 1, axis === 'v' ? -1 : 1)
  context.drawImage(source, 0, 0)
  return canvas
}

export async function lensCorrect(amount: number): Promise<void> {
  const layer = editableRaster()
  if (!layer) return
  const before = capture(layer)
  progress('Correction de l’objectif…')
  try {
    const context = getCtx(layer.canvas)
    const image = context.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
    const processed = await processLens(image.data, image.width, image.height, amount)
    image.data.set(processed)
    context.putImageData(image, 0, 0)
    commitPixels('Correction de l’objectif', layer, before)
  } finally {
    progress(null)
  }
}

export function sampleColor(x: number, y: number): string {
  const doc = state.doc
  if (!doc) return state.fg
  const sx = Math.floor(x)
  const sy = Math.floor(y)
  if (sx < 0 || sy < 0 || sx >= doc.width || sy >= doc.height) return state.fg
  const composite = getComposite(doc)
  const pixel = getCtx(composite).getImageData(sx, sy, 1, 1).data
  const channel = (value: number) => value.toString(16).padStart(2, '0')
  return `#${channel(pixel[0])}${channel(pixel[1])}${channel(pixel[2])}`
}

export function compositeImage(): HTMLCanvasElement | null {
  return state.doc ? getComposite(state.doc) : null
}

export function undo(): void {
  const name = history.undo()
  if (!name) notify('Rien à annuler.', 'warn')
}

export function redo(): void {
  const name = history.redo()
  if (!name) notify('Rien à rétablir.', 'warn')
}

export function historyLabels(): { past: string[]; future: string[] } {
  return history.labels()
}

export function jumpHistory(index: number): void {
  history.goTo(index)
  changed(false)
  state.dirty = true
}

export function canUndo(): boolean {
  return history.canUndo
}

export function canRedo(): boolean {
  return history.canRedo
}

export function actions(): StoredAction[] {
  return state.actions
}

export function isRecording(): boolean {
  return !!state.recording
}

export function startRecording(name: string): void {
  state.recording = { name: name || 'Action', steps: [] }
  notify(`Enregistrement : ${state.recording.name}`)
  emit('view')
}

export function stopRecording(): void {
  if (!state.recording) return
  if (state.recording.steps.length) {
    state.actions = [...state.actions.filter((action) => action.name !== state.recording?.name), state.recording]
    localStorage.setItem(ACTIONS_KEY, JSON.stringify(state.actions))
    notify(`Action « ${state.recording.name} » enregistrée.`)
  }
  state.recording = null
  emit('view')
}

export async function playAction(action: StoredAction): Promise<void> {
  state.suppress = true
  try {
    for (const step of action.steps) await runStep(step)
    notify(`Action « ${action.name} » exécutée.`)
  } finally {
    state.suppress = false
  }
}

export function deleteAction(name: string): void {
  state.actions = state.actions.filter((action) => action.name !== name)
  localStorage.setItem(ACTIONS_KEY, JSON.stringify(state.actions))
  emit('view')
}

async function runStep(step: ActionStep): Promise<void> {
  if (step.op === 'adjust' && step.adjustment) {
    if (step.destructive) await applyDestructiveAdjustment(step.adjustment)
    else addAdjustment(step.adjustment, false)
  } else if (step.op === 'filter' && step.name) await applyFilter(step.name as FilterName, step.params ?? {}, step.name)
  else if (step.op === 'look' && step.name) await applyLook(step.name as LookName, step.name)
  else if (step.op === 'fill' && step.color) fill(step.color)
  else if (step.op === 'geometry') {
    if (step.kind === 'rotate-cw') rotateDocument(90)
    else if (step.kind === 'rotate-ccw') rotateDocument(-90)
    else if (step.kind === 'rotate-180') rotateDocument(180)
    else if (step.kind === 'flip-h') flipDocument('h')
    else if (step.kind === 'flip-v') flipDocument('v')
  } else if (step.op === 'brush' && step.points && step.color) replayBrush(step)
}

function replayBrush(step: ActionStep): void {
  const layer = editableRaster()
  if (!layer || !step.points || !step.color) return
  const before = capture(layer)
  const context = getCtx(layer.canvas)
  const radius = (step.size ?? 20) / 2
  const { drawDab, stampSegment } = brushImports()
  let last = step.points[0]
  if (!last) return
  const placed = placedOf(layer, layer.canvas.width, layer.canvas.height)
  const drawAt = (x: number, y: number, pressure: number) => {
    const local = docToLocal(placed, x, y)
    drawDab(context, local.x, local.y, radius * (0.4 + pressure * 0.6), step.color as string, step.opacity ?? 1, step.hardness ?? 0.8, !!step.erase)
  }
  drawAt(last.x, last.y, last.p || 1)
  for (const point of step.points.slice(1)) {
    const end = stampSegment(context, last.x, last.y, point.x, point.y, radius, Math.max(1, radius * 0.35), (x, y) => drawAt(x, y, point.p || 1))
    last = { ...point, x: end.x, y: end.y }
  }
  commitPixels(step.erase ? 'Gomme' : 'Pinceau', layer, before)
}

function brushImports(): { drawDab: typeof import('./bitmap').drawDab; stampSegment: typeof import('./bitmap').stampSegment } {
  return { drawDab: drawDabSync, stampSegment: stampSync }
}

import { drawDab as drawDabSync, stampSegment as stampSync } from './bitmap'

export function addGuide(axis: Guide['axis'], pos: number): void {
  const doc = state.doc
  if (!doc) return
  doc.guides.push({ id: uid('g'), axis, pos })
  emit('view')
}

export function moveGuide(id: string, pos: number): void {
  const guide = state.doc?.guides.find((item) => item.id === id)
  if (!guide) return
  guide.pos = pos
  emit('view')
}

export function removeGuide(id: string): void {
  if (!state.doc) return
  state.doc.guides = state.doc.guides.filter((guide) => guide.id !== id)
  emit('view')
}

export function patchView(partial: Partial<Pick<Doc, 'showRulers' | 'showGrid' | 'showGuides' | 'snap' | 'gridSize' | 'checker'>>): void {
  if (!state.doc) return
  Object.assign(state.doc, partial)
  emit('view')
}

export function setCloneSource(point: { x: number; y: number } | null): void {
  state.cloneSource = point
  if (point) notify('Source du tampon définie.')
}

export function cloneSource(): { x: number; y: number } | null {
  return state.cloneSource
}

export function message(text: string, kind: 'info' | 'warn' | 'error' = 'info'): void {
  notify(text, kind)
}

export function showProgress(text: string | null): void {
  progress(text)
}

export function layerById(id: string): Layer | null {
  return findLayer(id)?.layer ?? null
}

export function blendModes(): typeof BLEND_MODES {
  return BLEND_MODES
}

export function selectionPixels(): Uint8Array | null {
  return state.doc ? selectionCache(state.doc) : null
}

export function replaceSelectionCanvas(canvas: HTMLCanvasElement | null): void {
  const doc = state.doc
  if (!doc) return
  doc.selection = canvas
  doc.selectionCache = null
  doc.selectionKind = 'pixels'
  doc.selectionRect = null
  emit('view')
}

export function documentImageData(): ImageData | null {
  const canvas = compositeImage()
  if (!canvas) return null
  return getCtx(canvas).getImageData(0, 0, canvas.width, canvas.height)
}
