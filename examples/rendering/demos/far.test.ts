import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { demos } from './gallery'
import { farComparison, comparisonSize } from './far'
import { player } from './player'

test('far comparison is opt-in, restricted to its four references and native grids', () => {
  assert.deepEqual(
    demos.filter((d) => farComparison(d.id, new URLSearchParams('far=1'))).map((d) => d.id),
    [1, 7, 8, 20],
  )
  assert.ok(demos.every((d) => !farComparison(d.id, new URLSearchParams('far=0'))))
  assert.deepEqual(comparisonSize(720), [1920, 1080])
  assert.deepEqual(comparisonSize(2160), [3840, 2160])
})

for (const id of [1, 7, 8, 20])
  for (const compute of [true, false])
    for (const height of [1080, 2160])
      test(
        'D' + id + ' switches far geometry without mutating the base plan ' + compute + ' ' + height,
        async () => {
          const demo = demos.find((d) => d.id === id)!
          const device = createRecordingDevice({ compute })
          const size = comparisonSize(height)
          const original = player(device, size, undefined, true)
          const augmented = player(device, size, undefined, true, undefined, id)
          const frame = demo.create()({ time: 0, dt: 0, keys: new Set() })
          try {
            const before = await original.frame(frame, 0, 0)
            const after = await augmented.frame(frame, 0, 0)
            assert.notEqual(after.plan, before.plan)
            assert.equal(before.far, undefined)
            assert.ok(after.far && after.far.owners > 0)
            assert.deepEqual(after.size, size)
            assert.equal(
              after.report.passes.filter((p) => p.pass.startsWith('far.') && p.state === 'ran').length >
                0,
              true,
            )
            const moved = await augmented.frame({ ...frame, scale: [2, 3] }, 1 / 60, 1 / 60)
            assert.equal(moved.rebuild, false)
            assert.deepEqual(moved.size, size)
            assert.equal((await original.frame(frame, 1 / 60, 1 / 60)).plan, before.plan)
          } finally {
            original.close()
            augmented.close()
            const leaked = device.live
            device.dispose()
            assert.deepEqual(leaked, [])
          }
        },
      )

test('D07 switches the resolver twice while preserving the native grid and restoring the plan', async () => {
  const device = createRecordingDevice({ compute: true })
  const stage = player(device, [1920, 1080], undefined, true, undefined, 7)
  const demo = demos.find((d) => d.id === 7)!
  const next = demo.create()
  const draw = (i: number, action?: string) =>
    stage.frame(next({ time: i / 60, dt: 1 / 60, keys: new Set(), action }), i / 60, 1 / 60)
  try {
    const start = await draw(0)
    const off = await draw(1, demo.actions[0])
    const restored = await draw(2, demo.actions[0])
    assert.notEqual(off.plan, start.plan)
    assert.equal(restored.plan, start.plan)
    assert.ok(restored.far && restored.far.owners > 0)
    assert.deepEqual((await draw(3, demo.actions[1])).size, [1920, 1080])
  } finally {
    stage.close()
    const leaked = device.live
    device.dispose()
    assert.deepEqual(leaked, [])
  }
})
