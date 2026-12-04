import type { Layer, RasterLayer } from './types'

export interface Snap {
  canvas: HTMLCanvasElement
  x: number
  y: number
  scaleX: number
  scaleY: number
  rotation: number
}

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}

export function getCtx(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Contexte canvas indisponible')
  return context
}

export function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = createCanvas(source.width, source.height)
  getCtx(copy).drawImage(source, 0, 0)
  return copy
}

export function copyInto(target: HTMLCanvasElement, source: HTMLCanvasElement): void {
  if (target.width !== source.width || target.height !== source.height) {
    target.width = source.width
    target.height = source.height
  }
  const context = getCtx(target)
  context.clearRect(0, 0, target.width, target.height)
  context.drawImage(source, 0, 0)
}

export function fillCanvas(canvas: HTMLCanvasElement, color: string): void {
  const context = getCtx(canvas)
  context.clearRect(0, 0, canvas.width, canvas.height)
  if (color !== 'transparent') {
    context.fillStyle = color
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('Export PNG impossible'))
        return
      }
      resolve(new Uint8Array(await blob.arrayBuffer()))
    }, 'image/png')
  })
}

export function pngToCanvas(bytes: Uint8Array): Promise<HTMLCanvasElement> {
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  const blob = new Blob([copy], { type: 'image/png' })
  const url = URL.createObjectURL(blob)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = createCanvas(image.naturalWidth, image.naturalHeight)
      getCtx(canvas).drawImage(image, 0, 0)
      URL.revokeObjectURL(url)
      resolve(canvas)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Image illisible'))
    }
    image.src = url
  })
}

export function loadImageFile(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = createCanvas(image.naturalWidth || image.width, image.naturalHeight || image.height)
      getCtx(canvas).drawImage(image, 0, 0)
      URL.revokeObjectURL(url)
      resolve(canvas)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Impossible de lire cette image'))
    }
    image.src = url
  })
}

export function maskFromAlpha(canvas: HTMLCanvasElement): Uint8Array {
  const context = getCtx(canvas)
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  const mask = new Uint8Array(canvas.width * canvas.height)
  for (let i = 0, p = 3; i < mask.length; i++, p += 4) mask[i] = image.data[p]
  return mask
}

export function canvasFromMask(mask: Uint8Array, width: number, height: number): HTMLCanvasElement {
  const canvas = createCanvas(width, height)
  const context = getCtx(canvas)
  const image = context.createImageData(width, height)
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    image.data[p] = 255
    image.data[p + 1] = 255
    image.data[p + 2] = 255
    image.data[p + 3] = mask[i]
  }
  context.putImageData(image, 0, 0)
  return canvas
}

export function capture(layer: RasterLayer): Snap {
  return {
    canvas: cloneCanvas(layer.canvas),
    x: layer.x,
    y: layer.y,
    scaleX: layer.scaleX,
    scaleY: layer.scaleY,
    rotation: layer.rotation,
  }
}

export function restoreSnap(layer: RasterLayer, snap: Snap): void {
  copyInto(layer.canvas, snap.canvas)
  layer.x = snap.x
  layer.y = snap.y
  layer.scaleX = snap.scaleX
  layer.scaleY = snap.scaleY
  layer.rotation = snap.rotation
}

export interface Placed {
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
  width: number
  height: number
}

export function placedOf(layer: Layer, width: number, height: number): Placed {
  return {
    x: layer.x,
    y: layer.y,
    rotation: layer.rotation,
    scaleX: layer.scaleX,
    scaleY: layer.scaleY,
    width,
    height,
  }
}

export function docToLocal(placed: Placed, x: number, y: number): { x: number; y: number } {
  const dx = x - placed.x
  const dy = y - placed.y
  const angle = -placed.rotation * Math.PI / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const rx = dx * cos - dy * sin
  const ry = dx * sin + dy * cos
  return {
    x: rx / (placed.scaleX || 1) + placed.width / 2,
    y: ry / (placed.scaleY || 1) + placed.height / 2,
  }
}

