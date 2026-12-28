import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer, type HostModule } from '@everlight/rendering/host'
import { vantage, lens, views } from './camera'
import { survey, extent, wrap, type Land } from './land'
import { fromSurvey } from './watershed'
import { flight } from './flight'
import { bands, drawBands, detailedRange, extended, meadow, readReach } from './planting'
import { selectCells, visible, capacity, patchSet } from './patches'
import { directory, horizon, horizonCapacity, stride } from './horizon'
import { recordCount, shoots, structureSize, treeIndex, shadowProfiles, shadesEye } from './canopy'
import { grassland, world, atlasSizes } from './scene'

import { groupCount, listCapacity, partitions, tile } from './gaps'
import { ribbons } from './ribbons'

const land = survey(meadow.seed)

test('a survey is continuous at each edge, with mixed tall and young stands and open ground', () => {
  const forest = vantage(3)
  assert.ok(land.shadeAtEye(forest.x, forest.z, forest.height) > 0.16)
  assert.equal(land.shadeAtEye(forest.x, forest.z, 180), 0)
  assert.equal(land.shadeAtEye(0, 0, 1.63), 0)
  const records = land.trees
  assert.ok(records.length / 4 > 100000)
  assert.equal(land.data.length, extent * extent * 4)
  for (const x of [-3072, -1024, -123.25, 0, 56.75, 1024, 2106]) {
    const z = 82.25
    assert.notEqual(land.height(x, z), land.height(x + extent, z - extent))
    assert.equal(wrap(x), wrap(x + extent))
    assert.ok(Math.abs(land.height(x - 0.001, z) - land.height(x + 0.001, z)) < 0.015)
  }
  const kinds = new Set<number>()
  let tall = 0,
    young = 0
  for (let at = 0; at < records.length; at += 4) {
    kinds.add(Math.floor(records[at + 3]))
    const h = records[at + 2]
    if (h < 6) young++
    if (h >= 14) tall++
  }
  assert.equal(kinds.size, 8)
  assert.ok(tall > 10000 && young > 3500)
  const nearby = treeIndex(land)
  assert.ok(nearby(vantage(3)).color.length > nearby(vantage(1)).color.length + 60)
  const binary = readFileSync(new URL('./skeleton.bin', import.meta.url))
  assert.equal(binary.length, structureSize * 8 * 4)
})

test('extending individual geometry preserves all lattice steps, cover layers and resolutions', () => {
  assert.equal(readReach(new URLSearchParams('reach=-2')), 2)
  assert.equal(readReach(new URLSearchParams('reach=8')), 8)
  let count = 0
  for (const reach of [1, 2, 4, 8] as const) {
    const layout = extended(reach)
    const actual = visible(layout[0], vantage(1), land)
    assert.ok(actual.length > count)
    count = actual.length
    for (const [i, b] of layout.entries()) {
      assert.equal(b.step, bands[i].step)
      if (i > 1) assert.equal(b, bands[i])
      assert.equal(b.to, bands[i].to * (i < 2 ? reach : 1))
      assert.ok(visible(b, vantage(1), land).length / 4 <= capacity(b))
    }
  }
})

