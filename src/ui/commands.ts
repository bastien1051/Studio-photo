import { createCanvas, getCtx, loadImageFile } from '../core/bitmap'
import {
  activeLayer,
  addEmptyLayer,
  addMask,
  adopt,
  applyLook,
  background,
  canRedo,
  canRedo as redoable,
  closeDocument,
  copySelection,
  cutSelection,
  deleteActive,
  deleteMask,
  deselect,
  duplicateActive,
  eraseSelection,
  fill,
  flatten,
  flipDocument,
  foreground,
  getDoc,
  groupSelected,
  invertMask,
  invertSelection,
  isDirty,
  isRecording,
  markClean,
  mergeDown,
  message,
  newDocument,
  nudgeLayerOrder,
  pasteClipboard,
  placeImage,
  playAction,
  rasterize,
  redo,
  rotateDocument,
  selectAll,
  setTool,
  showProgress,
  startRecording,
  stopRecording,
  toggleClipping,
  undo,
  ungroup,
} from '../core/editor'
import type { LookName } from '../core/filters'
import { clearAutosave, readAutosave, writeAutosave } from '../io/autosave'
import { deserializeProject, serializeProject } from '../io/project'
import { exportPsd, importPsd } from '../io/psd'
import { transferFile } from '../platform/save-file'
import { removeBackground, upscaleImage } from '../ai/matting'
import {
  aboutDialog,
  ask,
  canvasSizeDialog,
  exportWebDialog,
  featherDialog,
  filterDialog,
  imageSizeDialog,
  lensDialog,
  liquifyDialog,
  newDocumentDialog,
  openAdjustment,
  qualityDialog,
  refineDialog,
  renameDialog,
  rotateDialog,
  shortcutsDialog,
  stylesDialog,
  warpDialog,
} from './dialogs'
import { armRedEye, applyCrop, applyPerspective, finishPoly, penToSelection, penToShape } from './tools'
import { fit, setZoom, zoomBy } from './viewport'

let fileMode: 'open' | 'layer' = 'open'
let input: HTMLInputElement | null = null

export function bindFileInput(node: HTMLInputElement): void {
  input = node
  node.addEventListener('change', () => {
    const file = node.files?.[0]
    const asLayer = (node.dataset.mode || fileMode) === 'layer'
    node.value = ''
    if (file) void openFile(file, asLayer)
  })
}

