import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'

function crc(bytes) {
  let c = ~0
  for (const byte of bytes) {
    c ^= byte
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

function chunk(type, data) {
  const name = Buffer.from(type)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc(Buffer.concat([name, data])))
  return Buffer.concat([length, name, data, crcBuf])
}

function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function icon(size, maskable = false) {
  const pixels = Buffer.alloc(size * size * 4)
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    const i = (y * size + x) * 4
    pixels[i] = r
    pixels[i + 1] = g
    pixels[i + 2] = b
    pixels[i + 3] = a
  }
  const margin = maskable ? size * 0.18 : size * 0.08
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inset = Math.min(x, y, size - 1 - x, size - 1 - y)
      const bg = inset < margin ? [27, 27, 27, 0] : [27, 27, 27, 255]
      if (maskable && inset < margin) set(x, y, 20, 84, 150, 255)
      else set(x, y, bg[0], bg[1], bg[2], bg[3])
      const dx = x - size / 2
      const dy = y - size / 2
      const dist = Math.hypot(dx, dy)
      const ring = size * 0.28
      if (Math.abs(dist - ring) < size * 0.035) set(x, y, 77, 163, 255)
      if (dist < size * 0.08) set(x, y, 77, 163, 255)
      if (Math.abs(dx) < size * 0.02 && Math.abs(dy) > ring && Math.abs(dy) < ring + size * 0.12) set(x, y, 215, 232, 255)
      if (Math.abs(dy) < size * 0.02 && Math.abs(dx) > ring && Math.abs(dx) < ring + size * 0.12) set(x, y, 215, 232, 255)
    }
  }
  return png(size, size, pixels)
}

mkdirSync('public/icons', { recursive: true })
writeFileSync('public/icons/icon-192.png', icon(192))
writeFileSync('public/icons/icon-512.png', icon(512))
writeFileSync('public/icons/icon-maskable.png', icon(512, true))
writeFileSync('public/favicon-192.png', icon(192))
console.log('icônes écrites')
