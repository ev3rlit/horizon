// Compile the unchanged raster document, without the proposal's lighting overrides.
import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { captureFrame } from '@everlight/rendering/offline'
import { scanFrame } from '../../../../../../../examples/rendering/spatial-scan/offline.ts'
for (const index of [0, 1, 2]) {
  const frame = scanFrame(index ? 1 : 0, { detail: index === 2, time: 7.68, travel: 0 })
  const { document } = captureFrame(frame).scene
  for (const compute of [true, false]) {
    const device = createRecordingDevice({ compute })
    try {
      const plan = render.compile(document, device.capabilities)
      const providers = Object.fromEntries(
        plan.modules.filter((m) => m.fills).map((m) => [m.fills, m.id]),
      )
      const empty = ['sun.visibility', 'probe.irradiance', 'environment.probes', 'sky.irradiance']
      for (const s of empty) assert(!Object.hasOwn(providers, s), s)
      assert(providers['sky.radiance'])
      const writes = (id) =>
        plan.passes.filter((p) => p.writes.some((w) => w.write.resource === id)).map((p) => p.pass.id)
      assert(writes('scene.color').includes('lighting.ambient'))
      const writers = writes('lighting.indirect')
      const indirect = plan.passes
        .find((p) => p.pass.id === 'lighting.ambient')
        .reads.find((r) => r.read.resource === 'lighting.indirect')
      assert.equal(indirect.from, null)
      assert.equal(writers.length, 0)
      console.log(JSON.stringify({ index, compute, document: document.id, providers, empty, writers }))
    } finally {
      device.dispose()
    }
  }
}
