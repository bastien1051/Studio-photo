import { applyAdjustment } from './adjust'
import { createCanvas, getCtx, withAlpha } from './bitmap'
import type { Doc, Layer, ShapeLayer, TextLayer } from './types'

const textCache = new WeakMap<TextLayer, { key: string; canvas: HTMLCanvasElement }>()
const shapeCache = new WeakMap<ShapeLayer, { key: string; canvas: HTMLCanvasElement }>()
let cacheCanvas: HTMLCanvasElement | null = null
let cacheVersion = -1
let cacheDoc: Doc | null = null

export function invalidateComposite(): void {
  cacheVersion = -1
}

export function getComposite(doc: Doc, force = false): HTMLCanvasElement {
  if (!force && cacheCanvas && cacheDoc === doc && cacheVersion === doc.version) return cacheCanvas
  cacheCanvas = renderDocument(doc)
  cacheDoc = doc
  cacheVersion = doc.version
  return cacheCanvas
}

export function renderDocument(doc: Doc): HTMLCanvasElement {
  const canvas = createCanvas(doc.width, doc.height)
  renderList(doc.layers, doc, getCtx(canvas))
  return canvas
}

export function cssFont(layer: TextLayer): string {
  return `${layer.fontStyle} ${layer.fontWeight} ${layer.fontSize}px "${layer.fontFamily}", sans-serif`
}

function renderList(layers: Layer[], doc: Doc, target: CanvasRenderingContext2D): void {
  let index = 0
  while (index < layers.length) {
    const layer = layers[index]
    if (!layer.visible) {
      index++
      continue
    }
    if (layer.kind === 'group') {
      const nested = createCanvas(doc.width, doc.height)
      renderList(layer.children, doc, getCtx(nested))
      paintPrepared(target, nested, layer.blend, layer.opacity, layer, doc)
      index++
      continue
    }
    if (layer.kind === 'adjustment' && !layer.clipping) {
      applyToContext(target, doc, layer.adjustment, layer.mask, layer.maskEnabled, layer.opacity)
      index++
      continue
    }
    const stack: Layer[] = [layer]
    let next = index + 1
    while (next < layers.length && layers[next].clipping && layers[next].kind !== 'group') stack.push(layers[next++])
    if (stack.length === 1) {
      const image = renderLayerImage(layer, doc)
      if (image) {
        target.save()
        target.globalCompositeOperation = layer.blend
        target.drawImage(image, 0, 0)
        target.restore()
      }
    } else {
      const buffer = createCanvas(doc.width, doc.height)
      const baseImage = renderLayerImage(stack[0], doc)
      const context = getCtx(buffer)
      if (baseImage) context.drawImage(baseImage, 0, 0)
      for (let itemIndex = 1; itemIndex < stack.length; itemIndex++) {
        const item = stack[itemIndex]
        if (!item.visible) continue
        if (item.kind === 'adjustment') {
          applyToContext(context, doc, item.adjustment, item.mask, item.maskEnabled, item.opacity)
          if (baseImage) {
            context.save()
            context.globalCompositeOperation = 'destination-in'
            context.drawImage(baseImage, 0, 0)
            context.restore()
          }
          continue
        }
        const image = renderLayerImage(item, doc)
        if (!image) continue
        const clipped = createCanvas(doc.width, doc.height)
        const clippedContext = getCtx(clipped)
        clippedContext.drawImage(image, 0, 0)
        if (baseImage) {
          clippedContext.globalCompositeOperation = 'destination-in'
          clippedContext.drawImage(baseImage, 0, 0)
        }
        context.save()
        context.globalCompositeOperation = item.blend
        context.drawImage(clipped, 0, 0)
        context.restore()
      }
      target.save()
      target.globalCompositeOperation = stack[0].blend
      target.drawImage(buffer, 0, 0)
      target.restore()
    }
    index = next
  }
}

function paintPrepared(
  target: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  blend: GlobalCompositeOperation,
  opacity: number,
  layer: Layer,
  doc: Doc,
): void {
  const prepared = createCanvas(doc.width, doc.height)
  const context = getCtx(prepared)
  context.save()
  context.globalAlpha = opacity
  context.drawImage(image, 0, 0)
  context.restore()
  if (layer.mask && layer.maskEnabled) {
    context.globalCompositeOperation = 'destination-in'
    context.drawImage(layer.mask, 0, 0)
  }
  target.save()
  target.globalCompositeOperation = blend
  target.drawImage(prepared, 0, 0)
  target.restore()
}

