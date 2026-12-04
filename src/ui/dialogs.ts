import { adjustmentLabel, defaultAdjustment, defaultCurves, identityLevels, type Adjustment, type CurvePoint } from '../core/adjust'
import { createCanvas, getCtx } from '../core/bitmap'
import {
  activeLayer,
  addAdjustment,
  applyDestructiveAdjustment,
  applyFilter,
  commitAdjustmentEdit,
  commitStyles,
  foreground,
  getDoc,
  lensCorrect,
  message,
  patchView,
  previewAdjustment,
  showProgress,
  undo,
} from '../core/editor'
import type { FilterName } from '../core/filters'
import { displace, identityGrid, meshWarp } from '../core/geom'
import { processDisplace } from '../core/process'
import { checkBox, el, numberBox, selectBox, slider } from './dom'

type Close = () => void

export function openDialog(options: {
  title: string
  wide?: boolean
  ok?: string
  build: (body: HTMLElement) => void
  onOk?: () => void | Promise<void>
  onCancel?: () => void
}): void {
  closeDialog()
  const root = el('div', 'modal')
  root.dataset.dialog = options.title
  const card = el('div', `dialog${options.wide ? ' wide' : ''}`)
  card.setAttribute('role', 'dialog')
  const title = el('h2', undefined, options.title)
  const body = el('div', 'dialog-body')
  options.build(body)
  const actions = el('div', 'dialog-actions')
  const cancel = el('button', 'btn', 'Annuler')
  cancel.type = 'button'
  const ok = el('button', 'btn primary', options.ok ?? 'OK')
  ok.type = 'button'
  ok.dataset.action = 'confirm'
  const finish = (accepted: boolean) => {
    root.remove()
    if (!accepted) options.onCancel?.()
  }
  cancel.addEventListener('click', () => finish(false))
  ok.addEventListener('click', () => {
    void Promise.resolve(options.onOk?.()).then(() => root.remove()).catch((error) => {
      message(error instanceof Error ? error.message : 'Action impossible', 'error')
    })
  })
  root.addEventListener('mousedown', (event) => {
    if (event.target === root) finish(false)
  })
  actions.append(cancel, ok)
  card.append(title, body, actions)
  root.append(card)
  document.body.append(root)
  window.setTimeout(() => card.querySelector('input,select,button')?.dispatchEvent(new Event('focus')), 0)
  void finish
}

export function closeDialog(): void {
  document.querySelector('.modal')?.remove()
}

export function ask(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    openDialog({
      title: 'Studio Photo',
      build: (body) => body.append(el('p', undefined, text)),
      ok: 'Continuer',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    })
  })
}

export function newDocumentDialog(onCreate: (width: number, height: number, fill: string) => void): void {
  const presets = [
    ['Écran 1920×1080', 1920, 1080],
    ['Carré 1080×1080', 1080, 1080],
    ['4K 3840×2160', 3840, 2160],
    ['Instagram 1080×1350', 1080, 1350],
    ['Story 1080×1920', 1080, 1920],
    ['Miniature YouTube 1280×720', 1280, 720],
    ['A4 2480×3508', 2480, 3508],
  ] as const
  let width = 1920
  let height = 1080
  let fill = '#ffffff'
  openDialog({
    title: 'Nouveau document',
    build: (body) => {
      body.append(selectBox('Préréglage', presets.map(([label, w, h]) => ({ value: `${w}x${h}`, label })), '1920x1080', (value) => {
        const [w, h] = value.split('x').map(Number)
        width = w
        height = h
        const inputs = body.querySelectorAll('input[type="number"]')
        ;(inputs[0] as HTMLInputElement).value = String(w)
        ;(inputs[1] as HTMLInputElement).value = String(h)
      }))
      body.append(numberBox('Largeur', width, (value) => { width = value }))
      body.append(numberBox('Hauteur', height, (value) => { height = value }))
      body.append(selectBox('Fond', [
        { value: '#ffffff', label: 'Blanc' },
        { value: 'transparent', label: 'Transparent' },
        { value: '#000000', label: 'Noir' },
        { value: foreground(), label: 'Couleur de premier plan' },
      ], '#ffffff', (value) => { fill = value }))
    },
    ok: 'Créer',
    onOk: () => onCreate(Math.max(1, width), Math.max(1, height), fill),
  })
}

