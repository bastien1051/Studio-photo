import { createCanvas, docToLocal, drawDab, getCtx, growRaster, placedOf, stampSegment } from '../core/bitmap'
import { layerPixelSize } from '../core/composite'
import {
  activeLayer,
  addGuide,
  addPathShape,
  addShape,
  addTextLayer,
  background,
  beginLivePaint,
  captureActive,
  captureMask,
  cloneSource,
  combineSelection,
  commitTransform,
  cursor,
  eraseSelection,
  fill,
  finishMask,
  finishRaster,
  foreground,
  getDoc,
  message,
  modifierOf,
  moveGuide,
  options,
  replaceActiveRaster,
  rotateDocument,
  sampleColor,
  setCloneSource,
  setCursor,
  setForeground,
  setLayerTransform,
  setTool,
  translateLayer,
  updateText,
} from '../core/editor'
import type { ToolId } from '../core/types'
import { applyH, homography, warp } from '../core/geom'
import { inpaint } from '../core/inpaint'
import { ellipseMask, floodSelect, polygonMask, rectMask } from '../core/select'
import { luminance } from '../core/color'
import { redEye } from '../core/filters'
import { clearSession, session, type Pt } from './session'
import { getZoom, paint, panBy, setZoom, toDoc, toScreen } from './viewport'

interface Drag {
  kind: string
  x0: number
  y0: number
  lastX: number
  lastY: number
  moved: boolean
  id?: string
  originX?: number
  originY?: number
  scaleX?: number
  scaleY?: number
  rotation?: number
  handle?: string
  erase?: boolean
  points: { x: number; y: number; p: number }[]
  before?: ReturnType<typeof captureActive>
  mask?: ReturnType<typeof captureMask>
  hole?: Uint8Array
}

let drag: Drag | null = null
let space = false
let panning: { x: number; y: number } | null = null
let redeye = false
let textArea: HTMLTextAreaElement | null = null

export function setSpace(value: boolean): void {
  space = value
}

export function armRedEye(): void {
  redeye = true
  message('Cliquez sur chaque œil rouge.')
}

export function cursorSize(): number {
  const id = currentTool()
  if (['brush', 'eraser', 'clone', 'heal', 'dodge', 'blur'].includes(id)) return options().size
  return 0
}

function currentTool(): ToolId {
  return (document.body.dataset.tool as ToolId) || 'move'
}

export function bindToolCursor(): void {
  document.body.dataset.tool = 'move'
}

export function noteTool(id: ToolId): void {
  document.body.dataset.tool = id
  if (id !== 'crop') session.crop = null
  if (id !== 'pen') session.pen = null
}

