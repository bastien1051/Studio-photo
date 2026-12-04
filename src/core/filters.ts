import { applyAdjustment, defaultAdjustment, type Adjustment } from './adjust'
import { clamp, luminance, smoothstep } from './color'

export type FilterName = 'blur' | 'sharpen' | 'unsharp' | 'noise' | 'denoise' | 'pixelate' | 'vignette' | 'emboss'

function boxesForGaussian(sigma: number, passes: number): number[] {
  const safe = Math.max(0.5, sigma)
  const wIdeal = Math.sqrt((12 * safe * safe) / passes + 1)
  let wl = Math.floor(wIdeal)
  if (wl % 2 === 0) wl--
  if (wl < 1) wl = 1
  const wu = wl + 2
  const mIdeal = (12 * safe * safe - passes * wl * wl - 4 * passes * wl - 3 * passes) / (-4 * wl - 4)
  const m = Math.round(mIdeal)
  const sizes: number[] = []
  for (let i = 0; i < passes; i++) sizes.push(i < m ? wl : wu)
  return sizes
}

function boxBlurChannel(src: Float32Array, w: number, h: number, radius: number, dst: Float32Array): void {
  const r = Math.max(0, radius)
  const tmp = new Float32Array(src.length)
  const prefix = new Float32Array(Math.max(w, h) + 1)
  if (r === 0) {
    dst.set(src)
    return
  }
  for (let y = 0; y < h; y++) {
    const row = y * w
    prefix[0] = 0
    for (let x = 0; x < w; x++) prefix[x + 1] = prefix[x] + src[row + x]
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r)
      const x1 = Math.min(w - 1, x + r)
      tmp[row + x] = (prefix[x1 + 1] - prefix[x0]) / (x1 - x0 + 1)
    }
  }
  for (let x = 0; x < w; x++) {
    prefix[0] = 0
    for (let y = 0; y < h; y++) prefix[y + 1] = prefix[y] + tmp[y * w + x]
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r)
      const y1 = Math.min(h - 1, y + r)
      dst[y * w + x] = (prefix[y1 + 1] - prefix[y0]) / (y1 - y0 + 1)
    }
  }
}

function split(data: Uint8ClampedArray, w: number, h: number, premultiply: boolean): Float32Array[] {
  const n = w * h
  const channels = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const alpha = data[p + 3] / 255
    channels[3][i] = data[p + 3]
    for (let c = 0; c < 3; c++) channels[c][i] = premultiply ? data[p + c] * alpha : data[p + c]
  }
  return channels
}

function join(channels: Float32Array[], data: Uint8ClampedArray, premultiply: boolean): void {
  const n = channels[0].length
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const alpha = channels[3][i]
    data[p + 3] = clamp(alpha)
    const scale = premultiply && alpha > 0 ? 255 / alpha : 1
    for (let c = 0; c < 3; c++) data[p + c] = clamp(channels[c][i] * scale)
  }
}

export function gaussianBlur(data: Uint8ClampedArray, w: number, h: number, radius: number): void {
  if (radius <= 0.2) return
  const channels = split(data, w, h, true)
  const sizes = boxesForGaussian(radius, 3)
  const tmp = new Float32Array(w * h)
  for (const channel of channels) {
    for (const size of sizes) {
      const rad = Math.max(0, (size - 1) >> 1)
      boxBlurChannel(channel, w, h, rad, tmp)
      channel.set(tmp)
    }
  }
  join(channels, data, true)
}

export function blurMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const src = new Float32Array(mask.length)
  for (let i = 0; i < mask.length; i++) src[i] = mask[i]
  const out = new Float32Array(mask.length)
  const sizes = boxesForGaussian(Math.max(0.5, radius), 3)
  const tmp = new Float32Array(mask.length)
  out.set(src)
  for (const size of sizes) {
    boxBlurChannel(out, w, h, Math.max(0, (size - 1) >> 1), tmp)
    out.set(tmp)
  }
  const result = new Uint8Array(mask.length)
  for (let i = 0; i < result.length; i++) result[i] = clamp(Math.round(out[i]))
  return result
}

export function sharpen(data: Uint8ClampedArray, w: number, h: number, amount: number): void {
  const src = new Uint8ClampedArray(data)
  const a = amount
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        let acc = src[i + c] * (1 + 4 * a)
        const neighbors = [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ]
        for (const [nx, ny] of neighbors) {
          const cx = Math.min(w - 1, Math.max(0, nx))
          const cy = Math.min(h - 1, Math.max(0, ny))
          acc -= src[(cy * w + cx) * 4 + c] * a
        }
        data[i + c] = clamp(acc)
      }
    }
  }
}