export function qualityDialog(title: string, onOk: (quality: number) => void): void {
  let quality = 0.92
  openDialog({
    title,
    build: (body) => body.append(slider('Qualité', 0.4, 1, quality, 0.01, (value) => { quality = value })),
    onOk: () => onOk(quality),
  })
}

export function exportWebDialog(onOk: (width: number, height: number, type: string, quality: number, cover: boolean) => void): void {
  const presets = [
    ['Instagram carré', 1080, 1080],
    ['Instagram portrait', 1080, 1350],
    ['Story / Réels', 1080, 1920],
    ['Facebook', 1200, 630],
    ['Miniature YouTube', 1280, 720],
  ] as const
  let width = 1080
  let height = 1080
  let type = 'image/jpeg'
  let quality = 0.85
  let cover = true
  openDialog({
    title: 'Exporter pour le web',
    build: (body) => {
      body.append(selectBox('Format de destination', presets.map(([label, w, h]) => ({ value: `${w}x${h}`, label })), '1080x1080', (value) => {
        ;[width, height] = value.split('x').map(Number) as [number, number]
      }))
      body.append(selectBox('Fichier', [
        { value: 'image/jpeg', label: 'JPEG' },
        { value: 'image/webp', label: 'WebP' },
        { value: 'image/png', label: 'PNG' },
      ], type, (value) => { type = value }))
      body.append(slider('Qualité', 0.4, 1, quality, 0.01, (value) => { quality = value }))
      body.append(checkBox('Recadrer pour remplir (cover)', cover, (value) => { cover = value }))
    },
    ok: 'Exporter',
    onOk: () => onOk(width, height, type, quality, cover),
  })
}

export function imageSizeDialog(): void {
  const doc = getDoc()
  if (!doc) return
  let width = doc.width
  let height = doc.height
  let lock = true
  const ratio = doc.width / doc.height
  openDialog({
    title: 'Taille de l’image',
    build: (body) => {
      const w = numberBox('Largeur', width, (value) => {
        width = value
        if (lock) height = Math.max(1, Math.round(value / ratio))
      })
      const h = numberBox('Hauteur', height, (value) => {
        height = value
        if (lock) width = Math.max(1, Math.round(value * ratio))
      })
      body.append(w, h, checkBox('Conserver les proportions', true, (value) => { lock = value }))
    },
    onOk: () => import('../core/editor').then(({ resizeImage }) => resizeImage(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)))),
  })
}

export function canvasSizeDialog(): void {
  const doc = getDoc()
  if (!doc) return
  let width = doc.width
  let height = doc.height
  let anchor = 4
  openDialog({
    title: 'Taille de la zone de travail',
    build: (body) => {
      body.append(numberBox('Largeur', width, (value) => { width = value }))
      body.append(numberBox('Hauteur', height, (value) => { height = value }))
      body.append(el('p', 'hint', 'Le point d’ancrage indique le bord qui reste en place.'))
      const grid = el('div', 'anchor-grid')
      for (let i = 0; i < 9; i++) {
        const button = el('button', i === anchor ? 'on' : '')
        button.type = 'button'
        button.textContent = '•'
        button.addEventListener('click', () => {
          anchor = i
          grid.querySelectorAll('button').forEach((node, index) => node.classList.toggle('on', index === i))
        })
        grid.append(button)
      }
      body.append(grid)
    },
    onOk: () => import('../core/editor').then(({ resizeCanvas }) => resizeCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), anchor)),
  })
}

export function rotateDialog(): void {
  let angle = 0
  openDialog({
    title: 'Rotation',
    build: (body) => body.append(slider('Angle', -180, 180, 0, 1, (value) => { angle = value })),
    onOk: () => import('../core/editor').then(({ rotateDocument }) => { if (angle) rotateDocument(angle) }),
  })
}

export function openAdjustment(type: Adjustment['type']): void {
  const current = activeLayer()
  const editing = current?.kind === 'adjustment' && current.adjustment.type === type ? current : null
  const initial = editing ? structuredClone(editing.adjustment) : defaultAdjustment(type)
  let live = structuredClone(initial)
  let id = editing?.id ?? ''
  let added = false
  if (!editing) {
    addAdjustment(live, true)
    id = activeLayer()?.id ?? ''
    added = true
  }
  const destructive = { value: false }
  openDialog({
    title: adjustmentLabel(live),
    wide: type === 'curves' || type === 'levels',
    build: (body) => {
      buildAdjustment(body, live, (next) => {
        live = next
        if (id) previewAdjustment(id, structuredClone(next))
      })
      body.append(checkBox('Appliquer directement sur les pixels', false, (value) => { destructive.value = value }))
    },
    onOk: async () => {
      if (destructive.value) {
        if (added) undo()
        await applyDestructiveAdjustment(live)
      } else if (id) commitAdjustmentEdit(id, initial)
    },
    onCancel: () => {
      if (added) undo()
      else if (id) previewAdjustment(id, initial)
    },
  })
}