export function onPointerDown(event: PointerEvent): void {
  if (event.button === 1 || space || currentTool() === 'hand') {
    panning = { x: event.clientX, y: event.clientY }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    return
  }
  const doc = getDoc()
  if (!doc) return
  const point = toDoc(event)
  setCursor(point)
  paint()
  if (event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top < 16 && doc.showRulers) {
    const guideY = point.y
    const id = addGuideReturn('h', Math.max(0, guideY))
    drag = { kind: 'guide', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, id, points: [] }
    return
  }
  if (event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left < 16 && doc.showRulers) {
    const id = addGuideReturn('v', Math.max(0, point.x))
    drag = { kind: 'guide', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, id, points: [] }
    return
  }
  if (redeye) {
    applyRedEye(point)
    return
  }
  const tool = currentTool()
  if (event.altKey && (tool === 'brush' || tool === 'clone' || tool === 'heal')) {
    if (tool === 'brush') setForeground(sampleColor(point.x, point.y))
    else setCloneSource(point)
    return
  }
  if (tool === 'zoom') {
    setZoom(getZoom() * (event.altKey ? 1 / 1.25 : 1.25), event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left, event.clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top)
    return
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  if (tool === 'move') return moveDown(event, point)
  if (tool === 'marquee') {
    session.marquee = { x: point.x, y: point.y, w: 0, h: 0 }
    drag = { kind: 'marquee', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [] }
    return
  }
  if (tool === 'lasso') return lassoDown(point)
  if (tool === 'wand') return wandDown(event, point)
  if (tool === 'crop') return cropDown(point)
  if (tool === 'eyedropper') {
    setForeground(sampleColor(point.x, point.y))
    return
  }
  if (tool === 'brush' || tool === 'eraser') return paintDown(point, event.pressure, tool === 'eraser')
  if (tool === 'clone' || tool === 'heal') return paintDown(point, event.pressure, false, tool)
  if (tool === 'dodge' || tool === 'blur') return paintDown(point, event.pressure, false, tool)
  if (tool === 'bucket' || (tool === 'gradient' && options().gradientMode === 'radial' && event.shiftKey)) {
    bucket(point)
    return
  }
  if (tool === 'gradient') {
    session.gradient = { x0: point.x, y0: point.y, x1: point.x, y1: point.y }
    drag = { kind: 'gradient', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [] }
    return
  }
  if (tool === 'text') {
    drag = { kind: 'text', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [] }
    return
  }
  if (tool === 'shape') {
    session.shape = { x: point.x, y: point.y, w: 0, h: 0 }
    drag = { kind: 'shape', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [] }
    return
  }
  if (tool === 'pen') return penDown(point, event.shiftKey)
}

function addGuideReturn(axis: 'h' | 'v', pos: number): string {
  addGuide(axis, pos)
  const doc = getDoc()
  return doc?.guides[doc.guides.length - 1]?.id ?? ''
}

export function onPointerMove(event: PointerEvent): void {
  const point = toDoc(event)
  setCursor(point)
  if (panning) {
    panBy(event.clientX - panning.x, event.clientY - panning.y)
    panning = { x: event.clientX, y: event.clientY }
    return
  }
  if (!drag) {
    paint()
    return
  }
  drag.moved = true
  if (drag.kind === 'guide' && drag.id) {
    moveGuide(drag.id, getDoc()?.guides.find((guide) => guide.id === drag?.id)?.axis === 'v' ? point.x : point.y)
  } else if (drag.kind === 'move' && drag.id) {
    setLayerTransform(drag.id, { x: (drag.originX ?? 0) + (point.x - drag.x0), y: (drag.originY ?? 0) + (point.y - drag.y0) })
  } else if (drag.kind === 'transform' && drag.id) transformMove(point)
  else if (drag.kind === 'marquee' && session.marquee) {
    session.marquee.w = point.x - drag.x0
    session.marquee.h = point.y - drag.y0
    if (event.shiftKey) session.marquee.h = Math.sign(session.marquee.h || 1) * Math.abs(session.marquee.w)
  } else if (drag.kind === 'lasso' && session.lasso) session.lasso.push(point)
  else if (drag.kind === 'crop' || drag.kind === 'quad' || drag.kind === 'line') cropMove(point, event.shiftKey)
  else if (drag.kind === 'paint') paintMove(point, event.pressure)
  else if (drag.kind === 'gradient' && session.gradient) {
    session.gradient.x1 = point.x
    session.gradient.y1 = point.y
  } else if (drag.kind === 'shape' && session.shape) {
    session.shape.w = point.x - drag.x0
    session.shape.h = point.y - drag.y0
    if (event.shiftKey) session.shape.h = Math.sign(session.shape.h || 1) * Math.abs(session.shape.w)
  }
  paint()
}

export function onPointerUp(event: PointerEvent): void {
  if (panning) {
    panning = null
    return
  }
  if (!drag) return
  const point = toDoc(event)
  const current = drag
  drag = null
  if (current.kind === 'marquee' && session.marquee) {
    const rect = normalize(session.marquee)
    session.marquee = null
    const doc = getDoc()
    if (!doc || rect.w < 2 || rect.h < 2) return
    const mask = options().marqueeMode === 'ellipse'
      ? ellipseMask(doc.width, doc.height, rect.x, rect.y, rect.w, rect.h)
      : rectMask(doc.width, doc.height, rect.x, rect.y, rect.w, rect.h)
    combineSelection(mask, modifierOf(event), options().marqueeMode === 'ellipse' ? 'ellipse' : 'rect', rect)
  } else if (current.kind === 'lasso' && session.lasso && getDoc()) {
    const doc = getDoc()!
    const mask = polygonMask(doc.width, doc.height, session.lasso)
    session.lasso = null
    combineSelection(mask, modifierOf(event), 'pixels', null)
  } else if (current.kind === 'move' && current.id && current.moved) {
    translateLayer(current.id, (current.originX ?? 0) + (point.x - current.x0), (current.originY ?? 0) + (point.y - current.y0), { x: current.originX ?? 0, y: current.originY ?? 0 })
  } else if (current.kind === 'transform' && current.id) {
    commitTransform(current.id, {
      x: current.originX ?? 0,
      y: current.originY ?? 0,
      scaleX: current.scaleX ?? 1,
      scaleY: current.scaleY ?? 1,
      rotation: current.rotation ?? 0,
    })
  } else if (current.kind === 'paint') finishPaint(current)
  else if (current.kind === 'gradient' && session.gradient) {
    applyGradient(session.gradient)
    session.gradient = null
  } else if (current.kind === 'shape' && session.shape) {
    const rect = normalize(session.shape)
    session.shape = null
    if (rect.w > 2 && rect.h > 2) {
      if (options().shapeKind === 'line') {
        const length = Math.hypot(rect.w, rect.h)
        const angle = Math.atan2(rect.h, rect.w) * 180 / Math.PI
        addShape(rect.x + rect.w / 2, rect.y + rect.h / 2, length, Math.max(options().shapeStrokeWidth, 2), angle)
      } else addShape(rect.x + rect.w / 2, rect.y + rect.h / 2, rect.w, rect.h)
    }
  } else if (current.kind === 'text') textDown({ x: current.x0, y: current.y0 })
  else if (current.kind === 'line' && session.line) {
    const angle = Math.atan2(session.line.y1 - session.line.y0, session.line.x1 - session.line.x0) * 180 / Math.PI
    rotateDocument(-angle)
    session.line = null
    message('Image redressée.')
  }
}

function moveDown(event: PointerEvent, point: Pt): void {
  if (session.transform) {
    const layer = activeLayer()
    if (!layer) return
    drag = {
      kind: 'transform', id: layer.id, x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [],
      originX: layer.x, originY: layer.y, scaleX: layer.scaleX, scaleY: layer.scaleY, rotation: layer.rotation,
      handle: 'scale',
    }
    return
  }
  const hit = hitTest(point.x, point.y) ?? activeLayer()
  if (!hit || hit.locked) return
  if (hit.id !== activeLayer()?.id) {
    const { setActive } = requireActive()
    setActive(hit.id, event.shiftKey)
  }
  drag = { kind: 'move', id: hit.id, x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [], originX: hit.x, originY: hit.y }
}

function requireActive(): { setActive: typeof import('../core/editor').setActive } {
  return { setActive: setActiveLazy }
}
import { setActive as setActiveLazy } from '../core/editor'

function hitTest(x: number, y: number) {
  const doc = getDoc()
  if (!doc) return null
  const all = [...doc.layers].reverse()
  for (const layer of all) {
    if (!layer.visible || layer.kind === 'adjustment' || layer.kind === 'group') continue
    const size = layerPixelSize(layer)
    if (!size) continue
    const local = docToLocal(placedOf(layer, size.width, size.height), x, y)
    if (local.x >= 0 && local.y >= 0 && local.x < size.width && local.y < size.height) return layer
  }
  return null
}

function lassoDown(point: Pt): void {
  if (options().lassoMode === 'poly') {
    session.poly = session.poly ?? []
    session.poly.push(point)
    const first = session.poly[0]
    if (session.poly.length > 2 && Math.hypot(point.x - first.x, point.y - first.y) < 8 / getZoom()) finishPoly()
    return
  }
  session.lasso = [point]
  drag = { kind: 'lasso', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [] }
}

export function finishPoly(): void {
  const doc = getDoc()
  if (!doc || !session.poly || session.poly.length < 3) return
  const mask = polygonMask(doc.width, doc.height, session.poly)
  session.poly = null
  combineSelection(mask, 'replace', 'pixels', null)
}

function wandDown(event: PointerEvent, point: Pt): void {
  const doc = getDoc()
  if (!doc) return
  const image = documentImage()
  if (!image) return
  const x = Math.floor(point.x)
  const y = Math.floor(point.y)
  if (options().wandMode === 'quick') {
    const mask = floodSelect(image.data, image.width, image.height, x, y, options().tolerance, true)
    const radius = options().size
    for (let i = 0; i < mask.length; i++) {
      const px = i % doc.width
      const py = (i / doc.width) | 0
      if ((px - x) ** 2 + (py - y) ** 2 > radius * radius) mask[i] = 0
    }
    combineSelection(mask, 'add', 'pixels', null)
    return
  }
  const mask = floodSelect(image.data, image.width, image.height, x, y, options().tolerance, options().contiguous)
  combineSelection(mask, modifierOf(event), 'pixels', null)
}

function documentImage(): ImageData | null {
  const doc = getDoc()
  if (!doc) return null
  const canvas = createCanvas(doc.width, doc.height)
  const composite = (document.getElementById('view') as HTMLCanvasElement | null)
  void composite
  const { compositeImage } = compositeApi()
  const image = compositeImage()
  if (!image) return null
  return getCtx(image).getImageData(0, 0, image.width, image.height)
}

function compositeApi(): { compositeImage: typeof import('../core/editor').compositeImage } {
  return { compositeImage: compositeImageLazy }
}
import { compositeImage as compositeImageLazy } from '../core/editor'

function cropDown(point: Pt): void {
  if (options().cropMode === 'straighten') {
    session.line = { x0: point.x, y0: point.y, x1: point.x, y1: point.y }
    drag = { kind: 'line', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [] }
    return
  }
  if (options().cropMode === 'perspective') {
    if (!session.quad) {
      const doc = getDoc()
      if (!doc) return
      const m = 20
      session.quad = [{ x: m, y: m }, { x: doc.width - m, y: m }, { x: doc.width - m, y: doc.height - m }, { x: m, y: doc.height - m }]
    }
    const index = session.quad.findIndex((item) => Math.hypot(item.x - point.x, item.y - point.y) < 16 / getZoom())
    drag = { kind: 'quad', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [], handle: String(Math.max(0, index)) }
    return
  }
  session.crop = { x: point.x, y: point.y, w: 0, h: 0 }
  drag = { kind: 'crop', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [], handle: 'new' }
}

function cropMove(point: Pt, shift: boolean): void {
  if (drag?.kind === 'quad' && session.quad && drag.handle) {
    const index = Number(drag.handle)
    if (session.quad[index]) session.quad[index] = point
    return
  }
  if (drag?.kind === 'line' && session.line) {
    session.line.x1 = point.x
    session.line.y1 = point.y
    return
  }
  if (!session.crop || !drag) return
  session.crop.w = point.x - drag.x0
  session.crop.h = point.y - drag.y0
  const ratio = ratioOf(options().cropRatio)
  if (ratio && session.crop.w) session.crop.h = Math.sign(session.crop.h || 1) * Math.abs(session.crop.w) / ratio
  if (shift && !ratio) session.crop.h = Math.sign(session.crop.h || 1) * Math.abs(session.crop.w)
}

function ratioOf(value: string): number | null {
  const parts = value.split(':').map(Number)
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  return parts[0] / parts[1]
}

export function applyCrop(): void {
  if (!session.crop) return
  const rect = normalize(session.crop)
  session.crop = null
  const { crop } = cropApi()
  crop(rect)
}

function cropApi(): { crop: typeof import('../core/editor').crop } {
  return { crop: cropLazy }
}
import { crop as cropLazy } from '../core/editor'

export function applyPerspective(): void {
  const quad = session.quad
  const captured = captureActive()
  if (!quad || !captured) {
    message('Placez les quatre coins sur le calque actif.', 'warn')
    return
  }
  const placed = placedOf(captured.layer, captured.layer.canvas.width, captured.layer.canvas.height)
  const local = quad.map((point) => docToLocal(placed, point.x, point.y))
  const width = Math.max(1, Math.round((Math.hypot(local[1].x - local[0].x, local[1].y - local[0].y) + Math.hypot(local[2].x - local[3].x, local[2].y - local[3].y)) / 2))
  const height = Math.max(1, Math.round((Math.hypot(local[3].x - local[0].x, local[3].y - local[0].y) + Math.hypot(local[2].x - local[1].x, local[2].y - local[1].y)) / 2))
  const matrix = homography([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }], local)
  if (!matrix) {
    message('Ces quatre points ne forment pas un recadrage valide.', 'warn')
    return
  }
  const image = getCtx(captured.layer.canvas).getImageData(0, 0, captured.layer.canvas.width, captured.layer.canvas.height)
  const warped = warp(image.data, image.width, image.height, width, height, (x, y) => applyH(matrix, x, y))
  const canvas = createCanvas(width, height)
  const out = getCtx(canvas).createImageData(width, height)
  out.data.set(warped)
  getCtx(canvas).putImageData(out, 0, 0)
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4
  replaceActiveRaster(canvas, cx, cy, 'Recadrage en perspective')
  session.quad = null
}

