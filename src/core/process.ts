import { applyAdjustment, type Adjustment } from './adjust'
import { applyFilter, applyLook, type FilterName, type LookName } from './filters'
import { displace, lensDistort } from './geom'
import { inpaint } from './inpaint'

interface Reply {
  buffer?: ArrayBuffer
  error?: string
}

function runWorker(message: Record<string, unknown>, transfer: Transferable[]): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/pixels.worker.ts', import.meta.url), { type: 'module' })
    const finish = (error?: string, buffer?: ArrayBuffer) => {
      worker.terminate()
      if (error || !buffer) reject(new Error(error || 'Filtre interrompu'))
      else resolve(new Uint8ClampedArray(buffer))
    }
    worker.onmessage = (event: MessageEvent<Reply>) => finish(event.data.error, event.data.buffer)
    worker.onerror = () => finish('Le traitement en arrière-plan a échoué')
    worker.postMessage(message, transfer)
  })
}

async function heavy(data: Uint8ClampedArray, w: number, h: number, message: Record<string, unknown>, extra: Transferable[] = []): Promise<Uint8ClampedArray> {
  const pixels = w * h
  if (pixels < 180000 || typeof Worker === 'undefined') {
    const copy = new Uint8ClampedArray(data)
    if (message.op === 'filter') applyFilter(copy, w, h, message.name as FilterName, message.params as Record<string, number | boolean>)
    else if (message.op === 'adjust') applyAdjustment(copy, w, h, message.adjustment as Adjustment)
    else if (message.op === 'look') applyLook(copy, w, h, message.name as LookName)
    else if (message.op === 'inpaint') inpaint(copy, w, h, new Uint8Array(message.hole as ArrayBuffer), Number(message.radius ?? 4))
    else if (message.op === 'lens') return lensDistort(copy, w, h, Number(message.amount ?? 0))
    else if (message.op === 'displace') return displace(copy, w, h, new Float32Array(message.dx as ArrayBuffer), new Float32Array(message.dy as ArrayBuffer))
    return copy
  }
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  try {
    return await runWorker({ ...message, buffer, w, h }, [buffer, ...extra])
  } catch {
    const copy = new Uint8ClampedArray(data)
    if (message.op === 'filter') applyFilter(copy, w, h, message.name as FilterName, message.params as Record<string, number | boolean>)
    else if (message.op === 'adjust') applyAdjustment(copy, w, h, message.adjustment as Adjustment)
    else if (message.op === 'look') applyLook(copy, w, h, message.name as LookName)
    return copy
  }
}

export function processFilter(data: Uint8ClampedArray, w: number, h: number, name: FilterName, params: Record<string, number | boolean>): Promise<Uint8ClampedArray> {
  return heavy(data, w, h, { op: 'filter', name, params })
}

export function processAdjust(data: Uint8ClampedArray, w: number, h: number, adjustment: Adjustment): Promise<Uint8ClampedArray> {
  return heavy(data, w, h, { op: 'adjust', adjustment })
}

export function processLook(data: Uint8ClampedArray, w: number, h: number, name: LookName): Promise<Uint8ClampedArray> {
  return heavy(data, w, h, { op: 'look', name })
}

export function processInpaint(data: Uint8ClampedArray, w: number, h: number, hole: Uint8Array, radius: number): Promise<Uint8ClampedArray> {
  const holeBuffer = hole.buffer.slice(hole.byteOffset, hole.byteOffset + hole.byteLength) as ArrayBuffer
  return heavy(data, w, h, { op: 'inpaint', hole: holeBuffer, radius }, [holeBuffer])
}

export function processLens(data: Uint8ClampedArray, w: number, h: number, amount: number): Promise<Uint8ClampedArray> {
  return heavy(data, w, h, { op: 'lens', amount })
}

export function processDisplace(data: Uint8ClampedArray, w: number, h: number, dx: Float32Array, dy: Float32Array): Promise<Uint8ClampedArray> {
  const dxBuffer = dx.buffer.slice(dx.byteOffset, dx.byteOffset + dx.byteLength) as ArrayBuffer
  const dyBuffer = dy.buffer.slice(dy.byteOffset, dy.byteOffset + dy.byteLength) as ArrayBuffer
  return heavy(data, w, h, { op: 'displace', dx: dxBuffer, dy: dyBuffer }, [dxBuffer, dyBuffer])
}
