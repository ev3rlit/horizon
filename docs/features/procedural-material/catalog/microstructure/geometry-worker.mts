// A separate physical check. Measure the pattern that survived composition
// and filtering from the two final GPU outputs, without consulting their graph.
import { writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import type { MaterialSampleSet } from '@everlight/rendering/material'
import { tileValues } from '../improvement/observations.mts'
import { hash, read } from '../improvement/reference.mjs'
import { colorForComparison } from '../improvement/grid-color.mjs'
import { readNativeReference } from '../improvement/native-reference.mjs'
import { layout } from './layout.mjs'

async function inspect() {
  const { root, record, input, basis, output, graded } = read(process.argv[2])
  const { plates, ...header } = record
  const { id, width, height, extentM } = basis
  for (const [key, value] of Object.entries(header))
    if (key !== 'observer') assert.deepEqual(value, graded[key], key)
  const { set, negativeZ } = readNativeReference(root, input, basis)
  assert.equal(negativeZ, graded.source.negativeZ)
  const sample = (data: MaterialSampleSet) =>
    layout(set.heightM ? data : { ...data, heightM: undefined }, !negativeZ)
  const source = sample(set)
  const bytes = width * height * 64
  const buffer = Buffer.allocUnsafeSlow(bytes)
  const samples: {
    backend: 'webgpu'
    side: 'before' | 'after'
    key: string
    digest: string
    raw: string
    value: ReturnType<typeof layout>
  }[] = []
  let k = 0
  for await (const chunk of process.stdin) {
    let offset = 0
    while (offset < chunk.length) {
      const count = Math.min(bytes - k, chunk.length - offset)
      chunk.copy(buffer, k, offset, offset + count)
      k += count
      offset += count
      if (k !== bytes) continue
      const j = samples.length
      const { backend, side, key, digest } = plates[j]
      const raw = hash(buffer)
      const measured = graded.samples[j]
      assert.deepEqual([backend, side, key, digest, raw],
        ['webgpu', j === 0 ? 'before' : 'after', measured.key, measured.digest, measured.raw], id)
      const planes = Array.from({ length: 4 }, (_, i) =>
        new Float32Array(buffer.buffer, buffer.byteOffset + i * (bytes / 4), width * height * 4),
      )
      colorForComparison(planes[0], backend)
      const value = sample(tileValues({ x: 0, y: 0, width, height, planes }, extentM).set)
      samples.push({ backend, side, key, digest, raw, value })
      k = 0
    }
  }
  assert.deepEqual([k, plates.length, samples.length], [0, 2, 2])
  const path = join(output, id + '.json')
  writeFileSync(path + '.part', JSON.stringify({ ...header, source, samples }) + '\n')
  renameSync(path + '.part', path)
}
inspect().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
