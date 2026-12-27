// Run after npm run build:core, without a TypeScript loader or a project-local registry.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  applyModelRequests,
  compileModelSource,
  evaluateModelCandidate,
  inspectModelArguments,
  openModelMaterializer,
  openModelSource,
  poseModel,
  proposeModelEdit,
  workshopV3,
} from 'everlight-engine/modeling'

function read(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
}
function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}
test('P3 SDK: resolve a portable proposal and reuse only the unaffected solid', () => {
  const scope = { id: 'sdk', generation: 1 }
  const first = value(evaluateModelCandidate(value(compileModelSource(read('../armor.source.json')))))
  const mesh = openModelMaterializer()
  const original = value(mesh(first.model.parts, 0).result)
  const field = inspectModelArguments(first.model).find(
    (arg) => arg.field === 'position' && arg.call === 'starboard',
  )
  const request = JSON.parse(JSON.stringify(proposeModelEdit(first.model.plan, scope, field, [7, 0, 0])))
  const changed = value(applyModelRequests(first.model, { scope }, request)).model
  const next = value(first.next(changed.plan))
  assert.deepEqual(next.model.parts, changed.parts)
  assert.deepEqual(
    next.trace.filter((c) => c.action === 'evaluate').map((c) => c.call),
    ['starboard'],
  )
  const display = mesh(next.model.parts, 1)
  assert.deepEqual(display.created, [])
  const moved = value(display.result)
  assert.equal(moved.instances[1].mesh, original.instances[1].mesh)
  assert.equal(moved.instances[1].matrix[9], 7)
  assert.equal(applyModelRequests(changed, { scope }, request).ok, false)
})
test('P4 SDK: load the authored plant and the approved asset bundle separately, then pose it', () => {
  const source = read('./p34/plant.source.json')
  const assets = read('./p34/plant.assets.json')
  assert.equal(openModelSource(source, workshopV3).ok, false)
  const plant = value(openModelSource(source, workshopV3, 7, assets))
  const mesh = openModelMaterializer()
  const tips = []
  for (const tick of [0, 1, 2]) {
    const pose = value(
      poseModel(plant.parts, {
        tick,
        time: tick / 60,
        drivers: { wind: { unit: 'm/s', value: tick, tick } },
      }),
    )
    const shown = value(mesh(pose.parts, tick).result)
    assert.equal(shown.instances.length, 3)
    assert.equal(
      shown.instances.reduce((n, i) => n + i.mesh.indices.length / 3, 0),
      2166,
    )
    const fruit = pose.parts.find((p) => p.id === 'movingFruit')
    tips.push(Math.max(...fruit.solid.vertices.map((p) => p[0])))
  }
  assert.ok(tips[0] > tips[1] && tips[1] > tips[2])
  assert.equal(plant.plan.revision, 7)
})
