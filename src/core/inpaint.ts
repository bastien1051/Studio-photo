import { clamp } from './color'

/** Remplissage par diffusion (variante de Telea) limité au rectangle du trou. */
export function inpaint(data: Uint8ClampedArray, w: number, h: number, hole: Uint8Array, radius = 5): void {
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (hole[y * w + x]) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return
  const pad = Math.max(2, radius + 1)
  const x0 = Math.max(0, minX - pad)
  const y0 = Math.max(0, minY - pad)
  const x1 = Math.min(w - 1, maxX + pad)
  const y1 = Math.min(h - 1, maxY + pad)
  const rw = x1 - x0 + 1
  const rh = y1 - y0 + 1
  const region = new Uint8ClampedArray(rw * rh * 4)
  const mask = new Uint8Array(rw * rh)
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const src = ((y + y0) * w + (x + x0)) * 4
      const dst = (y * rw + x) * 4
      region[dst] = data[src]
      region[dst + 1] = data[src + 1]
      region[dst + 2] = data[src + 2]
      region[dst + 3] = data[src + 3]
      mask[y * rw + x] = hole[(y + y0) * w + (x + x0)] ? 1 : 0
    }
  }
  fillRegion(region, rw, rh, mask, radius)
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      if (!mask[y * rw + x]) continue
      const src = (y * rw + x) * 4
      const dst = ((y + y0) * w + (x + x0)) * 4
      data[dst] = region[src]
      data[dst + 1] = region[src + 1]
      data[dst + 2] = region[src + 2]
      data[dst + 3] = region[src + 3]
    }
  }
}

function fillRegion(data: Uint8ClampedArray, w: number, h: number, hole: Uint8Array, radius: number): void {
  const state = new Uint8Array(w * h)
  const queue: number[] = []
  for (let i = 0; i < hole.length; i++) state[i] = hole[i] ? 0 : 2
  const tryQueue = (index: number) => {
    if (state[index] !== 0) return
    const x = index % w
    const y = (index / w) | 0
    const known = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return false
      return state[ny * w + nx] === 2
    }
    if (known(x - 1, y) || known(x + 1, y) || known(x, y - 1) || known(x, y + 1)) {
      state[index] = 1
      queue.push(index)
    }
  }
  for (let i = 0; i < hole.length; i++) if (hole[i]) tryQueue(i)
  const r = Math.max(1, radius)
  let head = 0
  while (head < queue.length) {
    const index = queue[head++]
    const x = index % w
    const y = (index / w) | 0
    let sr = 0
    let sg = 0
    let sb = 0
    let sa = 0
    let sw = 0
    for (let oy = -r; oy <= r; oy++) {
      const yy = y + oy
      if (yy < 0 || yy >= h) continue
      for (let ox = -r; ox <= r; ox++) {
        if (ox === 0 && oy === 0) continue
        const xx = x + ox
        if (xx < 0 || xx >= w) continue
        const n = yy * w + xx
        if (state[n] !== 2) continue
        const dist2 = ox * ox + oy * oy
        const weight = 1 / dist2
        const p = n * 4
        sr += data[p] * weight
        sg += data[p + 1] * weight
        sb += data[p + 2] * weight
        sa += data[p + 3] * weight
        sw += weight
      }
    }
    const p = index * 4
    if (sw > 0) {
      data[p] = clamp(sr / sw)
      data[p + 1] = clamp(sg / sw)
      data[p + 2] = clamp(sb / sw)
      data[p + 3] = clamp(sa / sw)
    }
    state[index] = 2
    if (x > 0) tryQueue(index - 1)
    if (x < w - 1) tryQueue(index + 1)
    if (y > 0) tryQueue(index - w)
    if (y < h - 1) tryQueue(index + w)
  }
}
