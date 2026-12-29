// Run with node --import tsx docs/features/live-authoring/talus.probe.mts.
// One in-memory document. No renderer, file writes, agent or transport.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { packModelProject, readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject, openModelProject, type ProjectState } from 'everlight-engine/modeling'
import { problem, value } from '../../../tests/support/operation.ts'

const packageText = readFileSync(
  new URL('../../../examples/procedural-modeling/pickup/talus.model.json', import.meta.url),
  'utf8',
)
const original = value(readModelProjectSync({ packageText }))
const chassis = ['deck', 'frame', 'axle', 'suspension', 'wheel']
const cab = [...chassis, 'bonnet', 'side', 'frontDoor', 'rearDoor', 'cab', 'canopy']
const body = [...cab, 'quarter', 'inside', 'gate', 'bulkhead', 'tub']
const offset = (field: string, mm: number) => ({
  op: 'math.add',
  args: [{ get: ['dimensions', field] }, mm],
})
// One new prototype, with the two placements measured from opposite ends of the bed.
const bars = {
  id: 'bedBars',
  title: '적재함 가로대',
  prototype: {
    solid: {
      role: 'alloy',
      output: 'bar',
      compose: [
        {
          use: 'shape.box@1',
          options: {
            id: 'blank',
            width: { op: 'math.divide', args: [offset('bodyWidth', -100), 1000] },
            height: 0.05,
            depth: 0.09,
          },
        },
        { use: 'part.place@1', options: { id: 'bar', input: 'blank', position: [0, 0, 0] } },
      ],
    },
  },
  sites: [
    { site: ['front'], unit: 'mm', position: [0, offset('rail', 25), offset('start', 460)] },
    { site: ['rear'], unit: 'mm', position: [0, offset('rail', 25), offset('end', -240)] },
  ],
}
const byId = (ids: string[]) => original.root.groups.filter((g) => ids.includes(g.id))
// Only this disposable fixture serializes the root anew. A real editor must preserve source text.
const entry = original.entry
const first = stringify({
  ...original.root,
  values: { ...original.root.values, bedLength: 2080 },
  groups: byId(chassis),
})
const plan = value(
  compileModelProject(
    value(
      readModelProjectSync({
        entry,
        files: original.files.map((f) => (f.path === entry ? { path: entry, text: first } : f)),
      }),
    ),
  ),
)
const doc = value(openModelProject(plan, { scope: { id: 'talus', generation: 1 } }))
function change(base: ProjectState, groups: unknown[]) {
  const text = stringify({ ...base.source.root, groups })
  return {
    scope: base.scope,
    revision: base.revision,
    changes: [{ path: entry, text, beforeDigest: base.source.digests[entry] }],
  }
}
const finalGroups = [...original.root.groups, bars]
function observe(s: ProjectState) {
  const instances = s.model.artifact.instances
  const z = (id: string) => Math.round(instances.find((i) => i.id === id)!.matrix[11] * 1000)
  const beams = instances.filter((i) => s.model.parts.get(i.id)?.id === bars.id)
  if (beams.length === 2) assert.equal(beams[0].mesh, beams[1].mesh)
  const result = {
    revision: s.revision,
    groups: s.source.root.groups.length,
    placements: instances.length,
    bed: s.values.bedLength,
    front: z('wheel_rubberFrontR'),
    rear: z('wheel_rubberRearR'),
    bars: beams.map((i) => z(i.id)),
  }
  console.log(JSON.stringify(result))
  return result
}

try {
  assert.equal(observe(doc.read()).groups, 5)
  value(value(await doc.stageSource(change(doc.read(), byId(cab)))).complete())
  assert.equal(observe(doc.read()).groups, 11)
  value(value(await doc.stageSource(change(doc.read(), byId(body)))).complete())
  const long = doc.read()
  const before = observe(long)
  assert.deepEqual([before.groups, before.bed, before.rear], [16, 2080, 2250])
  const old = value(await doc.stageSource(change(long, finalGroups)))
  value(doc.edit({ bedLength: 1780 }, { kind: 'preview', drag: 1 }))
  assert.equal(problem(old.complete()).code, 'model.stale')
  assert.equal(doc.read().preview?.values.bedLength, 1780)
  assert.equal(doc.read().source, long.source)
  value(doc.edit({ bedLength: 1780 }, { kind: 'detail', drag: 1 }))
  const edited = doc.read()
  const after = observe(edited)
  assert.equal(after.front, before.front)
  assert.equal(after.rear - before.rear, -300)
  assert.equal(after.bed, 1780)
  const pending = value(doc.stage(value(doc.propose('bedLength', 1680)), { kind: 'preview', drag: 2 }))
  const late = await doc.stageSource(change(long, finalGroups))
  assert.equal(problem(late).code, 'model.stale')
  // A rejected external message currently supersedes even this newer, valid job.
  // This is a counterexample to routing raw arrivals straight into the document.
  const outcome = pending.complete()
  console.log(
    'pending user preview after late message:',
    outcome.ok ? outcome.value.kind : outcome.error.code,
  )
  doc.cancel()
  const missing = await doc.stageSource({
    scope: edited.scope,
    revision: edited.revision,
    changes: [{ path: 'new-part.json', beforeDigest: '', text: '{}' }],
  })
  assert.equal(problem(missing).code, 'model.project.conflict')
  assert.equal(doc.read().model, edited.model)
  assert.equal(doc.read().source, edited.source)

  value(value(await doc.stageSource(change(edited, finalGroups))).complete())
  const done = doc.read()
  const result = observe(done)
  assert.equal(result.front, before.front)
  assert.deepEqual([result.groups, result.bed, result.rear, result.bars], [27, 1780, 1950, [1500, 2580]])
  const packed = value(packModelProject(done.source))
  value(doc.undo(done.revision))
  assert.equal(doc.read().source.digest, edited.source.digest)
  value(doc.redo(doc.read().revision))
  assert.equal(value(packModelProject(doc.read().source)), packed)
  const reopened = value(compileModelProject(value(readModelProjectSync({ packageText: packed }))))
  const fresh = value(openModelProject(reopened, { scope: { id: 'talus', generation: 2 } }))
  try {
    assert.deepEqual(observe(fresh.read()), { ...result, revision: 0 })
    value(fresh.edit({ bedLength: 1580 }))
    assert.deepEqual(observe(fresh.read()).bars, [1500, 2380])
  } finally {
    fresh.dispose()
  }
} finally {
  doc.dispose()
}
