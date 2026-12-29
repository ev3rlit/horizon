// From the repository root, run node --import tsx docs/features/live-authoring/verification/01/recording.probe.mts
// A recording device checks submitted commands and resource lifetimes. It does not run shaders.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createDisplayGroup } from '@everlight/rendering/integration'
import type { RenderWorld } from '@everlight/rendering/host'
import { value } from '../../../../../tests/support/operation.ts'
import type { Pickup } from '../../../../../examples/procedural-modeling/pickup/assembly.ts'
import { lens, pivot, shots, stage } from '../../../../../examples/procedural-modeling/pickup/studio.ts'
import { decodeEnvironment } from '../../../../../examples/procedural-modeling/rally/environment.ts'
import { photoRenderer } from '../../../../../examples/procedural-modeling/rally/photography.ts'
import { bars, body, cab, chassis, original, sourceFor } from './fixtures.ts'

const env = await decodeEnvironment(
  'studio',
  readFileSync(
    new URL(
      '../../../../../examples/procedural-modeling/rally/lighting/studio.rgba16f.gz',
      import.meta.url,
    ),
  ),
)
const set = stage(env)
const camera = lens(shots.side.eye, pivot('side'), 16 / 9)
const doc = value(
  openModelProject(value(compileModelProject(sourceFor(chassis))), {
    scope: { id: 'talus', generation: 1 },
  }),
)
const worlds: RenderWorld[] = []
function capture(groups: number, placements: number, length: number) {
  const { source, model, values, revision } = doc.read()
  assert.equal(source.root.groups.length, groups)
  assert.equal(values.bedLength, length)
  assert.equal(model.artifact.instances.length, placements)
  // Same TALUS-only shape conversion as pickup/live.ts. stage consumes dimensions and artifact.
  const world = set.world(model as unknown as Pickup, true, revision + 1)
  assert.equal(world.instances.length, placements + 1)
  assert.equal(world.instances.filter((i) => i.id === 'floor').length, 1)
  const rear = world.environment?.['pickup.rear']
  assert.equal(rear, (length + 170) / 1000)
  if (worlds.length) {
    assert.deepEqual(world.lights, worlds[0].lights)
    assert.deepEqual(world.probes, worlds[0].probes)
  }
  worlds.push(world)
  console.log(JSON.stringify({ revision, groups, length, rear, instances: world.instances.length }))
}
async function useGroups(groups: unknown[]) {
  const { source, scope, revision } = doc.read()
  const path = source.entry
  const text = stringify({ ...source.root, groups })
  value(
    value(
      await doc.stageSource({
        scope,
        revision,
        changes: [{ path, beforeDigest: source.digests[path], text }],
      }),
    ).complete(),
  )
}
try {
  capture(5, 67, 2080)
  await useGroups(cab)
  capture(11, 104, 2080)
  await useGroups(body)
  capture(16, 122, 2080)
  value(doc.edit({ bedLength: 1780 }))
  capture(16, 122, 1780)
  await useGroups([...original.root.groups])
  capture(26, 198, 1780)
  await useGroups([...original.root.groups, bars])
  capture(27, 200, 1780)
  value(doc.undo(doc.read().revision))
  capture(26, 198, 1780)
  value(doc.redo(doc.read().revision))
  capture(27, 200, 1780)
} finally {
  doc.dispose()
}

for (const compute of [true, false]) {
  for (const grouped of [false, true]) {
    const device = createRecordingDevice({ compute })
    const renderer = photoRenderer(device, env)
    const accepted: number[] = []
    const group = grouped
      ? createDisplayGroup({
          onAccepted(lease, receipt) {
            if (receipt.view === 'pickup') accepted.push(lease)
          },
        })
      : undefined
    try {
      const view = await renderer.view({
        id: 'pickup',
        world: worlds[0],
        document: set.document,
        camera,
        size: [1920, 1080],
        jitter: true,
      })
      try {
        for (const [i, world] of worlds.entries()) {
          if (i) await view.update({ world })
          const frame = { time: i / 60, delta: 1 / 60, cut: true }
          if (group) {
            const request = { ...frame, views: [view], seq: 100 + i, lease: 700 + i }
            const report = group.render(request)
            assert.equal(group.render(request), report)
          } else view.render(frame)
          await device.idle()
          assert.ok(view.inspect().execution.submitted)
        }
        assert.deepEqual(accepted, grouped ? worlds.map((_, i) => 700 + i) : [])
        const presents = device.commands.filter((c) => c.kind === 'present').length
        const submits = device.commands.filter((c) => c.kind === 'submit').length
        assert.equal(presents, worlds.length)
        assert.equal(submits, worlds.length)
        console.log(JSON.stringify({ compute, grouped, submits, presents, accepted }))
      } finally {
        group?.dispose()
        view.dispose()
      }
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  }
}
