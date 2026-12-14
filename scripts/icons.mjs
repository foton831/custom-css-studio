import { mkdir, writeFile } from 'node:fs/promises'
import { crc32, deflateSync } from 'node:zlib'
import { Buffer } from 'node:buffer'

function word(number) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(number)
  return b
}
function chunk(type, bytes) {
  const data = Buffer.concat([Buffer.from(type), bytes])
  return Buffer.concat([word(bytes.length), data, word(crc32(data))])
}

// A pair of code chevrons and a mint slash on a rounded tile.
function sample(x, y) {
  if (Math.hypot(Math.max(0, Math.abs(x) - 0.53), Math.max(0, Math.abs(y) - 0.53)) > 0.45) return null
  if (Math.abs(x + y * 0.29) < 0.085 && Math.abs(y) < 0.52) return [117, 255, 205]
  if (Math.abs(0.7 - Math.abs(x) - Math.abs(y)) < 0.126 && Math.abs(x) > 0.32) return [255, 255, 255]
  return [95 - y * 16, 65 - y * 14, 223 - x * 10]
}
await mkdir('public/icons', { recursive: true })
for (const n of [16, 32, 48, 128]) {
  const pixels = []
  for (let y = 0; y < n; y++) {
    pixels.push(0)
    for (let x = 0; x < n; x++) {
      let count = 0
      const color = [0, 0, 0]
      for (let i = 0; i < 64; i++) {
        const s = sample((x + (i % 8 + .5) / 8) * 2 / n - 1, (y + ((i >> 3) + .5) / 8) * 2 / n - 1)
        if (!s) continue
        count++
        s.forEach((v, k) => color[k] += v)
      }
      pixels.push(...color.map(v => Math.round(v / (count || 1))), Math.round(255 * count / 64))
    }
  }
  await writeFile('public/icons/' + n + '.png', Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([word(n), word(n), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(Buffer.from(pixels))), chunk('IEND', Buffer.alloc(0)),
  ]))
}