export function menuModel(): { id: string; label: string; items: ({ type: 'sep' } | { label: string; shortcut?: string; action: string })[] }[] {
  return [
    { id: 'fichier', label: 'Fichier', items: [
      { label: 'Nouveau…', shortcut: 'Ctrl+N', action: 'new' },
      { label: 'Ouvrir…', shortcut: 'Ctrl+O', action: 'open' },
      { label: 'Importer comme calque…', action: 'place' },
      { label: 'Ouvrir un PSD…', action: 'psd-open' },
      { type: 'sep' },
      { label: 'Enregistrer le projet', shortcut: 'Ctrl+S', action: 'save' },
      { label: 'Restaurer la sauvegarde automatique', action: 'restore' },
      { type: 'sep' },
      { label: 'Exporter en PNG', action: 'export-png' },
      { label: 'Exporter en JPEG…', action: 'export-jpg' },
      { label: 'Exporter en WebP…', action: 'export-webp' },
      { label: 'Exporter pour le web…', action: 'export-web' },
      { label: 'Exporter en PSD', action: 'psd-save' },
      { label: 'Imprimer…', action: 'print' },
      { type: 'sep' },
      { label: 'Fermer', action: 'close' },
    ] },
    { id: 'edition', label: 'Édition', items: [
      { label: 'Annuler', shortcut: 'Ctrl+Z', action: 'undo' },
      { label: 'Rétablir', shortcut: 'Ctrl+Y', action: 'redo' },
      { type: 'sep' },
      { label: 'Couper', shortcut: 'Ctrl+X', action: 'cut' },
      { label: 'Copier', shortcut: 'Ctrl+C', action: 'copy' },
      { label: 'Coller', shortcut: 'Ctrl+V', action: 'paste' },
      { label: 'Effacer', action: 'erase' },
      { label: 'Remplir avec le premier plan', action: 'fill' },
      { type: 'sep' },
      { label: 'Transformation manuelle', shortcut: 'Ctrl+T', action: 'transform' },
      { label: 'Démarrer l’enregistrement', action: 'record' },
      { label: 'Arrêter l’enregistrement', action: 'record-stop' },
      { label: 'Exécuter une action…', action: 'play' },
    ] },
    { id: 'image', label: 'Image', items: [
      { label: 'Taille de l’image…', action: 'image-size' },
      { label: 'Taille de la zone de travail…', action: 'canvas-size' },
      { label: 'Rotation 90° horaire', action: 'rotate-cw' },
      { label: 'Rotation 90° antihoraire', action: 'rotate-ccw' },
      { label: 'Rotation 180°', action: 'rotate-180' },
      { label: 'Rotation arbitraire…', action: 'rotate' },
      { label: 'Symétrie horizontale', action: 'flip-h' },
      { label: 'Symétrie verticale', action: 'flip-v' },
      { type: 'sep' },
      { label: 'Correction de l’objectif…', action: 'lens' },
      { label: 'Supprimer l’arrière-plan', action: 'remove-bg' },
      { label: 'Agrandir…', action: 'upscale' },
      { label: 'Yeux rouges', action: 'redeye' },
    ] },
    { id: 'calque', label: 'Calque', items: [
      { label: 'Nouveau calque', shortcut: 'Ctrl+Maj+N', action: 'layer-new' },
      { label: 'Dupliquer', shortcut: 'Ctrl+J', action: 'layer-dup' },
      { label: 'Supprimer', action: 'layer-del' },
      { label: 'Renommer…', action: 'layer-rename' },
      { type: 'sep' },
      { label: 'Monter', action: 'layer-up' },
      { label: 'Descendre', action: 'layer-down' },
      { label: 'Fusionner avec le calque inférieur', shortcut: 'Ctrl+E', action: 'layer-merge' },
      { label: 'Aplatir l’image', action: 'layer-flatten' },
      { type: 'sep' },
      { label: 'Ajouter un masque', action: 'mask' },
      { label: 'Supprimer le masque', action: 'mask-del' },
      { label: 'Inverser le masque', action: 'mask-invert' },
      { label: 'Masque d’écrêtage', action: 'clip' },
      { label: 'Grouper', action: 'group' },
      { label: 'Dissocier', action: 'ungroup' },
      { label: 'Style de calque…', action: 'style' },
      { label: 'Pixelliser', action: 'raster' },
      { type: 'sep' },
      { label: 'Calque de réglage : Courbes', action: 'adj-curves' },
      { label: 'Calque de réglage : Teinte/Saturation', action: 'adj-hue' },
    ] },
    { id: 'selection', label: 'Sélection', items: [
      { label: 'Tout sélectionner', shortcut: 'Ctrl+A', action: 'sel-all' },
      { label: 'Désélectionner', shortcut: 'Ctrl+D', action: 'sel-none' },
      { label: 'Intervertir', shortcut: 'Ctrl+Maj+I', action: 'sel-invert' },
      { label: 'Contour progressif…', action: 'feather' },
      { label: 'Améliorer le contour…', action: 'refine' },
      { label: 'Sélectionner le sujet', action: 'subject' },
      { label: 'Remplir d’après le contenu', action: 'content' },
      { type: 'sep' },
      { label: 'Fermer le lasso polygonal', action: 'poly-close' },
      { label: 'Tracé → sélection', action: 'pen-sel' },
      { label: 'Tracé → forme', action: 'pen-shape' },
    ] },
    { id: 'filtre', label: 'Filtre', items: [
      { label: 'Flou gaussien…', action: 'blur' },
      { label: 'Netteté…', action: 'sharpen' },
      { label: 'Masque de flou…', action: 'unsharp' },
      { label: 'Bruit…', action: 'noise' },
      { label: 'Réduction du bruit…', action: 'denoise' },
      { label: 'Pixellisation…', action: 'pixelate' },
      { label: 'Vignette…', action: 'vignette' },
      { label: 'Estampe…', action: 'emboss' },
      { label: 'Fluidité…', action: 'liquify' },
      { label: 'Déformation…', action: 'warp' },
      { type: 'sep' },
      { label: 'Look Éclat', action: 'look-eclat' },
      { label: 'Look Mat', action: 'look-mat' },
      { label: 'Look Cinéma', action: 'look-cinema' },
      { label: 'Look Chaud', action: 'look-chaud' },
      { label: 'Look Froid', action: 'look-froid' },
      { label: 'Look Doux', action: 'look-doux' },
      { label: 'Look Netteté', action: 'look-net' },
    ] },
    { id: 'affichage', label: 'Affichage', items: [
      { label: 'Zoom avant', shortcut: 'Ctrl++', action: 'zoom-in' },
      { label: 'Zoom arrière', shortcut: 'Ctrl+-', action: 'zoom-out' },
      { label: 'Taille réelle', shortcut: 'Ctrl+1', action: 'zoom-100' },
      { label: 'Ajuster à l’écran', shortcut: 'Ctrl+0', action: 'zoom-fit' },
      { type: 'sep' },
      { label: 'Règles', action: 'rulers' },
      { label: 'Repères', action: 'guides' },
      { label: 'Grille', action: 'grid' },
      { label: 'Magnétisme', action: 'snap' },
      { label: 'Panneaux', action: 'panels' },
    ] },
    { id: 'aide', label: 'Aide', items: [
      { label: 'Raccourcis clavier', action: 'help' },
      { label: 'À propos de Studio Photo', action: 'about' },
    ] },
  ]
}