test('sun projection clips only caster work and leaves every colour candidate available', () => {
  const p = vantage(1),
    [blades] = extended(8)
  const { data, cast } = selectCells(blades, p, land)
  assert.ok(cast > 0 && cast < ((data.length * 256) / 4) * 0.25)
  const size = blades.step * 16
  for (let i = 0; i < data.length; i += 4) {
    const x = (data[i] + 8) * blades.step - p.x,
      z = (data[i + 1] + 8) * blades.step - p.z
    const y = land.height(x + p.x, z + p.z) - land.height(p.x, p.z) - p.height
    if (
      Math.abs(0.2195122 * x + 0.9756098 * z) < 15 + size &&
      Math.abs(0.34694 * x + 0.9346 * y - 0.07806 * z) < 9 + size
    )
      assert.ok((i / 4) * 256 < cast)
  }
  const normal = patchSet(land, extended(2)),
    heavy = patchSet(land, extended(8))
  const a = normal.update(p),
    b = heavy.update(p)
  // Far grass and forest coverage can grow independently. Compare only
  // the two layers whose radius changes in this stress case.
  const { blades: normalLeaves, ears: normalEars, ...normalRest } = normal.breakdown()
  const { blades: longLeaves, ears: longEars, ...longRest } = heavy.breakdown()
  assert.deepEqual(normalRest, longRest)
  assert.ok(b > 5e6 && b - a > 4.7e6)
  assert.equal(b - a, longLeaves - normalLeaves + longEars - normalEars)
  assert.ok(longLeaves > 9 * normalLeaves && longEars > 9 * normalEars)
  assert.equal(normal.forest(), heavy.forest())
  assert.ok(heavy.casters() < b * 0.25)
})

test('overlapping distance bands include ground directly below an elevated camera', () => {
  const pose = { ...vantage(1), height: 160, pitch: -1.53 }
  const prairie = bands.find((b) => b.id === 'prairie')!
  const cells = visible(prairie, pose, land)
  assert.ok(cells.some((x, i) => i % 4 === 0 && x === 0 && cells[i + 1] === 0))
  assert.equal(visible(bands[0], pose, land).length, 0)
  assert.ok(visible(bands[0], vantage(1), land).length > 0)
  assert.equal(views.length, 9)
})

test('compact far ranges keep roots at signed tile boundaries, retain cached ranges and skip hidden cells', () => {
  const ranges = horizon(land)
  const { first } = directory(land.trees)
  assert.equal(first.at(-1), land.trees.length / 4)
  for (const dir of [-1, 1]) {
    const p = { ...vantage(1), x: dir * (extent / 2 - 0.25), yaw: 0.7 * dir }
    const data = ranges.update(p)
    assert.equal(ranges.update({ ...p }), data)
    assert.ok(data.length > 0 && data.length / 4 < horizonCapacity)
    let counted = 0
    for (let i = 0; i < data.length; i += 4) {
      const [start, n, x, z] = data.subarray(i, i + 4)
      assert.ok(n > 0 && n <= stride)
      assert.ok((start + n) * 4 <= land.trees.length)
      assert.ok(x % extent === 0 && z % extent === 0)
      counted += n
    }
    assert.equal(ranges.candidates(), counted)
    assert.ok(counted < (land.trees.length / 4) * 1.5)
    assert.notEqual(ranges.update({ ...p, yaw: p.yaw + Math.PI }), data)
  }
  const close = treeIndex(land)
  assert.notDeepEqual(
    close(vantage(3)),
    close({ ...vantage(3), x: vantage(3).x + extent, z: vantage(3).z - extent }),
  )
})

test('automatic flight holds speed, clears the entire survey and crosses the seam without teleporting', () => {
  const glide = flight(land)
  let prior = glide(0)
  const heights: number[] = []
  for (let i = 1; i <= 4500; i++) {
    const p = glide(i / 60)
    assert.ok(Math.abs(Math.hypot(p.x - prior.x, p.z - prior.z) * 60 - 33) < 0.1)
    assert.ok(p.height >= 1.63 && p.height <= 500)
    heights.push(p.height)
    prior = p
  }
  assert.ok(prior.z > extent)
  assert.ok(Math.min(...heights) < 4 && Math.max(...heights) > 22)
  // No camera intersection with a trunk along the flight. Compare the
  // sampled height to each tree whose crown reaches the guide.
  const trees = land.trees
  // Check all trees in the corridor, even when the renderer culls them.
  const corridor: { x: number; z: number; h: number }[] = []
  for (let i = 0; i < trees.length; i += 4) {
    if (Math.abs(trees[i] - vantage(6).x) > 300) continue
    for (let leg = 0; leg <= 3; leg++) {
      const { x, z } = fromSurvey(trees[i], trees[i + 1] + leg * extent)
      if (Math.abs(x - vantage(6).x) < 108) corridor.push({ x, z, h: trees[i + 2] })
    }
  }
  corridor.sort((a, b) => a.z - b.z)
  let checked = 0,
    first = 0
  const start = glide(0)
  for (let sample = 0; sample < 180 * 20; sample++) {
    const p = glide(sample / 20)
    while (first < corridor.length && corridor[first].z < p.z - 25) first++
    for (let j = first; j < corridor.length && corridor[j].z < p.z + 25; j++) {
      const { x, z, h } = corridor[j]
      if (Math.hypot(x - p.x, z - p.z) < h * 0.42) {
        assert.ok(land.height(p.x, p.z) + p.height > land.height(x, z) + h)
        checked++
      }
    }
  }
  assert.ok(checked > 500)
  assert.deepEqual(glide(0), start)
})