export function localToDoc(placed: Placed, x: number, y: number): { x: number; y: number } {
  const dx = (x - placed.width / 2) * placed.scaleX
  const dy = (y - placed.height / 2) * placed.scaleY
  const angle = placed.rotation * Math.PI / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return {
    x: placed.x + dx * cos - dy * sin,
    y: placed.y + dx * sin + dy * cos,
  }
}

export function isDocAligned(placed: Placed, docWidth: number, docHeight: number): boolean {
  return placed.width === docWidth
    && placed.height === docHeight
    && Math.abs(placed.x - docWidth / 2) < 0.01
    && Math.abs(placed.y - docHeight / 2) < 0.01
    && Math.abs(placed.scaleX - 1) < 0.0001
    && Math.abs(placed.scaleY - 1) < 0.0001
    && Math.abs(placed.rotation) < 0.001
}

/** Décale le centre pour que les anciens pixels restent en place après un agrandissement. */
export function growShift(left: number, right: number, top: number, bottom: number): { x: number; y: number } {
  return { x: (left - right) / 2, y: (top - bottom) / 2 }
}

export function growRaster(layer: RasterLayer, localX: number, localY: number, margin = 48): void {
  const canvas = layer.canvas
  let left = 0
  let top = 0
  let right = 0
  let bottom = 0
  if (localX < margin) left = Math.ceil(margin - localX)
  if (localY < margin) top = Math.ceil(margin - localY)
  if (localX > canvas.width - margin) right = Math.ceil(localX - (canvas.width - margin))
  if (localY > canvas.height - margin) bottom = Math.ceil(localY - (canvas.height - margin))
  if (!left && !top && !right && !bottom) return
  const next = createCanvas(canvas.width + left + right, canvas.height + top + bottom)
  getCtx(next).drawImage(canvas, left, top)
  const shift = growShift(left, right, top, bottom)
  const angle = layer.rotation * Math.PI / 180
  const sx = shift.x * layer.scaleX
  const sy = shift.y * layer.scaleY
  layer.x -= sx * Math.cos(angle) - sy * Math.sin(angle)
  layer.y -= sx * Math.sin(angle) + sy * Math.cos(angle)
  copyInto(canvas, next)
}

export function drawDab(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
  hardness: number,
  erase: boolean,
): void {
  const r = Math.max(0.5, radius)
  const inner = Math.max(0, Math.min(0.99, hardness)) * r
  const gradient = context.createRadialGradient(x, y, inner, x, y, r)
  const rgb = color.startsWith('#') ? hexChannels(color) : '0,0,0'
  gradient.addColorStop(0, `rgba(${rgb},${alpha})`)
  gradient.addColorStop(1, `rgba(${rgb},0)`)
  context.save()
  context.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
  context.fillStyle = gradient
  context.beginPath()
  context.arc(x, y, r, 0, Math.PI * 2)
  context.fill()
  context.restore()
}

function hexChannels(hex: string): string {
  const h = hex.replace('#', '')
  const n = Number.parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`
}

export function stampSegment(
  context: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  spacing: number,
  draw: (x: number, y: number) => void,
): { x: number; y: number } {
  const dx = x1 - x0
  const dy = y1 - y0
  const dist = Math.hypot(dx, dy)
  const step = Math.max(0.5, spacing)
  if (dist < step) return { x: x0, y: y0 }
  const n = Math.floor(dist / step)
  for (let i = 1; i <= n; i++) {
    const t = (i * step) / dist
    draw(x0 + dx * t, y0 + dy * t)
  }
  const left = dist - n * step
  return { x: x1 - dx * (left / dist), y: y1 - dy * (left / dist) }
}

export function withAlpha(color: string, opacity: number): string {
  const rgb = hexChannels(color)
  return `rgba(${rgb},${opacity})`
}