export async function run(action: string): Promise<void> {
  const doc = getDoc()
  switch (action) {
    case 'new':
      if (!(await confirmDirty())) return
      newDocumentDialog((width, height, fill) => { newDocument(width, height, fill); fit() })
      return
    case 'open': fileMode = 'open'; if (input) input.dataset.mode = 'open'; input?.click(); return
    case 'place': fileMode = 'layer'; if (input) input.dataset.mode = 'layer'; input?.click(); return
    case 'psd-open': fileMode = 'open'; input?.click(); return
    case 'save': await saveProject(); return
    case 'restore': await offerRecovery(); return
    case 'export-png': await exportImage('image/png', 1); return
    case 'export-jpg': qualityDialog('Exporter en JPEG', (quality) => void exportImage('image/jpeg', quality)); return
    case 'export-webp': qualityDialog('Exporter en WebP', (quality) => void exportImage('image/webp', quality)); return
    case 'export-web': exportWebDialog((w, h, type, quality, cover) => void exportWeb(w, h, type, quality, cover)); return
    case 'psd-save': await savePsd(); return
    case 'print': printDoc(); return
    case 'close': if (await confirmDirty()) closeDocument(); return
    case 'undo': undo(); return
    case 'redo': redo(); return
    case 'cut': cutSelection(); return
    case 'copy': copySelection(); return
    case 'paste': pasteClipboard(); return
    case 'erase': eraseSelection(); return
    case 'fill': fill(foreground()); return
    case 'transform': document.body.dispatchEvent(new CustomEvent('studio-transform')); return
    case 'record': {
      const name = window.prompt('Nom de l’action', 'Action 1')
      if (name) startRecording(name)
      return
    }
    case 'record-stop': stopRecording(); return
    case 'play': await chooseAction(); return
    case 'image-size': imageSizeDialog(); return
    case 'canvas-size': canvasSizeDialog(); return
    case 'rotate-cw': rotateDocument(90); return
    case 'rotate-ccw': rotateDocument(-90); return
    case 'rotate-180': rotateDocument(180); return
    case 'rotate': rotateDialog(); return
    case 'flip-h': flipDocument('h'); return
    case 'flip-v': flipDocument('v'); return
    case 'lens': lensDialog(); return
    case 'remove-bg': await removeBg(false); return
    case 'subject': await removeBg(true); return
    case 'upscale': await upscale(); return
    case 'redeye': armRedEye(); return
    case 'layer-new': addEmptyLayer(); return
    case 'layer-dup': duplicateActive(); return
    case 'layer-del': deleteActive(); return
    case 'layer-rename': renameDialog(); return
    case 'layer-up': if (doc?.activeId) nudgeLayerOrder(doc.activeId, 1); return
    case 'layer-down': if (doc?.activeId) nudgeLayerOrder(doc.activeId, -1); return
    case 'layer-merge': mergeDown(); return
    case 'layer-flatten': flatten(); return
    case 'mask': addMask(true); return
    case 'mask-del': deleteMask(); return
    case 'mask-invert': invertMask(); return
    case 'clip': toggleClipping(); return
    case 'group': groupSelected(); return
    case 'ungroup': ungroup(); return
    case 'style': stylesDialog(); return
    case 'raster': rasterize(); return
    case 'adj-curves': openAdjustment('curves'); return
    case 'adj-hue': openAdjustment('hue-saturation'); return
    case 'sel-all': selectAll(); return
    case 'sel-none': deselect(); return
    case 'sel-invert': invertSelection(); return
    case 'feather': featherDialog(); return
    case 'refine': refineDialog(); return
    case 'content': {
      const { inpaintSelection } = await import('../core/editor')
      await inpaintSelection(5)
      return
    }
    case 'poly-close': finishPoly(); return
    case 'pen-sel': penToSelection(); return
    case 'pen-shape': penToShape(); return
    case 'blur': filterDialog('blur', 'Flou gaussien', [{ key: 'radius', label: 'Rayon', min: 0.5, max: 40, value: 4, step: 0.5 }]); return
    case 'sharpen': filterDialog('sharpen', 'Netteté', [{ key: 'amount', label: 'Force', min: 0.1, max: 2, value: 0.7, step: 0.1 }]); return
    case 'unsharp': filterDialog('unsharp', 'Masque de flou', [
      { key: 'radius', label: 'Rayon', min: 0.5, max: 12, value: 2, step: 0.1 },
      { key: 'amount', label: 'Quantité', min: 0.2, max: 3, value: 1.2, step: 0.1 },
    ]); return
    case 'noise': filterDialog('noise', 'Bruit', [{ key: 'amount', label: 'Quantité', min: 1, max: 80, value: 12, step: 1 }]); return
    case 'denoise': filterDialog('denoise', 'Réduction du bruit', [{ key: 'radius', label: 'Rayon', min: 1, max: 3, value: 1, step: 1 }]); return
    case 'pixelate': filterDialog('pixelate', 'Pixellisation', [{ key: 'size', label: 'Taille', min: 2, max: 64, value: 8, step: 1 }]); return
    case 'vignette': filterDialog('vignette', 'Vignette', [{ key: 'amount', label: 'Intensité', min: 0, max: 100, value: 55, step: 1 }]); return
    case 'emboss': filterDialog('emboss', 'Estampe', [{ key: 'strength', label: 'Relief', min: 0.2, max: 3, value: 1, step: 0.1 }]); return
    case 'liquify': await liquifyDialog(); return
    case 'warp': await warpDialog(); return
    case 'look-eclat': await look('eclat'); return
    case 'look-mat': await look('mat'); return
    case 'look-cinema': await look('cinema'); return
    case 'look-chaud': await look('chaud'); return
    case 'look-froid': await look('froid'); return
    case 'look-doux': await look('doux'); return
    case 'look-net': await look('net'); return
    case 'zoom-in': zoomBy(1.25); return
    case 'zoom-out': zoomBy(1 / 1.25); return
    case 'zoom-100': setZoom(1); return
    case 'zoom-fit': fit(); return
    case 'rulers': patch('showRulers'); return
    case 'guides': patch('showGuides'); return
    case 'grid': patch('showGrid'); return
    case 'snap': patch('snap'); return
    case 'panels': document.querySelector('.app')?.toggleAttribute('data-panels-open'); togglePanels(); return
    case 'help': shortcutsDialog(); return
    case 'about': aboutDialog(); return
    case 'crop-apply': applyCrop(); return
    case 'perspective-apply': applyPerspective(); return
    default:
      if (action.startsWith('adj-')) openAdjustment(action.slice(4) as never)
      else if (action.startsWith('tool-')) setTool(action.slice(5) as never)
  }
  void redoable
  void canRedo
  void isRecording
  void background
  void activeLayer
}

