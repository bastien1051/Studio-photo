import { clamp, clamp01, hexToRgb, hslToRgb, luminance, rgbToHsl, smoothstep } from './color'

export interface LevelsChannel {
  inBlack: number
  inWhite: number
  gamma: number
  outBlack: number
  outWhite: number
}

export interface CurvePoint {
  x: number
  y: number
}

export type ColorRange = 'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas' | 'whites' | 'neutrals' | 'blacks'

export type Adjustment =
  | { type: 'brightness-contrast'; brightness: number; contrast: number }
  | { type: 'levels'; rgb: LevelsChannel; r: LevelsChannel; g: LevelsChannel; b: LevelsChannel }
  | { type: 'curves'; rgb: CurvePoint[]; r: CurvePoint[]; g: CurvePoint[]; b: CurvePoint[] }
  | { type: 'hue-saturation'; hue: number; saturation: number; lightness: number }
  | { type: 'color-balance'; shadows: [number, number, number]; midtones: [number, number, number]; highlights: [number, number, number] }
  | { type: 'exposure'; exposure: number; offset: number; gamma: number }
  | { type: 'vibrance'; vibrance: number; saturation: number }
  | { type: 'black-white'; reds: number; yellows: number; greens: number; cyans: number; blues: number; magentas: number }
  | { type: 'sepia'; amount: number }
  | { type: 'invert' }
  | { type: 'threshold'; level: number }
  | { type: 'temperature'; temperature: number; tint: number }
  | { type: 'shadows-highlights'; shadows: number; highlights: number; radius: number }
  | { type: 'hdr'; strength: number; detail: number }
  | { type: 'gradient-map'; stops: { at: number; color: string }[] }
  | { type: 'selective-color'; range: ColorRange; cyan: number; magenta: number; yellow: number; black: number }
  | { type: 'photo-filter'; color: string; density: number }
  | { type: 'channel-mixer'; rr: number; rg: number; rb: number; gr: number; gg: number; gb: number; br: number; bg: number; bb: number; mono: boolean }
  | { type: 'posterize'; levels: number }

export function identityLevels(): LevelsChannel {
  return { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 }
}

export function defaultCurves(): CurvePoint[] {
  return [{ x: 0, y: 0 }, { x: 255, y: 255 }]
}

export function defaultAdjustment(type: Adjustment['type']): Adjustment {
  switch (type) {
    case 'brightness-contrast': return { type, brightness: 0, contrast: 0 }
    case 'levels': return { type, rgb: identityLevels(), r: identityLevels(), g: identityLevels(), b: identityLevels() }
    case 'curves': return { type, rgb: defaultCurves(), r: defaultCurves(), g: defaultCurves(), b: defaultCurves() }
    case 'hue-saturation': return { type, hue: 0, saturation: 0, lightness: 0 }
    case 'color-balance': return { type, shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0] }
    case 'exposure': return { type, exposure: 0, offset: 0, gamma: 1 }
    case 'vibrance': return { type, vibrance: 0, saturation: 0 }
    case 'black-white': return { type, reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 }
    case 'sepia': return { type, amount: 100 }
    case 'invert': return { type }
    case 'threshold': return { type, level: 128 }
    case 'temperature': return { type, temperature: 0, tint: 0 }
    case 'shadows-highlights': return { type, shadows: 0, highlights: 0, radius: 24 }
    case 'hdr': return { type, strength: 40, detail: 40 }
    case 'gradient-map': return { type, stops: [{ at: 0, color: '#000000' }, { at: 1, color: '#ffffff' }] }
    case 'selective-color': return { type, range: 'reds', cyan: 0, magenta: 0, yellow: 0, black: 0 }
    case 'photo-filter': return { type, color: '#ec8a00', density: 25 }
    case 'channel-mixer': return { type, rr: 100, rg: 0, rb: 0, gr: 0, gg: 100, gb: 0, br: 0, bg: 0, bb: 100, mono: false }
    case 'posterize': return { type, levels: 4 }
  }
}

