// Verify the stored integrations without running Chrome or repeating production jobs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { evaluateField, fields } from '@everlight/rendering/features'
import { sweep, shaftDistance } from '../../../../../../examples/rendering/spatial-scan/offline.ts'

const file = (path) => readFileSync(new URL(path, import.meta.url))
const read = (name) => JSON.parse(file(name + '.json'))
const hash = (name) => createHash('sha256').update(file(name)).digest('hex')
const criteria = read('../../fixtures/02/criteria')
const expected = read('../../fixtures/02/expected')
const shots = read('../../fixtures/02/shots')
const { time, seconds } = shots.still
const clock = seconds ?? time
const summary = { transitions: [], waves: [], stills: [] }
assert(read('bundle').success)
const d06 = read('d06-mask')
assert.equal(d06.inputs.d06, hash('../../fixtures/02/d06.json'))
assert.equal(d06.inputs.criteria, hash('../../fixtures/02/criteria.json'))
assert.deepEqual(d06.inputs.seeds, criteria.seeds)
assert(Object.values(d06.pass).every(Boolean))
const visibility = read('d06-visibility')
assert.equal(visibility.pass, true)
for (const row of visibility.rows) {
  const variant = d06.variants.find((v) => v.variant === row.variant)
  assert.equal(row.sourceKey, variant.sourceKey)
  assert.equal(row.viewKey, variant.viewKey)
  assert.equal(row.wrongId + row.wrongDepth, 0)
}
const shoulders = read('shoulders')
assert.deepEqual(shoulders.size, shots.views[2].size)
for (const name of ['left', 'right']) assert.deepEqual(shoulders.roi[name], shots.views[2].roi[name])
for (const side of [1, -1])
  assert.deepEqual(
    shoulders.paired[side].samples.map((v) => v.seed),
    criteria.seeds,
  )
assert.equal(shoulders.oppositeAt16, true)
for (const name of ['structure', 'desert', 'detail']) {
  const still = read(name)
  assert.equal(hash(name + '.png'), still.png)
  assert.equal(still.paths, still.width * still.height * still.spp)
  if (still.display) assert.equal(hash(name + '-display.png'), still.display.png)
  assert.equal(still.deliveredResidual, 0)
  summary.stills.push({
    name,
    residual: still.residual,
    meetsTolerance: still.residual <= criteria.statistics.linearAbsolute,
  })
}
assert.equal(read('detail').sourceKey, read('desert').sourceKey)
assert.notEqual(read('detail').viewKey, read('desert').viewKey)
for (const shot of [1, 2])
  for (const host of ['scan', 'editor'])
    for (const api of ['webgpu', 'webgl2']) {
      const name = host + '-' + api + '-' + shot
      const result = read(name)
      assert(
        result.passed &&
          result.errors.length === 0 &&
          result.device &&
          !/swiftshader|llvmpipe/i.test(result.device),
        name,
      )
      const [initial, edit, cpu, display, back, reset] = result.frames
      assert.deepEqual(
        result.frames.map((f) => f.backend),
        [api, api, 'cpu', 'cpu', api, api],
      )
      const still = read(shot === 1 ? 'structure' : 'desert')
      assert.equal(initial.source, still.sourceKey)
      assert.equal(initial.view, still.viewKey)
      assert.notEqual(edit.hash, initial.hash)
      for (const f of [cpu, display, back]) {
        assert.equal(f.source, edit.source)
        assert.equal(f.view, edit.view)
      }
      assert.equal(result.workers, 1)
      assert.notEqual(display.hash, cpu.hash)
      assert.equal(back.hash, edit.hash)
      assert.equal(reset.hash, initial.hash)
      assert.equal(reset.view, initial.view)
      summary.transitions.push(name)
    }
const evalAt = (field, t) => evaluateField(field, { inputs: { 'time.seconds': t, 'survey.gain': 1 } })
for (const [i, radius] of shots.desert.radiiM.entries()) {
  const field = sweep(fields.distance(0, 0), radius)
  const weight = [0.66, 1, 0.66][i]
  const shaft = sweep(shaftDistance(weight), 108)
  const marks = shots.desert.marks.map(({ position: [x, , z] }, k) => {
    const arrival = (12 * Math.hypot(x, z)) / radius
    assert(Math.abs(arrival - expected.arrivalS[k][i % 2]) <= criteria.geometry.arrivalSeconds)
    assert.equal(evalAt(field.front, arrival)(x, 0, z), 1)
    return { arrival, frame: Math.ceil(24 * arrival) }
  })
  assert.equal(evalAt(shaft.front, clock)(0, 72 + expected.verticalM[i], -60), 1)
  assert.equal(evalAt(field.front, clock)(expected.frontM[i], 0, 0), 1)
  const sample = (n) => [
    evalAt(shaft.front, n / 24)(0, 72 + (108 * n) / (288 * weight), -60),
    evalAt(field.front, n / 24)((radius * n) / 288, 0, 0),
    ...shots.desert.marks.map(({ position: [x, , z] }) => evalAt(field.passed, n / 24)(x, 0, z)),
  ]
  const playback = Array.from({ length: 288 }, (_, n) => sample(n))
  for (const n of [0, 72, 144, 184, 216, 287, ...playback.map((_, i) => 287 - i)])
    assert.deepEqual(sample(n), playback[n])
  summary.waves.push({ radius, weight, marks, frames: playback.length })
}
assert.deepEqual(summary.waves[0], summary.waves[2])
console.log(JSON.stringify(summary, null, 2))
if (process.argv.includes('--strict-residual'))
  assert(
    summary.stills.every((s) => s.meetsTolerance),
    'independent AOV residual above the frozen E limit',
  )