async function confirmDirty(): Promise<boolean> {
  if (!getDoc() || !isDirty()) return true
  return ask('Le document a été modifié. Continuer sans enregistrer ?')
}

export async function openFile(file: File, asLayer: boolean): Promise<void> {
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.studio')) {
    if (!(await confirmDirty())) return
    const bundle = await deserializeProject(new Uint8Array(await file.arrayBuffer()))
    adopt(bundle.doc, bundle.fg, bundle.bg)
    fit()
    message(`Projet ouvert : ${bundle.doc.name}`)
    return
  }
  if (lower.endsWith('.psd')) {
    if (!(await confirmDirty())) return
    showProgress('Lecture du PSD…')
    try {
      const loaded = await importPsd(await file.arrayBuffer())
      loaded.name = file.name.replace(/\.psd$/i, '')
      adopt(loaded)
      fit()
      message('PSD importé. Les styles complexes sont pixellisés.')
    } finally {
      showProgress(null)
    }
    return
  }
  const canvas = await loadImageFile(file)
  const name = file.name.replace(/\.[^.]+$/, '')
  if (!asLayer && !(await confirmDirty())) return
  placeImage(canvas, name, !asLayer || !getDoc())
  if (!asLayer) fit()
  message(asLayer && getDoc() ? 'Image ajoutée sur un calque.' : 'Image ouverte.')
}