export function adjustmentLabel(adjustment: Adjustment): string {
  switch (adjustment.type) {
    case 'brightness-contrast': return 'Luminosité/Contraste'
    case 'levels': return 'Niveaux'
    case 'curves': return 'Courbes'
    case 'hue-saturation': return 'Teinte/Saturation'
    case 'color-balance': return 'Balance des couleurs'
    case 'exposure': return 'Exposition'
    case 'vibrance': return 'Vibrance'
    case 'black-white': return 'Noir et blanc'
    case 'sepia': return 'Sépia'
    case 'invert': return 'Négatif'
    case 'threshold': return 'Seuil'
    case 'temperature': return 'Température'
    case 'shadows-highlights': return 'Tons foncés/Tons clairs'
    case 'hdr': return 'Virage HDR'
    case 'gradient-map': return 'Courbe de transfert de dégradé'
    case 'selective-color': return 'Correction sélective'
    case 'photo-filter': return 'Filtre photo'
    case 'channel-mixer': return 'Mélangeur de couches'
    case 'posterize': return 'Isohélie'
  }
}

export function curveLut(points: CurvePoint[]): Uint8Array {
  const sorted = points.map((point) => ({ x: clamp(point.x), y: clamp(point.y) })).sort((a, b) => a.x - b.x)
  if (sorted.length === 0) sorted.push({ x: 0, y: 0 }, { x: 255, y: 255 })
  if (sorted[0].x > 0) sorted.unshift({ x: 0, y: sorted[0].y })
  if (sorted[sorted.length - 1].x < 255) sorted.push({ x: 255, y: sorted[sorted.length - 1].y })
  const lut = new Uint8Array(256)
  let index = 0
  for (let x = 0; x < 256; x++) {
    while (index < sorted.length - 2 && x > sorted[index + 1].x) index++
    const a = sorted[index]
    const b = sorted[Math.min(index + 1, sorted.length - 1)]
    const t = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x)
    lut[x] = clamp(Math.round(a.y + (b.y - a.y) * t))
  }
  return lut
}

function mapLevel(value: number, channel: LevelsChannel): number {
  const inWhite = Math.max(channel.inWhite, channel.inBlack + 1)
  let t = (value - channel.inBlack) / (inWhite - channel.inBlack)
  t = clamp01(t)
  const gamma = channel.gamma <= 0.01 ? 0.01 : channel.gamma
  t = Math.pow(t, 1 / gamma)
  return channel.outBlack + t * (channel.outWhite - channel.outBlack)
}

function sectorWeight(r: number, g: number, b: number, weights: number[]): number {
  const [h, s] = rgbToHsl(r, g, b)
  if (s < 0.04) return 50
  const scaled = h * 6
  const i0 = Math.floor(scaled) % 6
  const i1 = (i0 + 1) % 6
  const t = scaled - Math.floor(scaled)
  return weights[i0] * (1 - t) + weights[i1] * t
}

function inColorRange(r: number, g: number, b: number, range: ColorRange): number {
  const [h, s, l] = rgbToHsl(r, g, b)
  if (range === 'whites') return smoothstep(0.62, 0.9, l) * (1 - s * 0.5)
  if (range === 'blacks') return smoothstep(0.38, 0.08, l)
  if (range === 'neutrals') return (1 - s) * (1 - Math.abs(l - 0.5) * 1.4)
  const center = { reds: 0, yellows: 1 / 6, greens: 2 / 6, cyans: 3 / 6, blues: 4 / 6, magentas: 5 / 6 }[range]
  let d = Math.abs(h - center)
  d = Math.min(d, 1 - d)
  const hueWeight = clamp01(1 - d / (1 / 12))
  return hueWeight * clamp01(s * 1.4)
}

function blurLuminance(data: Uint8ClampedArray, w: number, h: number, radius: number): Float32Array {
  const n = w * h
  const src = new Float32Array(n)
  for (let i = 0, p = 0; i < n; i++, p += 4) src[i] = luminance(data[p], data[p + 1], data[p + 2])
  return boxBlur(boxBlur(src, w, h, radius), w, h, radius)
}

function boxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius))
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  const prefix = new Float32Array(Math.max(w, h) + 1)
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
      out[y * w + x] = (prefix[y1 + 1] - prefix[y0]) / (y1 - y0 + 1)
    }
  }
  return out
}

function gradientLut(stops: { at: number; color: string }[]): Uint8Array {
  const ordered = [...stops].sort((a, b) => a.at - b.at)
  if (ordered.length === 0) ordered.push({ at: 0, color: '#000000' }, { at: 1, color: '#ffffff' })
  const lut = new Uint8Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    let index = 0
    while (index < ordered.length - 2 && t > ordered[index + 1].at) index++
    const a = ordered[index]
    const b = ordered[Math.min(index + 1, ordered.length - 1)]
    const span = b.at - a.at
    const u = span <= 0 ? 0 : clamp01((t - a.at) / span)
    const ca = hexToRgb(a.color)
    const cb = hexToRgb(b.color)
    lut[i * 3] = clamp((ca[0] + (cb[0] - ca[0]) * u))
    lut[i * 3 + 1] = clamp((ca[1] + (cb[1] - ca[1]) * u))
    lut[i * 3 + 2] = clamp((ca[2] + (cb[2] - ca[2]) * u))
  }
  return lut
}

