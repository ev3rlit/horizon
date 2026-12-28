import test from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { openValley, camera } from './frame'
import { valleyPolicy } from './input'
import { comparison } from './comparison'

for (const compute of [true, false])
  for (const size of valleyPolicy.sizes)
    test('T9 native shared surfaces ' + compute + ' ' + size, async () => {
      const device = createRecordingDevice({ compute })
      try {
        const scene = await openValley(device, size)
        const view = scene.view
        const a = await scene.frame(0)
        assert.equal(a.views.length, 1)
        const inspection = view.inspect()
        assert.deepEqual(inspection.renderSize, size)
        assert.deepEqual(inspection.outputSize, size)
        assert.equal(inspection.far?.selection.draws.length, 5)
        assert.equal(inspection.metrics['render.far.instances'], 385 + Number(compute))
        assert.equal(inspection.metrics['render.far.brickTiles'], compute ? 96 : undefined)
        assert.equal(
          view.plan.far?.uses.find((u) => u.form === 'voxel')?.route,
          compute ? 'tiles' : 'hardware',
        )
        assert.equal(
          view.plan.passes.some((p) => p.pass.id === 'far.traceBricks'),
          compute,
        )
        assert.equal(scene.table().size, 385 + Number(compute))
        assert.equal(
          view.plan.passes.some((row) => row.pass.id === 'far.select'),
          compute,
        )
        assert.equal(view.plan.passes.filter((row) => row.pass.type === 'present').length, 1)
        assert.equal(
          view.plan.passes.filter((row) => row.pass.id === 'far.compact').length,
          Number(compute),
        )
        assert.equal(view.plan.passes.filter((row) => row.pass.id === 'far.identify').length, 1)
        assert.equal(
          view.plan.passes.filter(
            (row) => row.depth?.load === 'clear' && row.depth.to?.resource === 'scene.depth',
          ).length,
          1,
        )
        await assert.rejects(view.update({ scale: [2, 3] }))
        const b = await scene.frame(1 / 60, camera, camera)
        assert.equal(b.views.length, 2)
        assert(view.inspect().metrics['render.far.bytes'] < inspection.metrics['render.far.bytes'])
        assert.equal(view.inspect().metrics['render.far.assetBytes'], 0)
        assert.equal(view.inspect().metrics['render.far.instanceBytes'], 0)
        await scene.frame(2 / 60, { ...camera, position: [0.25, 3, 12] })
        const moved = view.inspect().metrics
        assert(moved['render.far.assetBytes'] > 0)
        assert(moved['render.far.assetBytes'] < inspection.metrics['render.far.assetBytes'] / 2)
        assert.equal(scene.binding.session.stats().lastFailure, undefined)
        scene.dispose()
      } finally {
        device.dispose()
      }
    })

for (const compute of [true, false])
  test('T2/T3 near plane uses original geometry ' + compute, async () => {
    const device = createRecordingDevice({ compute })
    const input = comparison(camera, 'standard', 0, true)
    try {
      const scene = await openValley(device, valleyPolicy.sizes[0], {
        ...input,
        payload(draw, ctx, lookup) {
          const rows = input.payload(draw, ctx, lookup)
          return draw.form === 'impostor' || draw.form === 'voxel'
            ? rows.map((r, k) => (k === 0 ? { ...r, position: camera.position } : r))
            : rows
        },
      })
      try {
        await scene.frame(0)
        const report = scene.view.inspect()
        assert.equal(report.metrics['render.far.rayFallbacks'], 2)
        for (const node of ['ledge2', 'ledge3']) {
          const rows = [...scene.table().values()].filter((row) => row.node === node)
          assert.equal(rows.filter((row) => row.form === 'original').length, 1)
          assert.equal(rows.length, 96)
        }
      } finally {
        scene.dispose()
      }
    } finally {
      device.dispose()
    }
  })
