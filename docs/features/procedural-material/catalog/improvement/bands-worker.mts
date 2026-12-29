// Resolve the direction of the same two 1K frequency errors. This is an
// observation of fixed pixel buffers. It does not alter any graph or score.
import assert from 'node:assert/strict'
import { writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { materialSamples, type MaterialSampleSet } from '@everlight/rendering/material'
import {
  energy,
  tangent,
  tv,
} from '../../../../../packages/rendering/src/features/material/research-metrics'
import { luminance } from '../../../../../packages/rendering/src/features/material/research-samples'
import { readNativeReference } from './native-reference.mjs'
import { hash, read } from './reference.mjs'
import { colorForComparison } from './grid-color.mjs'

async function measure() {
  const { root, record, input, basis, output, graded } = read(process.argv[2])
  const { id, width, height, extentM } = basis
  const bytes = width * height * 64
  const { plates, ...metadata } = record
  assert.deepEqual(
    plates.map((p: any) => [p.backend, p.side]),
    [
      ['webgpu', 'before'],
      ['webgpu', 'after'],
    ],
  )
  for (const [k, v] of Object.entries(metadata))
    if (k !== 'observer') assert.deepEqual(v, graded[k], id + ' ' + k)
  const stream = Buffer.allocUnsafeSlow(2 * bytes)
  let cursor = 0
  for await (const part of process.stdin) {
    assert.ok(cursor + part.length <= stream.length)
    part.copy(stream, cursor)
    cursor += part.length
  }
  assert.equal(cursor, stream.length)
  const target = readNativeReference(root, input, basis)
  assert.equal(target.negativeZ, graded.source.negativeZ)
  const bands = (s: MaterialSampleSet) => {
    assert.deepEqual([s.width, s.height, s.extentM], [width, height, extentM])
    return {
      luma: energy(s, luminance(s.color)),
      normal: !target.negativeZ && s.normal ? energy(s, tangent(s.normal)) : null,
    }
  }
  const source = bands(target.set)
  const samples = plates.map((plate: any, i: number) => {
    const data = stream.subarray(i * bytes, (i + 1) * bytes)
    const raw = hash(data)
    const prior = graded.samples[i]
    assert.deepEqual(
      { ...plate, raw },
      { backend: prior.backend, side: prior.side, key: prior.key, digest: prior.digest, raw: prior.raw },
      id + ' ' + plate.side,
    )
    const planes = Array.from(
      { length: 4 },
      (_, j) => new Float32Array(data.buffer, data.byteOffset + (j * bytes) / 4, width * height * 4),
    )
    colorForComparison(planes[0], plate.backend)
    const sample = bands(materialSamples({ x: 0, y: 0, width, height, planes }, extentM))
    for (const key of ['luma', 'normal'] as const) {
      const a = source[key],
        b = sample[key],
        expected = prior.diagnostics[key + 'EnergyTV']
      if (!a || !b) {
        assert.ok(expected == null && a === b)
        continue
      }
      assert.ok(Math.abs(tv(a, b) - expected) < 1e-7, id + ' ' + key)
    }
    return { ...plate, raw, ...sample }
  })
  const name = join(output, id + '.json')
  writeFileSync(name + '.part', JSON.stringify({ ...metadata, source, samples }) + '\n')
  renameSync(name + '.part', name)
}
measure().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