export function applyAdjustment(data: Uint8ClampedArray, w: number, h: number, adjustment: Adjustment): void {
  switch (adjustment.type) {
    case 'brightness-contrast': return applyBrightness(data, adjustment.brightness, adjustment.contrast)
    case 'levels': return applyLevels(data, adjustment)
    case 'curves': return applyCurves(data, adjustment)
    case 'hue-saturation': return applyHue(data, adjustment.hue, adjustment.saturation, adjustment.lightness)
    case 'color-balance': return applyBalance(data, adjustment)
    case 'exposure': return applyExposure(data, adjustment.exposure, adjustment.offset, adjustment.gamma)
    case 'vibrance': return applyVibrance(data, adjustment.vibrance, adjustment.saturation)
    case 'black-white': return applyBlackWhite(data, adjustment)
    case 'sepia': return applySepia(data, adjustment.amount)
    case 'invert': return applyInvert(data)
    case 'threshold': return applyThreshold(data, adjustment.level)
    case 'temperature': return applyTemperature(data, adjustment.temperature, adjustment.tint)
    case 'shadows-highlights': return applyShadows(data, w, h, adjustment)
    case 'hdr': return applyHdr(data, w, h, adjustment.strength, adjustment.detail)
    case 'gradient-map': return applyGradientMap(data, adjustment.stops)
    case 'selective-color': return applySelective(data, adjustment)
    case 'photo-filter': return applyPhotoFilter(data, adjustment.color, adjustment.density)
    case 'channel-mixer': return applyMixer(data, adjustment)
    case 'posterize': return applyPosterize(data, adjustment.levels)
  }
}

function applyBrightness(data: Uint8ClampedArray, brightness: number, contrast: number): void {
  const c255 = clamp(contrast, -100, 99) / 100 * 255
  const factor = (259 * (c255 + 255)) / (255 * (259 - c255))
  const add = brightness / 100 * 255
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clamp(factor * (data[i] - 128) + 128 + add)
    data[i + 1] = clamp(factor * (data[i + 1] - 128) + 128 + add)
    data[i + 2] = clamp(factor * (data[i + 2] - 128) + 128 + add)
  }
}

function applyLevels(data: Uint8ClampedArray, adjustment: Extract<Adjustment, { type: 'levels' }>): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = mapLevel(mapLevel(data[i], adjustment.r), adjustment.rgb)
    const g = mapLevel(mapLevel(data[i + 1], adjustment.g), adjustment.rgb)
    const b = mapLevel(mapLevel(data[i + 2], adjustment.b), adjustment.rgb)
    data[i] = clamp(r)
    data[i + 1] = clamp(g)
    data[i + 2] = clamp(b)
  }
}

function applyCurves(data: Uint8ClampedArray, adjustment: Extract<Adjustment, { type: 'curves' }>): void {
  const rgb = curveLut(adjustment.rgb)
  const r = curveLut(adjustment.r)
  const g = curveLut(adjustment.g)
  const b = curveLut(adjustment.b)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[r[data[i]]]
    data[i + 1] = rgb[g[data[i + 1]]]
    data[i + 2] = rgb[b[data[i + 2]]]
  }
}

function applyHue(data: Uint8ClampedArray, hue: number, saturation: number, lightness: number): void {
  const hueShift = hue / 360
  const satMul = 1 + saturation / 100
  const lightAdd = lightness / 100
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2])
    const [r, g, b] = hslToRgb(h + hueShift, clamp01(s * satMul), clamp01(l + lightAdd))
    data[i] = clamp(r)
    data[i + 1] = clamp(g)
    data[i + 2] = clamp(b)
  }
}