// The real image upload and shader results are checked separately in Chrome.
const tiny: Land = {
  height: () => 0,
  shadeAtEye: () => 0,
  data: new Uint16Array(0),
  trees: new Float32Array([0, 15, 7, 2, 90, 90, 11, 1]),
}
const mock: HostModule = {
  id: 'loaded',
  inputs: {
    'meadow.heights': () => [0.69, 0.76, 0.87, 0.55],
    'meadow.sampleSky': () => 1,
    'meadow.skyRevision': () => 0,
    'meadow.sunlight': () => 1,
    'meadow.stationary': () => 0,
    'meadow.eye': () => [0, 1.63, 0, 0],
    'meadow.facing': () => [1, 0, 1, 0],
  },
  operations: { 'meadow.preload': () => {} },
}
for (const compute of [true, false])
  for (const size of [
    [1920, 1080],
    [3840, 2160],
  ] as const) {
    test(
      'D21 submits the declared passes once per frame and reuses static buffers ' +
        compute +
        ' ' +
        size.join('x'),
      async () => {
        const device = createRecordingDevice({ compute })
        const layout = extended(2)
        let revision = 0
        const cells = patchSet(tiny, layout)
        const pose = vantage(1)
        cells.update(pose)
        const renderer = createRenderer({
          device,
          modules: [
            cells.module,
            { ...mock, inputs: { ...mock.inputs, 'meadow.skyRevision': () => revision } },
          ],
          execution: { mode: 'auto', resolution: 'native', trace: 'counters' },
        })
        try {
          const view = await renderer.view({
            id: 'range',
            world,
            document: grassland(2, layout),
            camera: lens(pose, tiny),
            size,
          })
          const render = (time: number) => {
            device.clear()
            view.render({ time, delta: 1 / 60 })
            const report = view.inspect()
            assert.deepEqual(report.renderSize, size)
            assert.equal(device.commands.filter((c) => c.kind === 'present').length, 1)
            return report.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
          }
          const first = render(0)
          for (const pass of [
            'sow',
            'occludeTerrain',
            'ground.solid',
            'cast.leafage',
            'cast.blades',
            'cast.detail',
            'detail',
            'mulch',
            'atmosphere',
            'illumination',
            'landform',
            'trunks',
            'leafage',
            'crowns',
            ...bands.map((b) => b.id),
            'develop',
          ])
            assert.ok(first.includes(pass), pass)
          for (const vegetation of ['trunks', 'crowns', 'detail', ...bands.map((b) => b.id)]) {
            assert.ok(first.indexOf('ground.solid') < first.indexOf(vegetation))
            assert.ok(first.indexOf(vegetation) < first.indexOf('landform'))
          }
          assert.ok(first.indexOf('landform') < first.indexOf('atmosphere'))
          assert.ok(first.indexOf('atmosphere') < first.indexOf('develop'))
          assert.ok(device.commands.some((c) => c.kind === 'writeBuffer'))
          cells.update({ ...pose })
          const second = render(1 / 60)
          assert.ok(!second.includes('sow') && !second.includes('illumination'))
          revision++
          assert.equal(device.commands.filter((c) => c.kind === 'writeBuffer').length, 0)
          const high = vantage(5)
          cells.update(high)
          await view.update({ camera: lens(high, tiny) })
          const aerial = render(2 / 60)
          assert.ok(aerial.includes('illumination'))
          assert.ok(!aerial.includes('blades') && aerial.includes('prairie'))
        } finally {
          renderer.dispose()
          const unreleased = device.live
          device.dispose()
          assert.deepEqual(unreleased, [])
        }
      },
    )
  }

