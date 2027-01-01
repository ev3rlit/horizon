import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { camera, district, distances, project, unproject, lane } from './district'
import { world, document } from './scene'
import { signField } from './sign'

test('fixed lens preserves the skyline and the bend between the near roofs', () => {
  assert.equal(new Set(district.map((b) => b.id)).size, 31)
  for (const b of district) {
    const [u, v] = project(b.x, b.height, b.d)
    const [x, y] = unproject(u, v, b.d)
    assert.ok(Math.abs(x - b.x) < 1e-8 && Math.abs(y - b.height) < 1e-8)
  }
  for (const [id, u, v] of [
    ['A1', 192, 262],
    ['A3', 833, 306],
    ['B7', 1153, 379],
    ['C1', 277, 628],
    ['C6', 1356, 691],
  ] as const) {
    const b = district.find((b) => b.id === id)!
    assert.deepEqual(project(b.x, b.height, b.d).map(Math.round), [u, v])
  }
  assert.deepEqual(
    distances.slice(1, -1).map((d) => lane(d, 0).map(Math.round)),
    [
      [1298, 660],
      [1310, 632],
      [1329, 604],
      [1348, 570],
      [1354, 543],
      [1340, 511],
      [1346, 484],
    ],
  )
})
test('one circuit drives the visible source and the sill with distinct responses, and can be restored', () => {
  const evaluate = signField()
  const on = evaluate(6, true)
  assert.ok(on.radiance > 0 && on.irradiance > 0 && on.source !== on.spill)
  assert.deepEqual(evaluate(6, false), { radiance: 0, irradiance: 0, source: 0, spill: 0 })
  assert.deepEqual(evaluate(6, true), on)
  assert.notDeepEqual(evaluate(12, true), on)
})
for (const compute of [true, false])
  test('fixed layers persist through play and edit, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    let baked = 0,
      flow = 0
    const renderer = createRenderer({
      device,
      modules: [
        {
          id: 'seoul',
          inputs: { 'seoul.clock': () => [1, 1, 1, 0] },
          operations: {
            'seoul.seed': () => {
              baked++
            },
            'seoul.cars': () => {
              flow++
            },
          },
        },
      ],
    })
    try {
      const view = await renderer.view({ id: 'panorama', camera, world, document, size: [1920, 1080] })
      for (const [time, delta] of [
        [0, 0],
        [1, 1],
        [1, 0],
      ]) {
        view.render({ time, delta, cut: delta === 0 })
        const passes = view
          .inspect()
          .passes.filter((p) => p.state === 'ran')
          .map((p) => p.pass)
        assert.equal(passes.includes('glints'), time === 0)
        for (const id of ['commute', 'develop', 'display']) assert.ok(passes.includes(id), id)
      }
      assert.equal(baked, 1)
      assert.equal(flow, 3)
    } finally {
      renderer.dispose()
      device.dispose()
    }
  })