function paintDown(point: Pt, pressure: number, erase: boolean, kind: ToolId = 'brush'): void {
  const mask = getDoc()?.maskEditing ? captureMask() : null
  const before = mask ? null : captureActive()
  if (!mask && !before) return
  if (before) beginLivePaint()
  drag = {
    kind: 'paint', x0: point.x, y0: point.y, lastX: point.x, lastY: point.y, moved: false, points: [],
    erase, before, mask, handle: kind,
  }
  dab(point, pressure || 1)
}

function paintMove(point: Pt, pressure: number): void {
  if (!drag) return
  const from = { x: drag.lastX, y: drag.lastY }
  const radius = options().size / 2
  stampSegment(getCtx(createCanvas(1, 1)), from.x, from.y, point.x, point.y, radius, Math.max(1, radius * 0.3), (x, y) => dab({ x, y }, pressure || 1))
  drag.lastX = point.x
  drag.lastY = point.y
}

function dab(point: Pt, pressure: number): void {
  if (!drag) return
  const p = pressure > 0 && pressure < 1 ? pressure : 1
  drag.points.push({ x: point.x, y: point.y, p })
  const radius = Math.max(0.5, options().size / 2 * (0.35 + p * 0.65))
  const tool = drag.handle
  if (drag.mask?.layer.mask) {
    const ctx = getCtx(drag.mask.layer.mask)
    drawDab(ctx, point.x, point.y, radius, drag.erase ? '#000000' : foreground(), options().opacity, options().hardness, false)
    return
  }
  const layer = drag.before?.layer
  if (!layer) return
  if (tool === 'dodge') return toneDab(layer, point, radius)
  if (tool === 'blur') return blurDab(layer, point, radius)
  if (tool === 'clone' || (tool === 'heal' && options().healMode === 'heal')) return cloneDab(layer, point, radius)
  if (tool === 'heal') return markHole(layer, point, radius)
  growRaster(layer, docToLocal(placedOf(layer, layer.canvas.width, layer.canvas.height), point.x, point.y).x, docToLocal(placedOf(layer, layer.canvas.width, layer.canvas.height), point.x, point.y).y)
  const placed = placedOf(layer, layer.canvas.width, layer.canvas.height)
  const local = docToLocal(placed, point.x, point.y)
  drawDab(getCtx(layer.canvas), local.x, local.y, radius / Math.abs(layer.scaleX || 1), drag.erase ? '#000' : foreground(), options().opacity, options().hardness, !!drag.erase)
}