function buildAdjustment(body: HTMLElement, adjustment: Adjustment, onChange: (next: Adjustment) => void): void {
  const push = () => onChange(structuredClone(adjustment))
  if (adjustment.type === 'brightness-contrast') {
    body.append(slider('Luminosité', -100, 100, adjustment.brightness, 1, (value) => { adjustment.brightness = value; push() }))
    body.append(slider('Contraste', -100, 100, adjustment.contrast, 1, (value) => { adjustment.contrast = value; push() }))
  } else if (adjustment.type === 'hue-saturation') {
    body.append(slider('Teinte', -180, 180, adjustment.hue, 1, (value) => { adjustment.hue = value; push() }))
    body.append(slider('Saturation', -100, 100, adjustment.saturation, 1, (value) => { adjustment.saturation = value; push() }))
    body.append(slider('Luminosité', -100, 100, adjustment.lightness, 1, (value) => { adjustment.lightness = value; push() }))
  } else if (adjustment.type === 'exposure') {
    body.append(slider('Exposition', -3, 3, adjustment.exposure, 0.01, (value) => { adjustment.exposure = value; push() }))
    body.append(slider('Décalage', -0.5, 0.5, adjustment.offset, 0.01, (value) => { adjustment.offset = value; push() }))
    body.append(slider('Gamma', 0.1, 3, adjustment.gamma, 0.01, (value) => { adjustment.gamma = value; push() }))
  } else if (adjustment.type === 'vibrance') {
    body.append(slider('Vibrance', -100, 100, adjustment.vibrance, 1, (value) => { adjustment.vibrance = value; push() }))
    body.append(slider('Saturation', -100, 100, adjustment.saturation, 1, (value) => { adjustment.saturation = value; push() }))
  } else if (adjustment.type === 'temperature') {
    body.append(slider('Température', -100, 100, adjustment.temperature, 1, (value) => { adjustment.temperature = value; push() }))
    body.append(slider('Teinte', -100, 100, adjustment.tint, 1, (value) => { adjustment.tint = value; push() }))
  } else if (adjustment.type === 'sepia') body.append(slider('Intensité', 0, 100, adjustment.amount, 1, (value) => { adjustment.amount = value; push() }))
  else if (adjustment.type === 'threshold') body.append(slider('Seuil', 1, 254, adjustment.level, 1, (value) => { adjustment.level = value; push() }))
  else if (adjustment.type === 'posterize') body.append(slider('Niveaux', 2, 16, adjustment.levels, 1, (value) => { adjustment.levels = value; push() }))
  else if (adjustment.type === 'shadows-highlights') {
    body.append(slider('Tons foncés', -100, 100, adjustment.shadows, 1, (value) => { adjustment.shadows = value; push() }))
    body.append(slider('Tons clairs', -100, 100, adjustment.highlights, 1, (value) => { adjustment.highlights = value; push() }))
  } else if (adjustment.type === 'hdr') {
    body.append(slider('Force', 0, 100, adjustment.strength, 1, (value) => { adjustment.strength = value; push() }))
    body.append(slider('Détail', 0, 100, adjustment.detail, 1, (value) => { adjustment.detail = value; push() }))
  } else if (adjustment.type === 'photo-filter') {
    body.append(colorField('Couleur', adjustment.color, (value) => { adjustment.color = value; push() }))
    body.append(slider('Densité', 0, 100, adjustment.density, 1, (value) => { adjustment.density = value; push() }))
  } else if (adjustment.type === 'black-white') {
    for (const key of ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const) {
      const labels = { reds: 'Rouges', yellows: 'Jaunes', greens: 'Verts', cyans: 'Cyan', blues: 'Bleus', magentas: 'Magenta' }
      body.append(slider(labels[key], 0, 200, adjustment[key], 1, (value) => { adjustment[key] = value; push() }))
    }
  } else if (adjustment.type === 'color-balance') {
    const names = ['Cyan / Rouge', 'Magenta / Vert', 'Jaune / Bleu'] as const
    ;(['shadows', 'midtones', 'highlights'] as const).forEach((band) => {
      body.append(el('h3', undefined, band === 'shadows' ? 'Tons foncés' : band === 'midtones' ? 'Tons moyens' : 'Tons clairs'))
      names.forEach((label, index) => {
        body.append(slider(label, -100, 100, adjustment[band][index], 1, (value) => {
          adjustment[band][index] = value
          push()
        }))
      })
    })
  } else if (adjustment.type === 'selective-color') {
    body.append(selectBox('Couleur', [
      ['reds', 'Rouges'], ['yellows', 'Jaunes'], ['greens', 'Verts'], ['cyans', 'Cyan'],
      ['blues', 'Bleus'], ['magentas', 'Magenta'], ['whites', 'Blancs'], ['neutrals', 'Neutres'], ['blacks', 'Noirs'],
    ].map(([value, label]) => ({ value, label })), adjustment.range, (value) => { adjustment.range = value as Adjustment extends { type: 'selective-color' } ? never : never; (adjustment as { range: string }).range = value; push() }))
    body.append(slider('Cyan', -100, 100, adjustment.cyan, 1, (value) => { adjustment.cyan = value; push() }))
    body.append(slider('Magenta', -100, 100, adjustment.magenta, 1, (value) => { adjustment.magenta = value; push() }))
    body.append(slider('Jaune', -100, 100, adjustment.yellow, 1, (value) => { adjustment.yellow = value; push() }))
    body.append(slider('Noir', -100, 100, adjustment.black, 1, (value) => { adjustment.black = value; push() }))
  } else if (adjustment.type === 'channel-mixer') {
    const rows: [string, 'rr' | 'rg' | 'rb' | 'gr' | 'gg' | 'gb' | 'br' | 'bg' | 'bb'][] = [
      ['Rouge ← rouge', 'rr'], ['Rouge ← vert', 'rg'], ['Rouge ← bleu', 'rb'],
      ['Vert ← rouge', 'gr'], ['Vert ← vert', 'gg'], ['Vert ← bleu', 'gb'],
      ['Bleu ← rouge', 'br'], ['Bleu ← vert', 'bg'], ['Bleu ← bleu', 'bb'],
    ]
    rows.forEach(([label, key]) => body.append(slider(label, -200, 200, adjustment[key], 1, (value) => { adjustment[key] = value; push() })))
    body.append(checkBox('Monochrome', adjustment.mono, (value) => { adjustment.mono = value; push() }))
  } else if (adjustment.type === 'gradient-map') {
    body.append(colorField('Ton foncé', adjustment.stops[0]?.color ?? '#000000', (value) => { adjustment.stops[0].color = value; push() }))
    body.append(colorField('Ton clair', adjustment.stops[1]?.color ?? '#ffffff', (value) => { adjustment.stops[1].color = value; push() }))
  } else if (adjustment.type === 'levels') buildLevels(body, adjustment, push)
  else if (adjustment.type === 'curves') buildCurves(body, adjustment, push)
  else if (adjustment.type === 'invert') body.append(el('p', undefined, 'Les couleurs seront inversées. L’aperçu est déjà visible.'))
}

