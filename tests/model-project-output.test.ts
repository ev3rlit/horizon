import assert from 'node:assert/strict'
import test from 'node:test'
import { Press } from '../examples/procedural-modeling/pickup/forming.js'
import { defaults, layout } from '../examples/procedural-modeling/pickup/parameters.js'
import { sections } from '../examples/procedural-modeling/pickup/truck.js'
import { ProjectOutput, projectElement } from '../packages/engine/src/modeling/project-output.js'

test('all existing batches keep ordered attributes, sharing keys and finishes at both qualities', () => {
  const d = layout(defaults)
  for (const preview of [true, false]) {
    let count = 0,
      bytes = 0
    for (const section of sections) {
      const expected = new Press(preview)
      const actual = new ProjectOutput(preview, ({ outputs = 0, workingBytes = 0 }) => {
        count += outputs
        bytes += workingBytes
      })
      section.build(expected, d)
      // Same shape authoring interface; the test intentionally bridges two unrelated private caches.
      section.build(actual as unknown as Press, d)
      const output = actual.bake(section.id)
      assert.deepEqual(output, expected.bake(section.id), section.id)
      for (const [role, mesh] of output) {
        const ranges = actual.ranges.get(role)!
        assert.equal(
          ranges.reduce((n, r) => n + r[1], 0),
          mesh.faces.length,
        )
      }
    }
    assert.equal(count, preview ? 1351 : 1365)
    assert.ok(bytes < 96 * 1024 ** 2)
  }
})

test('repeated keys and connectivity survive placement edits, but not a reordering', () => {
  function layers(keys: number[], offset: number, previous?: ReturnType<ProjectOutput['bake']>) {
    const g = new ProjectOutput(false, () => {})
    for (const key of keys) {
      g.key = ['instance', key]
      g.pad('mat', [offset + key, 0, 0], [1, 2, 3])
    }
    return g.bake('batch', previous)
  }
  const a = layers([7, 8], 0),
    b = layers([7, 8], 1, a),
    c = layers([8, 7], 1, b)
  assert.equal(a.get('mat')!.faces, b.get('mat')!.faces)
  assert.notEqual(b.get('mat')!.faces, c.get('mat')!.faces)
  assert.deepEqual(projectElement(b.get('mat')!, 13), { key: ['instance', 8], triangle: 1 })
  assert.deepEqual(projectElement(c.get('mat')!, 13), { key: ['instance', 7], triangle: 1 })
})

test('the sheet adapter charges boundary samples and rejects oversize grids before sampling', () => {
  let samples = 0
  const g = new ProjectOutput(false, (count) => {
    if ((count.samples ?? 0) > 25) throw new Error('budget')
  })
  const at = (u: number, v: number) => {
    samples++
    return [u, v, u * u] as const
  }
  assert.throws(() => g.sheet('surface', 2, 3, at), /budget/)
  assert.throws(() => g.sheet('surface', 5000, 3, at))
  assert.equal(samples, 0)
  g.sheet('surface', 2, 2, at)
  assert.equal(samples, 25)
  assert.deepEqual([...g.bake('sample').get('surface')!.normals.slice(0, 3)], [0, 0, -1])
})