function applyToContext(
  target: CanvasRenderingContext2D,
  doc: Doc,
  adjustment: Extract<Layer, { kind: 'adjustment' }>['adjustment'],
  mask: HTMLCanvasElement | null,
  maskEnabled: boolean,
  opacity: number,
): void {
  const canvas = target.canvas
  const image = target.getImageData(0, 0, doc.width, doc.height)
  const before = opacity < 0.999 || (mask && maskEnabled) ? new Uint8ClampedArray(image.data) : null
  applyAdjustment(image.data, doc.width, doc.height, adjustment)
  if (before && opacity < 0.999) {
    for (let i = 0; i < image.data.length; i += 4) {
      for (let c = 0; c < 3; c++) image.data[i + c] = before[i + c] + (image.data[i + c] - before[i + c]) * opacity
    }
  }
  target.putImageData(image, 0, 0)
  if (mask && maskEnabled) {
    const masked = createCanvas(doc.width, doc.height)
    const context = getCtx(masked)
    context.putImageData(image, 0, 0)
    context.globalCompositeOperation = 'destination-in'
    context.drawImage(mask, 0, 0)
    if (before) {
      const restored = context.getImageData(0, 0, doc.width, doc.height)
      for (let i = 0; i < restored.data.length; i += 4) {
        const keep = restored.data[i + 3] / 255
        for (let c = 0; c < 4; c++) restored.data[i + c] = before[i + c] * (1 - keep) + restored.data[i + c] * keep
      }
      target.putImageData(restored, 0, 0)
    }
  }
}

export function renderLayerImage(layer: Layer, doc: Doc): HTMLCanvasElement | null {
  if (layer.kind === 'adjustment') return null
  if (layer.kind === 'group') {
    const nested = createCanvas(doc.width, doc.height)
    renderList(layer.children, doc, getCtx(nested))
    const out = createCanvas(doc.width, doc.height)
    const context = getCtx(out)
    context.globalAlpha = layer.opacity
    context.drawImage(nested, 0, 0)
    if (layer.mask && layer.maskEnabled) {
      context.globalCompositeOperation = 'destination-in'
      context.drawImage(layer.mask, 0, 0)
    }
    return out
  }
  const bitmap = layerBitmap(layer)
  if (!bitmap) return null
  const inner = createCanvas(doc.width, doc.height)
  paintLayer(getCtx(inner), layer, bitmap, doc.width, doc.height)
  if (layer.opacity >= 0.999) return inner
  const out = createCanvas(doc.width, doc.height)
  const context = getCtx(out)
  context.globalAlpha = layer.opacity
  context.drawImage(inner, 0, 0)
  return out
}

function layerBitmap(layer: Exclude<Layer, { kind: 'adjustment' | 'group' }>): HTMLCanvasElement | null {
  if (layer.kind === 'raster') return layer.canvas
  if (layer.kind === 'text') return textBitmap(layer)
  return shapeBitmap(layer)
}

function textBitmap(layer: TextLayer): HTMLCanvasElement {
  const key = `${layer.text}|${layer.fontFamily}|${layer.fontSize}|${layer.fontWeight}|${layer.fontStyle}|${layer.fill}|${layer.align}|${layer.textWidth}`
  const cached = textCache.get(layer)
  if (cached && cached.key === key) return cached.canvas
  const probe = createCanvas(1, 1)
  const probeContext = getCtx(probe)
  probeContext.font = cssFont(layer)
  const lines = (layer.text.length ? layer.text : ' ').split('\n')
  const measured = lines.map((line) => probeContext.measureText(line || ' ').width)
  const width = Math.max(4, Math.ceil(layer.textWidth > 0 ? layer.textWidth : Math.max(...measured, 4)))
  const lineHeight = Math.max(1, layer.fontSize * 1.25)
  const canvas = createCanvas(width + 8, Math.ceil(lines.length * lineHeight) + 8)
  const context = getCtx(canvas)
  context.font = cssFont(layer)
  context.fillStyle = layer.fill
  context.textBaseline = 'top'
  context.textAlign = layer.align
  const x = layer.align === 'center' ? canvas.width / 2 : layer.align === 'right' ? canvas.width - 4 : 4
  lines.forEach((line, lineIndex) => context.fillText(line, x, 4 + lineIndex * lineHeight))
  textCache.set(layer, { key, canvas })
  return canvas
}