function applyBalance(data: Uint8ClampedArray, adjustment: Extract<Adjustment, { type: 'color-balance' }>): void {
  const ranges = [adjustment.shadows, adjustment.midtones, adjustment.highlights]
  for (let i = 0; i < data.length; i += 4) {
    const l = luminance(data[i], data[i + 1], data[i + 2]) / 255
    const weights = [
      1 - smoothstep(0.15, 0.55, l),
      1 - Math.abs(l - 0.5) * 2,
      smoothstep(0.45, 0.85, l),
    ]
    let r = data[i]
    let g = data[i + 1]
    let b = data[i + 2]
    for (let k = 0; k < 3; k++) {
      const weight = Math.max(0, weights[k])
      const [cr, mg, yb] = ranges[k]
      r += cr * 0.9 * weight
      g -= cr * 0.35 * weight
      b -= cr * 0.35 * weight
      g += mg * 0.9 * weight
      r -= mg * 0.35 * weight
      b -= mg * 0.35 * weight
      b += yb * 0.9 * weight
      r -= yb * 0.25 * weight
      g -= yb * 0.25 * weight
    }
    data[i] = clamp(r)
    data[i + 1] = clamp(g)
    data[i + 2] = clamp(b)
  }
}

function applyExposure(data: Uint8ClampedArray, exposure: number, offset: number, gamma: number): void {
  const gain = 2 ** exposure
  const power = gamma <= 0.01 ? 0.01 : gamma
  const shift = offset
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      let v = data[i + c] / 255 * gain + shift
      v = clamp01(v)
      data[i + c] = clamp(255 * Math.pow(v, 1 / power))
    }
  }
}

function applyVibrance(data: Uint8ClampedArray, vibrance: number, saturation: number): void {
  const vib = vibrance / 100
  const sat = saturation / 100
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const amount = max === 0 ? 0 : 1 - min / max
    const boost = vib * (1 - amount) + sat
    const avg = (r + g + b) / 3
    data[i] = clamp(avg + (r - avg) * (1 + boost))
    data[i + 1] = clamp(avg + (g - avg) * (1 + boost))
    data[i + 2] = clamp(avg + (b - avg) * (1 + boost))
  }
}

function applyBlackWhite(data: Uint8ClampedArray, adjustment: Extract<Adjustment, { type: 'black-white' }>): void {
  const weights = [adjustment.reds, adjustment.yellows, adjustment.greens, adjustment.cyans, adjustment.blues, adjustment.magentas]
  for (let i = 0; i < data.length; i += 4) {
    const y = luminance(data[i], data[i + 1], data[i + 2])
    const w = sectorWeight(data[i], data[i + 1], data[i + 2], weights) / 50
    const v = clamp(y * w)
    data[i] = v
    data[i + 1] = v
    data[i + 2] = v
  }
}

function applySepia(data: Uint8ClampedArray, amount: number): void {
  const t = clamp01(amount / 100)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const tr = r * 0.393 + g * 0.769 + b * 0.189
    const tg = r * 0.349 + g * 0.686 + b * 0.168
    const tb = r * 0.272 + g * 0.534 + b * 0.131
    data[i] = clamp(r + (tr - r) * t)
    data[i + 1] = clamp(g + (tg - g) * t)
    data[i + 2] = clamp(b + (tb - b) * t)
  }
}

function applyInvert(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i]
    data[i + 1] = 255 - data[i + 1]
    data[i + 2] = 255 - data[i + 2]
  }
}

function applyThreshold(data: Uint8ClampedArray, level: number): void {
  for (let i = 0; i < data.length; i += 4) {
    const v = luminance(data[i], data[i + 1], data[i + 2]) >= level ? 255 : 0
    data[i] = v
    data[i + 1] = v
    data[i + 2] = v
  }
}

function applyTemperature(data: Uint8ClampedArray, temperature: number, tint: number): void {
  const warm = temperature * 0.7
  const green = tint * 0.45
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clamp(data[i] + warm - green * 0.3)
    data[i + 1] = clamp(data[i + 1] + green)
    data[i + 2] = clamp(data[i + 2] - warm - green * 0.3)
  }
}

function applyShadows(data: Uint8ClampedArray, w: number, h: number, adjustment: Extract<Adjustment, { type: 'shadows-highlights' }>): void {
  const blurred = adjustment.radius > 1 ? blurLuminance(data, w, h, adjustment.radius) : null
  const shadows = adjustment.shadows / 100
  const highlights = adjustment.highlights / 100
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const local = blurred ? blurred[p] / 255 : luminance(data[i], data[i + 1], data[i + 2]) / 255
    const shadowMask = 1 - smoothstep(0.05, 0.55, local)
    const highMask = smoothstep(0.45, 0.95, local)
    for (let c = 0; c < 3; c++) {
      let v = data[i + c]
      v += shadows * shadowMask * (255 - v) * 0.85
      v -= highlights * highMask * v * 0.85
      data[i + c] = clamp(v)
    }
  }
}