function buildLevels(body: HTMLElement, adjustment: Extract<Adjustment, { type: 'levels' }>, push: () => void): void {
  let channel: 'rgb' | 'r' | 'g' | 'b' = 'rgb'
  const holder = el('div')
  const render = () => {
    holder.replaceChildren()
    const target = adjustment[channel]
    holder.append(slider('Noir d’entrée', 0, 254, target.inBlack, 1, (value) => { target.inBlack = value; push() }))
    holder.append(slider('Gamma', 0.1, 4, target.gamma, 0.01, (value) => { target.gamma = value; push() }))
    holder.append(slider('Blanc d’entrée', 1, 255, target.inWhite, 1, (value) => { target.inWhite = value; push() }))
    holder.append(slider('Noir de sortie', 0, 255, target.outBlack, 1, (value) => { target.outBlack = value; push() }))
    holder.append(slider('Blanc de sortie', 0, 255, target.outWhite, 1, (value) => { target.outWhite = value; push() }))
  }
  body.append(selectBox('Couche', [
    { value: 'rgb', label: 'RVB' }, { value: 'r', label: 'Rouge' }, { value: 'g', label: 'Vert' }, { value: 'b', label: 'Bleu' },
  ], 'rgb', (value) => { channel = value as typeof channel; render() }))
  body.append(holder)
  render()
  void identityLevels
}

