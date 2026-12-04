import { consumeUpdateNotice } from '../platform/updates'
import {
  foreground,
  getDoc,
  isDirty,
  options,
  patchOptions,
  setNotifier,
  setProgress,
  setTool,
  subscribe,
  tool,
} from '../core/editor'
import type { ToolId } from '../core/types'
import { menuModel, onDropFiles, offerRecovery, run, bindFileInput, autosaveTick } from './commands'
import { el } from './dom'
import { mountPanels } from './panels'
import { session } from './session'
import { mountToasts, toast } from './toast'
import {
  applyCrop,
  applyPerspective,
  cursorSize,
  noteTool,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  penToSelection,
  penToShape,
  setSpace,
} from './tools'
import { fit, mountViewport, paint, setCursorRadius, viewSize } from './viewport'
import { openAdjustment } from './dialogs'

const TOOLS: { id: ToolId; label: string; key: string; icon: string }[] = [
  { id: 'move', label: 'Déplacement', key: 'V', icon: 'move' },
  { id: 'marquee', label: 'Rectangle de sélection', key: 'M', icon: 'rect' },
  { id: 'lasso', label: 'Lasso', key: 'L', icon: 'lasso' },
  { id: 'wand', label: 'Baguette magique', key: 'W', icon: 'wand' },
  { id: 'crop', label: 'Recadrage', key: 'C', icon: 'crop' },
  { id: 'eyedropper', label: 'Pipette', key: 'I', icon: 'drop' },
  { id: 'brush', label: 'Pinceau', key: 'B', icon: 'brush' },
  { id: 'eraser', label: 'Gomme', key: 'E', icon: 'eraser' },
  { id: 'clone', label: 'Tampon de duplication', key: 'S', icon: 'clone' },
  { id: 'heal', label: 'Correcteur', key: 'J', icon: 'heal' },
  { id: 'gradient', label: 'Dégradé', key: 'G', icon: 'grad' },
  { id: 'bucket', label: 'Pot de peinture', key: 'Maj+G', icon: 'bucket' },
  { id: 'dodge', label: 'Densité', key: 'O', icon: 'dodge' },
  { id: 'blur', label: 'Flou / doigt', key: 'R', icon: 'blur' },
  { id: 'text', label: 'Texte', key: 'T', icon: 'text' },
  { id: 'shape', label: 'Forme', key: 'U', icon: 'shape' },
  { id: 'pen', label: 'Plume', key: 'P', icon: 'pen' },
  { id: 'hand', label: 'Main', key: 'H', icon: 'hand' },
  { id: 'zoom', label: 'Zoom', key: 'Z', icon: 'zoom' },
]

