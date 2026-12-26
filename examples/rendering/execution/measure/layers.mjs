// Compare intermediate captures in their own units. Colour attachments and depth need different scales.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const paths = process.argv.slice(2)
assert.equal(paths.length, 2, 'layers.mjs <WebGPU day JSON> <WebGL 2 day JSON>')
const [a, b] = paths.map((p) => JSON.parse(readFileSync(p)))
assert.equal(a.data.extent, 'layers')
assert.equal(b.data.extent, 'layers')
assert.deepEqual(a.data.config, b.data.config)
assert.deepEqual(a.data.layers, b.data.layers)
for (const key of ['seq', 'tick', 'through', 'revision', 'position', 'direction', 'sky'])
  assert.deepEqual(a.data.runs[0].sequence[0][key], b.data.runs[0].sequence[0][key])

const layers = {}
for (const { id, width, height, channels } of a.data.layers) {
  const [left, right] = paths.map((path) => {
    const bytes = readFileSync(join(path + '.frames', id + '.f32'))
    assert.equal(bytes.length, width * height * channels * 4)
    return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  })
  layers[id] = Array.from({ length: channels }, (_, c) => {
    let sum = 0,
      max = 0,
      changed = 0,
      first = null
    for (let i = c; i < left.length; i += channels) {
      const d = Math.abs(left[i] - right[i])
      assert.ok(Number.isFinite(d))
      sum += d
      max = Math.max(max, d)
      if (d > 0.01) {
        changed++
        first ??= Math.floor(i / channels)
      }
    }
    return { n: width * height, mae: sum / width / height, max, abovePoint01: changed, first }
  })
}
console.log(JSON.stringify({ files: paths.map((p) => basename(p)), layers }))
