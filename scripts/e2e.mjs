import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const base = process.env.STUDIO_URL || 'http://127.0.0.1:4180/'
const out = '/opt/cursor/artifacts'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR' })
const errors = []
page.on('pageerror', (error) => errors.push(String(error)))
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

await page.goto(base)
await page.getByRole('button', { name: 'Nouveau document' }).click()
await page.getByRole('button', { name: 'Créer' }).click()
await page.waitForFunction(() => window.__STUDIO__?.doc()?.width === 1920)
await page.screenshot({ path: `${out}/desktop-editeur.png` })

await page.locator('[data-tool="brush"]').click()
await page.locator('#hex-color').fill('#e23b3b')
await page.locator('#hex-color').dispatchEvent('change')
const stage = page.locator('#stage')
const box = await stage.boundingBox()
await page.mouse.move(box.x + 180, box.y + 160)
await page.mouse.down()
await page.mouse.move(box.x + 420, box.y + 260, { steps: 12 })
await page.mouse.up()
const painted = await page.evaluate(() => {
  const doc = window.__STUDIO__.doc()
  const layer = doc.layers[0]
  const ctx = layer.canvas.getContext('2d')
  const data = ctx.getImageData(0, 0, layer.canvas.width, layer.canvas.height).data
  let red = 0
  for (let i = 0; i < data.length; i += 16) if (data[i] > 180 && data[i + 1] < 100) red++
  return red
})
assert(painted > 10, `le pinceau n’a presque rien peint (${painted})`)

await page.locator('[data-adjust="curves"]').click()
const curve = page.locator('.curve-canvas')
const curveBox = await curve.boundingBox()
await page.mouse.click(curveBox.x + curveBox.width * 0.35, curveBox.y + curveBox.height * 0.45)
await page.getByRole('button', { name: 'OK' }).click()
const curves = await page.evaluate(() => window.__STUDIO__.doc().layers.some((layer) => layer.kind === 'adjustment' && layer.adjustment.type === 'curves'))
assert(curves, 'le calque Courbes est absent')
await page.screenshot({ path: `${out}/reglage-courbes.png` })

await page.locator('[data-adjust="hue-saturation"]').click()
await page.locator('.dialog input[type="range"]').nth(1).fill('80')
await page.locator('.dialog input[type="range"]').nth(1).dispatchEvent('input')
await page.getByRole('button', { name: 'OK' }).click()

await page.locator('[data-tool="marquee"]').click()
const stageNow = await stage.boundingBox()
await page.mouse.move(stageNow.x + 140, stageNow.y + 150)
await page.mouse.down()
await page.mouse.move(stageNow.x + 460, stageNow.y + 380, { steps: 8 })
await page.mouse.up()
const selected = await page.evaluate(() => !!window.__STUDIO__.doc().selection)
assert(selected, 'la sélection rectangulaire est vide')
await page.locator('[data-menu="filtre"]').click()
await page.locator('[data-action="blur"]').click()
await page.getByRole('button', { name: 'OK' }).click()
await page.waitForFunction(() => !document.getElementById('progress'))

await page.locator('[data-tool="text"]').click()
await page.mouse.click(box.x + 500, box.y + 180)
await page.locator('#text-editor').fill('Studio')
await page.locator('#panel-layers').click()
const text = await page.evaluate(() => window.__STUDIO__.doc().layers.some((layer) => layer.kind === 'text' && layer.text.includes('Studio')))
assert(text, 'le calque de texte est absent')

const png = spawnSync('python3', ['-c', `
import struct, zlib
w=h=48
raw=b''.join(b'\\x00'+bytes([40,90,200,255])*w for _ in range(h))
def chunk(t,d):
    return struct.pack('>I',len(d))+t+d+struct.pack('>I', zlib.crc32(t+d)&0xffffffff)
open('/tmp/layer.png','wb').write(b'\\x89PNG\\r\\n\\x1a\\n'+chunk(b'IHDR', struct.pack('>IIBBBBB', w,h,8,6,0,0,0))+chunk(b'IDAT', zlib.compress(raw))+chunk(b'IEND', b''))
`])
assert(png.status === 0, 'image de test non créée')
await page.locator('input[type="file"]').evaluate((node) => { node.dataset.mode = 'layer' })
await page.locator('input[type="file"]').setInputFiles('/tmp/layer.png')
await page.waitForFunction(() => window.__STUDIO__.doc().layers.filter((layer) => layer.kind === 'raster').length >= 2)
const second = await page.evaluate(() => window.__STUDIO__.doc().layers.filter((layer) => layer.kind === 'raster').length)
assert(second >= 2, 'le second calque image est absent')
await page.locator('[data-menu="calque"]').click()
await page.locator('[data-action="mask"]').click()
const masked = await page.evaluate(() => window.__STUDIO__.doc().layers.some((layer) => layer.mask))
assert(masked, 'le masque de calque est absent')

await page.locator('[data-tool="crop"]').click()
await page.mouse.move(box.x + 60, box.y + 50)
await page.mouse.down()
await page.mouse.move(box.x + 360, box.y + 280, { steps: 4 })
await page.mouse.up()
await page.getByRole('button', { name: 'Appliquer le recadrage' }).click()
const cropped = await page.evaluate(() => {
  const doc = window.__STUDIO__.doc()
  return doc.width < 1920 && doc.height < 1080
})
assert(cropped, 'le recadrage n’a pas réduit le document')

await page.locator('[data-menu="edition"]').click()
await page.locator('[data-action="undo"]').click()
const undone = await page.evaluate(() => window.__STUDIO__.doc().width === 1920)
assert(undone, 'annuler n’a pas restauré la taille')
await page.locator('[data-menu="edition"]').click()
await page.locator('[data-action="redo"]').click()
const redone = await page.evaluate(() => window.__STUDIO__.doc().width < 1920)
assert(redone, 'rétablir n’a pas réappliqué le recadrage')

const downloads = []
page.on('download', (download) => downloads.push(download))
await page.locator('[data-menu="fichier"]').click()
await page.locator('[data-action="export-png"]').click()
await page.waitForEvent('download')
await page.locator('[data-menu="fichier"]').click()
await page.locator('[data-action="export-jpg"]').click()
await page.getByRole('button', { name: 'OK' }).click()
await page.waitForEvent('download')
assert(downloads.length >= 2, 'les exports PNG et JPEG n’ont pas démarré')

await page.screenshot({ path: `${out}/desktop-apres-edition.png` })

await page.setViewportSize({ width: 390, height: 844 })
await page.screenshot({ path: `${out}/mobile-editeur.png` })
const mobileTools = await page.locator('.toolbar').evaluate((node) => getComputedStyle(node).flexDirection)
assert(mobileTools === 'row', `la barre d’outils mobile n’est pas horizontale (${mobileTools})`)

if (errors.length) console.log('CONSOLE', errors.slice(0, 12))
console.log('E2E_OK', { painted, downloads: downloads.length })
await browser.close()