export function mount(): void {
  const app = el('div', 'app')
  app.dataset.panels = 'open'
  const top = el('header', 'topbar')
  const brand = el('div', 'brand')
  brand.append(el('strong', undefined, 'Studio Photo'), el('span', 'brand-sub', 'Éditions Bastien'))
  const menuButton = el('button', 'menu-toggle', 'Menu')
  menuButton.type = 'button'
  const menubar = el('nav', 'menubar')
  menubar.id = 'menubar'
  top.append(brand, menuButton, menubar)
  const optionsBar = el('div', 'options')
  optionsBar.id = 'options'
  const workspace = el('div', 'workspace')
  const toolbar = el('aside', 'toolbar')
  toolbar.id = 'toolbar'
  const stage = el('main', 'stage')
  stage.id = 'stage'
  const empty = el('div', 'empty')
  empty.id = 'empty'
  empty.append(el('h2', undefined, 'Studio Photo'), el('p', undefined, 'Déposez une image ici, ou créez un nouveau document. Tout le traitement reste sur cet appareil.'))
  const actions = el('div', 'empty-actions')
  const create = el('button', 'btn primary', 'Nouveau document')
  create.type = 'button'
  create.addEventListener('click', () => void run('new'))
  const open = el('button', 'btn', 'Ouvrir une image')
  open.type = 'button'
  open.addEventListener('click', () => void run('open'))
  actions.append(create, open)
  empty.append(actions)
  stage.append(empty)
  const panels = el('aside', 'panels')
  panels.id = 'panels'
  workspace.append(toolbar, stage, panels)
  const status = el('footer', 'statusbar')
  status.id = 'status'
  const file = el('input')
  file.type = 'file'
  file.hidden = true
  file.accept = 'image/*,.studio,.psd,application/octet-stream'
  app.append(top, optionsBar, workspace, status, file)
  document.getElementById('app')?.replaceWith(app)
  mountViewport(stage)
  mountPanels(panels, (type) => openAdjustment(type as never))
  mountToasts(app)
  bindFileInput(file)
  buildMenus(menubar, menuButton)
  buildTools(toolbar)
  setCursorRadius(() => cursorSize())
  setNotifier((text, kind) => toast(text, kind ?? 'info'))
  setProgress((text) => {
    let node = document.getElementById('progress')
    if (!text) {
      node?.remove()
      return
    }
    if (!node) {
      node = el('div', 'progress')
      node.id = 'progress'
      app.append(node)
    }
    node.textContent = text
  })
  subscribe(() => refresh())
  stage.addEventListener('pointerdown', onPointerDown)
  stage.addEventListener('pointermove', onPointerMove)
  stage.addEventListener('pointerup', onPointerUp)
  stage.addEventListener('pointerleave', () => paint())
  stage.addEventListener('dragover', (event) => event.preventDefault())
  stage.addEventListener('drop', (event) => {
    event.preventDefault()
    if (event.dataTransfer?.files?.length) onDropFiles(event.dataTransfer.files, !!getDoc())
  })
  window.addEventListener('paste', (event) => {
    const items = event.clipboardData?.items
    if (!items) return
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) onDropFiles(createList(file), !!getDoc())
      }
    }
  })
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', (event) => { if (event.code === 'Space') setSpace(false) })
  window.addEventListener('beforeunload', (event) => {
    if (!isDirty()) return
    event.preventDefault()
  })
  document.body.addEventListener('studio-transform', () => {
    session.transform = !session.transform
    toast(session.transform ? 'Transformation manuelle : faites glisser pour mettre à l’échelle et pivoter.' : 'Transformation terminée.')
    paint()
  })
  if (window.matchMedia('(max-width: 860px)').matches) app.dataset.panels = 'closed'
  chooseTool('move')
  refresh()
  window.setInterval(() => void autosaveTick(), 20000)
  void offerRecovery()
  if (consumeUpdateNotice()) toast('Studio Photo a été mis à jour.')
  requestAnimationFrame(() => fit())
}

function createList(file: File): FileList {
  const transfer = new DataTransfer()
  transfer.items.add(file)
  return transfer.files
}

function buildMenus(bar: HTMLElement, toggle: HTMLButtonElement): void {
  const drawer = el('div', 'menu-drawer')
  drawer.hidden = true
  menuModel().forEach((menu) => {
    const wrap = el('div', 'menu')
    const title = el('button', 'menu-title', menu.label)
    title.type = 'button'
    title.dataset.menu = menu.id
    const drop = el('div', 'dropdown')
    menu.items.forEach((item) => {
      if ('type' in item) {
        drop.append(el('div', 'sep'))
        return
      }
      const button = el('button')
      button.type = 'button'
      button.dataset.action = item.action
      const label = el('span', undefined, item.label)
      button.append(label)
      if (item.shortcut) button.append(el('span', 'shortcut', item.shortcut))
      button.addEventListener('click', () => {
        closeMenus()
        drawer.hidden = true
        void run(item.action)
      })
      drop.append(button)
    })
    title.addEventListener('click', () => {
      const open = drop.classList.contains('open')
      closeMenus()
      if (!open) drop.classList.add('open')
    })
    wrap.append(title, drop)
    bar.append(wrap)
    const block = el('section')
    block.append(el('h3', undefined, menu.label))
    menu.items.forEach((item) => {
      if ('type' in item) return
      const button = el('button', 'drawer-item', item.label)
      button.type = 'button'
      button.addEventListener('click', () => {
        drawer.hidden = true
        void run(item.action)
      })
      block.append(button)
    })
    drawer.append(block)
  })
  document.body.append(drawer)
  toggle.addEventListener('click', () => { drawer.hidden = !drawer.hidden })
  document.addEventListener('pointerdown', (event) => {
    if (!(event.target as HTMLElement).closest?.('.menu')) closeMenus()
  })
}

function closeMenus(): void {
  document.querySelectorAll('.dropdown.open').forEach((node) => node.classList.remove('open'))
}