function buildCurves(body: HTMLElement, adjustment: Extract<Adjustment, { type: 'curves' }>, push: () => void): void {
  let channel: 'rgb' | 'r' | 'g' | 'b' = 'rgb'
  const canvas = el('canvas', 'curve-canvas')
  canvas.width = 260
  canvas.height = 260
  let drag = -1
  const points = () => adjustment[channel]
  const draw = () => {
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, 260, 260)
    ctx.fillStyle = '#111'
    ctx.fillRect(0, 0, 260, 260)
    ctx.strokeStyle = '#333'
    for (let i = 0; i <= 4; i++) {
      ctx.beginPath()
      ctx.moveTo(i * 65, 0)
      ctx.lineTo(i * 65, 260)
      ctx.moveTo(0, i * 65)
      ctx.lineTo(260, i * 65)
      ctx.stroke()
    }
    const list = [...points()].sort((a, b) => a.x - b.x)
    ctx.beginPath()
    list.forEach((point, index) => {
      const x = point.x / 255 * 260
      const y = 260 - point.y / 255 * 260
      if (index) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    })
    ctx.strokeStyle = channel === 'r' ? '#e55' : channel === 'g' ? '#5d5' : channel === 'b' ? '#59f' : '#ddd'
    ctx.lineWidth = 2
    ctx.stroke()
    for (const point of list) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(point.x / 255 * 260 - 4, 260 - point.y / 255 * 260 - 4, 8, 8)
    }
  }
  const hit = (event: MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width * 255
    const y = (1 - (event.clientY - rect.top) / rect.height) * 255
    return { x, y }
  }
  canvas.addEventListener('pointerdown', (event) => {
    const p = hit(event)
    const list = points()
    drag = list.findIndex((point) => Math.hypot(point.x - p.x, point.y - p.y) < 12)
    if (drag < 0) {
      list.push({ x: p.x, y: p.y })
      drag = list.length - 1
      push()
    }
    canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', (event) => {
    if (drag < 0) return
    const p = hit(event)
    const list = points()
    list[drag] = { x: Math.max(0, Math.min(255, p.x)), y: Math.max(0, Math.min(255, p.y)) }
    push()
    draw()
  })
  canvas.addEventListener('pointerup', () => { drag = -1 })
  canvas.addEventListener('dblclick', (event) => {
    const p = hit(event)
    const list = points()
    const index = list.findIndex((point) => Math.hypot(point.x - p.x, point.y - p.y) < 12)
    if (index > 0 && index < list.length - 1) list.splice(index, 1)
    push()
    draw()
  })
  body.append(selectBox('Couche', [
    { value: 'rgb', label: 'RVB' }, { value: 'r', label: 'Rouge' }, { value: 'g', label: 'Vert' }, { value: 'b', label: 'Bleu' },
  ], 'rgb', (value) => { channel = value as typeof channel; draw() }))
  body.append(canvas)
  body.append(el('p', 'hint', 'Cliquez pour ajouter un point, double-cliquez pour le retirer.'))
  draw()
  void defaultCurves
}

export function filterDialog(name: FilterName, label: string, fields: { key: string; label: string; min: number; max: number; value: number; step: number }[]): void {
  const params: Record<string, number> = {}
  fields.forEach((field) => { params[field.key] = field.value })
  openDialog({
    title: label,
    build: (body) => fields.forEach((field) => body.append(slider(field.label, field.min, field.max, field.value, field.step, (value) => { params[field.key] = value }))),
    onOk: () => applyFilter(name, params, label),
  })
}

export function featherDialog(): void {
  let radius = 4
  openDialog({
    title: 'Contour progressif',
    build: (body) => body.append(slider('Rayon', 0, 80, radius, 1, (value) => { radius = value })),
    onOk: () => import('../core/editor').then(({ featherSelection }) => featherSelection(radius)),
  })
}

