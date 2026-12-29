import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { projectDigest, readModelProjectSync } from 'everlight-engine/authoring'
import {
  compileModelProject,
  openModelProject,
  type ProjectEvaluation,
  type ProjectState,
} from 'everlight-engine/modeling'
import {
  extendMotorcycle,
  motorcycleProject,
} from '../../examples/procedural-modeling/motorcycle/design'
import { talusBars, talusProject } from '../../examples/procedural-modeling/pickup/authoring'
import { read } from '../../examples/procedural-modeling/pickup/parameters'
import { projection } from '../../packages/editor/src/live/projection'
import type { Snapshot } from '../../packages/editor/src/live/client'

const scope = { id: 'ember', generation: 1 }
function wheels(limits = {}) {
  const source = read(readModelProjectSync(motorcycleProject()))
  return read(openModelProject(read(compileModelProject(source, limits)), { scope }))
}

function placements({ artifact: { instances, meshes } }: ProjectEvaluation) {
  return instances.map(({ mesh, ...rest }) => ({ ...rest, mesh: meshes.indexOf(mesh) }))
}

function compare(state: ProjectState, before: ProjectState) {
  const { plan, model, values } = state
  // An unrelated call, even with the old model in hand, must not inherit the document's authority.
  const cold = read(plan.evaluate(values, false, before.model))
  assert.equal(cold.artifact.meshes.length, model.artifact.meshes.length)
  assert.deepEqual(model.values, cold.values)
  assert.deepEqual(model.dimensions, cold.dimensions)
  assert.deepEqual(model.parts, cold.parts)
  assert.deepEqual(model.addresses, cold.addresses)
  assert.deepEqual(placements(model), placements(cold))
  for (const [i, mesh] of model.artifact.meshes.entries()) {
    assert.ok(isDeepStrictEqual(mesh, cold.artifact.meshes[i]), mesh.id)
    assert.ok(!before.model.artifact.meshes.includes(cold.artifact.meshes[i]))
  }
}

test('EMBER | append functions in a module and groups after edits without rebuilding previous parts', async (t) => {
  const doc = wheels()
  t.after(doc.dispose)
  read(doc.edit({ saddleHeight: 825 }))
  for (const stage of ['frame', 'engine', 'body', 'finish'] as const) {
    const before = doc.read()
    const job = read(
      await doc.stageSource({
        scope,
        revision: before.revision,
        ...extendMotorcycle(before.source, stage),
      }),
    )
    assert.equal(doc.read().model, before.model)
    read(job.complete())
    const next = doc.read()
    const prefix = before.source.root.groups.length
    assert.deepEqual(
      next.model.rebuilt,
      next.source.root.groups.slice(prefix).map((g) => g.id),
    )
    for (const mesh of before.model.artifact.meshes)
      assert.ok(next.model.artifact.meshes.includes(mesh), mesh.id)
    assert.equal(next.values.saddleHeight, 825)
    compare(next, before)
  }
  read(doc.undo(doc.read().revision))
  const before = doc.read()
  read(doc.redo(before.revision))
  assert.equal(doc.read().model.rebuilt.length, 3)
  compare(doc.read(), before)
})

test('TALUS | an added module does not invalidate existing buffers after a dimensional edit', async (t) => {
  const source = read(readModelProjectSync(talusProject('chassis')))
  const doc = read(
    openModelProject(read(compileModelProject(source)), { scope: { ...scope, id: 'talus' } }),
  )
  t.after(doc.dispose)
  read(doc.edit({ bedLength: 1780 }))
  const before = doc.read()
  const change = read(
    await doc.stageSource({
      scope: before.scope,
      revision: before.revision,
      ...talusBars(before.source),
    }),
  )
  read(change.complete())
  const next = doc.read()
  assert.deepEqual(next.model.rebuilt, ['bedBars'])
  assert.equal(next.model.artifact.instances.length, 69)
  compare(next, before)
})

for (const variant of ['seed', 'module', 'order', 'values']) {
  test('EMBER | rebuild the prefix when editing ' + variant + ' during an extension', async (t) => {
    const doc = wheels()
    t.after(doc.dispose)
    const before = doc.read()
    const edit = extendMotorcycle(before.source, 'frame')
    const rootFile = edit.changes.find((c) => c.path === before.source.entry)!
    const root = JSON.parse(rootFile.text)
    if (variant === 'module') {
      const file = edit.changes.find((c) => c.path === 'parts.json')!
      const mod = JSON.parse(file.text)
      const first = mod.functions[Object.keys(mod.functions)[0]]
      // The old definition keeps its name but gains an extra lexical block.
      first.result.compose = ['parts', first.result.compose]
      file.text = JSON.stringify(mod)
      root.lock.modules[file.path] = projectDigest(file.text)
    }
    if (variant === 'seed') root.seed++
    if (variant === 'values') root.values.lampHeight = 840
    if (variant === 'order') [root.groups[0], root.groups[1]] = [root.groups[1], root.groups[0]]
    rootFile.text = JSON.stringify(root)
    const job = read(await doc.stageSource({ scope, revision: before.revision, ...edit }))
    read(job.complete())
    const state = doc.read()
    assert.equal(state.model.rebuilt.length, state.source.root.groups.length)
    assert.ok(state.model.artifact.meshes.every((mesh) => !before.model.artifact.meshes.includes(mesh)))
    compare(state, before)
  })
}

test('EMBER | adding parts still charges prior instances against the total and leaves no history on failure', async (t) => {
  const doc = wheels({ instances: 30 })
  t.after(doc.dispose)
  const before = doc.read()
  const job = read(
    await doc.stageSource({
      scope,
      revision: before.revision,
      ...extendMotorcycle(before.source, 'frame'),
    }),
  )
  const result = job.complete()
  assert.ok(!result.ok)
  assert.match(result.error.code, /limit/)
  assert.equal(doc.read().model, before.model)
  assert.equal(doc.read().canUndo, false)
})

test('the display checks the source digest and generation before inheriting a local project', async (t) => {
  const display = projection()
  t.after(display.close)
  const host = wheels()
  t.after(host.dispose)
  const snapshot = (): Snapshot => {
    const { source, values, revision } = host.read()
    return {
      target: { kind: 'model', ...scope },
      writer: 'test',
      nextSequence: 1,
      cursor: revision,
      revision,
      inputVersion: revision + 1,
      digest: source.digest,
      values,
    }
  }
  const client = {
    source: async () => {
      const {
        source: { entry, files },
        revision,
      } = host.read()
      return { entry, files, revision }
    },
  }
  const initial = (await display.update(snapshot(), client))!
  const before = initial.read()
  read(
    read(
      await host.stageSource({ scope, revision: 0, ...extendMotorcycle(before.source, 'frame') }),
    ).complete(),
  )
  await assert.rejects(display.update({ ...snapshot(), digest: 'wrong' }, client), /live.source/)
  assert.equal(initial.read().model, before.model)
  const next = (await display.update(snapshot(), client))!
  assert.ok(next === initial)
  assert.equal(next.read().source.digest, host.read().source.digest)
  assert.ok(next.read().model.artifact.meshes.includes(before.model.artifact.meshes[0]))
  const generation = { ...snapshot(), target: { ...snapshot().target, generation: 2 } }
  const fresh = (await display.update(generation, client))!
  assert.ok(fresh !== next)
  assert.equal(fresh.read().scope.generation, 2)
  assert.ok(!fresh.read().model.artifact.meshes.includes(before.model.artifact.meshes[0]))
})
