// Read only the two sets of final display captures produced by study.ts and tools/render.ts.
// Values are normalized display RGB. Never interpret this as a score for the material itself.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const folder = process.argv[2]
if (!folder) throw Error('Usage: study-report.mjs <capture-directory>')
function frame(backend, name) {
  const file = backend + '-' + name + '.png'
  const bytes = readFileSync(join(folder, file))
  const { width, height, data } = PNG.sync.read(bytes)
  if (width !== 1024 || height !== 1024) throw Error('Unexpected chart dimensions in ' + file)
  const sums = [0, 0, 0]
  let low = 255,
    high = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) throw Error('Nonopaque chart in ' + file)
    for (let k = 0; k < 3; k++) {
      const v = data[i + k]
      sums[k] += v
      low = Math.min(low, v)
      high = Math.max(high, v)
    }
  }
  if (high === low) throw Error('Empty frame in ' + file)
  return {
    data,
    summary: {
      file,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      meanRGB: sums.map((x) => x / (255 * width * height)),
    },
  }
}
function difference(a, b) {
  let sum = 0,
    max = 0
  for (let i = 0; i < a.length; i += 4)
    for (let k = 0; k < 3; k++) {
      const d = Math.abs(a[i + k] - b[i + k])
      sum += d
      max = Math.max(max, d)
    }
  return { meanAbsoluteRGB: sum / ((255 * 3 * a.length) / 4), maxAbsoluteRGB: max / 255 }
}

const names = ['reference', 'A', 'B', 'C0', 'C1']
const rows = names.map((name) => {
  const gpu = frame('webgpu', name),
    gl = frame('webgl2', name)
  return { name, webgpu: gpu.summary, webgl2: gl.summary, backendDelta: difference(gpu.data, gl.data) }
})
for (const api of ['webgpu', 'webgl2']) {
  if (new Set(rows.map((r) => r[api].sha256)).size !== names.length)
    throw Error('Repeated capture on ' + api)
}
console.log(
  JSON.stringify(
    {
      version: 1,
      kind: 'Front-lit chart display comparison',
      size: [1024, 1024],
      encoding: 'RGB8 / 255',
      emss: null,
      rows,
    },
    null,
    2,
  ),
)
