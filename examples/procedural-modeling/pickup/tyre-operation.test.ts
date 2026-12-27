import assert from 'node:assert/strict'
import test from 'node:test'
import { compile, execute } from '../../../packages/engine/src/operation'
import { assemble, type Pickup } from './assembly'
import { defaults, edit, layout, presets, read } from './parameters'
import { wheels } from './running-gear'
import { describeTyre, tyrePlan, tyreInputs, tyreSection } from './tyre-operation'

const rubber = (p: Pickup) =>
  p.artifact.instances.filter((i) => i.material === 'rubber' || i.material === 'tread')
const controls = ['tire', 'tread', 'rim'] as const
const cases = [
  ...presets.map((p) => p.values),
  ...controls.flatMap((key) => [edit(defaults, key, 0), edit(defaults, key, 9999)]),
  defaults,
]
const bytes = (a?: ArrayBufferView) => a && Buffer.from(a.buffer, a.byteOffset, a.byteLength)

test('the exported tyre plan reloads without a custom algebra or a render device', () => {
  const { radius, tread, rimRadius } = layout(defaults)
  const dimensions = { radius, tread, rimRadius }
  const description = describeTyre(dimensions)
  assert.deepEqual(
    [
      description.carcass.length,
      description.ribs.length,
      description.blocks.length,
      description.marks.length,
    ],
    [14, 4, 392, 60],
  )
  const saved = read(compile(JSON.parse(JSON.stringify(tyrePlan.document)), { inputs: tyreInputs }))
  assert.deepEqual(read(execute(saved, { inputs: { dimensions } })), description)
  assert.throws(() => describeTyre({ ...dimensions, radius: 370, rimRadius: 22 * 12.7 }))
})

test('the Press assembly matches every wheel instance, buffer and placement for each preset, control limit and reset', (t) => {
  const reference = assemble([wheels])
  const study = assemble([tyreSection])
  t.after(reference.dispose)
  t.after(study.dispose)
  for (const preview of [false, true])
    for (const values of cases) {
      const before = rubber(reference.evaluate(values, preview))
      const after = rubber(study.evaluate(values, preview))
      assert.equal(after.length, 8)
      assert.equal(new Set(after.map((item) => item.mesh)).size, 2)
      assert.deepEqual(
        after.map((item) => item.id),
        before.map((item) => item.id),
      )
      for (const [i, part] of after.entries()) {
        const ref = before[i]
        assert.deepEqual(part.matrix, ref.matrix)
        for (const key of ['positions', 'normals', 'indices', 'uvs', 'tangents', 'colors'] as const) {
          const x = bytes(part.mesh[key]),
            y = bytes(ref.mesh[key])
          assert.ok(x && y ? x.equals(y) : x === y, part.id + ' ' + key)
        }
      }
    }
})

test('bed edits only reposition the rear pair, while each tyre driver rebuilds geometry at both detail levels', (t) => {
  const study = assemble([tyreSection])
  t.after(study.dispose)
  for (const preview of [false, true]) {
    const a = study.evaluate(defaults, preview)
    const b = study.evaluate(edit(defaults, 'bedLength', 2080), preview)
    assert.deepEqual(b.rebuilt, [])
    assert.ok(b.artifact.revision > a.artifact.revision)
    for (const part of rubber(a)) {
      const after = rubber(b).find((i) => i.id === part.id)!
      assert.equal(after.mesh, part.mesh)
      const delta = after.matrix[11] - part.matrix[11]
      assert.ok(Math.abs(delta - (part.id.includes('Rear') ? 0.5 : 0)) < 1e-6)
    }
    for (const key of controls) {
      const before = study.evaluate(defaults, preview)
      const after = study.evaluate(edit(defaults, key, 9999), preview)
      assert.deepEqual(after.rebuilt, ['wheel'])
      assert.notEqual(rubber(before)[0].mesh, rubber(after)[0].mesh)
      assert.notDeepEqual(rubber(before)[0].mesh.positions, rubber(after)[0].mesh.positions)
    }
  }
})
