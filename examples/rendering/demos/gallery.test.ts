import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRecordingDevice } from '@everlight/rendering/device'
import { catalogue, code, demos, passage } from './gallery'
import { player } from './player'
import { series, neighbor, standalone } from './navigation'
import { publication } from './scene'
import { sky, wheel, samples } from './light'
import { coast } from './coast'
import { room } from './room'
import type { Demo } from './spec'
import { scanChoices, scanPolicy } from '../spatial-scan/choices'
import { view } from '../spatial-scan/hybrid-observations'

function sequence(demo: Demo) {
  const step = demo.create()
  let time = 0
  return (action?: number) =>
    step({
      dt: 1 / 60,
      time: (time += 1 / 60),
      keys: new Set(),
      action: action === undefined ? undefined : demo.actions[action],
    })
}

test('The active gallery entries are unique, including the original Passage entry', () => {
  assert.deepEqual(
    catalogue.map((d) => d.id),
    [...Array.from({ length: 23 }, (_, i) => i + 1), 25, 26].filter((id) => id !== 9),
  )
  assert.equal(
    catalogue.find((demo) => demo.id === 13),
    passage,
  )
  for (const d of catalogue) {
    assert.equal(new Set(d.actions).size, d.actions.length)
    assert.ok(d.actions.length > 0 && d.actions.length <= 9)
  }
})

test('Both spatial scans stay in the gallery and use the original native cameras', () => {
  assert.equal(neighbor(16, 1), 25)
  assert.equal(neighbor(25, 1), 26)
  assert.equal(neighbor(26, -1), 25)
  assert.equal(neighbor(26, 1), 4)
  for (const [i, shot] of scanChoices.entries()) {
    const entry = catalogue.find((d) => d.id === shot.id)!
    assert.equal(entry.title, ['거대 구조물', '검은 사막'][i])
    assert.deepEqual(entry.actions, ['가상화 GI', '직접광', '하이브리드', shot.edit])
    assert.equal(standalone(shot.id, new URLSearchParams('h=360')), undefined)
    const camera = view(shot.observation)
    assert.equal(camera.shot, i)
    assert.deepEqual(camera.size, i === 0 ? [1280, 1920] : [2582, 1080])
  }
  for (const mode of ['virtual', 'hybrid', 'direct'])
    assert.equal(scanPolicy(new URLSearchParams({ renderer: mode })), mode)
  assert.equal(scanPolicy(new URLSearchParams()), 'virtual')
  assert.equal(scanPolicy(new URLSearchParams('renderer=unknown')), 'virtual')
})

test('HUD order and standalone links preserve the camera, size, profiling and rendering API', () => {
  assert.deepEqual(
    series.flatMap((s) => s.ids).sort((a, b) => a - b),
    catalogue.map((d) => d.id),
  )
  assert.equal(neighbor(21, 1), 22)
  assert.equal(neighbor(22, -1), 21)
  assert.equal(neighbor(22, 1), 13)
  const params = new URLSearchParams('d=D22&api=webgl2&h=2160&profile=1&view=4')
  assert.equal(standalone(22, params), '../basalt/?api=webgl2&h=2160&profile=1&view=4')
  assert.equal(standalone(23, params), '../copperbend/?api=webgl2&h=2160&profile=1&view=4')
  assert.equal(neighbor(20, 1), 23)
  assert.equal(neighbor(23, 1), 8)
  assert.equal(params.get('d'), 'D22')
  assert.equal(standalone(21, params), standalone(9, params))
  assert.equal(standalone(13, params), undefined)
})