test('each tree has matching geometry, eight sun directions and eight crown views plus its roof', () => {
  const png = readFileSync(new URL('./woodland.png', import.meta.url))
  assert.equal(png.readUInt32BE(16), atlasSizes.trees)
  assert.equal(png.readUInt32BE(20), atlasSizes.trees)
  assert.equal(atlasSizes.trees, 9 * 384)
  const binary = readFileSync(new URL('./skeleton.bin', import.meta.url))
  for (let tree = 0; tree < 8; tree++) {
    const levels = new Set<number>()
    for (let k = 0; k < shoots; k++) {
      const offset = ((tree * recordCount + 384 + k) * 8 + 7) * 4
      const value = binary.readFloatLE(offset)
      assert.ok(Number.isInteger(value) && value >= 0 && value < 2 ** 24)
      levels.add(value)
    }
    assert.ok(levels.size > 30, 'a constant would flatten highlights on species ' + tree)
  }
})

test('near crowns and ground cells precede distant ones across turns and world seams', () => {
  const forest = treeIndex({
    ...tiny,
    trees: new Float32Array([0, 18, 8, 1, 0, 6, 8, 1, 0, 11, 8, 1]),
  })
  const eye = { ...vantage(1), pitch: 0 }
  const order = forest(eye).color
  assert.deepEqual([...order.filter((_, i) => i % 4 === 1)], [6, 11, 18])
  const repeat = forest({ ...eye, ...fromSurvey(0, -extent) }).color
  assert.equal(repeat.length, order.length)
  for (let i = 0; i < order.length; i += 4) {
    const expected = fromSurvey(0, order[i + 1] - extent)
    assert.equal(repeat[i], Math.fround(expected.x))
    assert.equal(repeat[i + 1], Math.fround(expected.z))
  }
  const band = bands.find((b) => b.id === 'bank')!
  const sizes = new Set<number>()
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const coords = visible(band, { ...eye, yaw }, tiny)
    const axis = Math.abs(Math.cos(yaw)) > Math.abs(Math.sin(yaw)) ? 1 : 0
    const sign = Math.sign(axis ? Math.cos(yaw) : Math.sin(yaw))
    const cells = new Set<string>()
    assert.ok(coords.length > 40)
    for (let i = 0; i < coords.length; i += 4) {
      cells.add([coords[i], coords[i + 1]].join(','))
      if (i) assert.ok((coords[i + axis] - coords[i + axis - 4]) * sign >= 0)
    }
    assert.equal(cells.size, coords.length / 4)
    sizes.add(cells.size)
  }
  assert.equal(sizes.size, 1)
})

test('rotating the eye never removes a hidden tree shadow from the sun projection', () => {
  // A tree to the west shades the field, while the eye looks east.
  const forest = treeIndex({ ...tiny, trees: new Float32Array([-15, 0, 10, 1, 0, 28, 10, 2]) })
  const p = { ...vantage(1), yaw: Math.PI / 2 }
  const away = forest(p)
  const facing = forest({ ...p, yaw: -Math.PI / 2 })
  assert.deepEqual(away.cast, new Float32Array([-15, 0, 10, 1]))
  assert.deepEqual(away.cast, facing.cast)
  assert.equal(away.color.length, 0)
  assert.deepEqual(facing.color, facing.cast)
})

