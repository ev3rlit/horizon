import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { EngineFault, err, issue, ok } from '../../../packages/engine/src/result'
import {
  openModelProject,
  type ProjectState,
} from '../../../packages/engine/src/modeling/project-document'
import { ProjectOutput } from '../../../packages/engine/src/modeling/project-output'
import { problem, value } from '../../../tests/support/operation'
import { loadPickup } from './declarative'

const scope = { id: 'talus-cache', generation: 1 }
const changes = [
  ['bedLength', 2080, 183, 63, ['frame', 'inside', 'quarter', 'liner', 'hoop']],
  ['rim', 22, 146, 0, ['axle', 'wheel']],
  ['tread', 315, 127, 0, ['axle', 'suspension', 'wheel', 'inside', 'tub', 'liner']],
  [
    'crown',
    60,
    124,
    0,
    ['side', 'frontDoor', 'rearDoor', 'quarter', 'bonnet', 'corner', 'cab', 'canopy', 'mirror', 'wiper'],
  ],
] as const

// Compare every unique mesh once, then compare the placements as references into the mesh table.
// A failed equality check must not print an entire vehicle's buffers to the test log.
function placements({ meshes, instances }: ProjectState['model']['artifact']) {
  return instances.map(({ mesh, ...placement }) => ({ ...placement, mesh: meshes.indexOf(mesh) }))
}

for (const [field, next, reused, moved, sections] of changes) {
  test(`TALUS ${field}=${next} retains ${reused} meshes by placement, moves ${moved} and agrees with a cold evaluation`, async (t) => {
    const plan = await loadPickup()
    const doc = value(openModelProject(plan, { scope }))
    t.after(doc.dispose)
    const base = doc.read().model.artifact
    const before = new Map(base.instances.map((i) => [i.id, i]))
    assert.equal(before.size, 198)
    value(doc.edit({ [field]: next }))
    const model = doc.read().model
    assert.deepEqual(model.rebuilt, sections)
    const same = model.artifact.instances.filter((i) => before.get(i.id)?.mesh === i.mesh)
    const movedSites = same.filter((i) => i.matrix.some((n, j) => n !== before.get(i.id)!.matrix[j]))
    assert.deepEqual([same.length, movedSites.length], [reused, moved])
    if (field === 'bedLength') {
      assert.notEqual(base.instances[0].mesh, model.artifact.instances[0].mesh)
      for (const side of ['L', 'R']) {
        const rear = movedSites.find((i) => i.id === 'wheel_rubberRear' + side)!
        assert.ok(Math.abs(rear.matrix[11] - before.get(rear.id)!.matrix[11] - 0.5) < 1e-12)
        assert.ok(!movedSites.some((i) => i.id === 'wheel_rubberFront' + side))
      }
    }
    // Omit previous entirely. The plan has no access to the document's private batch cache.
    const cold = value(plan.evaluate({ ...plan.source.root.values, [field]: next }, false))
    assert.deepEqual(model.dimensions, cold.dimensions)
    assert.deepEqual(model.parts, cold.parts)
    assert.deepEqual(model.addresses, cold.addresses)
    assert.deepEqual(placements(model.artifact), placements(cold.artifact))
    assert.equal(model.artifact.meshes.length, cold.artifact.meshes.length)
    model.artifact.meshes.forEach((mesh, i) =>
      assert.ok(isDeepStrictEqual(mesh, cold.artifact.meshes[i]), mesh.id),
    )
  })
}

function frameBuffers(state: ProjectState) {
  return state.model.artifact.meshes
    .filter((m) => m.id.startsWith('frame_'))
    .map((m) => ({
      positions: m.positions.slice(),
      normals: m.normals.slice(),
      indices: m.indices.slice(),
      uvs: m.uvs?.slice(),
      colors: m.colors?.slice(),
      tangents: m.tangents?.slice(),
    }))
}