async function saveProject(): Promise<void> {
  const doc = getDoc()
  if (!doc) return
  showProgress('Enregistrement…')
  try {
    const bytes = await serializeProject(doc, foreground(), background())
    const blob = new Blob([bytes.slice()], { type: 'application/octet-stream' })
    const note = await transferFile(blob, `${doc.name || 'projet'}.studio`, 'save', 'Projet Studio Photo')
    markClean()
    message(note)
  } finally {
    showProgress(null)
  }
}

async function savePsd(): Promise<void> {
  const doc = getDoc()
  if (!doc) return
  showProgress('Export PSD…')
  try {
    const bytes = await exportPsd(doc)
    const blob = new Blob([bytes.slice()], { type: 'application/octet-stream' })
    const note = await transferFile(blob, `${doc.name || 'image'}.psd`, 'save', 'Image Photoshop')
    message(note)
  } finally {
    showProgress(null)
  }
}

async function exportImage(type: string, quality: number): Promise<void> {
  const doc = getDoc()
  const source = (await import('../core/editor')).compositeImage()
  if (!doc || !source) return
  const canvas = createCanvas(source.width, source.height)
  const ctx = getCtx(canvas)
  if (type !== 'image/png') {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.drawImage(source, 0, 0)
  const blob = await toBlob(canvas, type, quality)
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'
  message(await transferFile(blob, `${doc.name || 'image'}.${ext}`, 'save', 'Image Studio Photo'))
}

async function exportWeb(width: number, height: number, type: string, quality: number, cover: boolean): Promise<void> {
  const doc = getDoc()
  const source = (await import('../core/editor')).compositeImage()
  if (!doc || !source) return
  const canvas = createCanvas(width, height)
  const ctx = getCtx(canvas)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  const scale = cover ? Math.max(width / source.width, height / source.height) : Math.min(width / source.width, height / source.height)
  const w = source.width * scale
  const h = source.height * scale
  ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h)
  const blob = await toBlob(canvas, type, quality)
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'
  message(await transferFile(blob, `${doc.name || 'web'}-${width}x${height}.${ext}`, 'save', 'Export web'))
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('export')), type, quality))
}

function printDoc(): void {
  const source = (document.createElement('canvas'))
  void source
  import('../core/editor').then(({ compositeImage }) => {
    const image = compositeImage()
    if (!image) return
    const page = window.open('', '_blank')
    if (!page) return
    const url = image.toDataURL('image/png')
    page.document.write(`<!doctype html><title>Impression — Studio Photo</title><body style="margin:0"><img alt="" src="${url}" style="max-width:100%"></body>`)
    page.document.close()
    page.onload = () => page.print()
  })
}

