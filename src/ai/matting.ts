import { createCanvas, getCtx } from '../core/bitmap'

export interface Cutout {
  canvas: HTMLCanvasElement
  note: string
}

type Segmenter = (image: string) => Promise<{ toCanvas: () => HTMLCanvasElement }[]>

let segmenterPromise: Promise<Segmenter> | null = null

function weakDevice(): boolean {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  const cores = navigator.hardwareConcurrency || 4
  return (typeof memory === 'number' && memory > 0 && memory <= 2) || cores <= 2
}

function loadSegmenter(onStatus: (message: string) => void): Promise<Segmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      onStatus('Téléchargement du modèle (une seule fois, puis en cache)…')
      const transformers = await import('@huggingface/transformers')
      transformers.env.allowLocalModels = false
      transformers.env.useBrowserCache = true
      const segmenter = await transformers.pipeline('background-removal', 'Xenova/modnet', {
        dtype: weakDevice() ? 'uint8' : 'fp32',
        device: 'wasm',
        progress_callback: (info: { status?: string; progress?: number }) => {
          if (info.status === 'progress' && typeof info.progress === 'number') {
            onStatus(`Modèle de détourage : ${Math.round(info.progress)} %`)
          }
        },
      })
      return segmenter as unknown as Segmenter
    })().catch((error: unknown) => {
      segmenterPromise = null
      throw error
    })
  }
  return segmenterPromise
}

