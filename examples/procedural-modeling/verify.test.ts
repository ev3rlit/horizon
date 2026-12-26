import test from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '../../packages/rendering/src/backend'
import { poses, subjects } from './verify-scene'
import { startView } from './verify-view'

for (const subject of Object.values(subjects).flat())
  for (const compute of [false, true])
    test('model inspection / ' + subject + ' / ' + (compute ? 'compute' : 'raster'), async () => {
      const device = createRecordingDevice({ compute })
      try {
        const view = await startView(device, subject)
        for (const pose of poses) {
          const result = await view.draw(pose)
          assert.ok(result.draws >= 2)
          assert.ok(result.meshes > 0)
        }
        const report = view.finish()
        assert.equal(report.allocated, report.released)
        assert.equal(report.remaining, 0)
        assert.equal(report.shared.length, 2)
      } finally {
        device.dispose()
      }
    })