export function refineDialog(): void {
  const values = { radius: 2, smooth: 1, contrast: 10, shift: 0, feather: 1 }
  openDialog({
    title: 'Améliorer le contour',
    build: (body) => {
      body.append(slider('Rayon', 0, 40, values.radius, 1, (value) => { values.radius = value }))
      body.append(slider('Lissage', 0, 20, values.smooth, 1, (value) => { values.smooth = value }))
      body.append(slider('Contraste', -50, 100, values.contrast, 1, (value) => { values.contrast = value }))
      body.append(slider('Décaler le contour', -20, 20, values.shift, 1, (value) => { values.shift = value }))
      body.append(slider('Contour progressif', 0, 40, values.feather, 1, (value) => { values.feather = value }))
    },
    onOk: () => import('../core/editor').then(({ refineSelection }) => refineSelection(values.radius, values.smooth, values.contrast, values.shift, values.feather)),
  })
}

export function lensDialog(): void {
  let amount = 0
  openDialog({
    title: 'Correction de l’objectif',
    build: (body) => body.append(slider('Distorsion', -100, 100, 0, 1, (value) => { amount = value })),
    onOk: () => lensCorrect(amount),
  })
}

export function liquifyDialog(): Promise<void> {
  const layer = activeLayer()
  if (!layer || layer.kind !== 'raster') {
    message('La fluidité s’applique à un calque de pixels.', 'warn')
    return Promise.resolve()
  }
  const scale = Math.min(1, 420 / Math.max(layer.canvas.width, layer.canvas.height))
  const width = Math.max(1, Math.round(layer.canvas.width * scale))
  const height = Math.max(1, Math.round(layer.canvas.height * scale))
  const dx = new Float32Array(width * height)
  const dy = new Float32Array(width * height)
  const source = getCtx(layer.canvas).getImageData(0, 0, layer.canvas.width, layer.canvas.height)
  const proxy = createCanvas(width, height)
  getCtx(proxy).drawImage(layer.canvas, 0, 0, width, height)
  const base = getCtx(proxy).getImageData(0, 0, width, height)
  const view = el('canvas', 'liquify-view')
  view.width = width
  view.height = height
  let last: { x: number; y: number } | null = null
  const redraw = () => {
    const out = getCtx(view).createImageData(width, height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        const sx = Math.max(0, Math.min(width - 1, x + dx[i]))
        const sy = Math.max(0, Math.min(height - 1, y + dy[i]))
        const x0 = Math.floor(sx)
        const y0 = Math.floor(sy)
        const p = (y0 * width + x0) * 4
        const o = i * 4
        out.data[o] = base.data[p]
        out.data[o + 1] = base.data[p + 1]
        out.data[o + 2] = base.data[p + 2]
        out.data[o + 3] = base.data[p + 3]
      }
    }
    getCtx(view).putImageData(out, 0, 0)
  }
  const paint = (event: PointerEvent) => {
    const rect = view.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width * width
    const y = (event.clientY - rect.top) / rect.height * height
    if (last) {
      const radius = 28
      const vx = x - last.x
      const vy = y - last.y
      for (let py = 0; py < height; py++) {
        for (let px = 0; px < width; px++) {
          const d2 = (px - x) ** 2 + (py - y) ** 2
          if (d2 > radius * radius) continue
          const falloff = 1 - Math.sqrt(d2) / radius
          const i = py * width + px
          dx[i] += vx * falloff
          dy[i] += vy * falloff
        }
      }
    }
    last = { x, y }
    redraw()
  }
  redraw()
  return new Promise((resolve) => {
    openDialog({
      title: 'Fluidité',
      wide: true,
      build: (body) => {
        body.append(el('p', 'hint', 'Faites glisser pour pousser les pixels. Le résultat est appliqué au calque.'))
        body.append(view)
        view.addEventListener('pointerdown', (event) => {
          last = null
          view.setPointerCapture(event.pointerId)
          paint(event)
        })
        view.addEventListener('pointermove', (event) => { if (event.buttons) paint(event) })
      },
      onOk: async () => {
        showProgress('Application de la fluidité…')
        const fullX = new Float32Array(layer.canvas.width * layer.canvas.height)
        const fullY = new Float32Array(layer.canvas.width * layer.canvas.height)
        for (let y = 0; y < layer.canvas.height; y++) {
          for (let x = 0; x < layer.canvas.width; x++) {
            const sx = Math.min(width - 1, x * scale)
            const sy = Math.min(height - 1, y * scale)
            const sample = Math.floor(sy) * width + Math.floor(sx)
            const i = y * layer.canvas.width + x
            fullX[i] = dx[sample] / scale
            fullY[i] = dy[sample] / scale
          }
        }
        const processed = await processDisplace(source.data, layer.canvas.width, layer.canvas.height, fullX, fullY)
        const canvas = createCanvas(layer.canvas.width, layer.canvas.height)
        const image = getCtx(canvas).createImageData(canvas.width, canvas.height)
        image.data.set(processed)
        getCtx(canvas).putImageData(image, 0, 0)
        const { replaceActiveRaster } = await import('../core/editor')
        replaceActiveRaster(canvas, layer.x, layer.y, 'Fluidité')
        showProgress(null)
        resolve()
      },
      onCancel: () => resolve(),
    })
  })
}

