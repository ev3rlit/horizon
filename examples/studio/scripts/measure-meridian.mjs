// Compare photographed screen positions, without feeding them into the renderer.
// Usage: node examples/studio/scripts/measure-meridian.mjs reference.png [current.jpg] [original.jpg]
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const [
  ,
  ,
  reference,
  render = 'docs/stills/meridian.jpg',
  original = 'docs/stills/meridian-before.jpg',
] = process.argv
assert(reference, 'Expected a reference PNG or JPEG')
function pixels(path) {
  const bytes = readFileSync(path)
  return PNG.sync.read(
    bytes.readUInt32BE(0) === 0x89504e47
      ? bytes
      : execFileSync(
          'ffmpeg',
          ['-v', 'error', '-i', path, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'],
          { maxBuffer: 128 * 1024 * 1024 },
        ),
  )
}
const shots = [reference, original, render].map(pixels)
// 8-bit display values. Use a small patch to average over encoded grain.
function at({ data, width, height }, x, y) {
  const i = Math.floor(x * width),
    j = Math.floor(y * height)
  const sum = [0, 0, 0]
  for (let h = j - 14; h <= j + 14; h++)
    for (let w = i - 14; w <= i + 14; w++) {
      assert(w >= 0 && w < width && h >= 0 && h < height)
      const k = 4 * (w + h * width)
      for (let c = 0; c < 3; c++) sum[c] += data[k + c]
    }
  return sum.map((v) => Math.round(v / (29 * 29))).join(', ')
}
// Median across five adjacent columns. The underside is the first transition
// from oxide (R>B) to sky (R<B) starting at the top of the frame.
function edge({ data, width, height }, x) {
  const heights = []
  for (let j = -2; j <= 2; j++) {
    const u = Math.floor(width * x) + j
    let y = 0
    for (; y < height; y++) {
      const k = (y * width + u) * 4
      if (data[k] + 5 < data[k + 2]) break
    }
    heights.push(y)
  }
  return ((heights.sort((a, b) => a - b)[2] / height) * 100).toFixed(2) + '%'
}
function contrast({ data, width, height }, x0, y0, x1, y1) {
  const values = []
  for (let y = Math.floor(y0 * height); y < y1 * height; y++) {
    for (let x = Math.floor(x0 * width); x < x1 * width; x++) {
      const k = (y * width + x) * 4
      values.push(data[k] * 0.2126 + data[k + 1] * 0.7152 + data[k + 2] * 0.0722)
    }
  }
  values.sort((a, b) => a - b)
  return [0.05, 0.5, 0.95].map((q) => Math.round(values[Math.floor(q * values.length)])).join(' / ')
}
const rows = []
function sample(region, fn, ...values) {
  const [reference, previous, updated] = shots.map((shot) => fn(shot, ...values))
  rows.push({ region, reference, previous, updated })
}
for (const [name, x, y] of [
  ['sky', 0.12, 0.09],
  ['sky middle', 0.28, 0.46],
  ['sky low', 0.33, 0.61],
  ['bowl upper', 0.43, 0.05],
  ['bowl underside', 0.63, 0.2],
  ['pier shade', 0.94, 0.55],
  ['west row', 0.16, 0.69],
  ['salt', 0.31, 0.93],
])
  sample(name, at, x, y)
for (const x of [0.31, 0.35, 0.4, 0.5, 0.6, 0.65]) sample('edge at x = ' + x, edge, x)
for (const [name, ...bounds] of [
  ['bowl', 0.55, 0.01, 0.81, 0.406],
  ['camp', 0.431, 0.75, 0.704, 0.876],
  ['salt', 0.04, 0.857, 0.437, 0.944],
  ['row', 0.08, 0.691, 0.349, 0.8],
  ['pedestal', 0.774, 0.421, 0.97, 0.784],
])
  sample(name + ' p05/50/95', contrast, ...bounds)
console.table(rows)

// Follow the soft shadow across the bottom of the reference. Normalize the
// framing for a like-sized scanline. Report the first crossing, or a dash
// if the opening shot has no foreground shadow in this column.
function shadowTrace(path) {
  const { data, width, height } = PNG.sync.read(
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        path,
        '-vf',
        'scale=1692:944',
        '-frames:v',
        '1',
        '-vcodec',
        'png',
        '-f',
        'image2pipe',
        '-',
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    ),
  )
  return [0.04, 0.25, 0.5, 0.75, 0.93].map((u) => {
    const x = Math.round(width * u)
    for (let y = 886; y < height; y++) {
      let sum = 0
      for (let i = x - 40; i <= x + 40; i++) sum += data[4 * (y * width + i) + 1]
      if (sum / 81 <= 115) return y
    }
    return '–'
  })
}
console.log('Foreground shadow y at 4, 25, 50, 75, 93 percent of width (1692 × 944)')
console.log('reference', shadowTrace(reference))
console.log('updated  ', shadowTrace(render))
