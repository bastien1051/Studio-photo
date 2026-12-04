import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd'
import { createCanvas, getCtx } from '../core/bitmap'
import { renderLayerImage } from '../core/composite'
import type { Doc, Layer } from '../core/types'
import { emptyStyles } from '../core/types'

function uid(): string {
  return `p${Math.random().toString(36).slice(2, 10)}`
}

function canvasOf(layer: PsdLayer, fallback?: HTMLCanvasElement): HTMLCanvasElement | null {
  if (layer.canvas) return layer.canvas
  if (layer.imageData) {
    const canvas = createCanvas(layer.imageData.width, layer.imageData.height)
    const image = getCtx(canvas).createImageData(layer.imageData.width, layer.imageData.height)
    image.data.set(layer.imageData.data)
    getCtx(canvas).putImageData(image, 0, 0)
    return canvas
  }
  return fallback ?? null
}

function fromPsdLayer(layer: PsdLayer, docWidth: number, docHeight: number): Layer | null {
  if (layer.children?.length) {
    const children = layer.children.map((child) => fromPsdLayer(child, docWidth, docHeight)).filter((item): item is Layer => !!item)
    return {
      id: uid(),
      name: layer.name || 'Groupe',
      kind: 'group',
      visible: !layer.hidden,
      locked: false,
      opacity: (layer.opacity ?? 255) / 255,
      blend: 'source-over',
      clipping: !!layer.clipping,
      x: docWidth / 2,
      y: docHeight / 2,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      styles: emptyStyles(),
      mask: null,
      maskEnabled: true,
      children,
    }
  }
  const text = layer.text?.text
  if (text) {
    const left = layer.left ?? 0
    const top = layer.top ?? 0
    const size = layer.text?.style?.fontSize ?? 32
    return {
      id: uid(),
      name: layer.name || 'Texte',
      kind: 'text',
      visible: !layer.hidden,
      locked: false,
      opacity: (layer.opacity ?? 255) / 255,
      blend: 'source-over',
      clipping: !!layer.clipping,
      x: left,
      y: top + size,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      styles: emptyStyles(),
      mask: null,
      maskEnabled: true,
      text,
      fontFamily: layer.text?.style?.font?.name || 'Source Sans 3',
      fontSize: size,
      fontWeight: 'normal',
      fontStyle: 'normal',
      fill: '#000000',
      align: 'left',
      textWidth: Math.max(0, (layer.right ?? left) - left),
    }
  }
  const canvas = canvasOf(layer)
  if (!canvas) return null
  const left = layer.left ?? 0
  const top = layer.top ?? 0
  return {
    id: uid(),
    name: layer.name || 'Calque',
    kind: 'raster',
    visible: !layer.hidden,
    locked: false,
    opacity: (layer.opacity ?? 255) / 255,
    blend: 'source-over',
    clipping: !!layer.clipping,
    x: left + canvas.width / 2,
    y: top + canvas.height / 2,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    styles: emptyStyles(),
    mask: null,
    maskEnabled: true,
    canvas,
  }
}

export async function importPsd(buffer: ArrayBuffer): Promise<Doc> {
  const psd = readPsd(buffer)
  const width = psd.width || psd.canvas?.width || 1
  const height = psd.height || psd.canvas?.height || 1
  const layers = (psd.children ?? []).map((layer) => fromPsdLayer(layer, width, height)).filter((item): item is Layer => !!item)
  if (!layers.length && (psd.canvas || psd.imageData)) {
    const canvas = psd.canvas ?? canvasOf({ imageData: psd.imageData })
    if (canvas) {
      layers.push({
        id: uid(),
        name: 'Image',
        kind: 'raster',
        visible: true,
        locked: false,
        opacity: 1,
        blend: 'source-over',
        clipping: false,
        x: width / 2,
        y: height / 2,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        styles: emptyStyles(),
        mask: null,
        maskEnabled: true,
        canvas,
      })
    }
  }
  if (!layers.length) throw new Error('Ce fichier PSD ne contient pas d’image lisible.')
  const top = layers[layers.length - 1]
  return {
    name: 'Import PSD',
    width,
    height,
    layers,
    activeId: top.id,
    selectedIds: [top.id],
    maskEditing: false,
    selection: null,
    selectionKind: 'pixels',
    selectionRect: null,
    selectionCache: null,
    guides: [],
    showRulers: true,
    showGrid: false,
    showGuides: true,
    snap: true,
    gridSize: 50,
    paths: [],
    activePathId: null,
    version: 1,
    checker: true,
  }
}

export async function exportPsd(doc: Doc): Promise<Uint8Array> {
  const children = doc.layers.map((layer) => toPsd(layer, doc)).filter((item): item is PsdLayer => !!item)
  const composite = createCanvas(doc.width, doc.height)
  const { renderDocument } = await import('../core/composite')
  const rendered = renderDocument(doc)
  getCtx(composite).drawImage(rendered, 0, 0)
  return writePsdUint8Array({
    width: doc.width,
    height: doc.height,
    canvas: composite,
    children,
  })
}

function toPsd(layer: Layer, doc: Doc): PsdLayer | null {
  if (!layer.visible && layer.kind === 'group') return null
  if (layer.kind === 'group') {
    return {
      name: layer.name,
      children: layer.children.map((child) => toPsd(child, doc)).filter((item): item is PsdLayer => !!item),
      opacity: Math.round(layer.opacity * 255),
      hidden: !layer.visible,
    }
  }
  const image = renderLayerImage(layer, doc)
  if (!image) return null
  return {
    name: layer.name,
    canvas: image,
    left: 0,
    top: 0,
    opacity: Math.round(layer.opacity * 255),
    hidden: !layer.visible,
    blendMode: 'normal',
  }
}