export async function warpDialog(): Promise<void> {
  const layer = activeLayer()
  if (!layer || layer.kind !== 'raster') {
    message('La déformation s’applique à un calque de pixels.', 'warn')
    return
  }
  const cols = 4
  const rows = 4
  const grid = identityGrid(layer.canvas.width, layer.canvas.height, cols, rows)
  const view = el('canvas', 'liquify-view')
  const scale = Math.min(1, 460 / Math.max(layer.canvas.width, layer.canvas.height))
  view.width = Math.round(layer.canvas.width * scale)
  view.height = Math.round(layer.canvas.height * scale)
  let drag = -1
  const redraw = () => {
    const data = getCtx(layer.canvas).getImageData(0, 0, layer.canvas.width, layer.canvas.height)
    const warped = meshWarp(data.data, data.width, data.height, grid, cols, rows)
    const full = createCanvas(data.width, data.height)
    const image = getCtx(full).createImageData(data.width, data.height)
    image.data.set(warped)
    getCtx(full).putImageData(image, 0, 0)
    const ctx = getCtx(view)
    ctx.drawImage(full, 0, 0, view.width, view.height)
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'
    grid.forEach((point, index) => {
      const x = point.x * scale
      const y = point.y * scale
      ctx.strokeRect(x - 3, y - 3, 6, 6)
      if ((index + 1) % (cols + 1) !== 0 && grid[index + 1]) {
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(grid[index + 1].x * scale, grid[index + 1].y * scale)
        ctx.stroke()
      }
    })
  }
  redraw()
  view.addEventListener('pointerdown', (event) => {
    const rect = view.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width * layer.canvas.width
    const y = (event.clientY - rect.top) / rect.height * layer.canvas.height
    drag = grid.findIndex((point) => Math.hypot(point.x - x, point.y - y) < 18 / scale)
    view.setPointerCapture(event.pointerId)
  })
  view.addEventListener('pointermove', (event) => {
    if (drag < 0 || !event.buttons) return
    const rect = view.getBoundingClientRect()
    grid[drag] = {
      x: (event.clientX - rect.left) / rect.width * layer.canvas.width,
      y: (event.clientY - rect.top) / rect.height * layer.canvas.height,
    }
    redraw()
  })
  await new Promise<void>((resolve) => {
    openDialog({
      title: 'Déformation',
      wide: true,
      build: (body) => {
        body.append(el('p', 'hint', 'Déplacez les points de la grille.'))
        body.append(view)
      },
      onOk: async () => {
        showProgress('Déformation…')
        const data = getCtx(layer.canvas).getImageData(0, 0, layer.canvas.width, layer.canvas.height)
        const warped = meshWarp(data.data, data.width, data.height, grid, cols, rows)
        const canvas = createCanvas(data.width, data.height)
        const image = getCtx(canvas).createImageData(data.width, data.height)
        image.data.set(warped)
        getCtx(canvas).putImageData(image, 0, 0)
        const { replaceActiveRaster } = await import('../core/editor')
        replaceActiveRaster(canvas, layer.x, layer.y, 'Déformation')
        showProgress(null)
        resolve()
      },
      onCancel: () => resolve(),
    })
  })
  void displace
}