for (const demo of demos) {
  test(code(demo.id) + ' submits the opening frame and every named control', async () => {
    const dev = createRecordingDevice({ compute: true })
    const p = player(dev, [320, 180])
    const next = sequence(demo)
    try {
      for (let i = -1; i < demo.actions.length; i++) {
        const value = next(i === -1 ? undefined : i)
        const result = await p.frame(value, (i + 1) / 60, 1 / 60)
        assert.ok(result.passes > 0)
        if (demo === sky) {
          assert.deepEqual(result.cameras, [i + 1, i + 1])
          assert.equal(result.retries, i < 3 ? 0 : 1)
        }
        if (demo === wheel && i === 1) assert.deepEqual(result.size, [160, 90])
        dev.clear()
      }
    } finally {
      p.close()
      const leaked = dev.live
      dev.dispose()
      assert.deepEqual(leaked, [])
    }
  })
}
test('D05 reload restores the finish on the same shape and preserves the wetness mask across styles', () => {
  const next = sequence(samples)
  const saved = next(6)
  next(0)
  next(1)
  next(3)
  next(4)
  const restored = next(7)
  assert.deepEqual(restored.surfaces, saved.surfaces)
  assert.deepEqual(restored.textures, saved.textures)
  assert.deepEqual(restored.instances, saved.instances)
  const flat = next(2)
  assert.equal(flat.mode?.stylize, true)
  const coat = flat.textures!.find((t) => t.id === 'coat')!
  const original = restored.textures!.find((t) => t.id === 'coat')!
  assert.equal(coat.pixels.length, 256 * 256 * 4)
  assert.ok(coat.pixels.every((value, index) => value === original.pixels[index]))
  assert.notEqual(
    flat.surfaces.find((s) => s.id === 'sample')!.program,
    restored.surfaces.find((s) => s.id === 'sample')!.program,
  )
})
test('D06 camera changes preserve the world, moving the shutter changes visibility geometry', () => {
  const next = sequence(room),
    publish = publication()
  const open = publish(next())
  const view = publish(next(7))
  assert.strictEqual(view.world, open.world)
  assert.notDeepEqual(view.camera, open.camera)
  const closed = publish(next(0))
  assert.equal(closed.world.instances.length, open.world.instances.length + 1)
  assert.strictEqual(closed.document, open.document)
  assert.equal(next(2).mode?.ambient, false)
})
test('D07 the camera cut is a pulse and does not silently change reconstruction', () => {
  const next = sequence(wheel)
  const before = next(),
    cut = next(2),
    after = next()
  assert.equal(cut.cut, true)
  assert.equal(after.cut, false)
  assert.notDeepEqual(before.eye, after.eye)
  assert.deepEqual(before.mode, after.mode)
  assert.notDeepEqual(after.mode, next(0).mode)
})
test('D08 wind changes the water rendering without duplicating the entry event', () => {
  const next = sequence(coast)
  assert.equal(next(0).metrics.입수, '0회')
  const start = next(3)
  assert.equal(start.metrics.입수, '1회')
  const wind = next(4)
  assert.notEqual(wind.metrics.풍속, start.metrics.풍속)
  assert.equal(wind.metrics.입수, '1회')
  assert.equal(wind.metrics.지면, start.metrics.지면)
  next(0)
  assert.equal(next(3).metrics.입수, '2회')
})

for (const compute of [true, false])
  test(
    'D08 caches only exact integer corners, D04 shares a single immutable lattice, compute ' + compute,
    async () => {
      for (const demo of [coast, sky]) {
        const dev = createRecordingDevice({ compute })
        const stage = player(dev, [1920, 1080], undefined, true)
        const next = sequence(demo)
        try {
          const name = demo === coast ? 'lattice.populate' : 'cloud.gradients'
          const count = () =>
            dev.commands.filter((c) => (c.kind === 'raster' || c.kind === 'compute') && c.label === name)
              .length
          for (let i = 0; i < 4; i++) {
            const frame = await stage.frame(next(), i / 60, 1 / 60)
            if (demo === sky)
              assert.equal(
                frame.report.passes.filter((p) => p.pass === 'shared/cloud.gradients').length,
                Number(i === 0),
              )
            assert.equal(count(), 1, name)
          }
        } finally {
          stage.close()
          dev.dispose()
        }
      }
    },
  )
