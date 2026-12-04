import { getCtx } from '../core/bitmap'
import { getComposite } from '../core/composite'
import { activeLayer, cursor, getDoc, isPainting, paintBase, selectionPixels } from '../core/editor'
import { session } from './session'

let view: HTMLCanvasElement
let overlay: HTMLCanvasElement
let stage: HTMLElement
let zoom = 1
let panX = 40
let panY = 40
let dpr = 1

export function mountViewport(parent: HTMLElement): void {
  stage = parent
  view = document.createElement('canvas')
  overlay = document.createElement('canvas')
  view.id = 'view'
  overlay.id = 'overlay'
  parent.append(view, overlay)
  const observer = new ResizeObserver(() => resize())
  observer.observe(parent)
  parent.addEventListener('wheel', (event) => {
    event.preventDefault()
    const rect = parent.getBoundingClientRect()
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
    setZoom(zoom * factor, event.clientX - rect.left, event.clientY - rect.top)
  }, { passive: false })
  resize()
}

function resize(): void {
  const rect = stage.getBoundingClientRect()
  dpr = Math.min(2, window.devicePixelRatio || 1)
  for (const canvas of [view, overlay]) {
    canvas.width = Math.max(1, Math.round(rect.width * dpr))
    canvas.height = Math.max(1, Math.round(rect.height * dpr))
  }
  paint()
}

export function viewSize(): { width: number; height: number } {
  const rect = stage.getBoundingClientRect()
  return { width: rect.width, height: rect.height }
}

export function getZoom(): number {
  return zoom
}

export function setZoom(next: number, anchorX?: number, anchorY?: number): void {
  const size = viewSize()
  const cx = anchorX ?? size.width / 2
  const cy = anchorY ?? size.height / 2
  const before = toDocPoint(cx, cy)
  zoom = Math.max(0.02, Math.min(32, next))
  panX = cx - before.x * zoom
  panY = cy - before.y * zoom
  paint()
}

export function zoomBy(factor: number, anchorX?: number, anchorY?: number): void {
  setZoom(zoom * factor, anchorX, anchorY)
}

export function panBy(dx: number, dy: number): void {
  panX += dx
  panY += dy
  paint()
}

export function fit(): void {
  const doc = getDoc()
  const size = viewSize()
  if (!doc || size.width < 20) return
  const pad = 48
  zoom = Math.min((size.width - pad) / doc.width, (size.height - pad) / doc.height)
  zoom = Math.max(0.02, Math.min(zoom, 8))
  panX = (size.width - doc.width * zoom) / 2
  panY = (size.height - doc.height * zoom) / 2
  paint()
}

export function toDoc(event: { clientX: number; clientY: number }): { x: number; y: number } {
  const rect = stage.getBoundingClientRect()
  return toDocPoint(event.clientX - rect.left, event.clientY - rect.top)
}

function toDocPoint(x: number, y: number): { x: number; y: number } {
  return { x: (x - panX) / zoom, y: (y - panY) / zoom }
}

export function toScreen(x: number, y: number): { x: number; y: number } {
  const rect = stage.getBoundingClientRect()
  return { x: rect.left + panX + x * zoom, y: rect.top + panY + y * zoom }
}

export function paint(): void {
  if (!view) return
  const ctx = getCtx(view)
  const over = getCtx(overlay)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  over.setTransform(dpr, 0, 0, dpr, 0, 0)
  const size = viewSize()
  ctx.clearRect(0, 0, size.width, size.height)
  over.clearRect(0, 0, size.width, size.height)
  drawChecker(ctx, size.width, size.height)
  const doc = getDoc()
  if (!doc) return
  ctx.save()
  ctx.translate(panX, panY)
  ctx.scale(zoom, zoom)
  ctx.imageSmoothingEnabled = zoom < 2
  const base = isPainting() ? paintBase() : null
  const layer = activeLayer()
  if (base && layer && layer.kind === 'raster') {
    ctx.drawImage(base, 0, 0)
    ctx.save()
    ctx.globalAlpha = layer.opacity
    ctx.globalCompositeOperation = layer.blend
    ctx.translate(layer.x, layer.y)
    ctx.rotate(layer.rotation * Math.PI / 180)
    ctx.scale(layer.scaleX, layer.scaleY)
    ctx.drawImage(layer.canvas, -layer.canvas.width / 2, -layer.canvas.height / 2)
    ctx.restore()
    if (layer.mask && layer.maskEnabled) {
      /* Le masque est réappliqué à la fin du trait ; l’aperçu montre le calque entier. */
    }
  } else ctx.drawImage(getComposite(doc), 0, 0)
  ctx.restore()
  drawOverlay(over, size.width, size.height)
}