export function stylesDialog(): void {
  const layer = activeLayer()
  if (!layer) return
  const before = structuredClone(layer.styles)
  const style = layer.styles
  openDialog({
    title: 'Style de calque',
    build: (body) => {
      body.append(checkBox('Ombre portée', !!style.dropShadow, (value) => {
        style.dropShadow = value ? { color: '#000000', opacity: 0.6, angle: 90, distance: 12, size: 12 } : undefined
        preview()
      }))
      body.append(slider('Distance de l’ombre', 0, 80, style.dropShadow?.distance ?? 12, 1, (value) => {
        style.dropShadow = { ...(style.dropShadow ?? { color: '#000', opacity: 0.6, angle: 90, size: 12 }), distance: value }
        preview()
      }))
      body.append(checkBox('Lueur externe', !!style.outerGlow, (value) => {
        style.outerGlow = value ? { color: foreground(), opacity: 0.8, size: 16 } : undefined
        preview()
      }))
      body.append(checkBox('Lueur interne', !!style.innerGlow, (value) => {
        style.innerGlow = value ? { color: '#ffffff', opacity: 0.7, size: 10 } : undefined
        preview()
      }))
      body.append(checkBox('Contour', !!style.stroke, (value) => {
        style.stroke = value ? { color: foreground(), size: 3, opacity: 1, position: 'outside' } : undefined
        preview()
      }))
      body.append(checkBox('Biseautage', !!style.bevel, (value) => {
        style.bevel = value ? { size: 4, softness: 2, angle: 120 } : undefined
        preview()
      }))
      body.append(checkBox('Incrustation couleur', !!style.colorOverlay, (value) => {
        style.colorOverlay = value ? { color: foreground(), opacity: 0.45 } : undefined
        preview()
      }))
      body.append(checkBox('Incrustation en dégradé', !!style.gradientOverlay, (value) => {
        style.gradientOverlay = value ? { from: foreground(), to: '#ffffff', angle: 90, opacity: 0.5 } : undefined
        preview()
      }))
    },
    onOk: () => commitStyles(layer.id, before),
    onCancel: () => {
      layer.styles = before
      import('../core/editor').then(({ touchPaint }) => touchPaint())
    },
  })
  function preview() {
    import('../core/editor').then(({ touchPaint }) => touchPaint())
  }
}

export function aboutDialog(): void {
  openDialog({
    title: 'À propos de Studio Photo',
    build: (body) => {
      body.append(el('p', undefined, 'Studio Photo est un éditeur d’images gratuit. Les photos restent sur cet appareil : aucun compte, aucune publicité, aucun envoi vers un serveur.'))
      body.append(el('p', undefined, 'Une réalisation des Éditions Bastien.'))
      body.append(el('p', 'hint', 'Le détourage automatique télécharge une fois un modèle ouvert (U²-Net, licence Apache 2.0) puis le conserve dans le cache du navigateur.'))
    },
    ok: 'Fermer',
  })
}

export function shortcutsDialog(): void {
  const lines = [
    'V déplacement · M sélection · L lasso · W baguette',
    'C recadrage · B pinceau · E gomme · S tampon · J correcteur',
    'G dégradé · Maj+G pot de peinture · I pipette · T texte',
    'U forme · P plume · H main · Z zoom · O densité · R flou',
    'Ctrl+Z annuler · Ctrl+Y rétablir · Ctrl+S enregistrer',
    'Ctrl+A tout sélectionner · Ctrl+D désélectionner',
    'Ctrl+C copier · Ctrl+X couper · Ctrl+V coller · Ctrl+J dupliquer',
    'Ctrl+T transformation · Ctrl+0 ajuster · Ctrl+1 taille réelle',
    '[ et ] taille du pinceau · X échanger les couleurs · D couleurs par défaut',
    'Espace main temporaire · Alt pipette ou source du tampon',
  ]
  openDialog({
    title: 'Raccourcis clavier',
    build: (body) => lines.forEach((line) => body.append(el('p', undefined, line))),
    ok: 'Fermer',
  })
}

export function renameDialog(): void {
  const layer = activeLayer()
  if (!layer) return
  let name = layer.name
  openDialog({
    title: 'Renommer le calque',
    build: (body) => {
      const input = el('input')
      input.value = name
      input.addEventListener('input', () => { name = input.value })
      body.append(input)
    },
    onOk: () => import('../core/editor').then(({ renameLayer }) => renameLayer(layer.id, name)),
  })
}

export function gridDialog(): void {
  const doc = getDoc()
  let size = doc?.gridSize ?? 50
  openDialog({
    title: 'Taille de la grille',
    build: (body) => body.append(slider('Pas', 5, 200, size, 1, (value) => { size = value })),
    onOk: () => patchView({ gridSize: Math.round(size) }),
  })
}

function colorField(label: string, value: string, onChange: (value: string) => void): HTMLLabelElement {
  const wrap = el('label', 'field inline')
  wrap.append(el('span', 'field-label', label))
  const input = el('input')
  input.type = 'color'
  input.value = value
  input.addEventListener('input', () => onChange(input.value))
  wrap.append(input)
  return wrap
}

void 0
