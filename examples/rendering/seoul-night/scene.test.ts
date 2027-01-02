import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { camera, district, distances, project, unproject, lane } from './district'
import { world, document } from './scene'
import { transmission } from './street'
import { rooms } from './facade'
import { type Pen } from './paint'
import { masses, openings, elevation } from './architecture'
import { airDepth, neighbors } from './blocks'
import { dream, strengths } from './dream'
import { defaultLook, looks } from './film'
import { gains } from './power'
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
test('Dream starts with independently switchable light, haze and glass', () => {
  assert.equal(defaultLook, 'dream')
  assert.deepEqual(strengths(dream), [1, 1, 1, 0])
  assert.deepEqual(strengths({ ...dream, breath: false }), [0, 1, 1, 0])
  assert.deepEqual(strengths({ ...dream, haze: false }), [1, 0, 1, 0])
  assert.deepEqual(strengths({ ...dream, reflection: false }), [1, 1, 0, 0])
})
test('optical depth leaves foreground clear and the farthest buildings in front of the ridges', () => {
  assert.equal(airDepth(970), 0)
  assert.ok(airDepth(1070) < airDepth(1520) && airDepth(1520) < airDepth(2220))
  for (const b of [...district, ...neighbors]) assert.ok(airDepth(b.d) >= 0 && airDepth(b.d) < 172)
})
for (const compute of [true, false])
  test('fixed layers persist through play and edit, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    let supply = 7
    let baked = 0,
      flow = 0
    let grade = looks[defaultLook].grade
    let effects = strengths(dream)
    const renderer = createRenderer({
      device,
      modules: [
        {
          id: 'seoul',
          inputs: {
            'seoul.grid': () => gains(supply),
            'seoul.supply': () => supply,
            'seoul.effects': () => effects,
            'seoul.stock': () => grade,
            'seoul.clock': () => [1, 1, 1, 0],
          },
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
      for (const [time, delta, look] of [
        [0, 0, defaultLook],
        [1, 1, defaultLook],
        [1, 0, defaultLook],
        [1, 0, 'amber'],
        [1, 0, 'copper'],
        [1, 0, 'midnight'],
      ] as const) {
        if (look === 'amber') supply = 5
        if (look === 'midnight') supply = 7
        effects = strengths({ ...dream, reflection: delta === 0 })
        grade = looks[look].grade
        view.render({ time, delta, cut: delta === 0 })
        const passes = view
          .inspect()
          .passes.filter((p) => p.state === 'ran')
          .map((p) => p.pass)
        for (const id of ['offices', 'glints'])
          assert.equal(passes.includes(id), time === 0 || look === 'amber' || look === 'midnight', id)
        for (const id of ['commute', 'develop', 'bloom.apply', 'printFilm', 'display'])
          assert.ok(passes.includes(id), id)
      }
      assert.equal(baked, 1)
      assert.equal(flow, 6)
    } finally {
      renderer.dispose()
      device.dispose()
    }
  })

test('air attenuates successively deeper districts, leaving the near roofs clear', () => {
  assert.equal(transmission(890), 1)
  const [near, middle, far] = [1070, 1520, 2490].map(transmission)
  assert.ok(1 > near && near > middle && middle > far && far > 0)
})
test('office layout is stable for a given bay and changes between floors and sides', () => {
  const office = district.find((b) => b.id === 'B7')!
  function strokes(floor: number, bay: number, side = false) {
    const ink: unknown[] = []
    const pen = {
      globalAlpha: 1,
      fillStyle: '',
      fillRect(...args: number[]) {
        ink.push([this.fillStyle, this.globalAlpha, ...args])
      },
    }
    rooms(office, side)(floor)(pen as unknown as Pen, bay, 0, 0, 6, 8, true, 0.8)
    assert.equal(pen.globalAlpha, 1)
    return ink
  }
  const original = strokes(3, 4)
  assert.notDeepEqual(strokes(3, 5), original)
  assert.notDeepEqual(strokes(4, 4), original)
  assert.notDeepEqual(strokes(3, 4, true), original)
  assert.deepEqual(strokes(3, 4), original)
})

test('stepped silhouettes keep a unique shaft and stay inside the original lot', () => {
  const sites = [...district, ...neighbors]
  const parts = sites.flatMap(masses)
  assert.equal(new Set(parts.map((part) => part.id)).size, parts.length)
  assert.ok(parts.length > sites.length)
  assert.equal(new Set(sites.map((b) => elevation(b).finish)).size, 8)
  for (const site of sites) {
    const volumes = masses(site)
    assert.deepEqual(masses(site), volumes)
    assert.equal(volumes.find((v) => v.id === site.id)?.height, site.height)
    for (const v of volumes) {
      assert.ok(v.height > 0 && v.height <= site.height && v.depth > 0 && v.width > 0)
      assert.ok(Math.abs(site.x - v.x) + v.width / 2 <= site.width / 2 + 1e-8)
      assert.ok(v.d >= site.d && v.d + v.depth <= site.d + site.depth + 1e-8)
    }
  }
})
test('room modules fill the wall including piers and preserve the B7 grid', () => {
  const rhythms = new Set([...district, ...neighbors].map((b) => elevation(b).rhythm))
  assert.equal(rhythms.size, 7)
  for (const r of rhythms)
    for (const story of [0, 2]) {
      const row = openings(r, 19, 116, story)
      assert.ok(row.every((o) => o.width > o.pier && o.pier >= 0))
      assert.ok(Math.abs(row.reduce((sum, o) => sum + o.width, 0) - 116) < 1e-8)
      assert.equal(row.length, r === 'gallery' && story === 2 ? 18 : 19)
    }
  const b = district.find((b) => b.id === 'B7')!
  assert.deepEqual(masses(b), [b])
  assert.equal(elevation(b).rhythm, 'grid')
  assert.equal(b.bays, 19)
})