function applyHdr(data: Uint8ClampedArray, w: number, h: number, strength: number, detail: number): void {
  const radius = Math.max(2, Math.round(Math.min(w, h) / 40))
  const blurred = blurLuminance(data, w, h, radius)
  const compress = strength / 100
  const detailGain = 1 + detail / 50
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const y = luminance(data[i], data[i + 1], data[i + 2])
    const base = blurred[p]
    const micro = (y - base) * detailGain
    const mapped = 255 * Math.pow(clamp01(base / 255), 1 - compress * 0.45)
    const outY = mapped + micro
    const scale = y < 1 ? 1 : outY / y
    data[i] = clamp(data[i] * scale)
    data[i + 1] = clamp(data[i + 1] * scale)
    data[i + 2] = clamp(data[i + 2] * scale)
  }
}

function applyGradientMap(data: Uint8ClampedArray, stops: { at: number; color: string }[]): void {
  const lut = gradientLut(stops)
  for (let i = 0; i < data.length; i += 4) {
    const y = clamp(Math.round(luminance(data[i], data[i + 1], data[i + 2])))
    data[i] = lut[y * 3]
    data[i + 1] = lut[y * 3 + 1]
    data[i + 2] = lut[y * 3 + 2]
  }
}

function applySelective(data: Uint8ClampedArray, adjustment: Extract<Adjustment, { type: 'selective-color' }>): void {
  const cyan = adjustment.cyan / 100
  const magenta = adjustment.magenta / 100
  const yellow = adjustment.yellow / 100
  const black = adjustment.black / 100
  for (let i = 0; i < data.length; i += 4) {
    const weight = inColorRange(data[i], data[i + 1], data[i + 2], adjustment.range)
    if (weight <= 0) continue
    data[i] = clamp(data[i] - (cyan + black) * 255 * weight)
    data[i + 1] = clamp(data[i + 1] - (magenta + black) * 255 * weight)
    data[i + 2] = clamp(data[i + 2] - (yellow + black) * 255 * weight)
  }
}

function applyPhotoFilter(data: Uint8ClampedArray, color: string, density: number): void {
  const [fr, fg, fb] = hexToRgb(color)
  const d = clamp01(density / 100)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clamp(data[i] * (1 - d) + data[i] * (fr / 255) * d)
    data[i + 1] = clamp(data[i + 1] * (1 - d) + data[i + 1] * (fg / 255) * d)
    data[i + 2] = clamp(data[i + 2] * (1 - d) + data[i + 2] * (fb / 255) * d)
  }
}

function applyMixer(data: Uint8ClampedArray, adjustment: Extract<Adjustment, { type: 'channel-mixer' }>): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    if (adjustment.mono) {
      const v = clamp((adjustment.rr * r + adjustment.rg * g + adjustment.rb * b) / 100)
      data[i] = v
      data[i + 1] = v
      data[i + 2] = v
    } else {
      data[i] = clamp((adjustment.rr * r + adjustment.rg * g + adjustment.rb * b) / 100)
      data[i + 1] = clamp((adjustment.gr * r + adjustment.gg * g + adjustment.gb * b) / 100)
      data[i + 2] = clamp((adjustment.br * r + adjustment.bg * g + adjustment.bb * b) / 100)
    }
  }
}

function applyPosterize(data: Uint8ClampedArray, levels: number): void {
  const steps = Math.max(2, Math.round(levels))
  const divider = 255 / (steps - 1)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clamp(Math.round(data[i] / divider) * divider)
    data[i + 1] = clamp(Math.round(data[i + 1] / divider) * divider)
    data[i + 2] = clamp(Math.round(data[i + 2] / divider) * divider)
  }
}

export function histogram(data: Uint8ClampedArray, step = 1): { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array } {
  const r = new Uint32Array(256)
  const g = new Uint32Array(256)
  const b = new Uint32Array(256)
  const l = new Uint32Array(256)
  const stride = Math.max(1, step) * 4
  for (let i = 0; i < data.length; i += stride) {
    r[data[i]]++
    g[data[i + 1]]++
    b[data[i + 2]]++
    l[clamp(Math.round(luminance(data[i], data[i + 1], data[i + 2])))]++
  }
  return { r, g, b, l }
}
