import { blurMask } from './filters'

export type SelectMode = 'replace' | 'add' | 'subtract' | 'intersect'

export function colorDistance(data: Uint8ClampedArray, index: number, r: number, g: number, b: number): number {
  const dr = data[index] - r
  const dg = data[index + 1] - g
  const db = data[index + 2] - b
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

export function floodSelect(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  tolerance: number,
  contiguous: boolean,
): Uint8Array {
  const mask = new Uint8Array(w * h)
  const sx = Math.min(w - 1, Math.max(0, Math.floor(x)))
  const sy = Math.min(h - 1, Math.max(0, Math.floor(y)))
  const origin = (sy * w + sx) * 4
  const tr = data[origin]
  const tg = data[origin + 1]
  const tb = data[origin + 2]
  const limit = tolerance * Math.sqrt(3)
  const matches = (pixel: number) => colorDistance(data, pixel * 4, tr, tg, tb) <= limit
  if (!contiguous) {
    for (let i = 0; i < w * h; i++) if (matches(i)) mask[i] = 255
    return mask
  }
  const seen = new Uint8Array(w * h)
  const stack = [sy * w + sx]
  while (stack.length) {
    const p = stack.pop() as number
    if (seen[p]) continue
    seen[p] = 1
    if (!matches(p)) continue
    const px = p % w
    let left = px
    let right = px
    while (left > 0 && matches(p - (px - left) - 1)) left--
    while (right < w - 1 && matches(p + (right - px) + 1)) right++
    for (let xx = left; xx <= right; xx++) {
      const q = p - px + xx
      mask[q] = 255
      seen[q] = 1
      const py = (q / w) | 0
      if (py > 0) {
        const up = q - w
        if (!seen[up]) stack.push(up)
      }
      if (py < h - 1) {
        const down = q + w
        if (!seen[down]) stack.push(down)
      }
    }
  }
  return mask
}

export function combineMasks(base: Uint8Array | null, next: Uint8Array, mode: SelectMode): Uint8Array {
  if (!base || mode === 'replace') return next
  const out = new Uint8Array(next.length)
  for (let i = 0; i < next.length; i++) {
    const a = base[i]
    const b = next[i]
    if (mode === 'add') out[i] = Math.max(a, b)
    else if (mode === 'subtract') out[i] = b > 127 ? 0 : a
    else out[i] = Math.min(a, b)
  }
  return out
}

export function invertMask(mask: Uint8Array | null, length: number): Uint8Array {
  const out = new Uint8Array(length)
  if (!mask) {
    out.fill(255)
    return out
  }
  for (let i = 0; i < length; i++) out[i] = 255 - mask[i]
  return out
}

export function featherMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return mask
  return blurMask(mask, w, h, radius)
}

export function shiftMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius === 0) return mask
  const r = Math.abs(Math.round(radius))
  const out = new Uint8Array(mask.length)
  const dilate = radius > 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let value = dilate ? 0 : 255
      for (let oy = -r; oy <= r; oy++) {
        const yy = y + oy
        if (yy < 0 || yy >= h) continue
        for (let ox = -r; ox <= r; ox++) {
          const xx = x + ox
          if (xx < 0 || xx >= w) continue
          const sample = mask[yy * w + xx]
          value = dilate ? Math.max(value, sample) : Math.min(value, sample)
        }
      }
      out[y * w + x] = value
    }
  }
  return out
}

export function contrastMask(mask: Uint8Array, amount: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  const factor = 1 + amount / 50
  for (let i = 0; i < mask.length; i++) out[i] = Math.max(0, Math.min(255, Math.round((mask[i] - 128) * factor + 128)))
  return out
}

export function maskBounds(mask: Uint8Array, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] > 8) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < minX) return null
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

export function rectMask(w: number, h: number, x: number, y: number, rw: number, rh: number): Uint8Array {
  const mask = new Uint8Array(w * h)
  const x0 = Math.max(0, Math.floor(Math.min(x, x + rw)))
  const y0 = Math.max(0, Math.floor(Math.min(y, y + rh)))
  const x1 = Math.min(w, Math.ceil(Math.max(x, x + rw)))
  const y1 = Math.min(h, Math.ceil(Math.max(y, y + rh)))
  for (let yy = y0; yy < y1; yy++) mask.fill(255, yy * w + x0, yy * w + x1)
  return mask
}

export function ellipseMask(w: number, h: number, x: number, y: number, rw: number, rh: number): Uint8Array {
  const mask = new Uint8Array(w * h)
  const cx = x + rw / 2
  const cy = y + rh / 2
  const rx = Math.abs(rw) / 2
  const ry = Math.abs(rh) / 2
  if (rx < 0.5 || ry < 0.5) return mask
  const x0 = Math.max(0, Math.floor(cx - rx))
  const y0 = Math.max(0, Math.floor(cy - ry))
  const x1 = Math.min(w - 1, Math.ceil(cx + rx))
  const y1 = Math.min(h - 1, Math.ceil(cy + ry))
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const dx = (xx + 0.5 - cx) / rx
      const dy = (yy + 0.5 - cy) / ry
      if (dx * dx + dy * dy <= 1) mask[yy * w + xx] = 255
    }
  }
  return mask
}

export function polygonMask(w: number, h: number, points: { x: number; y: number }[]): Uint8Array {
  const mask = new Uint8Array(w * h)
  if (points.length < 3) return mask
  let minY = h
  let maxY = 0
  for (const point of points) {
    minY = Math.min(minY, point.y)
    maxY = Math.max(maxY, point.y)
  }
  const y0 = Math.max(0, Math.floor(minY))
  const y1 = Math.min(h - 1, Math.ceil(maxY))
  for (let y = y0; y <= y1; y++) {
    const nodes: number[] = []
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const pi = points[i]
      const pj = points[j]
      if ((pi.y < y && pj.y >= y) || (pj.y < y && pi.y >= y)) {
        const x = pi.x + (y - pi.y) / (pj.y - pi.y) * (pj.x - pi.x)
        nodes.push(x)
      }
    }
    nodes.sort((a, b) => a - b)
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(nodes[i]))
      const x1 = Math.min(w - 1, Math.floor(nodes[i + 1]))
      for (let x = x0; x <= x1; x++) mask[y * w + x] = 255
    }
  }
  return mask
}

export function selectionModifier(event: { shiftKey: boolean; altKey: boolean }): SelectMode {
  if (event.shiftKey && event.altKey) return 'intersect'
  if (event.shiftKey) return 'add'
  if (event.altKey) return 'subtract'
  return 'replace'
}
