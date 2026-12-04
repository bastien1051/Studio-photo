import { adjustmentLabel, histogram } from '../core/adjust'
import { getCtx } from '../core/bitmap'
import { layerPixelSize } from '../core/composite'
import {
  activeLayer,
  addSwatch,
  background,
  blendModes,
  compositeImage,
  deleteActive,
  foreground,
  getDoc,
  historyLabels,
  jumpHistory,
  setActive,
  setBackground,
  setBlend,
  setForeground,
  setLocked,
  setMaskEditing,
  setOpacity,
  setVisible,
  subscribe,
  swapColors,
} from '../core/editor'
import type { Layer } from '../core/types'
import { el } from './dom'
import { renameDialog } from './dialogs'

export function mountPanels(root: HTMLElement, openAdjust: (type: string) => void): void {
  root.append(layerPanel(), historyPanel(), adjustPanel(openAdjust), colorPanel(), histogramPanel())
  subscribe((reason) => {
    if (reason === 'paint') return
    renderLayers()
    renderHistory()
    if (reason === 'change') drawHistogram()
  })
}

function layerPanel(): HTMLElement {
  const section = el('section', 'panel')
  section.id = 'panel-layers'
  section.append(el('h2', undefined, 'Calques'))
  const controls = el('div', 'layer-controls')
  const blend = el('select')
  blend.id = 'blend-mode'
  blendModes().forEach((mode) => {
    const option = el('option', undefined, mode.label)
    option.value = mode.id
    blend.append(option)
  })
  blend.addEventListener('change', () => {
    const layer = activeLayer()
    if (layer) setBlend(layer.id, blend.value as GlobalCompositeOperation)
  })
  const opacity = el('input')
  opacity.type = 'range'
  opacity.min = '0'
  opacity.max = '100'
  opacity.value = '100'
  opacity.title = 'Opacité'
  opacity.addEventListener('input', () => {
    const layer = activeLayer()
    if (layer) setOpacity(layer.id, Number(opacity.value) / 100)
  })
  controls.append(blend, opacity)
  const list = el('div', 'layer-list')
  list.id = 'layer-list'
  section.append(controls, list)
  return section
}

function renderLayers(): void {
  const list = document.getElementById('layer-list')
  const doc = getDoc()
  if (!list || !doc) return
  if (list.contains(document.activeElement)) return
  list.replaceChildren()
  const draw = (layers: Layer[], depth: number) => {
    ;[...layers].reverse().forEach((layer) => {
      const row = el('div', 'layer-row')
      if (layer.id === doc.activeId) row.classList.add('active')
      row.style.paddingLeft = `${6 + depth * 12}px`
      row.draggable = true
      const eye = el('button', 'icon-btn', layer.visible ? '●' : '○')
      eye.title = layer.visible ? 'Masquer' : 'Afficher'
      eye.addEventListener('click', (event) => { event.stopPropagation(); setVisible(layer.id, !layer.visible) })
      const lock = el('button', 'icon-btn', layer.locked ? '▮' : '▯')
      lock.title = layer.locked ? 'Déverrouiller' : 'Verrouiller'
      lock.addEventListener('click', (event) => { event.stopPropagation(); setLocked(layer.id, !layer.locked) })
      row.append(eye, lock, thumb(layer))
      if (layer.mask) {
        const mask = el('canvas', 'thumb mask')
        mask.width = 36
        mask.height = 28
        mask.getContext('2d')?.drawImage(layer.mask, 0, 0, 36, 28)
        if (doc.maskEditing && layer.id === doc.activeId) mask.classList.add('target')
        mask.title = 'Masque de calque'
        mask.addEventListener('click', (event) => {
          event.stopPropagation()
          setActive(layer.id)
          setMaskEditing(true)
        })
        row.append(mask)
      }
      const name = el('span', 'layer-name', layer.name)
      name.title = layer.kind === 'adjustment' ? adjustmentLabel(layer.adjustment) : layer.name
      name.addEventListener('dblclick', () => renameDialog())
      row.append(name)
      row.addEventListener('click', (event) => setActive(layer.id, event.shiftKey))
      row.addEventListener('dragstart', (event) => event.dataTransfer?.setData('text/plain', layer.id))
      row.addEventListener('dragover', (event) => event.preventDefault())
      row.addEventListener('drop', (event) => {
        event.preventDefault()
        const id = event.dataTransfer?.getData('text/plain')
        if (!id) return
        const { moveLayer, findLayer } = dragApi()
        const target = findLayer(layer.id)
        if (target) moveLayer(id, layer.kind === 'group' ? layer.id : null, target.index + 1)
      })
      list.append(row)
      if (layer.kind === 'group') draw(layer.children, depth + 1)
    })
  }
  draw(doc.layers, 0)
  const layer = activeLayer()
  const blend = document.getElementById('blend-mode') as HTMLSelectElement | null
  const opacity = document.querySelector('.layer-controls input') as HTMLInputElement | null
  if (layer && blend) blend.value = layer.blend
  if (layer && opacity) opacity.value = String(Math.round(layer.opacity * 100))
}