test('sun pruning includes shoots at arbitrary rotations and cuts out unrelated forest work', () => {
  const skeleton = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)
  const profiles = shadowProfiles(skeleton)
  for (let kind = 0; kind < 8; kind++) {
    for (let branch = 0; branch < recordCount; branch += 3) {
      const at = 8 * (kind * recordCount + branch) + 4
      const a = branch * 0.61803399 * 6.283
      const x = 1.22 * (skeleton[at] * Math.cos(a) - skeleton[at + 2] * Math.sin(a))
      const y = skeleton[at + 1] - 0.02
      const z = 1.22 * (skeleton[at] * Math.sin(a) + skeleton[at + 2] * Math.cos(a))
      const h = 18
      // Place this exact branch end inside one of the four edges of the projection.
      const u = branch % 2 ? 14.99 : -14.99,
        v = branch % 5 > 1 ? 8.99 : -8.99
      assert.ok(
        shadesEye(
          0.2195122 * u + 0.34694 * v - h * x,
          0.9346 * v - h * y,
          0.9756098 * u - 0.07806 * v - h * z,
          h,
          profiles[kind],
        ),
      )
    }
  }
  const p = vantage(3)
  const shaped = treeIndex(land, skeleton)(p)
  const full = treeIndex(land)(p)
  assert.deepEqual(shaped.color, full.color)
  assert.ok(shaped.cast.length < full.cast.length * 0.88)
  assert.deepEqual(shaped.cast, treeIndex(land, skeleton)({ ...p, yaw: p.yaw + Math.PI }).cast)
})

test('fine curves and ordinary blades partition the root lattice without overlap or density changes', () => {
  const layout = drawBands(extended(2))
  assert.equal(drawBands(layout), layout)
  const fine = layout.find((b) => b.id === 'detail')!
  const outer = layout.find((b) => b.id === 'blades')!
  assert.equal(fine.to, outer.to)
  assert.equal(fine.step, outer.step)
  assert.equal((fine.vertices - 2) % (outer.vertices - 2), 0)
  const p = vantage(1)
  const w = fine.step * 16
  const seen = new Set<string>()
  for (const b of [fine, outer]) {
    const ranges = visible(b, p, land)
    assert.ok(ranges.length > 0 && ranges.length / 4 <= capacity(b))
    for (let i = 0; i < ranges.length; i += 4) {
      const x = ranges[i] / 16,
        z = ranges[i + 1] / 16
      const id = x + ',' + z
      assert.ok(!seen.has(id))
      seen.add(id)
      const d = Math.hypot((x + 0.5) * w, (z + 0.5) * w)
      assert.equal(d < detailedRange, b === fine)
    }
  }
  // Test directly ahead, crossing the boundary between the two allocations.
  for (let z = 4; z < 24; z++) assert.ok(seen.has('0,' + z))
})

test('every level pass has a unique pixel label for pre-history coverage checks', async () => {
  const { layers, surface } = await import('./surfaces')
  assert.equal(new Set(Object.values(layers)).size, Object.keys(layers).length)
  const layout = drawBands(extended(2))
  const tags = ['sky', 'relief', 'trunks', 'shoots', 'leafage', 'wood', ...layout.map((b) => b.id)]
  assert.deepEqual(Object.keys(layers).sort(), tags.sort())
  const channel = Object.keys(layers) as (keyof typeof layers)[]
  assert.ok(channel.length <= 256)
  assert.equal(new Set(channel.map(surface)).size, channel.length)
})

test('every cell fits in the two dispatch rows and every native pixel belongs to a full depth tile', () => {
  const band = ribbons(extended(8)).find((b) => b.id === 'filaments')!
  const cells = capacity(band)
  assert.ok(groupCount(cells) <= 65535 && groupCount(cells) * partitions >= cells)
  assert.ok(groupCount(cells - 1) * partitions >= cells - 1)
  assert.ok(3 * cells * 256 < 2 ** 32)
  assert.equal(listCapacity * 4, 8 * 1024 * 1024)
  for (const dim of [1920, 1080, 3840, 2160]) assert.equal(dim % tile, 0)
})

