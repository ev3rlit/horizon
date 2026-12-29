import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { packModelProject } from 'everlight-engine/authoring'
import { advance, partitionFor } from 'everlight-engine/progressive'
import type { Result } from 'everlight-engine/result'
import { standalone } from '../examples/procedural-modeling/motorcycle/standalone.ts'

function read<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const recorded = readFileSync('docs/features/live-authoring/ember/ember.model.package', 'utf8')
for (const [mode, batches] of [
  ['sections', 5],
  ['each', 18],
  ['all', 1],
  ['chunk', 9],
  ['within', 11],
] as const) {
  test('PC08/09/12 | stand-alone EMBER ' + mode, async (t) => {
    const session = standalone(partitionFor(mode, 2))
    t.after(session.dispose)
    const { run, document } = session
    const placements: number[] = []
    for await (const result of advance(run)) {
      const step = read(result)
      const doc = document()
      const { source, model } = doc.read()
      placements.push(model.artifact.instances.length)
      assert.equal(step.count, source.root.groups.length)
      if (step.count === 15) {
        read(doc.edit({ saddleHeight: 840 }))
        assert.deepEqual(doc.read().model.rebuilt, ['saddle'])
        run.invalidate('edit')
      }
    }
    const doc = document()
    const before = doc.read()
    assert.equal(run.read().state, 'done')
    assert.equal(placements.length, batches)
    assert.equal(placements.at(-1), 112)
    assert.equal(before.source.root.groups.flatMap((g) => g.sites).length, 19)
    if (mode === 'sections') assert.deepEqual(placements, [30, 52, 75, 90, 112])
    if (mode !== 'sections' && mode !== 'each') return
    assert.equal(before.values.saddleHeight, 840)
    const tank = before.model.artifact.meshes.find((m) => m.id.startsWith('tank'))
    assert.ok(tank)
    read(doc.edit({ lampHeight: 865 }))
    assert.deepEqual(doc.read().model.rebuilt, ['lamp'])
    assert.ok(doc.read().model.artifact.meshes.includes(tank))
    read(doc.undo(doc.read().revision))
    assert.equal(doc.read().values.lampHeight, 815)
    read(doc.redo(doc.read().revision))
    assert.equal(doc.read().values.lampHeight, 865)
    assert.ok(read(packModelProject(doc.read().source)) === recorded, 'edited archive differs')
  })
}