function buildTools(bar: HTMLElement): void {
  TOOLS.forEach((item) => {
    const button = el('button', 'tool')
    button.type = 'button'
    button.dataset.tool = item.id
    button.title = `${item.label} (${item.key})`
    button.innerHTML = icon(item.icon)
    button.setAttribute('aria-label', item.label)
    button.addEventListener('click', () => chooseTool(item.id))
    bar.append(button)
  })
  const panels = el('button', 'tool panels-toggle', '▦')
  panels.type = 'button'
  panels.title = 'Panneaux'
  panels.addEventListener('click', () => {
    const app = document.querySelector('.app') as HTMLElement | null
    if (!app) return
    app.dataset.panels = app.dataset.panels === 'closed' ? 'open' : 'closed'
  })
  bar.append(panels)
}

function chooseTool(id: ToolId): void {
  setTool(id)
  noteTool(id)
  document.querySelectorAll('.tool').forEach((node) => node.classList.toggle('active', (node as HTMLElement).dataset.tool === id))
  renderOptions()
}

function renderOptions(): void {
  const bar = document.getElementById('options')
  if (!bar) return
  bar.replaceChildren()
  const opts = options()
  const id = tool()
  const add = (node: HTMLElement) => bar.append(node)
  if (id === 'marquee') {
    add(choice('Forme', [['rect', 'Rectangle'], ['ellipse', 'Ellipse']], opts.marqueeMode, (value) => patchOptions({ marqueeMode: value as 'rect' | 'ellipse' })))
  }
  if (id === 'lasso') add(choice('Mode', [['free', 'Libre'], ['poly', 'Polygonal']], opts.lassoMode, (value) => patchOptions({ lassoMode: value as 'free' | 'poly' })))
  if (id === 'wand') {
    add(choice('Mode', [['wand', 'Baguette'], ['quick', 'Sélection rapide']], opts.wandMode, (value) => patchOptions({ wandMode: value as 'wand' | 'quick' })))
    add(range('Tolérance', 0, 120, opts.tolerance, (value) => patchOptions({ tolerance: value })))
    add(check('Contigu', opts.contiguous, (value) => patchOptions({ contiguous: value })))
  }
  if (id === 'crop') {
    add(choice('Mode', [['crop', 'Recadrage'], ['perspective', 'Perspective'], ['straighten', 'Redresser']], opts.cropMode, (value) => patchOptions({ cropMode: value as 'crop' | 'perspective' | 'straighten' })))
    add(choice('Rapport', [['libre', 'Libre'], ['1:1', '1:1'], ['4:5', '4:5'], ['3:2', '3:2'], ['16:9', '16:9'], ['9:16', '9:16']], opts.cropRatio, (value) => patchOptions({ cropRatio: value })))
    add(actionBtn('Appliquer le recadrage', () => applyCrop()))
    add(actionBtn('Appliquer la perspective', () => applyPerspective()))
  }
  if (['brush', 'eraser', 'clone', 'heal', 'dodge', 'blur'].includes(id)) {
    add(range('Taille', 1, 300, opts.size, (value) => patchOptions({ size: value })))
    add(range('Dureté', 0, 1, opts.hardness, (value) => patchOptions({ hardness: value })))
    add(range('Opacité', 0.05, 1, opts.opacity, (value) => patchOptions({ opacity: value })))
  }
  if (id === 'heal') add(choice('Mode', [['spot', 'Localisé'], ['heal', 'Correcteur']], opts.healMode, (value) => patchOptions({ healMode: value as 'spot' | 'heal' })))
  if (id === 'dodge') {
    add(choice('Outil', [['dodge', 'Densité −'], ['burn', 'Densité +'], ['sponge', 'Éponge']], opts.dodgeMode, (value) => patchOptions({ dodgeMode: value as 'dodge' | 'burn' | 'sponge' })))
    add(choice('Gamme', [['shadows', 'Tons foncés'], ['midtones', 'Tons moyens'], ['highlights', 'Tons clairs']], opts.dodgeRange, (value) => patchOptions({ dodgeRange: value as 'shadows' | 'midtones' | 'highlights' })))
  }
  if (id === 'blur') add(choice('Mode', [['blur', 'Flou'], ['sharpen', 'Netteté'], ['smudge', 'Doigt']], opts.blurMode, (value) => patchOptions({ blurMode: value as 'blur' | 'sharpen' | 'smudge' })))
  if (id === 'gradient' || id === 'bucket') {
    add(choice('Type', [['linear', 'Linéaire'], ['radial', 'Radial']], opts.gradientMode, (value) => patchOptions({ gradientMode: value as 'linear' | 'radial' })))
    add(range('Tolérance', 0, 120, opts.tolerance, (value) => patchOptions({ tolerance: value })))
  }
  if (id === 'text') {
    add(choice('Police', [['Source Sans 3', 'Source Sans'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times'], ['Courier New', 'Courier'], ['Arial', 'Arial']], opts.fontFamily, (value) => patchOptions({ fontFamily: value })))
    add(range('Corps', 8, 240, opts.fontSize, (value) => patchOptions({ fontSize: value })))
    add(choice('Alignement', [['left', 'Gauche'], ['center', 'Centre'], ['right', 'Droite']], opts.textAlign, (value) => patchOptions({ textAlign: value as CanvasTextAlign })))
  }
  if (id === 'shape') {
    add(choice('Forme', [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['line', 'Trait']], opts.shapeKind, (value) => patchOptions({ shapeKind: value as 'rect' | 'ellipse' | 'line' })))
    add(range('Contour', 0, 40, opts.shapeStrokeWidth, (value) => patchOptions({ shapeStrokeWidth: value })))
  }
  if (id === 'pen') {
    add(actionBtn('Créer une sélection', () => penToSelection()))
    add(actionBtn('Créer une forme', () => penToShape()))
  }
  if (!bar.childElementCount) add(el('span', 'hint', 'Choisissez un outil. Les raccourcis suivent ceux de Photoshop.'))
}

function choice(label: string, values: [string, string][], current: string, onChange: (value: string) => void): HTMLLabelElement {
  const wrap = el('label', 'opt')
  wrap.append(el('span', undefined, label))
  const select = el('select')
  values.forEach(([value, text]) => {
    const option = el('option', undefined, text)
    option.value = value
    if (value === current) option.selected = true
    select.append(option)
  })
  select.addEventListener('change', () => onChange(select.value))
  wrap.append(select)
  return wrap
}

function range(label: string, min: number, max: number, value: number, onInput: (value: number) => void): HTMLLabelElement {
  const wrap = el('label', 'opt')
  wrap.append(el('span', undefined, label))
  const input = el('input')
  input.type = 'range'
  input.min = String(min)
  input.max = String(max)
  input.step = max <= 2 ? '0.01' : '1'
  input.value = String(value)
  input.addEventListener('input', () => onInput(Number(input.value)))
  wrap.append(input)
  return wrap
}

function check(label: string, checked: boolean, onChange: (value: boolean) => void): HTMLLabelElement {
  const wrap = el('label', 'opt check')
  const input = el('input')
  input.type = 'checkbox'
  input.checked = checked
  input.addEventListener('change', () => onChange(input.checked))
  wrap.append(input, el('span', undefined, label))
  return wrap
}

function actionBtn(label: string, action: () => void): HTMLButtonElement {
  const button = el('button', 'btn tiny', label)
  button.type = 'button'
  button.addEventListener('click', () => action())
  return button
}

function refresh(): void {
  const doc = getDoc()
  const empty = document.getElementById('empty')
  if (empty) empty.hidden = !!doc
  document.querySelectorAll('.tool').forEach((node) => node.classList.toggle('active', (node as HTMLElement).dataset.tool === tool()))
  const status = document.getElementById('status')
  if (status) {
    const size = viewSize()
    const toolName = TOOLS.find((item) => item.id === tool())?.label ?? ''
    status.textContent = doc
      ? `${doc.name} · ${doc.width} × ${doc.height} px · ${toolName} · zone ${Math.round(size.width)}×${Math.round(size.height)}`
      : 'Aucun document · Éditions Bastien'
  }
  if (!document.querySelector('.options select:focus, .options input:focus')) renderOptions()
  paint()
}

function onKey(event: KeyboardEvent): void {
  const target = event.target as HTMLElement
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return
  const cmd = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (event.code === 'Space') {
    setSpace(true)
    event.preventDefault()
    return
  }
  if (cmd && key === 'z') { event.preventDefault(); void run(event.shiftKey ? 'redo' : 'undo'); return }
  if (cmd && key === 'y') { event.preventDefault(); void run('redo'); return }
  if (cmd && key === 's') { event.preventDefault(); void run('save'); return }
  if (cmd && key === 'o') { event.preventDefault(); void run('open'); return }
  if (cmd && key === 'n') { event.preventDefault(); void run('new'); return }
  if (cmd && key === 'a') { event.preventDefault(); void run('sel-all'); return }
  if (cmd && key === 'd') { event.preventDefault(); void run('sel-none'); return }
  if (cmd && key === 'c') { event.preventDefault(); void run('copy'); return }
  if (cmd && key === 'x') { event.preventDefault(); void run('cut'); return }
  if (cmd && key === 'v') { event.preventDefault(); void run('paste'); return }
  if (cmd && key === 'j') { event.preventDefault(); void run('layer-dup'); return }
  if (cmd && key === 'e') { event.preventDefault(); void run('layer-merge'); return }
  if (cmd && key === 't') { event.preventDefault(); void run('transform'); return }
  if (cmd && (event.key === '0' || event.code === 'Digit0')) { event.preventDefault(); void run('zoom-fit'); return }
  if (cmd && (event.key === '1' || event.code === 'Digit1')) { event.preventDefault(); void run('zoom-100'); return }
  if (cmd && (event.key === '+' || event.key === '=')) { event.preventDefault(); void run('zoom-in'); return }
  if (cmd && event.key === '-') { event.preventDefault(); void run('zoom-out'); return }
  if (cmd) return
  const map: Record<string, ToolId> = {
    v: 'move', m: 'marquee', l: 'lasso', w: 'wand', c: 'crop', b: 'brush', e: 'eraser', s: 'clone',
    j: 'heal', g: event.shiftKey ? 'bucket' : 'gradient', i: 'eyedropper', t: 'text', u: 'shape',
    p: 'pen', h: 'hand', z: 'zoom', o: 'dodge', r: 'blur',
  }
  if (map[key]) {
    chooseTool(map[key])
    return
  }
  if (event.key === '[') patchOptions({ size: Math.max(1, options().size - 2) })
  if (event.key === ']') patchOptions({ size: Math.min(400, options().size + 2) })
  if (key === 'x') { void import('../core/editor').then(({ swapColors }) => swapColors()); return }
  if (key === 'd') void import('../core/editor').then(({ resetColors }) => resetColors())
  if (key === 'delete' || key === 'backspace') void run('erase')
  if (event.key === 'Enter' && tool() === 'lasso') void run('poly-close')
  if (event.key === 'Escape') {
    session.transform = false
    session.crop = null
    session.poly = null
    paint()
  }
  const step = event.shiftKey ? 10 : 1
  if (event.key === 'ArrowLeft') { event.preventDefault(); import('./tools').then(({ nudge }) => nudge(-step, 0)) }
  if (event.key === 'ArrowRight') { event.preventDefault(); import('./tools').then(({ nudge }) => nudge(step, 0)) }
  if (event.key === 'ArrowUp') { event.preventDefault(); import('./tools').then(({ nudge }) => nudge(0, -step)) }
  if (event.key === 'ArrowDown') { event.preventDefault(); import('./tools').then(({ nudge }) => nudge(0, step)) }
}

function icon(name: string): string {
  const paths: Record<string, string> = {
    move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
    rect: 'M5 6h14v12H5z',
    lasso: 'M6 14c0-6 4-8 7-5s1 9-2 9-3-2-1-3 4 0 4 2-4 6-8 3',
    wand: 'M5 19l8-8M14 6l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM17 14l.6 1.2L19 16l-1.4.8L17 18l-.6-1.2L15 16l1.4-.8z',
    crop: 'M7 3v14h14M17 21V7H3',
    drop: 'M12 4s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z',
    brush: 'M4 16c4-1 6-6 8-10 2 2 4 3 8 2-2 6-6 8-10 8-2 2-6 2-6 0z',
    eraser: 'M4 14l8-8 6 6-6 6H8zM8 18h12',
    clone: 'M8 8h8v8H8zM12 4h8v8',
    heal: 'M12 6v12M6 12h12',
    grad: 'M4 18L18 4M6 18h.1M10 18h.1M14 18h.1',
    bucket: 'M6 12l6-8 6 8v6H6zM8 18h8',
    dodge: 'M12 4a8 8 0 1 0 0 16V4z',
    blur: 'M5 16c2-6 4-6 7-6s5 0 7 6',
    text: 'M6 6h12M12 6v12',
    shape: 'M5 6h8v8H5zM14 11h6v7h-6z',
    pen: 'M5 19l4-1 9-9-3-3-9 9z',
    hand: 'M8 12V7m3 5V6m3 6V7m3 6v-3M8 12c-2 1-3 3-2 5l2 3h8l2-4v-4',
    zoom: 'M10 6a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM14 14l5 5',
  }
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name] ?? ''}"/></svg>`
}

void foreground