function shapeBitmap(layer: ShapeLayer): HTMLCanvasElement {
  const key = JSON.stringify({
    shape: layer.shape,
    width: layer.width,
    height: layer.height,
    fill: layer.fill,
    stroke: layer.stroke,
    strokeWidth: layer.strokeWidth,
    path: layer.path,
    closed: layer.closed,
  })
  const cached = shapeCache.get(layer)
  if (cached && cached.key === key) return cached.canvas
  const pad = Math.ceil(layer.strokeWidth) + 2
  const canvas = createCanvas(Math.max(1, layer.width) + pad * 2, Math.max(1, layer.height) + pad * 2)
  const context = getCtx(canvas)
  context.translate(pad, pad)
  context.beginPath()
  if (layer.shape === 'ellipse') context.ellipse(layer.width / 2, layer.height / 2, Math.max(1, layer.width / 2), Math.max(1, layer.height / 2), 0, 0, Math.PI * 2)
  else if (layer.shape === 'line') {
    context.moveTo(0, layer.height / 2)
    context.lineTo(layer.width, layer.height / 2)
  } else if (layer.shape === 'path' && layer.path && layer.path.length) {
    const first = layer.path[0]
    context.moveTo(first.x, first.y)
    for (let i = 1; i < layer.path.length; i++) {
      const prev = layer.path[i - 1]
      const node = layer.path[i]
      context.bezierCurveTo(prev.outX, prev.outY, node.inX, node.inY, node.x, node.y)
    }
    if (layer.closed) {
      const last = layer.path[layer.path.length - 1]
      context.bezierCurveTo(last.outX, last.outY, first.inX, first.inY, first.x, first.y)
      context.closePath()
    }
  } else context.rect(0, 0, layer.width, layer.height)
  if (layer.shape !== 'line' && layer.fill !== 'transparent') {
    context.fillStyle = layer.fill
    context.fill()
  }
  if (layer.strokeWidth > 0 && layer.stroke !== 'transparent') {
    context.strokeStyle = layer.stroke
    context.lineWidth = layer.strokeWidth
    context.lineCap = 'round'
    context.stroke()
  }
  shapeCache.set(layer, { key, canvas })
  return canvas
}

function paintLayer(
  context: CanvasRenderingContext2D,
  layer: Exclude<Layer, { kind: 'adjustment' | 'group' }>,
  bitmap: HTMLCanvasElement,
  docWidth: number,
  docHeight: number,
): void {
  const styles = layer.styles
  if (styles.outerGlow) drawGlow(context, layer, bitmap, styles.outerGlow.color, styles.outerGlow.opacity, styles.outerGlow.size, 0, 0)
  if (styles.dropShadow) {
    const angle = styles.dropShadow.angle * Math.PI / 180
    drawGlow(
      context,
      layer,
      bitmap,
      styles.dropShadow.color,
      styles.dropShadow.opacity,
      styles.dropShadow.size,
      Math.cos(angle) * styles.dropShadow.distance,
      Math.sin(angle) * styles.dropShadow.distance,
    )
  }
  drawPlaced(context, layer, bitmap, 1)
  if (styles.stroke) drawStroke(context, layer, bitmap, styles.stroke)
  if (styles.colorOverlay) {
    context.save()
    context.globalCompositeOperation = 'source-atop'
    context.globalAlpha = styles.colorOverlay.opacity
    context.fillStyle = styles.colorOverlay.color
    context.fillRect(0, 0, docWidth, docHeight)
    context.restore()
  }
  if (styles.gradientOverlay) {
    const angle = styles.gradientOverlay.angle * Math.PI / 180
    const cx = docWidth / 2
    const cy = docHeight / 2
    const length = Math.max(docWidth, docHeight)
    const gradient = context.createLinearGradient(
      cx - Math.cos(angle) * length / 2,
      cy - Math.sin(angle) * length / 2,
      cx + Math.cos(angle) * length / 2,
      cy + Math.sin(angle) * length / 2,
    )
    gradient.addColorStop(0, styles.gradientOverlay.from)
    gradient.addColorStop(1, styles.gradientOverlay.to)
    context.save()
    context.globalCompositeOperation = 'source-atop'
    context.globalAlpha = styles.gradientOverlay.opacity
    context.fillStyle = gradient
    context.fillRect(0, 0, docWidth, docHeight)
    context.restore()
  }
  if (styles.bevel) {
    const angle = styles.bevel.angle * Math.PI / 180
    context.save()
    context.globalCompositeOperation = 'source-atop'
    context.shadowColor = 'rgba(255,255,255,0.65)'
    context.shadowBlur = styles.bevel.softness
    context.shadowOffsetX = -Math.cos(angle) * styles.bevel.size
    context.shadowOffsetY = -Math.sin(angle) * styles.bevel.size
    drawPlaced(context, layer, bitmap, 0.01)
    context.shadowColor = 'rgba(0,0,0,0.55)'
    context.shadowOffsetX = Math.cos(angle) * styles.bevel.size
    context.shadowOffsetY = Math.sin(angle) * styles.bevel.size
    drawPlaced(context, layer, bitmap, 0.01)
    context.restore()
  }
  if (styles.innerGlow) {
    context.save()
    context.globalCompositeOperation = 'source-atop'
    context.shadowColor = withAlpha(styles.innerGlow.color, styles.innerGlow.opacity)
    context.shadowBlur = styles.innerGlow.size
    drawPlaced(context, layer, bitmap, 0.01)
    context.restore()
  }
  if (layer.mask && layer.maskEnabled) {
    context.globalCompositeOperation = 'destination-in'
    context.drawImage(layer.mask, 0, 0)
  }
}

