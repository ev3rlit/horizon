import assert from 'node:assert/strict'
import test from 'node:test'
import * as material from '@everlight/rendering/material'
import * as authoring from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { calfCoat } from '../examples/procedural-modeling/castella/coat.ts'
import {
  castella,
  castellaModel,
  castellaProject,
} from '../examples/procedural-modeling/castella/design.ts'
import { createLiveModel } from '../packages/editor/src/live/documents.ts'

function read<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

const source = read(authoring.readModelProjectSync(castellaProject()))
const plan = read(modeling.compileModelProject(source))
const base = read(plan.evaluate(source.root.values, false))
const change = (key: string, value: number) =>
  read(plan.evaluate({ ...base.values, [key]: value }, false, base))

function part(model: modeling.ProjectEvaluation, name: string) {
  const instance = model.artifact.instances.find((i) => i.mesh.id === name)
  assert.ok(instance, name)
  return instance
}

// Evaluate the bounds after placement, including the turn of the head.
function extent(instance: ReturnType<typeof part>, axis: number, side?: number) {
  const {
    matrix: m,
    mesh: { positions: p },
  } = instance
  let min = Infinity,
    max = -Infinity
  for (let i = 0; i < p.length; i += 3) {
    const at = (j: number) => m[j] * p[i] + m[j + 3] * p[i + 1] + m[j + 6] * p[i + 2] + m[j + 9]
    if (side && Math.sign(at(0)) !== side) continue
    const value = at(axis)
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  assert.ok(Number.isFinite(max - min))
  return { min, max, size: max - min }
}

test('Castella | four hooves touch the floor and meet their ankles at calf scale', () => {
  for (const pair of ['forelegs', 'hindlegs']) {
    for (const side of [-1, 1]) {
      const hoof = part(base, pair + '_hoof')
      const foot = extent(hoof, 1, side)
      assert.ok(Math.abs(foot.min) < 0.001)
      assert.ok(foot.max > extent(part(base, pair + '_coat'), 1, side).min)
      assert.equal(Math.sign(extent(hoof, 2, side).min), pair === 'forelegs' ? -1 : 1)
    }
  }
  const height = Math.max(...base.artifact.instances.map((i) => extent(i, 1).max))
  assert.ok(height > 1.6 && height < 2.3)
})

test('Castella | the face follows neck length while the shoulders and legs stay anchored', () => {
  const { min, max } = plan.bounds(base.values, 'neckLength')
  for (const length of [min, max]) {
    const next = change('neckLength', length)
    for (const name of ['forelegs_hoof', 'hindlegs_hoof', 'barrel_coat']) {
      assert.equal(part(next, name).mesh, part(base, name).mesh)
    }
    const height = (model: modeling.ProjectEvaluation, name: string) => extent(part(model, name), 1)
    assert.equal(height(next, 'withers_coat').min, height(base, 'withers_coat').min)
    const deltaM = (length - base.values.neckLength) / 1000
    for (const name of ['withers_coat', 'head_honey', 'ears_velvet', 'eyes_pupil', 'nose_nose']) {
      assert.ok(Math.abs(height(next, name).max - height(base, name).max - deltaM) < 0.001, name)
    }
  }
})

test('Castella | eyes and ears can be resized independently', () => {
  for (const [key, group, name, axis] of [
    ['eyeSize', 'eyes', 'eyes_iris', 1],
    ['earSpan', 'ears', 'ears_velvet', 0],
  ] as const) {
    const { min, max } = plan.bounds(base.values, key)
    const small = change(key, min),
      large = change(key, max)
    assert.deepEqual(small.rebuilt, [group])
    assert.deepEqual(large.rebuilt, [group])
    assert.ok(extent(part(small, name), axis).size < extent(part(large, name), axis).size)
    assert.equal(plan.validate({ ...base.values, [key]: max + 1 }).ok, false)
  }
})

test('Castella | changing the spots preserves geometry and unmarked socks', () => {
  const { min, max } = plan.bounds(base.values, 'spotSize')
  const sample = (size: number, y: number) => {
    const next = change('spotSize', size)
    assert.deepEqual(next.rebuilt, [])
    assert.equal(next.dimensions.spotSize, size)
    const coat = calfCoat(next.dimensions.spotSize / 1000)
    return Array.from(
      { length: 40 },
      (_, i) => material.sampleMaterial(coat, [(i - 20) / 100, y], 0.0005).color[1],
    )
  }
  const a = sample(min, 0.94),
    b = sample(max, 0.94)
  assert.ok(a.some((v, i) => Math.abs(v - b[i]) > 0.2))
  assert.deepEqual(sample(min, 0.2), sample(max, 0.2))
})

test('Castella | a live correction survives the next section, its undo and a package round trip', async (t) => {
  const target = { kind: 'model', id: castellaModel.root.id, generation: 1 }
  const owner = createLiveModel({ id: target.id })
  t.after(() => owner.close())
  let sequence = 0
  const apply = (edit: object) =>
    owner.apply({
      target,
      baseRevision: owner.observe().revision,
      changeId: { writer: 'author', sequence: ++sequence },
      ...edit,
    })
  const send = (command: object) =>
    apply({ progress: { run: 1, expectedVersion: owner.observe().progress?.version ?? 0, ...command } })
  await send({
    kind: 'start',
    binding: 'modelParts',
    partition: 'sections',
    input: 'open',
    sections: [],
    assembly: castellaModel,
  })
  const groups = () => owner.observe().groups?.map((g) => g.id) ?? []
  let prior: string[] = []
  const neckLength = plan.bounds(base.values, 'neckLength').max
  for (const section of castella) {
    if (!('items' in section) || !section.items.length) continue
    prior = groups()
    await send({ kind: 'append', section: section.id, items: section.items })
    assert.deepEqual(groups(), [...prior, ...section.items.map((item) => item.id)])
    if (section.id === 'neck') {
      await apply({ values: { neckLength } })
      await apply({ values: { widthPct: 100 } })
    }
  }
  await send({ kind: 'end' })
  const packageText = owner.source()
  const reopened = read(authoring.readModelProjectSync({ packageText }))
  assert.equal(reopened.root.values.neckLength, neckLength)
  assert.equal(reopened.root.values.widthPct, 100)
  assert.deepEqual(reopened.root.presentation, source.root.presentation)
  assert.deepEqual(reopened.root.groups, source.root.groups)
  await apply({ history: 'undo' })
  assert.equal(owner.observe().values?.neckLength, neckLength)
  assert.deepEqual(groups(), prior)
  await apply({ history: 'redo' })
  assert.equal(owner.source(), packageText)
})
