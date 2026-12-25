import assert from 'node:assert/strict'
import test from 'node:test'
import { bvh } from '../packages/reference/src/bvh'
import { pinhole } from '../packages/reference/src/camera'
import { encodePfm, layers } from '../packages/reference/src/film'
import { empty, walkway } from '../packages/reference/src/fixtures'
import { counters, trace, type Mode } from '../packages/reference/src/integrator'
import { at, black } from '../packages/reference/src/math'
import { renderer } from '../packages/reference/src/render'
import { sampleKey, uniform } from '../packages/reference/src/sampler'
import { defineScene, type Scene } from '../packages/reference/src/scene'
import { regions, size } from '../scripts/reference/protocol'
import { luminance } from '../scripts/reference/metrics'

const options = { width: 37, height: 21, mode: 'path', seed: 7 } as const

test('Progressive and reverse tile schedules have byte-identical layers and counters', () => {
  const scene = walkway()
  const straight = renderer(scene, options)
  const reversed = renderer(scene, options)
  straight.accumulate(11)
  reversed.accumulate(3, true)
  reversed.accumulate(11, true)
  assert.deepEqual(straight.stats, reversed.stats)
  assert.equal(straight.stats.camera, options.width * options.height * 11)
  assert.ok(straight.film.counts.every((n) => n === 11))
  for (const name of layers) {
    assert.deepEqual(encodePfm(straight.film.image(name)), encodePfm(reversed.film.image(name)))
  }
  assert.throws(() => straight.accumulate(9), /increasing/)
  assert.throws(() => straight.accumulate(0), /increasing/)
  assert.throws(() => renderer(scene, { ...options, seed: -1 }), /seed/)
  assert.throws(() => renderer(scene, { ...options, width: 0 }), /dimensions/)
})

test('Depth is measured along unit camera rays, with world normals and stable material IDs', () => {
  const scene = walkway()
  const { material, depth, normal } = renderer(scene, { ...options, ...size }).diagnostics()
  const k = (x: number, y: number) => 3 * (size.width * y + x)
  const ray = pinhole(scene.data.camera, size.width, size.height)(140, 140)
  assert.ok(Math.abs(at(ray, depth.rgb[k(140, 140)])[1]) < 1e-12)
  assert.deepEqual([...normal.rgb.slice(k(140, 140), k(140, 140) + 3)], [0, 1, 0])
  assert.equal(material.rgb[k(140, 140)], 0)
  assert.equal(material.rgb[k(42, 127)], 1)
  assert.equal(material.rgb[k(279, 131)], 2)
  assert.equal(material.rgb[k(90, 30)], 3)
  assert.equal(material.rgb[k(290, 25)], -1)
  assert.equal(depth.rgb[k(290, 25)], 0)
})

test('Emission, direct illumination and indirect illumination form a finite, additive image', () => {
  for (const scene of [empty(), walkway()]) {
    const r = renderer(scene, options)
    r.accumulate(8)
    const [total, direct, indirect, emission] = layers.map((name) => r.film.image(name).rgb)
    for (let k = 0; k < total.length; k++) {
      assert.ok(Number.isFinite(total[k]) && total[k] >= 0)
      assert.ok(Math.abs(total[k] - direct[k] - indirect[k] - emission[k]) < 1e-12)
      if (!scene.faces.length) assert.equal(total[k], scene.data.environment[k % 3])
    }
    if (scene.faces.length) {
      assert.ok(emission.some((x) => x > 1))
      assert.ok(indirect.some((x) => x > 0))
      assert.ok(direct.some((x) => x > 0))
    }
  }
})

function shelf(scene: Scene, mode: Mode) {
  const index = bvh(scene.faces),
    stats = counters()
  const camera = pinhole(scene.data.camera, size.width, size.height)
  const [x0, y0, w, h] = regions.indirect
  let sum = 0
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++)
      for (let s = 0; s < 32; s++) {
        const key = sampleKey(7, y * size.width + x, s)
        const ray = camera(x, y, uniform(key, 0), uniform(key, 1))
        const l = trace(scene, index, ray, key, mode, stats)
        if (luminance(...l.direct) !== 0 || luminance(...l.emission) !== 0)
          assert.fail('Light leaked under shelf')
        sum += luminance(...l.indirect)
      }
  return sum / stats.camera
}

test('The shadowed lower wall is lit by bounce light and reacts to changing only the floor', () => {
  const scene = walkway()
  assert.equal(shelf(scene, 'direct'), 0)
  const once = shelf(scene, 'once')
  const path = shelf(scene, 'path')
  assert.ok(once > 0 && path > once)
  assert.ok(shelf(walkway(black), 'path') < 0.3 * path)
})

test('Roulette preserves the unit environment inside a lossless open box', () => {
  // All paths eventually escape the open top. Without survival compensation the mean is below one.
  const scene = defineScene({
    ...empty().data,
    environment: [1, 1, 1],
    materials: [[1, 1, 1]],
    vertices: [
      [-1, 0, -1],
      [-1, 0, 1],
      [1, 0, 1],
      [1, 0, -1],
      [-1, 2, -1],
      [-1, 2, 1],
      [1, 2, 1],
      [1, 2, -1],
    ],
    triangles: [
      [0, 1, 2, 3],
      [0, 4, 5, 1],
      [1, 5, 6, 2],
      [2, 6, 7, 3],
      [3, 7, 4, 0],
    ].flatMap(([a, b, c, d]) => [
      { indices: [a, b, c] as const, material: 0 },
      { indices: [a, c, d] as const, material: 0 },
    ]),
  })
  const index = bvh(scene.faces)
  const stats = counters()
  let sum = 0
  for (let i = 0; i < 32768; i++) {
    const l = trace(
      scene,
      index,
      { origin: [0, 1, 0], direction: [0, -1, 0] },
      sampleKey(71, 0, i),
      'path',
      stats,
    )
    sum += l.direct[0] + l.indirect[0]
  }
  assert.ok(stats.rouletteTerminations > 1000 && stats.maxScatter > 12)
  assert.ok(Math.abs(sum / stats.camera - 1) < 0.01)
})