async function removeBg(selectionOnly: boolean): Promise<void> {
  const doc = getDoc()
  if (!doc) return
  const { compositeImage, addRasterFromCutout, setSelection } = await loadEditorBits()
  const source = compositeImage()
  if (!source) return
  showProgress('Détourage…')
  try {
    const result = await removeBackground(source, (text) => showProgress(text))
    if (selectionOnly) {
      const { maskFromAlpha } = await import('../core/bitmap')
      setSelection(maskFromAlpha(result.canvas), 'pixels', null)
      message(result.note || 'Sujet sélectionné.')
    } else {
      addRasterFromCutout(result.canvas)
      message(result.note || 'Arrière-plan supprimé.')
    }
  } catch (error) {
    message(error instanceof Error ? error.message : 'Détourage impossible', 'error')
  } finally {
    showProgress(null)
  }
}

async function loadEditorBits() {
  const editor = await import('../core/editor')
  return {
    compositeImage: editor.compositeImage,
    setSelection: editor.setSelection,
    addRasterFromCutout(canvas: HTMLCanvasElement) {
      const doc = editor.getDoc()
      if (!doc) return
      editor.placeImage(canvas, 'Détourage', false)
    },
  }
}

async function upscale(): Promise<void> {
  const source = (await import('../core/editor')).compositeImage()
  if (!source) return
  showProgress('Agrandissement…')
  try {
    const result = await upscaleImage(source, 2, (text) => showProgress(text))
    placeImage(result.canvas, 'Agrandissement', true)
    fit()
    message(result.note)
  } catch (error) {
    message(error instanceof Error ? error.message : 'Agrandissement impossible', 'error')
  } finally {
    showProgress(null)
  }
}

async function look(name: LookName): Promise<void> {
  const labels: Record<LookName, string> = {
    eclat: 'Éclat', mat: 'Mat', nb: 'Noir et blanc', sepia: 'Sépia', cinema: 'Cinéma', chaud: 'Chaud', froid: 'Froid', doux: 'Doux', net: 'Netteté légère',
  }
  await applyLook(name, labels[name])
}

async function chooseAction(): Promise<void> {
  const { actions } = await import('../core/editor')
  const list = actions()
  if (!list.length) {
    message('Aucune action enregistrée.', 'warn')
    return
  }
  const name = window.prompt(`Action à exécuter :\n${list.map((item) => item.name).join('\n')}`, list[0].name)
  const action = list.find((item) => item.name === name)
  if (action) await playAction(action)
}

function patch(key: 'showRulers' | 'showGuides' | 'showGrid' | 'snap'): void {
  const doc = getDoc()
  if (!doc) return
  import('../core/editor').then(({ patchView }) => patchView({ [key]: !doc[key] }))
}

function togglePanels(): void {
  const app = document.querySelector('.app')
  if (!app) return
  const open = app.getAttribute('data-panels') !== 'closed'
  app.setAttribute('data-panels', open ? 'closed' : 'open')
}

export async function autosaveTick(): Promise<void> {
  const doc = getDoc()
  if (!doc || !isDirty()) return
  try {
    const bytes = await serializeProject(doc, foreground(), background())
    await writeAutosave({ bytes, name: doc.name, savedAt: Date.now() })
  } catch {
    /* la sauvegarde automatique réessaiera */
  }
}

export async function offerRecovery(): Promise<void> {
  try {
    const record = await readAutosave()
    if (!record) return
    const when = new Date(record.savedAt).toLocaleString('fr-FR')
    const yes = await ask(`Une sauvegarde automatique de « ${record.name} » (${when}) est disponible. La restaurer ?`)
    if (!yes) return
    const bundle = await deserializeProject(record.bytes)
    adopt(bundle.doc, bundle.fg, bundle.bg)
    fit()
    message('Sauvegarde automatique restaurée.')
  } catch {
    await clearAutosave().catch(() => undefined)
  }
}

export function onDropFiles(files: FileList, asLayer: boolean): void {
  const file = files[0]
  if (file) void openFile(file, asLayer && !!getDoc())
}

void setZoom
