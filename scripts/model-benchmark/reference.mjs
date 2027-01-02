// Analysis input only. Prepared outside the replay process.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const [manifest, src, out] = process.argv.slice(2)
const { reference } = JSON.parse(readFileSync(manifest))
const separate = reference.maps.length === 5
if (separate)
  assert.deepEqual(
    reference.maps.map((x) => x.kind),
    ['Diffuse', 'nor_gl', 'AO', 'Rough', 'Displacement'],
  )
const peak = separate ? 65535 : 255
const decoded = reference.maps.map(({ file, sha256, side, bits }) => {
  const f = join(src, file)
  assert.equal(createHash('sha256').update(readFileSync(f)).digest('hex'), sha256)
  const eightBit = bits === 8 || !separate
  const buffer = execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-nostdin',
      '-i',
      f,
      '-f',
      'rawvideo',
      '-pix_fmt',
      eightBit ? 'rgb24' : 'rgb48le',
      'pipe:1',
    ],
    { maxBuffer: 32 * 1024 ** 2 },
  )
  const values = !separate
    ? buffer
    : eightBit
      ? Uint16Array.from(buffer, (x) => x * 257)
      : new Uint16Array(buffer.buffer, buffer.byteOffset, buffer.length / 2)
  assert.equal(values.length, side * side * 3)
  return { values, side }
})
const lin = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const srgb = Array.from({ length: peak + 1 }, (_, i) => lin(i / peak))
mkdirSync(out, { recursive: true })
for (const n of [256, 512, 1024]) {
  const data = new Float32Array(10 * n * n)
  const m = n * n
  for (const [idx, { values, side }] of decoded.entries()) {
    const k = side / n
    for (let i = 0; i < m; i++) {
      const u = (i % n) * k,
        v = Math.floor(i / n) * k
      let a = 0,
        b = 0,
        c = 0
      for (let y = v; y < v + k; y++)
        for (let x = u; x < u + k; x++) {
          const j = 3 * (y * side + x)
          if (idx === 0) {
            a += srgb[values[j]]
            b += srgb[values[j + 1]]
            c += srgb[values[j + 2]]
          }
          if (idx === 1) {
            const nx = values[j] - peak / 2,
              ny = values[j + 1] - peak / 2,
              nz = values[j + 2] - peak / 2,
              mag = Math.hypot(nx, ny, nz)
            a += nx / mag
            b += ny / mag
            c += nz / mag
          }
          if (separate && idx >= 2) a += values[j] / peak
          else if (idx === 2) {
            a += values[j] / 255
            b += values[j + 1] / 255
            c += values[j + 2] / 255
          }
        }
      if (separate && idx >= 2) {
        const mean = a / (k * k)
        data[m * [9, 6, 7][idx - 2] + i] = idx === 4 ? (mean - 0.5) * reference.heightRangeM : mean
      } else if (idx === 2) {
        data[m * 6 + i] = b / k ** 2
        data[m * 7 + i] = (c / k ** 2 - 0.5) * reference.heightRangeM
        data[m * 9 + i] = a / k ** 2
      } else {
        const j = 3 * (i + idx * m),
          den = idx === 0 ? k * k : Math.hypot(a, b, c)
        data[j] = a / den
        data[j + 1] = b / den
        data[j + 2] = c / den
      }
    }
  }
  assert.ok(data.every(Number.isFinite))
  writeFileSync(join(out, n + '-0.f32'), data)
}
