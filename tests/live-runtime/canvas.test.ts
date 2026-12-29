import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectDigest, readModelProjectSync } from 'everlight-engine/authoring'
import { createLiveModel } from '../../packages/editor/src/live/documents'
import {
  talusBars,
  talusAssembly,
  talusProject,
} from '../../examples/procedural-modeling/pickup/authoring'
import { read } from '../../examples/procedural-modeling/pickup/parameters'
import { frameQueue } from '../../examples/procedural-modeling/pickup/queue'

test('LC04,09-12 | progressively compose TALUS, preserve cab, atomically add/remove a module and reopen a package', async (t) => {
  const owner = createLiveModel()
  t.after(owner.close)
  const edit = (body: object) =>
    owner.apply({ target: { generation: 1 }, baseRevision: owner.observe().revision, ...body })
  const source = () => read(readModelProjectSync({ packageText: owner.source() }))
  const stage = (count: number, total: number) => {
    const { groups, placements } = owner.observe()
    assert.deepEqual([groups?.length, placements], [count, total])
  }
  assert.equal(owner.observe().revision, null)
  const initial = talusProject()
  await assert.rejects(edit({ open: { ...initial, files: initial.files.slice(1) } }))
  assert.equal(owner.observe().revision, null)
  await edit({ open: initial })
  stage(5, 67)
  await edit({ source: talusAssembly(source(), 'cab') })
  stage(11, 104)
  await edit({ source: talusAssembly(source(), 'body') })
  stage(16, 122)
  await edit({ source: talusAssembly(source(), 'finish') })
  stage(26, 198)
  await edit({ values: { bedLength: 1870 } })
  const before = source()
  const design = JSON.parse(before.files.find((f) => f.path === 'design.json')!.text)
  const fields = design.functions.layout.result.operation.value.fields
  fields.cabEnd = { op: 'add', args: [fields.cabEnd, 20] }
  const modified = JSON.stringify(design)
  const original = before.files.find((f) => f.path === before.entry)!.text
  const replace = (text: string) => ({
    path: before.entry,
    text,
    beforeDigest: before.digests[before.entry],
  })
  await assert.rejects(
    edit({
      source: {
        changes: [
          { path: 'design.json', text: modified, beforeDigest: before.digests['design.json'] },
          replace(original.replace(before.digests['design.json'], projectDigest(modified))),
        ],
      },
    }),
  )
  await assert.rejects(edit({ values: { bedLength: 1581 } }))
  await assert.rejects(edit({ source: { changes: [{ op: 'add', path: '../bars.json', text: '{}' }] } }))
  await assert.rejects(
    edit({
      source: {
        changes: [{ op: 'remove', path: before.entry, beforeDigest: before.digests[before.entry] }],
      },
    }),
  )
  assert.equal(source().digest, before.digest)
  await edit({ values: { bedLength: 1780 } })
  const shortened = source()
  const bars = talusBars(shortened)
  await assert.rejects(edit({ source: { changes: [bars.changes[1]] } }))
  assert.equal(source().digest, shortened.digest)
  await edit({ source: bars })
  const finished = owner.source()
  stage(27, 200)
  const x = owner.observe().observed!
  assert.ok(x.bars)
  assert.deepEqual(
    x.bars.map((i) => i.z),
    [1500, 2580],
  )
  assert.equal(x.bars[0].mesh, x.bars[1].mesh)
  for (const { id } of x.bars) {
    const location = owner.query({ query: { instance: id } }).location
    assert.equal(location?.definition?.file, 'bars.json')
  }
  await edit({ history: 'undo' })
  stage(26, 198)
  assert.equal(source().digest, shortened.digest)
  await edit({ history: 'redo' })
  assert.equal(owner.source(), finished)
  const incoming = source()
  const reopened = createLiveModel({ open: incoming })
  t.after(reopened.close)
  await reopened.apply({ baseRevision: 0, values: { bedLength: 1580 } })
  const next = reopened.observe().observed!
  assert.ok(next.bars)
  assert.deepEqual([next.rear, ...next.bars.map((i) => i.z)], [1750, 1500, 2380])
  await edit({
    source: {
      changes: [
        { op: 'remove', path: 'bars.json', beforeDigest: incoming.digests['bars.json'] },
        {
          op: 'replace',
          path: incoming.entry,
          beforeDigest: incoming.digests[incoming.entry],
          text: shortened.files.find((f) => f.path === shortened.entry)!.text,
        },
      ],
    },
  })
  assert.equal(source().digest, shortened.digest)
})

test('LC06 | delayed rendering coalesces the pending input without blocking edits', async () => {
  const frames: Array<() => void> = [],
    painted: number[] = []
  const delayed = Promise.withResolvers<void>()
  const queue = frameQueue<number>(
    async (n) => {
      if (n === 1) await delayed.promise
      painted.push(n)
      return false
    },
    (e) => assert.fail(String(e)),
    (cb) => frames.push(cb),
  )
  queue.set(1)
  frames.shift()!()
  queue.set(2)
  queue.set(3)
  assert.deepEqual(painted, [])
  delayed.resolve()
  await new Promise((r) => setImmediate(r))
  frames.shift()!()
  await queue.stop()
  assert.deepEqual(painted, [1, 3])
})

test('LC04,06 | an empty studio becomes a real chassis in one fixed view; both recorded plans release all allocations', async () => {
  const { readFileSync } = await import('node:fs')
  const { createRecordingDevice } = await import('@everlight/rendering/device')
  const { decodeEnvironment } = await import('../../examples/procedural-modeling/rally/environment')
  const { photoRenderer } = await import('../../examples/procedural-modeling/rally/photography')
  const { lens, pivot, shots, stage } = await import('../../examples/procedural-modeling/pickup/studio')
  const { layout, defaults } = await import('../../examples/procedural-modeling/pickup/parameters')
  const { compileModelProject, openModelProject } = await import('everlight-engine/modeling')
  const env = await decodeEnvironment(
    'studio',
    readFileSync(
      new URL('../../examples/procedural-modeling/rally/lighting/studio.rgba16f.gz', import.meta.url),
    ),
  )
  const set = stage(env),
    camera = lens(shots.side.eye, pivot('side'), 16 / 9)
  const doc = read(
    openModelProject(read(compileModelProject(read(readModelProjectSync(talusProject('chassis'))))), {
      scope: { id: 'talus', generation: 1 },
    }),
  )
  try {
    const empty = set.world(
      {
        artifact: { meshes: [], instances: [], revision: 0, losses: [] },
        dimensions: layout(defaults),
      },
      false,
      1,
    )
    const chassis = set.world(doc.read().model, false, 2)
    assert.deepEqual([empty.instances.length, chassis.instances.length], [1, 68])
    assert.deepEqual(empty.lights, chassis.lights)
    for (const compute of [true, false]) {
      const device = createRecordingDevice({ compute }),
        renderer = photoRenderer(device, env)
      try {
        const view = await renderer.view({
          id: 'pickup',
          document: set.document,
          world: empty,
          camera,
          size: [1920, 1080],
          jitter: true,
        })
        try {
          for (const [i, world] of [empty, chassis].entries()) {
            if (i) await view.update({ world })
            view.render({ time: i / 60, delta: 1 / 60, cut: true })
            await device.idle()
            assert.ok(view.inspect().execution.submitted)
          }
          assert.equal(device.commands.filter((c) => c.kind === 'present').length, 2)
        } finally {
          view.dispose()
        }
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    }
  } finally {
    doc.dispose()
  }
})