export function unsharpMask(data: Uint8ClampedArray, w: number, h: number, radius: number, amount: number, threshold: number): void {
  const src = new Uint8ClampedArray(data)
  gaussianBlur(data, w, h, radius)
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const diff = src[i + c] - data[i + c]
      data[i + c] = Math.abs(diff) < threshold ? src[i + c] : clamp(src[i + c] + diff * amount)
    }
    data[i + 3] = src[i + 3]
  }
}

export function addNoise(data: Uint8ClampedArray, _w: number, _h: number, amount: number, mono: boolean): void {
  const amp = amount * 2.55
  for (let i = 0; i < data.length; i += 4) {
    if (mono) {
      const n = (Math.random() - 0.5) * amp
      data[i] = clamp(data[i] + n)
      data[i + 1] = clamp(data[i + 1] + n)
      data[i + 2] = clamp(data[i + 2] + n)
    } else {
      data[i] = clamp(data[i] + (Math.random() - 0.5) * amp)
      data[i + 1] = clamp(data[i + 1] + (Math.random() - 0.5) * amp)
      data[i + 2] = clamp(data[i + 2] + (Math.random() - 0.5) * amp)
    }
  }
}

export function denoise(data: Uint8ClampedArray, w: number, h: number, radius: number): void {
  const src = new Uint8ClampedArray(data)
  const r = Math.max(1, Math.min(3, Math.round(radius)))
  const spatial = r * r
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      let sr = 0
      let sg = 0
      let sb = 0
      let sa = 0
      let sw = 0
      for (let oy = -r; oy <= r; oy++) {
        const yy = y + oy
        if (yy < 0 || yy >= h) continue
        for (let ox = -r; ox <= r; ox++) {
          const xx = x + ox
          if (xx < 0 || xx >= w) continue
          const j = (yy * w + xx) * 4
          const dr = src[j] - src[i]
          const dg = src[j + 1] - src[i + 1]
          const db = src[j + 2] - src[i + 2]
          const color = (dr * dr + dg * dg + db * db) / (3 * 35 * 35)
          const dist = (ox * ox + oy * oy) / spatial
          const weight = Math.exp(-dist - color)
          sr += src[j] * weight
          sg += src[j + 1] * weight
          sb += src[j + 2] * weight
          sa += src[j + 3] * weight
          sw += weight
        }
      }
      data[i] = clamp(sr / sw)
      data[i + 1] = clamp(sg / sw)
      data[i + 2] = clamp(sb / sw)
      data[i + 3] = clamp(sa / sw)
    }
  }
}

export function pixelate(data: Uint8ClampedArray, w: number, h: number, size: number): void {
  const block = Math.max(2, Math.round(size))
  for (let y = 0; y < h; y += block) {
    for (let x = 0; x < w; x += block) {
      let sr = 0
      let sg = 0
      let sb = 0
      let sa = 0
      let n = 0
      const y1 = Math.min(h, y + block)
      const x1 = Math.min(w, x + block)
      for (let yy = y; yy < y1; yy++) {
        for (let xx = x; xx < x1; xx++) {
          const i = (yy * w + xx) * 4
          sr += data[i]
          sg += data[i + 1]
          sb += data[i + 2]
          sa += data[i + 3]
          n++
        }
      }
      const r = sr / n
      const g = sg / n
      const b = sb / n
      const a = sa / n
      for (let yy = y; yy < y1; yy++) {
        for (let xx = x; xx < x1; xx++) {
          const i = (yy * w + xx) * 4
          data[i] = r
          data[i + 1] = g
          data[i + 2] = b
          data[i + 3] = a
        }
      }
    }
  }
}

export function vignette(data: Uint8ClampedArray, w: number, h: number, amount: number, softness: number): void {
  const cx = (w - 1) / 2
  const cy = (h - 1) / 2
  const maxR = Math.sqrt(cx * cx + cy * cy)
  const strength = clamp(amount, 0, 100) / 100
  const soft = clamp(softness, 1, 100) / 100
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / maxR
      const dy = (y - cy) / maxR
      const d = Math.sqrt(dx * dx + dy * dy)
      const shade = smoothstep(1 - strength, 1 - strength + soft, d)
      const i = (y * w + x) * 4
      const keep = 1 - shade * strength
      data[i] = clamp(data[i] * keep)
      data[i + 1] = clamp(data[i + 1] * keep)
      data[i + 2] = clamp(data[i + 2] * keep)
    }
  }
}

