/// <reference lib="es2024.promise" />
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '../packages/rendering/src/backend'
import { openInspection } from '../examples/procedural-modeling/integrated-scene.js'
for (const compute of [false, true])
  for (const subject of ['B04', 'B05', 'plant'] as const) {
    test(
      'record ' +
        (compute ? 'WGSL' : 'GLSL') +
        ' ' +
        subject +
        ' edit and pose frames with device writes',
      async () => {
        const device = createRecordingDevice({ compute })
        const view = await openInspection(device, subject, 'partial')
        try {
          for (let tick = 0; tick <= (subject === 'plant' ? 2 : 3); tick++) {
            const frame = await view.draw(tick, true)
            assert.equal(frame.revision, tick)
            if (tick === 0 || tick === 3 || subject === 'plant') assert.ok(frame.geometryBytes > 0)
            else assert.equal(frame.geometryBytes, 0)
            if (subject === 'plant') {
              assert.equal(frame.pose?.deformed, 3)
              assert.deepEqual(frame.pose?.retained, { bind: 3, weights: 3 })
              assert.equal(!!frame.pose?.calls.length, tick === 0)
            }
          }
        } finally {
          const log = view.finish()
          assert.equal(log.released, log.allocated)
          assert.deepEqual(device.live, [])
          device.dispose()
        }
      },
    )
  }
