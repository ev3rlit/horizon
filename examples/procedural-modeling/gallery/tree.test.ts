import assert from 'node:assert/strict'
import test from 'node:test'
import type { SolidPart } from '../../../packages/engine/src/modeling/index.js'
import { openProject, project } from './project.js'
import { tree } from './tree.js'

function anchor(part: SolidPart, distance = 0) {
  return [0, 1, 2].map((i) => part.matrix[i + 9] + distance * part.matrix[i + 3])
}
function connected(a: SolidPart, b: SolidPart, d = 1) {
  const end = anchor(a, d)
  const start = anchor(b)
  assert.ok(
    end.every((v, i) => Math.abs(v - start[i]) < 1e-6),
    a.id + ' → ' + b.id,
  )
}

test('Seven tree sizes preserve previous growth, forks and ground contact', () => {
  const seen = new Map<string, SolidPart>()
  for (let count = 2; count <= 8; count++) {
    const doc = project('tree', tree(count))
    const { model, artifact } = openProject(JSON.parse(JSON.stringify(doc)))
    assert.equal(model.parts.filter((p) => /^branch\d+Base$/.test(p.id)).length, count)
    const all = new Map(model.parts.map((p) => [p.id, p]))
    for (const [id, p] of seen) assert.deepEqual(all.get(id), p, id)
    if (count > 2) assert.equal(all.size - seen.size, 20)
    for (const [id, p] of all) seen.set(id, p)
    assert.equal(Math.min(...all.get('soil')!.solid.vertices.map((v) => v[1])), 0)
    connected(all.get('trunk')!, all.get('leader')!)
    connected(all.get('leader')!, all.get('stem')!)
    connected(all.get('stem')!, all.get('canopyCore')!)
    for (let i = 0; i < count; i++) {
      const id = 'branch' + i
      const base = all.get(id + 'Base')!,
        tip = all.get(id + 'Tip')!
      connected(all.get('leader')!, base, 0.05 + i * 0.075)
      connected(base, tip)
      connected(base, all.get(id + 'Twig')!)
      connected(tip, all.get(id + 'Core')!)
    }
    assert.equal(artifact.meshes.length, Object.keys(doc.assets.shapes!).length)
    assert.ok(artifact.meshes.length < model.parts.length)
  }
  for (const n of [1, 9, 2.5, NaN, Infinity]) assert.throws(() => tree(n))
})