function finishPaint(current: Drag): void {
  if (current.mask) finishMask(current.erase ? 'Masque' : 'Masque', current.mask.layer, current.mask.canvas)
  else if (current.before && current.handle === 'heal' && options().healMode === 'spot') healSpot(current)
  else if (current.before) {
    const painted = !current.handle || current.handle === 'brush' || current.handle === 'eraser'
    finishRaster(current.erase ? 'Gomme' : 'Pinceau', current.before.layer, current.before.snap, painted ? {
      op: 'brush',
      points: current.points,
      color: foreground(),
      size: options().size,
      hardness: options().hardness,
      opacity: options().opacity,
      erase: !!current.erase,
    } : undefined)
  }
}

function markHole(layer: { canvas: HTMLCanvasElement }, point: Pt, radius: number): void {
  if (!drag) return
  if (!drag.hole || drag.hole.length !== layer.canvas.width * layer.canvas.height) drag.hole = new Uint8Array(layer.canvas.width * layer.canvas.height)
  const placed = placedOf(layer as Parameters<typeof placedOf>[0], layer.canvas.width, layer.canvas.height)
  const local = docToLocal(placed, point.x, point.y)
  const r = Math.ceil(radius)
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y > r * r) continue
      const px = Math.round(local.x + x)
      const py = Math.round(local.y + y)
      if (px >= 0 && py >= 0 && px < layer.canvas.width && py < layer.canvas.height) drag.hole[py * layer.canvas.width + px] = 1
    }
  }
}