test('a real last-section failure, a forged assignment and rejection after deck generation publish nothing', async (t) => {
  const plan = await loadPickup()
  let reject = false,
    observedDeck = false
  const doc = value(
    openModelProject(plan, {
      scope,
      fileRevision: 'disk-1',
      validateCandidate(candidate) {
        if (!reject) return ok(undefined)
        const deck = candidate.artifact.instances.find((i) => i.id === 'deck')
        observedDeck = !!deck && deck.mesh !== originalDeck && candidate.dimensions.end === 3120
        return err(issue('fixture.deck'))
      },
    }),
  )
  t.after(doc.dispose)
  const base = doc.read()
  const originalDeck = base.model.artifact.instances.find((i) => i.id === 'deck')!.mesh
  const buffers = frameBuffers(base)
  assert.ok(buffers.length > 0)
  const baked: string[] = []
  const bake = ProjectOutput.prototype.bake
  let failHoop = true
  t.mock.method(
    ProjectOutput.prototype,
    'bake',
    function (this: ProjectOutput, ...args: Parameters<typeof bake>) {
      const meshes = bake.apply(this, args)
      baked.push(args[0])
      if (args[0] === 'hoop' && failHoop) throw new EngineFault(issue('fixture.hoop'))
      return meshes
    },
  )
  function unchanged() {
    const failed = doc.read()
    const reset = value(doc.edit(base.values))
    const restored = doc.read()
    assert.equal(reset.kind, 'unchanged')
    assert.deepEqual([base.revision, failed.revision, restored.revision], [0, 0, 0])
    for (const s of [failed, restored]) {
      assert.equal(s.evaluation, 0)
      assert.equal(s.model, base.model)
      assert.equal(s.source, base.source)
      assert.equal(s.file, base.file)
      assert.ok(!s.canUndo && !s.canRedo)
      assert.ok(isDeepStrictEqual(frameBuffers(s), buffers))
    }
  }
  assert.equal(problem(doc.edit({ bedLength: 2080 })).code, 'fixture.hoop')
  unchanged()
  assert.deepEqual(baked.splice(0), changes[0][4])
  failHoop = false
  const assignment = value(doc.propose('bedLength', 2080))
  const forged = value(doc.stage({ ...assignment, affects: [] }))
  assert.equal(problem(forged.complete()).code, 'model.stale')
  unchanged()
  assert.deepEqual(baked, [])
  reject = true
  assert.equal(problem(doc.edit({ bedLength: 2080 })).code, 'fixture.deck')
  assert.ok(observedDeck)
  unchanged()
  assert.deepEqual(baked.splice(0), changes[0][4])
  reject = false
  assert.equal(value(doc.edit({ bedLength: 2080 })).revision, 1)
  assert.deepEqual(baked, changes[0][4])
  assert.equal(value(doc.undo(1)).revision, 2)
  assert.ok(isDeepStrictEqual(frameBuffers(doc.read()), buffers))
})

test('rim and tire constraints validate the whole request and no-ops retain the undo cursor', async (t) => {
  const plan = await loadPickup()
  const doc = value(openModelProject(plan, { scope }))
  t.after(doc.dispose)
  const original = doc.read()
  assert.equal(plan.bounds({ ...original.values, rim: 22 }, 'tire').min, 780)
  assert.equal(problem(doc.edit({ bedLength: 2080, rim: 22, tire: 770 })).code, 'schema.invalid')
  assert.equal(doc.read().source, original.source)
  assert.equal(doc.read().revision, 0)
  assert.equal(doc.read().canUndo, false)
  value(doc.edit({ tire: 740 }))
  assert.equal(problem(doc.edit({ rim: 22 })).code, 'schema.invalid')
  const valid = { rim: 22, tire: 780 }
  assert.equal(value(doc.edit(valid)).revision, 2)
  assert.equal(value(doc.edit(valid)).kind, 'unchanged')
  assert.equal(value(doc.undo(2)).revision, 3)
  assert.equal(doc.read().values.tire, 740)
  assert.equal(doc.read().values.rim, original.values.rim)
  assert.equal(value(doc.edit({ tire: 740 })).kind, 'unchanged')
  assert.equal(value(doc.redo(3)).revision, 4)
  assert.equal(doc.read().values.tire, 780)
  assert.equal(doc.read().values.rim, 22)
})

test('a new drag reuses only the last completed preview, never its selection or another document', async (t) => {
  const plan = await loadPickup()
  const doc = value(openModelProject(plan, { scope }))
  const other = value(openModelProject(plan, { scope: { ...scope, generation: 2 } }))
  t.after(doc.dispose)
  t.after(other.dispose)
  const drag = (target: typeof doc, id: number, bedLength: number) => {
    value(target.edit({ bedLength }, { kind: 'preview', drag: id }))
    return target.read().preview!
  }
  const first = drag(doc, 1, 2080)
  assert.equal(first.rebuilt.length, 25)
  const token = value(
    await doc.present({
      view: 'test',
      device: 1,
      displayRevision: 99,
      async submit(view) {
        return { value: view.artifact, confirmed: Promise.resolve(1), release() {} }
      },
    }),
  )
  const hit = { revision: 99, instance: first.artifact.instances[0].id, triangle: 0 }
  assert.ok(doc.pick(token, hit).ok)
  value(doc.edit({ bedLength: 2080 }))
  assert.equal(doc.read().preview, undefined)
  assert.equal(doc.read().revision, 1)
  const second = drag(doc, 2, 1900)
  assert.deepEqual(second.rebuilt, changes[0][4])
  assert.equal(doc.read().revision, 1)
  assert.equal(problem(doc.pick(token, hit)).code, 'model.staleDisplay')
  const cold = drag(other, 1, 1900)
  assert.equal(cold.rebuilt.length, 25)
  assert.deepEqual(placements(second.artifact), placements(cold.artifact))
  assert.ok(second.artifact.meshes.some((m) => first.artifact.meshes.includes(m)))
  for (const [i, mesh] of second.artifact.meshes.entries()) {
    assert.ok(isDeepStrictEqual(mesh, cold.artifact.meshes[i]), mesh.id)
    assert.notEqual(mesh, cold.artifact.meshes[i])
    assert.ok(!doc.read().model.artifact.meshes.includes(mesh))
  }
  doc.cancel()
  assert.equal(doc.read().preview, undefined)
  const afterCancel = drag(doc, 3, 1840)
  assert.equal(afterCancel.rebuilt.length, 25)
  assert.ok(!afterCancel.artifact.meshes.some((m) => second.artifact.meshes.includes(m)))
  assert.equal(value(doc.undo(1)).revision, 2)
  assert.equal(doc.read().values.bedLength, 1580)
})
