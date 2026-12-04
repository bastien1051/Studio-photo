import { clamp } from './color'

export interface Point {
  x: number
  y: number
}

export function bilinear(data: Uint8ClampedArray, w: number, h: number, x: number, y: number): [number, number, number, number] {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return [0, 0, 0, 0]
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const tx = x - x0
  const ty = y - y0
  const i00 = (y0 * w + x0) * 4
  const i10 = (y0 * w + x1) * 4
  const i01 = (y1 * w + x0) * 4
  const i11 = (y1 * w + x1) * 4
  const sample = (channel: number) => {
    const a = data[i00 + channel] * (1 - tx) + data[i10 + channel] * tx
    const b = data[i01 + channel] * (1 - tx) + data[i11 + channel] * tx
    return a * (1 - ty) + b * ty
  }
  return [sample(0), sample(1), sample(2), sample(3)]
}

/** Homographie 3×3 (8 inconnues, h22 = 1) qui envoie src vers dst. */
export function homography(src: Point[], dst: Point[]): number[] | null {
  if (src.length < 4 || dst.length < 4) return null
  const a: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]
    const { x: u, y: v } = dst[i]
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    b.push(u)
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(v)
  }
  const h = solve(a, b)
  if (!h) return null
  h.push(1)
  return h
}

function solve(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length
  const m = matrix.map((row, i) => [...row, vector[i]])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row
    if (Math.abs(m[pivot][col]) < 1e-10) return null
    if (pivot !== col) {
      const swap = m[col]
      m[col] = m[pivot]
      m[pivot] = swap
    }
    const div = m[col][col]
    for (let k = col; k <= n; k++) m[col][k] /= div
    for (let row = 0; row < n; row++) {
      if (row === col) continue
      const factor = m[row][col]
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k]
    }
  }
  return m.map((row) => row[n])
}

export function applyH(h: number[], x: number, y: number): Point {
  const den = h[6] * x + h[7] * y + h[8]
  return {
    x: (h[0] * x + h[1] * y + h[2]) / den,
    y: (h[3] * x + h[4] * y + h[5]) / den,
  }
}

export function warp(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  map: (x: number, y: number) => Point,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dw * dh * 4)
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const p = map(x + 0.5, y + 0.5)
      const [r, g, b, a] = bilinear(src, sw, sh, p.x, p.y)
      const i = (y * dw + x) * 4
      out[i] = clamp(r)
      out[i + 1] = clamp(g)
      out[i + 2] = clamp(b)
      out[i + 3] = clamp(a)
    }
  }
  return out
}

export function lensDistort(src: Uint8ClampedArray, w: number, h: number, amount: number): Uint8ClampedArray {
  const k = amount / 100 * 0.45
  const cx = w / 2
  const cy = h / 2
  const scale = Math.max(w, h) / 2
  return warp(src, w, h, w, h, (x, y) => {
    const dx = (x - cx) / scale
    const dy = (y - cy) / scale
    const r2 = dx * dx + dy * dy
    const f = 1 + k * r2
    return { x: cx + dx * f * scale, y: cy + dy * f * scale }
  })
}

export function displace(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  dx: Float32Array,
  dy: Float32Array,
): Uint8ClampedArray {
  return warp(src, w, h, w, h, (x, y) => {
    const i = (Math.min(h - 1, Math.max(0, Math.floor(y))) * w) + Math.min(w - 1, Math.max(0, Math.floor(x)))
    return { x: x + dx[i], y: y + dy[i] }
  })
}

export function meshWarp(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  grid: Point[],
  cols: number,
  rows: number,
): Uint8ClampedArray {
  const gw = cols + 1
  return warp(src, w, h, w, h, (x, y) => {
    const gx = Math.min(cols - 1, Math.max(0, Math.floor(x / w * cols)))
    const gy = Math.min(rows - 1, Math.max(0, Math.floor(y / h * rows)))
    const tx = x / w * cols - gx
    const ty = y / h * rows - gy
    const i00 = gy * gw + gx
    const i10 = i00 + 1
    const i01 = i00 + gw
    const i11 = i01 + 1
    const p00 = grid[i00]
    const p10 = grid[i10]
    const p01 = grid[i01]
    const p11 = grid[i11]
    return {
      x: (p00.x * (1 - tx) + p10.x * tx) * (1 - ty) + (p01.x * (1 - tx) + p11.x * tx) * ty,
      y: (p00.y * (1 - tx) + p10.y * tx) * (1 - ty) + (p01.y * (1 - tx) + p11.y * tx) * ty,
    }
  })
}

export function identityGrid(w: number, h: number, cols: number, rows: number): Point[] {
  const points: Point[] = []
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= cols; x++) points.push({ x: (x / cols) * w, y: (y / rows) * h })
  }
  return points
}

export function rotatePoint(x: number, y: number, cx: number, cy: number, degrees: number): Point {
  const a = degrees * Math.PI / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  const dx = x - cx
  const dy = y - cy
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
}