function healSpot(current: Drag): void {
  const layer = current.before?.layer
  if (!layer || !current.hole) return
  const ctx = getCtx(layer.canvas)
  const image = ctx.getImageData(0, 0, layer.canvas.width, layer.canvas.height)
  inpaint(image.data, image.width, image.height, current.hole, Math.max(2, Math.round(options().size / 6)))
  ctx.putImageData(image, 0, 0)
  finishRaster('Correcteur', layer, current.before!.snap)
}

function cloneDab(layer: { canvas: HTMLCanvasElement; x: number; y: number; rotation: number; scaleX: number; scaleY: number }, point: Pt, radius: number): void {
  const source = cloneSource() ?? { x: drag!.x0 - 40, y: drag!.y0 - 40 }
  const placed = placedOf(layer as Parameters<typeof placedOf>[0], layer.canvas.width, layer.canvas.height)
  const deltaX = point.x - (drag?.x0 ?? point.x)
  const deltaY = point.y - (drag?.y0 ?? point.y)
  const from = docToLocal(placed, source.x + deltaX, source.y + deltaY)
  const to = docToLocal(placed, point.x, point.y)
  const stamp = createCanvas(radius * 2, radius * 2)
  const stampCtx = getCtx(stamp)
  const origin = drag?.before?.snap.canvas ?? layer.canvas
  stampCtx.drawImage(origin, from.x - radius, from.y - radius, radius * 2, radius * 2, 0, 0, radius * 2, radius * 2)
  stampCtx.globalCompositeOperation = 'destination-in'
  const gradient = stampCtx.createRadialGradient(radius, radius, radius * options().hardness, radius, radius, radius)
  gradient.addColorStop(0, `rgba(0,0,0,${options().opacity})`)
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  stampCtx.fillStyle = gradient
  stampCtx.fillRect(0, 0, radius * 2, radius * 2)
  getCtx(layer.canvas).drawImage(stamp, to.x - radius, to.y - radius)
}