function drawChecker(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#161616'
  ctx.fillRect(0, 0, width, height)
  const tile = 12
  ctx.fillStyle = '#222'
  for (let y = 0; y < height; y += tile) {
    for (let x = (Math.floor(y / tile) % 2) * tile; x < width; x += tile * 2) ctx.fillRect(x, y, tile, tile)
  }
}

function drawOverlay(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const doc = getDoc()
  if (!doc) return
  ctx.save()
  ctx.translate(panX, panY)
  ctx.scale(zoom, zoom)
  if (doc.showGrid) {
    ctx.beginPath()
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 1 / zoom
    for (let x = 0; x <= doc.width; x += doc.gridSize) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, doc.height)
    }
    for (let y = 0; y <= doc.height; y += doc.gridSize) {
      ctx.moveTo(0, y)
      ctx.lineTo(doc.width, y)
    }
    ctx.stroke()
  }
  if (doc.showGuides) {
    ctx.beginPath()
    ctx.strokeStyle = 'rgba(80, 190, 255, 0.85)'
    ctx.lineWidth = 1 / zoom
    for (const guide of doc.guides) {
      if (guide.axis === 'v') {
        ctx.moveTo(guide.pos, 0)
        ctx.lineTo(guide.pos, doc.height)
      } else {
        ctx.moveTo(0, guide.pos)
        ctx.lineTo(doc.width, guide.pos)
      }
    }
    ctx.stroke()
  }
  const sel = doc.selection
  if (sel) {
    ctx.save()
    ctx.drawImage(sel, 0, 0)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = 'rgba(70, 150, 255, 0.28)'
    ctx.fillRect(0, 0, doc.width, doc.height)
    ctx.restore()
    ctx.save()
    ctx.strokeStyle = '#7ecbff'
    ctx.lineWidth = 1 / zoom
    ctx.setLineDash([6 / zoom, 4 / zoom])
    ctx.lineDashOffset = (performance.now() / 40) % 20
    if (doc.selectionKind === 'rect' && doc.selectionRect) {
      const r = doc.selectionRect
      ctx.strokeRect(r.x, r.y, r.w, r.h)
    } else if (doc.selectionKind === 'ellipse' && doc.selectionRect) {
      const r = doc.selectionRect
      ctx.beginPath()
      ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.abs(r.w) / 2, Math.abs(r.h) / 2, 0, 0, Math.PI * 2)
      ctx.stroke()
    } else strokeMask(ctx, selectionPixels())
    ctx.restore()
    if (doc.selectionKind === 'rect' || doc.selectionKind === 'ellipse') scheduleAnts()
  }
  strokeRect(ctx, session.marquee, '#d0d0d0')
  strokeRect(ctx, session.crop, '#ffffff')
  strokeRect(ctx, session.shape, '#ffffff')
  if (session.lasso && session.lasso.length > 1) strokePoly(ctx, session.lasso, false)
  if (session.poly && session.poly.length) strokePoly(ctx, session.poly, false)
  if (session.gradient) {
    ctx.beginPath()
    ctx.moveTo(session.gradient.x0, session.gradient.y0)
    ctx.lineTo(session.gradient.x1, session.gradient.y1)
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1 / zoom
    ctx.stroke()
  }
  if (session.line) {
    ctx.beginPath()
    ctx.moveTo(session.line.x0, session.line.y0)
    ctx.lineTo(session.line.x1, session.line.y1)
    ctx.strokeStyle = '#ffe08a'
    ctx.lineWidth = 1 / zoom
    ctx.stroke()
  }
  if (session.quad) {
    ctx.beginPath()
    session.quad.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y))
    ctx.closePath()
    ctx.strokeStyle = '#ffe08a'
    ctx.lineWidth = 1 / zoom
    ctx.stroke()
    for (const point of session.quad) handle(ctx, point.x, point.y)
  }
  if (session.pen) {
    ctx.beginPath()
    session.pen.forEach((node, index) => index ? ctx.lineTo(node.x, node.y) : ctx.moveTo(node.x, node.y))
    ctx.strokeStyle = '#8fd0ff'
    ctx.lineWidth = 1 / zoom
    ctx.stroke()
    for (const node of session.pen) handle(ctx, node.x, node.y)
  }
  const point = cursor()
  ctx.restore()
  if (doc.showRulers) drawRulers(ctx, width, height)
  if (point) {
    const radius = (cursorReader() / 2) * zoom
    if (radius > 1) {
      ctx.beginPath()
      ctx.arc(panX + point.x * zoom, panY + point.y * zoom, radius, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }
  }


let antsFrame = 0

function scheduleAnts(): void {
  if (antsFrame) return
  antsFrame = requestAnimationFrame(() => {
    antsFrame = 0
    if (getDoc()?.selection) paintOverlay()
  })
}

function paintOverlay(): void {
  if (!overlay) return
  const over = getCtx(overlay)
  over.setTransform(dpr, 0, 0, dpr, 0, 0)
  const size = viewSize()
  over.clearRect(0, 0, size.width, size.height)
  drawOverlay(over, size.width, size.height)
}

function strokeMask(ctx: CanvasRenderingContext2D, mask: Uint8Array | null): void {
  const doc = getDoc()
  if (!doc || !mask) return
  ctx.beginPath()
  const step = Math.max(1, Math.round(2 / zoom))
  for (let y = step; y < doc.height - step; y += step * 2) {
    for (let x = step; x < doc.width - step; x += step * 2) {
      const i = y * doc.width + x
      if (mask[i] > 128 && (mask[i - step] < 128 || mask[i + step] < 128 || mask[i - step * doc.width] < 128)) {
        ctx.moveTo(x, y)
        ctx.lineTo(x + 0.8, y)
      }
    }
  }
  ctx.stroke()
}

function strokeRect(ctx: CanvasRenderingContext2D, rect: { x: number; y: number; w: number; h: number } | null, color: string): void {
  if (!rect) return
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1 / zoom
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h)
  if (rect === session.crop) {
    for (const [hx, hy] of cropHandles(rect)) handle(ctx, hx, hy)
  }
  ctx.restore()
}

