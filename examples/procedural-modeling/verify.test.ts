import test from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '../../packages/rendering/src/backend'
import { poses, subjects } from './verify-scene'
import { startView } from './verify-view'
import type { Device } from '../../packages/rendering/src/device/types'

test('the audit forwards backend calls with the owning device as receiver', async () => {
  const recording = createRecordingDevice({ compute: false })
  const device: Device = {
    ...recording,
    writeBuffer(...args) {
      if (this !== device) throw Error('Buffer belongs to another device')
      recording.writeBuffer(...args)
    },
  }
  try {
    const view = await startView(device, 'box')
    await view.draw('still')
    view.finish()
  } finally {
    recording.dispose()
  }
})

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