function toneDab(layer: { canvas: HTMLCanvasElement; x: number; y: number; rotation: number; scaleX: number; scaleY: number }, point: Pt, radius: number): void {
  const placed = placedOf(layer as Parameters<typeof placedOf>[0], layer.canvas.width, layer.canvas.height)
  const local = docToLocal(placed, point.x, point.y)
  const r = Math.max(1, Math.ceil(radius))
  const x = Math.max(0, Math.floor(local.x - r))
  const y = Math.max(0, Math.floor(local.y - r))
  const w = Math.min(layer.canvas.width - x, r * 2)
  const h = Math.min(layer.canvas.height - y, r * 2)
  if (w <= 0 || h <= 0) return
  const ctx = getCtx(layer.canvas)
  const image = ctx.getImageData(x, y, w, h)
  const mode = options().dodgeMode
  const range = options().dodgeRange
  const amount = options().exposure * options().opacity
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const dx = px - (local.x - x)
      const dy = py - (local.y - y)
      if (dx * dx + dy * dy > r * r) continue
      const i = (py * w + px) * 4
      const l = luminance(image.data[i], image.data[i + 1], image.data[i + 2]) / 255
      let weight = 1
      if (range === 'shadows') weight = 1 - Math.min(1, l / 0.5)
      else if (range === 'highlights') weight = Math.max(0, (l - 0.5) / 0.5)
      else weight = 1 - Math.abs(l - 0.5) * 2
      for (let c = 0; c < 3; c++) {
        let value = image.data[i + c]
        if (mode === 'dodge') value += (255 - value) * amount * weight
        else if (mode === 'burn') value -= value * amount * weight
        else {
          const avg = (image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3
          value += (value - avg) * amount * 2
        }
        image.data[i + c] = Math.max(0, Math.min(255, value))
      }
    }
  }
  ctx.putImageData(image, x, y)
}

