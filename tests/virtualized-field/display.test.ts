import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { survey } from '../../examples/rendering/copperbend/basin'
import { banks } from '../../examples/rendering/copperbend/flood'
import { planting } from '../../examples/rendering/copperbend/forest'
import { vista } from '../../examples/rendering/copperbend/route'
import { copperbend } from '../../examples/rendering/copperbend/scene'

test('A1.4 Copperbend 703 growth is invariant under zero, one or two views and changing display detail', async () => {
  const land = survey(703)
  const f = land.fields
  const read = () => ({ pixel: f.pixels.slice(), wet: f.sample(banks.B), trees: land.population })
  const start = () => {
    f.reset()
    f.set({ stage: 6, open: true })
    f.advance(1)
  }
  start()
  f.advance(1)
  const reference = read()
  for (const factor of [0.5, 1, 2]) {
    start()
    const h = 1080 * factor
    const scene = copperbend(land, factor === 2 ? 2160 : 1080)
    const gpu = createRecordingDevice({ compute: true })
    const { renderer, owner } = scene.mount(gpu)
    try {
      const views = factor === 1 ? [4] : [5, 4]
      for (const [seq, viewId] of views.entries()) {
        const camera = scene.cameraAt(vista(land, viewId), seq, factor === 0.5 ? 0 : 1, {
          ...planting,
          detail: factor > 1,
        })
        const view = await renderer.view({
          ...scene.view,
          id: 'reach' + seq,
          camera,
          size: [1920 * factor, h],
          jitter: false,
        })
        owner.begin(seq)
        view.render({ time: 0, delta: 0, cut: true })
      }
    } finally {
      renderer.dispose()
      owner.lose()
      gpu.dispose()
    }
    f.advance(1)
    assert.deepEqual(read(), reference)
  }
})