export function emboss(data: Uint8ClampedArray, w: number, h: number, strength: number): void {
  const src = new Uint8ClampedArray(data)
  const k = strength
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sample = (xx: number, yy: number, c: number) => {
        const cx = Math.min(w - 1, Math.max(0, xx))
        const cy = Math.min(h - 1, Math.max(0, yy))
        return src[(cy * w + cx) * 4 + c]
      }
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        const v = sample(x - 1, y - 1, c) * -2 + sample(x, y - 1, c) * -1
          + sample(x - 1, y, c) * -1 + sample(x, y, c)
          + sample(x + 1, y, c) + sample(x, y + 1, c)
          + sample(x + 1, y + 1, c) * 2
        data[i + c] = clamp(128 + v * k * 0.25)
      }
    }
  }
}

export function applyFilter(data: Uint8ClampedArray, w: number, h: number, name: FilterName, params: Record<string, number | boolean>): void {
  switch (name) {
    case 'blur': return gaussianBlur(data, w, h, Number(params.radius ?? 4))
    case 'sharpen': return sharpen(data, w, h, Number(params.amount ?? 0.6))
    case 'unsharp': return unsharpMask(data, w, h, Number(params.radius ?? 2), Number(params.amount ?? 1.2), Number(params.threshold ?? 2))
    case 'noise': return addNoise(data, w, h, Number(params.amount ?? 12), Boolean(params.mono))
    case 'denoise': return denoise(data, w, h, Number(params.radius ?? 1))
    case 'pixelate': return pixelate(data, w, h, Number(params.size ?? 8))
    case 'vignette': return vignette(data, w, h, Number(params.amount ?? 60), Number(params.softness ?? 50))
    case 'emboss': return emboss(data, w, h, Number(params.strength ?? 1))
  }
}

export type LookName = 'eclat' | 'mat' | 'nb' | 'sepia' | 'cinema' | 'chaud' | 'froid' | 'doux' | 'net'

export function lookLabel(name: LookName): string {
  switch (name) {
    case 'eclat': return 'Éclat'
    case 'mat': return 'Mat'
    case 'nb': return 'Noir et blanc'
    case 'sepia': return 'Sépia'
    case 'cinema': return 'Cinéma'
    case 'chaud': return 'Chaud'
    case 'froid': return 'Froid'
    case 'doux': return 'Doux'
    case 'net': return 'Netteté légère'
  }
}

export function applyLook(data: Uint8ClampedArray, w: number, h: number, name: LookName): void {
  const run = (adjustment: Adjustment) => applyAdjustment(data, w, h, adjustment)
  switch (name) {
    case 'eclat':
      run({ type: 'brightness-contrast', brightness: 8, contrast: 18 })
      run({ type: 'vibrance', vibrance: 30, saturation: 8 })
      return
    case 'mat': {
      const levels = defaultAdjustment('levels')
      if (levels.type === 'levels') levels.rgb.outBlack = 22
      run(levels)
      run({ type: 'brightness-contrast', brightness: 4, contrast: -12 })
      run({ type: 'vibrance', vibrance: -10, saturation: -12 })
      return
    }
    case 'nb':
      run(defaultAdjustment('black-white'))
      return
    case 'sepia':
      run({ type: 'sepia', amount: 85 })
      return
    case 'cinema':
      run({ type: 'color-balance', shadows: [-18, 0, 22], midtones: [0, 0, 6], highlights: [22, 6, -18] })
      run({ type: 'brightness-contrast', brightness: 2, contrast: 12 })
      return
    case 'chaud':
      run({ type: 'temperature', temperature: 38, tint: 4 })
      return
    case 'froid':
      run({ type: 'temperature', temperature: -38, tint: -2 })
      return
    case 'doux':
      gaussianBlur(data, w, h, 0.8)
      run({ type: 'brightness-contrast', brightness: 6, contrast: -8 })
      return
    case 'net':
      unsharpMask(data, w, h, 1.2, 0.8, 1)
  }
}

export function redEye(data: Uint8ClampedArray, w: number, h: number, cx: number, cy: number, radius: number): number {
  let changed = 0
  const r2 = radius * radius
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy > r2) continue
      const i = (y * w + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      if (r > 80 && r > g * 1.35 && r > b * 1.35) {
        const neutral = (g + b) / 2
        data[i] = clamp(neutral + (r - neutral) * 0.15)
        changed++
      }
    }
  }
  return changed
}

export { luminance }