function blurDab(layer: { canvas: HTMLCanvasElement; x: number; y: number; rotation: number; scaleX: number; scaleY: number }, point: Pt, radius: number): void {
  const placed = placedOf(layer as Parameters<typeof placedOf>[0], layer.canvas.width, layer.canvas.height)
  const local = docToLocal(placed, point.x, point.y)
  const r = Math.max(1, Math.ceil(radius))
  const x = Math.max(0, Math.floor(local.x - r))
  const y = Math.max(0, Math.floor(local.y - r))
  const w = Math.min(layer.canvas.width - x, r * 2)
  const h = Math.min(layer.canvas.height - y, r * 2)
  if (w < 3 || h < 3) return
  const ctx = getCtx(layer.canvas)
  const image = ctx.getImageData(x, y, w, h)
  const copy = new Uint8ClampedArray(image.data)
  const mode = options().blurMode
  for (let py = 1; py < h - 1; py++) {
    for (let px = 1; px < w - 1; px++) {
      const dx = px - (local.x - x)
      const dy = py - (local.y - y)
      if (dx * dx + dy * dy > r * r) continue
      const i = (py * w + px) * 4
      if (mode === 'smudge') {
        const n = ((py - Math.sign(dy || 1)) * w + px) * 4
        for (let c = 0; c < 4; c++) image.data[i + c] = copy[i + c] * 0.45 + copy[Math.max(0, n) + c] * 0.55
        continue
      }
      let acc = 0
      for (let c = 0; c < 3; c++) {
        acc = copy[i + c] * 4 - copy[i - 4 + c] - copy[i + 4 + c] - copy[i - w * 4 + c] - copy[i + w * 4 + c]
        const blurred = (copy[i + c] + copy[i - 4 + c] + copy[i + 4 + c] + copy[i - w * 4 + c] + copy[i + w * 4 + c]) / 5
        image.data[i + c] = mode === 'sharpen'
          ? Math.max(0, Math.min(255, copy[i + c] + acc * options().strength))
          : Math.max(0, Math.min(255, copy[i + c] * (1 - options().strength) + blurred * options().strength))
      }
    }
  }
  ctx.putImageData(image, x, y)
}

function bucket(point: Pt): void {
  const captured = captureActive()
  const doc = getDoc()
  if (!captured || !doc) return
  const placed = placedOf(captured.layer, captured.layer.canvas.width, captured.layer.canvas.height)
  const local = docToLocal(placed, point.x, point.y)
  const ctx = getCtx(captured.layer.canvas)
  const image = ctx.getImageData(0, 0, captured.layer.canvas.width, captured.layer.canvas.height)
  const mask = floodSelect(image.data, image.width, image.height, local.x, local.y, options().tolerance, options().contiguous)
  const rgb = hex(foreground())
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const p = i * 4
    image.data[p] = rgb[0]
    image.data[p + 1] = rgb[1]
    image.data[p + 2] = rgb[2]
    image.data[p + 3] = 255 * options().opacity + image.data[p + 3] * (1 - options().opacity)
  }
  ctx.putImageData(image, 0, 0)
  finishRaster('Pot de peinture', captured.layer, captured.snap)
}

function applyGradient(span: { x0: number; y0: number; x1: number; y1: number }): void {
  const captured = captureActive()
  if (!captured) return
  const ctx = getCtx(captured.layer.canvas)
  const placed = placedOf(captured.layer, captured.layer.canvas.width, captured.layer.canvas.height)
  const a = docToLocal(placed, span.x0, span.y0)
  const b = docToLocal(placed, span.x1, span.y1)
  const gradient = options().gradientMode === 'radial'
    ? ctx.createRadialGradient(a.x, a.y, 0, a.x, a.y, Math.hypot(b.x - a.x, b.y - a.y))
    : ctx.createLinearGradient(a.x, a.y, b.x, b.y)
  gradient.addColorStop(0, foreground())
  gradient.addColorStop(1, background())
  ctx.save()
  ctx.globalAlpha = options().opacity
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, captured.layer.canvas.width, captured.layer.canvas.height)
  ctx.restore()
  finishRaster('Dégradé', captured.layer, captured.snap)
}

function textDown(point: Pt): void {
  const hit = hitTest(point.x, point.y)
  if (hit && hit.kind === 'text') {
    openTextEditor(hit)
    return
  }
  const created = addTextLayer(point.x, point.y)
  if (created) openTextEditor(created)
}

