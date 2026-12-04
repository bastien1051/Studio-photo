import { applyAdjustment, type Adjustment } from '../core/adjust'
import { applyFilter, applyLook, type FilterName, type LookName } from '../core/filters'
import { displace, lensDistort } from '../core/geom'
import { inpaint } from '../core/inpaint'

interface Job {
  buffer: ArrayBuffer
  w: number
  h: number
  op: 'filter' | 'adjust' | 'look' | 'inpaint' | 'lens' | 'displace'
  name?: string
  params?: Record<string, number | boolean>
  adjustment?: Adjustment
  hole?: ArrayBuffer
  radius?: number
  amount?: number
  dx?: ArrayBuffer
  dy?: ArrayBuffer
}

self.onmessage = (event: MessageEvent<Job>) => {
  const job = event.data
  const data = new Uint8ClampedArray(job.buffer)
  try {
    if (job.op === 'filter') applyFilter(data, job.w, job.h, job.name as FilterName, job.params ?? {})
    else if (job.op === 'adjust' && job.adjustment) applyAdjustment(data, job.w, job.h, job.adjustment)
    else if (job.op === 'look') applyLook(data, job.w, job.h, job.name as LookName)
    else if (job.op === 'inpaint' && job.hole) inpaint(data, job.w, job.h, new Uint8Array(job.hole), job.radius ?? 4)
    else if (job.op === 'lens') {
      const out = lensDistort(data, job.w, job.h, job.amount ?? 0)
      data.set(out)
    } else if (job.op === 'displace' && job.dx && job.dy) {
      const out = displace(data, job.w, job.h, new Float32Array(job.dx), new Float32Array(job.dy))
      data.set(out)
    }
    self.postMessage({ buffer: data.buffer }, { transfer: [data.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Filtre interrompu' })
  }
}