function drawPlaced(
  context: CanvasRenderingContext2D,
  layer: Exclude<Layer, { kind: 'adjustment' | 'group' }>,
  bitmap: HTMLCanvasElement,
  alpha: number,
): void {
  context.save()
  context.globalAlpha = alpha
  context.translate(layer.x, layer.y)
  context.rotate(layer.rotation * Math.PI / 180)
  context.scale(layer.scaleX, layer.scaleY)
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  context.restore()
}

function drawGlow(
  context: CanvasRenderingContext2D,
  layer: Exclude<Layer, { kind: 'adjustment' | 'group' }>,
  bitmap: HTMLCanvasElement,
  color: string,
  opacity: number,
  size: number,
  offsetX: number,
  offsetY: number,
): void {
  context.save()
  context.shadowColor = withAlpha(color, opacity)
  context.shadowBlur = size
  context.shadowOffsetX = offsetX
  context.shadowOffsetY = offsetY
  drawPlaced(context, layer, bitmap, 1)
  context.shadowColor = 'transparent'
  context.globalCompositeOperation = 'destination-out'
  drawPlaced(context, layer, bitmap, 1)
  context.restore()
}

function drawStroke(
  context: CanvasRenderingContext2D,
  layer: Exclude<Layer, { kind: 'adjustment' | 'group' }>,
  bitmap: HTMLCanvasElement,
  stroke: NonNullable<Layer['styles']['stroke']>,
): void {
  const tinted = createCanvas(bitmap.width, bitmap.height)
  const tint = getCtx(tinted)
  tint.drawImage(bitmap, 0, 0)
  tint.globalCompositeOperation = 'source-in'
  tint.fillStyle = stroke.color
  tint.fillRect(0, 0, tinted.width, tinted.height)
  const steps = Math.max(8, Math.round(stroke.size * 2))
  context.save()
  context.globalAlpha = stroke.opacity
  context.globalCompositeOperation = stroke.position === 'inside' ? 'source-atop' : 'destination-over'
  for (let step = 0; step < steps; step++) {
    const angle = step / steps * Math.PI * 2
    context.save()
    context.translate(Math.cos(angle) * stroke.size, Math.sin(angle) * stroke.size)
    drawPlaced(context, layer, tinted, 1)
    context.restore()
  }
  context.restore()
}

export function layerPixelSize(layer: Layer): { width: number; height: number } | null {
  if (layer.kind === 'raster') return { width: layer.canvas.width, height: layer.canvas.height }
  if (layer.kind === 'text') {
    const bitmap = textBitmap(layer)
    return { width: bitmap.width, height: bitmap.height }
  }
  if (layer.kind === 'shape') {
    const bitmap = shapeBitmap(layer)
    return { width: bitmap.width, height: bitmap.height }
  }
  return null
}