function dragApi(): { moveLayer: typeof import('../core/editor').moveLayer; findLayer: typeof import('../core/editor').findLayer } {
  return { moveLayer: moveLayerLazy, findLayer: findLayerLazy }
}
import { findLayer as findLayerLazy, moveLayer as moveLayerLazy } from '../core/editor'

function thumb(layer: Layer): HTMLCanvasElement {
  const canvas = el('canvas', 'thumb')
  canvas.width = 36
  canvas.height = 28
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.fillStyle = '#111'
  ctx.fillRect(0, 0, 36, 28)
  if (layer.kind === 'raster') ctx.drawImage(layer.canvas, 0, 0, 36, 28)
  else if (layer.kind === 'text') {
    ctx.fillStyle = layer.fill
    ctx.font = '14px sans-serif'
    ctx.fillText('T', 12, 19)
  } else if (layer.kind === 'shape') {
    ctx.fillStyle = layer.fill
    ctx.fillRect(6, 6, 24, 16)
  } else if (layer.kind === 'adjustment') {
    ctx.fillStyle = '#8ec8ff'
    ctx.font = '11px sans-serif'
    ctx.fillText('Régl.', 4, 18)
  } else {
    ctx.strokeStyle = '#aaa'
    ctx.strokeRect(6, 6, 24, 16)
  }
  void layerPixelSize
  return canvas
}

function historyPanel(): HTMLElement {
  const section = el('section', 'panel')
  section.id = 'panel-history'
  section.append(el('h2', undefined, 'Historique'))
  section.append(el('div', 'history-list'))
  return section
}

function renderHistory(): void {
  const list = document.querySelector('.history-list')
  if (!list) return
  const { past, future } = historyLabels()
  list.replaceChildren()
  const base = el('button', 'history-item', 'Nouveau')
  base.type = 'button'
  base.addEventListener('click', () => jumpHistory(0))
  list.append(base)
  past.forEach((label, index) => {
    const button = el('button', 'history-item', label)
    button.type = 'button'
    if (index === past.length - 1) button.classList.add('current')
    button.addEventListener('click', () => jumpHistory(index + 1))
    list.append(button)
  })
  future.forEach((label) => {
    const button = el('button', 'history-item future', label)
    button.type = 'button'
    button.disabled = true
    list.append(button)
  })
}

function adjustPanel(openAdjust: (type: string) => void): HTMLElement {
  const section = el('section', 'panel')
  section.id = 'panel-adjust'
  section.append(el('h2', undefined, 'Réglages'))
  const grid = el('div', 'adjust-grid')
  const items: [string, string][] = [
    ['brightness-contrast', 'Luminosité'],
    ['levels', 'Niveaux'],
    ['curves', 'Courbes'],
    ['hue-saturation', 'Teinte'],
    ['color-balance', 'Balance'],
    ['exposure', 'Exposition'],
    ['vibrance', 'Vibrance'],
    ['black-white', 'Noir et blanc'],
    ['temperature', 'Température'],
    ['shadows-highlights', 'Tons'],
    ['hdr', 'HDR'],
    ['photo-filter', 'Filtre photo'],
    ['selective-color', 'Sélective'],
    ['channel-mixer', 'Couches'],
    ['gradient-map', 'Dégradé'],
    ['posterize', 'Isohélie'],
    ['threshold', 'Seuil'],
    ['sepia', 'Sépia'],
    ['invert', 'Négatif'],
  ]
  items.forEach(([type, label]) => {
    const button = el('button', 'adjust-btn', label)
    button.type = 'button'
    button.dataset.adjust = type
    button.addEventListener('click', () => openAdjust(type))
    grid.append(button)
  })
  section.append(grid)
  return section
}