function cropHandles(rect: { x: number; y: number; w: number; h: number }): [number, number][] {
  return [
    [rect.x, rect.y], [rect.x + rect.w / 2, rect.y], [rect.x + rect.w, rect.y],
    [rect.x, rect.y + rect.h / 2], [rect.x + rect.w, rect.y + rect.h / 2],
    [rect.x, rect.y + rect.h], [rect.x + rect.w / 2, rect.y + rect.h], [rect.x + rect.w, rect.y + rect.h],
  ]
}

function strokePoly(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[], close: boolean): void {
  ctx.beginPath()
  points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y))
  if (close) ctx.closePath()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1 / zoom
  ctx.stroke()
}

function handle(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const s = 4 / zoom
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = '#111'
  ctx.lineWidth = 1 / zoom
  ctx.fillRect(x - s, y - s, s * 2, s * 2)
  ctx.strokeRect(x - s, y - s, s * 2, s * 2)
}

function drawRulers(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#2a2a2a'
  ctx.fillRect(0, 0, width, 16)
  ctx.fillRect(0, 0, 16, height)
  ctx.fillStyle = '#9a9a9a'
  ctx.font = '9px sans-serif'
  const doc = getDoc()
  if (!doc) return
  const step = zoom > 2 ? 25 : zoom > 0.5 ? 50 : 100
  for (let x = Math.floor((-panX / zoom) / step) * step; x < doc.width + 200; x += step) {
    const sx = panX + x * zoom
    if (sx < 16 || sx > width) continue
    ctx.fillRect(sx, 12, 1, 4)
    ctx.fillText(String(Math.round(x)), sx + 2, 10)
  }
  for (let y = Math.floor((-panY / zoom) / step) * step; y < doc.height + 200; y += step) {
    const sy = panY + y * zoom
    if (sy < 16 || sy > height) continue
    ctx.fillRect(12, sy, 4, 1)
    ctx.fillText(String(Math.round(y)), 1, sy - 2)
  }
}

export function setCursorRadius(reader: () => number): void {
  cursorReader = reader
}

let cursorReader = () => 0
