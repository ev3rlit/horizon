import assert from 'node:assert/strict'
import { test } from 'node:test'
import { instanceBuffer, type InstancePage } from '@everlight/rendering/representation'
import { survey, grid, distance, sampleAt } from './basin'
import { planting, forms } from './forest'
import { pyramid, levels, materials, atlasRegions, sizes } from './materials'
import { pack, thinning, rank } from './packing'
import { habit, fanNodes, branches, shootNodes, tipsPerBranch, sprayStart } from './ramification'
import { guided, duration, vista, overlook, type Pose } from './route'
import { sections } from './sections'
import { selection, layers } from './selection'
import { canopySide, turf } from './sward'
import {
  plantingBeds,
  strata,
  perCell,
  nodesPerFlower,
  populations,
  pixelSlope,
  pointLimit,
} from './understory'

const land = survey()

function read(page: InstancePage) {
  const words = new Uint32Array(page.words)
  const writer = instanceBuffer({ buffer: 'sample', words: page.words, capacity: 1 })
  const count = writer.write(
    {
      generation: () => 1,
      afterSubmit: (callback) => callback(),
      writeBuffer: (_, offset, bytes) =>
        words.set(new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4), offset / 4),
    },
    [page],
  )
  assert.equal(count, 1)
  return words
}

test('Copperbend | bed corners match both ground triangles and tree thinning opens the right root collar', () => {
  const beds = plantingBeds(land)
  const stand = land.patches.find(
    (p) => p.trees.length > 60 && Math.abs(p.x) < 450 && Math.abs(p.s) < 540,
  )
  assert.ok(stand)
  const packed = pack(stand)
  for (let k = 0; k < 40; k += 4) {
    const x: number = stand.trees[k],
      s: number = stand.trees[k + 2]
    const i = Math.floor(sampleAt(x)),
      j = Math.floor(sampleAt(s - grid.center))
    const bed = beds.read(i, j)
    assert.ok(bed)
    const [ij, ab, cd, profile] = read(bed.pageAt(1))
    assert.equal(ij & 1023, i)
    assert.equal((ij >>> 10) & 1023, j)
    assert.notEqual(profile & 65535, 0)
    const open = read(bed.pageAt(0))
    assert.equal(open[3] & 65535, 0)
    assert.deepEqual(open.slice(0, 3), Uint32Array.of(ij, ab, cd))
    assert.equal(open[3] >>> 16, profile >>> 16)
    const [a, b, c, d] = [ab & 65535, ab >>> 16, cd & 65535, cd >>> 16].map((q) => q / 16 - 32)
    for (const [u, v] of [
      [0, 0],
      [0.37, 0.52],
      [0.8, 0.2],
      [0.72, 0.67],
      [1, 1],
    ]) {
      const height =
        u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v)
      const actual = land.height(
        distance(i) + grid.pitch * u,
        grid.center + distance(j) + grid.pitch * v,
      )
      assert.ok(Math.abs(height - actual) < 1e-9)
    }
    const threshold = rank(packed[k / 2], packed[k / 2 + 1]) / 4294967296
    const u = sampleAt(x) - i,
      v = sampleAt(s - grid.center) - j
    const shift = u + v > 1 ? 8 : 0
    const position = Math.round(u * 15) | (Math.round(v * 15) << 4)
    assert.equal((profile >>> shift) & 255, position)
    for (const density of [0, 0.25, threshold, threshold + 1 / 2 ** 32, 1]) {
      const visible = thinning(packed[k / 2], packed[k / 2 + 1], density)
      const pose: Pose = { ...vista(land, 5), x, s, y: land.height(x, s) + 1.5 }
      const pages: readonly InstancePage[] = beds.update(
        pose,
        (p) => p.x === bed.x && p.s === bed.s,
        1,
        density,
      ).blades
      assert.equal(pages.length, 1)
      const selected = read(pages[0])
      assert.equal((selected[3] >>> shift) & 255, visible ? position : 0)
      assert.equal(selected[3] >>> 16, profile >>> 16)
    }
  }
})

test('Copperbend | sparse canopy transfers restore every material channel at every mip', () => {
  const images = materials()
  let saved = 0
  for (const key of ['foliage', 'branch'] as const) {
    for (const [mip, original] of images[key].entries()) {
      const side = sizes[key] >> mip
      const target = new Uint8Array(original.length)
      saved += original.length
      for (const { x, y, width, height, data } of atlasRegions(original, side)) {
        saved -= data.byteLength
        for (let i = 0; i < height; i++) {
          target.set(data.subarray(4 * i * width, 4 * (i + 1) * width), 4 * ((y + i) * side + x))
        }
      }
      assert.deepEqual(target, original)
    }
  }
  assert.ok(saved > 2 * 2 ** 20)
})

test('Copperbend | projected area and highlights remain premultiplied through every terrain mip', () => {
  const base = turf()
  assert.deepEqual(base, turf())
  const mips = pyramid(base, canopySide, 'area')
  assert.equal(mips.length, levels)
  let first = 0
  for (const [level, image] of mips.entries()) {
    const width = canopySide >> level
    assert.equal(image.length, width * width * 4)
    let sum = 0,
      min = 255,
      max = 0
    for (let k = 0; k < image.length; k += 4) {
      const a = image[k + 3]
      for (let c = 0; c < 3; c++) assert.ok(image[k + c] <= a)
      sum += a
      min = Math.min(min, image[k])
      max = Math.max(max, image[k])
      if (!level) continue
      const x = (k / 4) % width,
        y = Math.floor(k / 4 / width)
      const parent = mips[level - 1],
        i = 8 * (2 * y * width + x)
      for (let c = 0; c < 4; c++) {
        const p = i + c,
          q = p + 8 * width
        assert.equal(
          image[k + c],
          Math.round((parent[p] + parent[p + 4] + parent[q] + parent[q + 4]) / 4),
        )
      }
    }
    assert.ok(max > min, 'No level should become a uniform fill')
    const average = sum / (width * width)
    if (!level) first = average
    assert.ok(first > 75 && first < 255)
    assert.ok(Math.abs(average - first) <= level * 0.5)
  }
})