function colorPanel(): HTMLElement {
  const section = el('section', 'panel')
  section.id = 'panel-color'
  section.append(el('h2', undefined, 'Couleurs'))
  const row = el('div', 'swatch-row')
  const fg = el('button', 'swatch fg')
  fg.title = 'Premier plan (cliquer pour choisir)'
  const bg = el('button', 'swatch bg')
  bg.title = 'Arrière-plan'
  fg.addEventListener('click', () => pick(true))
  bg.addEventListener('click', () => pick(false))
  const swap = el('button', 'icon-btn', '⇄')
  swap.title = 'Échanger les couleurs (X)'
  swap.addEventListener('click', () => swapColors())
  row.append(fg, bg, swap)
  const hex = el('input')
  hex.id = 'hex-color'
  hex.spellcheck = false
  hex.addEventListener('change', () => setForeground(hex.value.startsWith('#') ? hex.value : `#${hex.value}`))
  const rgb = el('div', 'rgb-row')
  ;['R', 'V', 'B'].forEach((label, index) => {
    const input = el('input')
    input.type = 'number'
    input.min = '0'
    input.max = '255'
    input.dataset.channel = String(index)
    input.addEventListener('change', () => {
      const channels = [...rgb.querySelectorAll('input')].map((node) => Number((node as HTMLInputElement).value))
      setForeground(`#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`)
    })
    const field = el('label', 'mini')
    field.append(el('span', undefined, label), input)
    rgb.append(field)
  })
  const swatches = el('div', 'swatches')
  swatches.id = 'swatches'
  const add = el('button', 'text-btn', 'Ajouter au nuancier')
  add.type = 'button'
  add.addEventListener('click', () => addSwatch(foreground()))
  section.append(row, hex, rgb, swatches, add)
  subscribe(() => paintColors())
  return section
}

function paintColors(): void {
  const fg = document.querySelector('.swatch.fg') as HTMLElement | null
  const bg = document.querySelector('.swatch.bg') as HTMLElement | null
  const hex = document.getElementById('hex-color') as HTMLInputElement | null
  if (fg) fg.style.background = foreground()
  if (bg) bg.style.background = background()
  if (hex && document.activeElement !== hex) hex.value = foreground()
  const channels = hexToRgb(foreground())
  document.querySelectorAll('.rgb-row input').forEach((node, index) => {
    if (document.activeElement !== node) (node as HTMLInputElement).value = String(channels[index])
  })
  const box = document.getElementById('swatches')
  if (!box) return
  box.replaceChildren()
  import('../core/editor').then(({ swatches, setForeground: setFg }) => {
    swatches().forEach((color) => {
      const button = el('button', 'mini-swatch')
      button.type = 'button'
      button.style.background = color
      button.title = color
      button.addEventListener('click', () => setFg(color))
      box.append(button)
    })
  })
}

function pick(primary: boolean): void {
  const input = el('input')
  input.type = 'color'
  input.value = primary ? foreground() : background()
  input.addEventListener('input', () => primary ? setForeground(input.value) : setBackground(input.value))
  input.click()
}

function histogramPanel(): HTMLElement {
  const section = el('section', 'panel')
  section.id = 'panel-histogram'
  section.append(el('h2', undefined, 'Histogramme'))
  const canvas = el('canvas', 'histogram')
  canvas.width = 256
  canvas.height = 80
  section.append(canvas)
  return section
}

function drawHistogram(): void {
  const canvas = document.querySelector('.histogram') as HTMLCanvasElement | null
  const image = compositeImage()
  if (!canvas || !image) return
  const data = getCtx(image).getImageData(0, 0, image.width, image.height).data
  const step = Math.max(1, Math.floor((image.width * image.height) / 80000))
  const hist = histogram(data, step)
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, 256, 80)
  ctx.fillStyle = '#111'
  ctx.fillRect(0, 0, 256, 80)
  const max = Math.max(1, ...hist.l)
  const plot = (values: Uint32Array, color: string) => {
    ctx.strokeStyle = color
    ctx.beginPath()
    for (let i = 0; i < 256; i++) {
      const y = 78 - (values[i] / max) * 74
      if (i) ctx.lineTo(i, y)
      else ctx.moveTo(i, y)
    }
    ctx.stroke()
  }
  plot(hist.r, 'rgba(230,80,80,0.9)')
  plot(hist.g, 'rgba(80,200,90,0.9)')
  plot(hist.b, 'rgba(90,140,255,0.9)')
  plot(hist.l, 'rgba(255,255,255,0.8)')
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const n = Number.parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

void deleteActive