export async function removeBackground(source: HTMLCanvasElement, onStatus: (message: string) => void): Promise<Cutout> {
  if (weakDevice()) onStatus('Appareil limité : essai du modèle compact…')
  try {
    const segmenter = await loadSegmenter(onStatus)
    onStatus('Analyse du sujet…')
    const blob = await new Promise<Blob>((resolve, reject) => {
      source.toBlob((value) => value ? resolve(value) : reject(new Error('image')), 'image/png')
    })
    const url = URL.createObjectURL(blob)
    try {
      const output = await segmenter(url)
      const image = Array.isArray(output) ? output[0] : output
      const canvas = image.toCanvas()
      if (canvas.width !== source.width || canvas.height !== source.height) {
        const fitted = createCanvas(source.width, source.height)
        getCtx(fitted).drawImage(canvas, 0, 0, source.width, source.height)
        return { canvas: fitted, note: 'Détourage local avec MODNet (Apache 2.0). Le modèle reste dans le cache du navigateur. Il est surtout précis sur les personnes et les animaux.' }
      }
      return { canvas, note: 'Détourage local avec MODNet (Apache 2.0). Le modèle reste dans le cache du navigateur. Il est surtout précis sur les personnes et les animaux.' }
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch (error) {
    const fallback = chroma(source)
    const detail = error instanceof Error ? error.message : 'modèle indisponible'
    if (fallback) {
      return {
        canvas: fallback,
        note: `Le modèle d’IA n’a pas pu être utilisé (${detail}). Un détourage approximatif d’après la couleur des bords a été appliqué.`,
      }
    }
    throw new Error(`Détourage impossible sur cet appareil. ${detail}`)
  }
}

function tensorToMask(data: ArrayLike<number>, dims: number[], width: number, height: number): HTMLCanvasElement {
  const mh = dims[dims.length - 2]
  const mw = dims[dims.length - 1]
  let max = 0
  const count = Math.min(data.length, mw * mh)
  for (let i = 0; i < count; i++) if (data[i] > max) max = data[i]
  const scale = max <= 1.5 ? 255 : 1
  let corner = 0
  let center = 0
  const corners = [0, mw - 1, (mh - 1) * mw, mh * mw - 1]
  corners.forEach((index) => { corner += data[index] ?? 0 })
  center = data[Math.floor(mh / 2) * mw + Math.floor(mw / 2)] ?? 0
  const invert = corner / 4 > center
  const small = createCanvas(mw, mh)
  const context = getCtx(small)
  const image = context.createImageData(mw, mh)
  for (let i = 0; i < mw * mh; i++) {
    const value = Math.max(0, Math.min(255, (invert ? max - data[i] : data[i]) * scale))
    const p = i * 4
    image.data[p] = 255
    image.data[p + 1] = 255
    image.data[p + 2] = 255
    image.data[p + 3] = value
  }
  context.putImageData(image, 0, 0)
  const full = createCanvas(width, height)
  const fullContext = getCtx(full)
  fullContext.imageSmoothingEnabled = true
  fullContext.imageSmoothingQuality = 'high'
  fullContext.drawImage(small, 0, 0, width, height)
  return full
}

function applyMatte(source: HTMLCanvasElement, mask: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = createCanvas(source.width, source.height)
  const context = getCtx(canvas)
  context.drawImage(source, 0, 0)
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(mask, 0, 0)
  return canvas
}

function chroma(source: HTMLCanvasElement): HTMLCanvasElement | null {
  const context = getCtx(source)
  const image = context.getImageData(0, 0, source.width, source.height)
  const { data, width, height } = image
  const samples: number[][] = []
  const take = (x: number, y: number) => {
    const i = (y * width + x) * 4
    samples.push([data[i], data[i + 1], data[i + 2]])
  }
  take(1, 1)
  take(width - 2, 1)
  take(1, height - 2)
  take(width - 2, height - 2)
  const avg = [0, 0, 0]
  samples.forEach((sample) => { avg[0] += sample[0]; avg[1] += sample[1]; avg[2] += sample[2] })
  avg[0] /= samples.length
  avg[1] /= samples.length
  avg[2] /= samples.length
  let spread = 0
  samples.forEach((sample) => {
    spread += Math.hypot(sample[0] - avg[0], sample[1] - avg[1], sample[2] - avg[2])
  })
  if (spread / samples.length > 28) return null
  const out = createCanvas(width, height)
  const outContext = getCtx(out)
  const copy = outContext.getImageData(0, 0, width, height)
  copy.data.set(data)
  for (let i = 0; i < data.length; i += 4) {
    const dist = Math.hypot(data[i] - avg[0], data[i + 1] - avg[1], data[i + 2] - avg[2])
    const keep = dist < 36 ? 0 : dist < 64 ? (dist - 36) / 28 : 1
    copy.data[i + 3] = data[i + 3] * keep
  }
  outContext.putImageData(copy, 0, 0)
  return out
}

export async function upscaleImage(source: HTMLCanvasElement, factor: number, onStatus: (message: string) => void): Promise<Cutout> {
  const safe = Math.max(1.25, Math.min(4, factor))
  try {
    if (weakDevice()) throw new Error('mémoire insuffisante pour le modèle')
    onStatus('Chargement du modèle d’agrandissement…')
    const { pipeline, env } = await import('@huggingface/transformers')
    env.allowLocalModels = false
    env.useBrowserCache = true
    const upscaler = await pipeline('image-to-image', 'Xenova/swin2SR-classical-sr-x2-64', { dtype: 'fp32', device: 'wasm' })
    const blob = await new Promise<Blob>((resolve, reject) => source.toBlob((value) => value ? resolve(value) : reject(new Error('image')), 'image/png'))
    const url = URL.createObjectURL(blob)
    try {
      onStatus('Agrandissement…')
      const output = await upscaler(url)
      const first = Array.isArray(output) ? output[0] : output
      const raw = await first.toCanvas()
      URL.revokeObjectURL(url)
      let canvas = raw as HTMLCanvasElement
      if (safe > 2.05) canvas = smoothScale(canvas, Math.round(source.width * safe), Math.round(source.height * safe))
      else if (Math.abs(safe - 2) > 0.05) canvas = smoothScale(canvas, Math.round(source.width * safe), Math.round(source.height * safe))
      return { canvas, note: 'Agrandissement local par super-résolution (×2, puis mise à l’échelle).' }
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch (error) {
    onStatus('Agrandissement de haute qualité…')
    const canvas = smoothScale(source, Math.round(source.width * safe), Math.round(source.height * safe))
    const detail = error instanceof Error ? error.message : 'modèle indisponible'
    return {
      canvas,
      note: `Le modèle d’agrandissement n’a pas été utilisé (${detail}). Un agrandissement progressif de haute qualité a été appliqué.`,
    }
  }
}

function smoothScale(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  let current = source
  while (current.width * 2 <= width && current.height * 2 <= height) {
    const next = createCanvas(current.width * 2, current.height * 2)
    const context = getCtx(next)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(current, 0, 0, next.width, next.height)
    current = next
  }
  if (current.width === width && current.height === height) return current
  const final = createCanvas(width, height)
  const context = getCtx(final)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(current, 0, 0, width, height)
  return final
}