for (const compute of [true, false]) {
  test(
    'the longest band switches between exactly one direct or current-depth draw and none above range ' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const layout = extended(8)
      const cells = patchSet(tiny, layout)
      const pose = vantage(1)
      const roots = cells.update(pose)
      const renderer = createRenderer({
        device,
        modules: [cells.module, mock],
        execution: { mode: 'auto', resolution: 'native', trace: 'counters' },
      })
      try {
        const size = [3840, 2160] as const
        const view = await renderer.view({
          id: 'range',
          world,
          document: grassland(2, layout, false, compute),
          camera: lens(pose, tiny),
          size,
        })
        let time = 0
        for (const [camera, active] of [
          [pose, true],
          [{ ...pose, height: 8 }, true],
          [vantage(5), false],
          [pose, true],
        ] as const) {
          const count = cells.update(camera)
          if (camera === pose) assert.equal(count, roots)
          await view.update({ camera: lens(camera, tiny) })
          view.render({ time, delta: 1 / 60 })
          time += 1 / 60
          const report = view.inspect()
          assert.deepEqual(report.renderSize, size)
          const steps = report.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
          const indirect = camera === pose && compute
          assert.equal(steps.includes('filaments'), active && !indirect)
          for (const id of ['tipCover', 'chooseTips', 'readTips', 'screened']) {
            assert.equal(steps.includes(id), indirect, id)
          }
          if (indirect) {
            assert.ok(steps.indexOf('mulch') < steps.indexOf('tipCover'))
            assert.ok(steps.indexOf('tipCover') < steps.indexOf('chooseTips'))
            assert.ok(steps.indexOf('chooseTips') < steps.indexOf('screened'))
            assert.ok(steps.indexOf('screened') < steps.indexOf('landform'))
          }
        }
      } finally {
        renderer.dispose()
        const live = device.live
        device.dispose()
        assert.deepEqual(live, [])
      }
    },
  )
}

for (const compute of [true, false]) {
  test(
    'the same folded leaf population feeds the eye and light through the selected backend ' + compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const cover = extended(2)
      const forest = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)
      const cells = patchSet(land, cover, forest)
      const pose = vantage(3)
      cells.update(pose)
      const renderer = createRenderer({
        device,
        modules: [cells.module, mock],
        execution: { mode: 'auto', resolution: 'native', trace: 'counters' },
      })
      try {
        const view = await renderer.view({
          id: 'range',
          world,
          document: grassland(land.trees.length / 4, cover, false, compute),
          camera: lens(pose, land),
          size: [3840, 2160],
        })
        let clock = 0
        for (const camera of [pose, vantage(5), vantage(9)]) {
          cells.update(camera)
          await view.update({ camera: lens(camera, land) })
          view.render({ time: clock, delta: 1 / 60 })
          clock += 1 / 60
          const active = view
            .inspect()
            .passes.filter((p) => p.state === 'ran')
            .map((p) => p.pass)
          const live = camera.height < 10
          assert.equal(active.includes('shoots'), live)
          assert.equal(active.includes('cast.shoots'), live)
          assert.equal(active.includes('poseLeaves'), compute && live)
          if (live) {
            assert.ok(cells.visibleLeaves() > 0 && cells.visibleLeaves() <= cells.leaves())
            if (compute) {
              assert.equal(active.filter((p) => p === 'poseLeaves').length, 1)
              for (const stage of ['cast.shoots', 'shoots'])
                assert.ok(active.indexOf('poseLeaves') < active.indexOf(stage))
            }
          }
        }
      } finally {
        renderer.dispose()
        const live = device.live
        device.dispose()
        assert.deepEqual(live, [])
      }
    },
  )
}