test('Copperbend | every twig and terminal spray belongs to exactly one selected tree', () => {
  const draw = selection(land, 1080, 'full')
  const set = (key: 'boughs' | 'twigs' | 'buds') => {
    const a = draw.data[key]
    assert.ok(a instanceof Uint32Array)
    const records = new Set(new BigUint64Array(a.buffer, a.byteOffset, a.length / 2))
    assert.equal(records.size, draw.count(key))
    return records
  }
  for (const id of [5, 6, 7]) {
    const eye = vista(land, id)
    for (const density of [1, 0.25, 0]) {
      draw.update(eye, density)
      if (id === 6) assert.ok(draw.count('willows') > 0)
      const bank = new Set(draw.data.banks as readonly InstancePage[])
      for (const page of draw.data.willows as readonly InstancePage[]) assert.ok(bank.has(page))
      const trunk = set('boughs'),
        twigs = set('twigs'),
        buds = set('buds')
      if (density === 1) assert.ok(buds.size > 0)
      if (!density) assert.equal(trunk.size, 0)
      for (const shoot of twigs) assert.ok(trunk.has(shoot))
      for (const tip of buds) assert.ok(twigs.has(tip))
      draw.update(eye, density, { ...planting, detail: false })
      assert.equal(draw.count('willows'), 0)
      assert.deepEqual(set('boughs'), trunk)
      assert.equal(set('buds').size + set('twigs').size, 0)
    }
  }
})

test('Copperbend | the far view survives loss of all local quadrats without adding tree records', () => {
  const eye = vista(land, overlook)
  const far = []
  for (const h of [1080, 2160] as const) {
    const draw = selection(land, h)
    draw.update(eye, 1)
    const forest = forms.map((k) => draw.data[k])
    for (const key of strata) assert.equal(draw.count(key), 0)
    const n = draw.count('plumes')
    assert.ok(n > 0)
    far.push(n)
    assert.ok(pointLimit / pixelSlope(h, eye.fov) > 974)
    draw.update(eye, 1, { ...planting, farGrass: false })
    assert.equal(draw.count('plumes'), 0)
    for (const [i, k] of forms.entries()) assert.equal(forest[i], draw.data[k])
    draw.update(eye, 1)
    assert.equal(draw.count('plumes'), n)
    draw.update(vista(land, 5), 1)
    for (const k of strata) assert.ok(draw.count(k) > 0)
    draw.update(vista(land, 5), 1, { ...planting, grass: false })
    for (const k of [...strata, 'plumes'] as const) assert.equal(draw.count(k), 0)
    for (let k = 0; k <= duration * 2; k++) {
      draw.update(guided(land, overlook, k / 2), 1)
      assert.ok(draw.count('plumes') > 0)
      for (const layer of layers) assert.ok(draw.count(layer) <= draw.capacity[layer], layer)
    }
  }
  assert.ok(far[1] > far[0])
})

test('Copperbend | indices never escape their procedural plant or branch', () => {
  const { mesh } = selection(land, 1080)
  const check = (a: Uint32Array, size: number, count: number) => {
    assert.equal(a.length % (count * 3), 0)
    const step = a.length / count
    for (let i = 0; i < a.length; i++) assert.equal(Math.floor(a[i] / size), Math.floor(i / step))
    assert.equal(a.reduce((m, n) => Math.max(m, n), 0) + 1, size * count)
  }
  for (const key of strata) {
    const { side, knots, per } = populations[key]
    check(mesh[key], key === 'flowers' ? nodesPerFlower : 2 * knots, (side * side * per) / sections(key))
  }
  check(mesh.plumes, 4, grid.tile ** 2 * perCell)
  check(mesh.willows, 6, 10)
  check(mesh.buds, 6, (tipsPerBranch * branches) / sections('buds'))
  check(mesh.twigs, shootNodes, branches / sections('twigs'))
  assert.equal(
    mesh.boughs.reduce((m, n) => Math.max(m, n), 0) + 1,
    sprayStart + fanNodes * habit.limbs * habit.whorls,
  )
})

test('Copperbend | walks and the descent are seekable, clear of the ground and free of camera cuts', () => {
  for (const id of [5, 6, 7, overlook]) {
    let prior = vista(land, id)
    assert.deepEqual(prior, guided(land, id, -1))
    for (let i = 1; i <= duration * 60; i++) {
      const p = guided(land, id, i / 60)
      assert.ok(p.y >= land.height(p.x, p.s) + 1.09)
      assert.ok(Math.hypot(p.x - prior.x, p.s - prior.s, p.y - prior.y) < (id === overlook ? 3.1 : 0.08))
      assert.ok(Math.abs(p.pitch - prior.pitch) < 0.01)
      assert.ok(Math.abs(p.yaw - prior.yaw) < 0.01)
      prior = p
    }
    assert.deepEqual(prior, guided(land, id, duration + 1))
  }
})