export function openTextEditor(layer: { id: string; text: string; x: number; y: number; fontSize: number; fill: string; align: CanvasTextAlign }): void {
  if (!textArea) {
    textArea = document.createElement('textarea')
    textArea.id = 'text-editor'
    textArea.setAttribute('aria-label', 'Texte du calque')
    document.body.append(textArea)
  }
  const screen = toScreen(layer.x, layer.y)
  textArea.hidden = false
  textArea.value = layer.text === 'Texte' ? '' : layer.text
  textArea.style.left = `${screen.x}px`
  textArea.style.top = `${screen.y}px`
  textArea.style.fontSize = `${Math.max(16, layer.fontSize * getZoom())}px`
  textArea.style.color = layer.fill
  textArea.style.textAlign = layer.align
  textArea.focus()
  const id = layer.id
  const commit = () => {
    textArea?.removeEventListener('blur', commit)
    if (!textArea) return
    updateText(id, {
      text: textArea.value || 'Texte',
      fill: foreground(),
      fontFamily: options().fontFamily,
      fontSize: options().fontSize,
      fontWeight: options().fontWeight,
      fontStyle: options().fontStyle,
      align: options().textAlign,
    })
    textArea.hidden = true
  }
  textArea.addEventListener('blur', commit)
  textArea.onkeydown = (event) => {
    if (event.key === 'Escape') {
      textArea?.removeEventListener('blur', commit)
      if (textArea) textArea.hidden = true
    }
    event.stopPropagation()
  }
}

function penDown(point: Pt, straight: boolean): void {
  session.pen = session.pen ?? []
  const node = { x: point.x, y: point.y, inX: point.x, inY: point.y, outX: point.x, outY: point.y }
  if (straight && session.pen.length) {
    const prev = session.pen[session.pen.length - 1]
    if (Math.abs(point.x - prev.x) > Math.abs(point.y - prev.y)) node.y = prev.y
    else node.x = prev.x
    node.inX = node.x
    node.inY = node.y
    node.outX = node.x
    node.outY = node.y
  }
  session.pen.push(node)
}

export function penToSelection(): void {
  const doc = getDoc()
  if (!doc || !session.pen || session.pen.length < 2) return
  const mask = polygonMask(doc.width, doc.height, session.pen)
  combineSelection(mask, 'replace', 'pixels', null)
  session.pen = null
}

export function penToShape(): void {
  if (!session.pen || session.pen.length < 2) return
  addPathShape(session.pen, true)
  session.pen = null
}

function transformMove(point: Pt): void {
  if (!drag?.id) return
  const cx = drag.originX ?? 0
  const cy = drag.originY ?? 0
  const start = Math.hypot(drag.x0 - cx, drag.y0 - cy) || 1
  const now = Math.hypot(point.x - cx, point.y - cy) || 1
  const scale = now / start
  setLayerTransform(drag.id, {
    scaleX: (drag.scaleX ?? 1) * scale,
    scaleY: (drag.scaleY ?? 1) * scale,
    rotation: (drag.rotation ?? 0) + (Math.atan2(point.y - cy, point.x - cx) - Math.atan2(drag.y0 - cy, drag.x0 - cx)) * 180 / Math.PI,
  })
}

function applyRedEye(point: Pt): void {
  const captured = captureActive()
  if (!captured) return
  const placed = placedOf(captured.layer, captured.layer.canvas.width, captured.layer.canvas.height)
  const local = docToLocal(placed, point.x, point.y)
  const ctx = getCtx(captured.layer.canvas)
  const image = ctx.getImageData(0, 0, captured.layer.canvas.width, captured.layer.canvas.height)
  const changed = redEye(image.data, image.width, image.height, local.x, local.y, Math.max(8, options().size / 2))
  ctx.putImageData(image, 0, 0)
  finishRaster('Yeux rouges', captured.layer, captured.snap)
  if (!changed) message('Aucun œil rouge à cet endroit.', 'warn')
  redeye = false
}

function normalize(rect: { x: number; y: number; w: number; h: number }) {
  const x = Math.min(rect.x, rect.x + rect.w)
  const y = Math.min(rect.y, rect.y + rect.h)
  return { x, y, w: Math.abs(rect.w), h: Math.abs(rect.h) }
}

function hex(color: string): [number, number, number] {
  const h = color.replace('#', '')
  const n = Number.parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function nudge(dx: number, dy: number): void {
  const layer = activeLayer()
  if (!layer || layer.locked) return
  translateLayer(layer.id, layer.x + dx, layer.y + dy, { x: layer.x, y: layer.y })
}

export function resetTransient(): void {
  clearSession()
  drag = null
}

void cursor
void setTool
void fill
void eraseSelection
