import { describe, expect, it } from 'vitest'
import { applyAdjustment, curveLut, defaultAdjustment, histogram } from './adjust'
import { hexToRgb, rgbToHex, rgbToHsl } from './color'
import { applyFilter } from './filters'
import { homography, applyH, identityGrid } from './geom'
import { inpaint } from './inpaint'
import { combineMasks, floodSelect, invertMask, rectMask } from './select'

function solid(w: number, h: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = a
  }
  return data
}

describe('couleur', () => {
  it('convertit le hexadécimal', () => {
    expect(hexToRgb('#ff8000')).toEqual([255, 128, 0])
    expect(rgbToHex(255, 128, 0)).toBe('#ff8000')
  })

  it('passe du rouge à la teinte 0', () => {
    const [h, s] = rgbToHsl(255, 0, 0)
    expect(h).toBeCloseTo(0)
    expect(s).toBeCloseTo(1)
  })
})

describe('réglages', () => {
  it('éclaircit avec la luminosité', () => {
    const data = solid(2, 2, 40, 40, 40)
    applyAdjustment(data, 2, 2, { type: 'brightness-contrast', brightness: 40, contrast: 0 })
    expect(data[0]).toBeGreaterThan(40)
  })

  it('inverse les couleurs', () => {
    const data = solid(1, 1, 10, 20, 30)
    applyAdjustment(data, 1, 1, { type: 'invert' })
    expect([data[0], data[1], data[2]]).toEqual([245, 235, 225])
  })

  it('applique un seuil', () => {
    const data = solid(1, 1, 200, 200, 200)
    applyAdjustment(data, 1, 1, { type: 'threshold', level: 128 })
    expect(data[0]).toBe(255)
    const dark = solid(1, 1, 20, 20, 20)
    applyAdjustment(dark, 1, 1, { type: 'threshold', level: 128 })
    expect(dark[0]).toBe(0)
  })

  it('décale une courbe', () => {
    const lut = curveLut([{ x: 0, y: 0 }, { x: 128, y: 200 }, { x: 255, y: 255 }])
    expect(lut[128]).toBe(200)
    expect(lut[0]).toBe(0)
    expect(lut[255]).toBe(255)
  })

  it('désature en noir et blanc', () => {
    const data = solid(1, 1, 200, 20, 20)
    applyAdjustment(data, 1, 1, defaultAdjustment('black-white'))
    expect(data[0]).toBe(data[1])
    expect(data[1]).toBe(data[2])
  })

  it('calcule un histogramme', () => {
    const data = solid(2, 2, 8, 0, 0)
    const hist = histogram(data)
    expect(hist.r[8]).toBe(4)
    expect(hist.g[0]).toBe(4)
  })
})

describe('sélection', () => {
  it('sélectionne une zone contiguë selon la tolérance', () => {
    const data = solid(6, 4, 255, 0, 0)
    data[0] = 0
    data[1] = 0
    data[2] = 255
    const mask = floodSelect(data, 6, 4, 3, 2, 10, true)
    expect(mask[2 * 6 + 3]).toBe(255)
    expect(mask[0]).toBe(0)
  })

  it('ajoute et inverse un masque', () => {
    const base = rectMask(4, 4, 0, 0, 2, 4)
    const extra = rectMask(4, 4, 2, 0, 2, 4)
    const added = combineMasks(base, extra, 'add')
    expect(added.every((value) => value === 255)).toBe(true)
    const inverted = invertMask(base, 16)
    expect(inverted[0]).toBe(0)
    expect(inverted[3]).toBe(255)
  })
})

describe('remplissage', () => {
  it('reconstruit un trou à partir du voisinage', () => {
    const data = solid(18, 18, 220, 20, 20)
    const hole = new Uint8Array(18 * 18)
    for (let y = 6; y < 12; y++) {
      for (let x = 6; x < 12; x++) {
        const i = (y * 18 + x) * 4
        data[i] = 10
        data[i + 1] = 10
        data[i + 2] = 200
        hole[y * 18 + x] = 1
      }
    }
    inpaint(data, 18, 18, hole, 3)
    const center = (9 * 18 + 9) * 4
    expect(data[center]).toBeGreaterThan(150)
    expect(data[center + 2]).toBeLessThan(80)
  })
})

describe('géométrie', () => {
  it('retrouve une homographie identité', () => {
    const src = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }]
    const h = homography(src, src)
    expect(h).not.toBeNull()
    const p = applyH(h as number[], 4, 3)
    expect(p.x).toBeCloseTo(4)
    expect(p.y).toBeCloseTo(3)
  })

  it('crée une grille régulière', () => {
    const grid = identityGrid(100, 50, 4, 2)
    expect(grid).toHaveLength(15)
    expect(grid[0]).toEqual({ x: 0, y: 0 })
    expect(grid[grid.length - 1]).toEqual({ x: 100, y: 50 })
  })
})

describe('filtres', () => {
  it('adoucit un pixel isolé', () => {
    const data = solid(5, 5, 0, 0, 0)
    const i = (2 * 5 + 2) * 4
    data[i] = 255
    data[i + 1] = 255
    data[i + 2] = 255
    applyFilter(data, 5, 5, 'blur', { radius: 1.2 })
    expect(data[i]).toBeLessThan(255)
    expect(data[0]).toBeGreaterThan(0)
  })
})
