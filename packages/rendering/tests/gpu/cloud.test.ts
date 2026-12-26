import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { lobedSlab } from '../cloud-reference'
import { cloudTable } from './atmosphere.experiments'
import { apart, artifact, backends, runAll, savePicture, texel, type Shots } from './atmosphere.kit'

const lux = 128000
const size = { width: 1920, tall_: 1080, frames: 60 }
const pictures = [
  ['few', { ...size, sun: 45, azimuth: 60, cover: 0.3, tall: 900, height: 1000 }, 14.2],
  ['half', { ...size, sun: 30, azimuth: 150, cover: 0.45, tall: 900, height: 1000 }, 14],
  ['most', { ...size, sun: 40, azimuth: 60, cover: 0.75, tall: 900, height: 1000 }, 13],
  ['low-sun', { ...size, sun: 6, azimuth: 20, cover: 0.4, tall: 900, height: 1000 }, 12.5],
  ['above', { ...size, sun: 35, azimuth: 100, cover: 0.5, height: 7000, pitch: -12 }, 14.5],
  ['high-above', { ...size, sun: 60, azimuth: 200, cover: 0.4, height: 12000, pitch: -35 }, 14.5],
] as const
const places = Array.from({ length: cloudTable.width * cloudTable.height }, (_, i) => [
  i % cloudTable.width,
  Math.floor(i / cloudTable.width),
])
const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length

describe('clouds', { timeout: 900_000 }, () => {
  let shots: Record<string, Shots>
  before(async () => {
    const runs = {
      ...Object.fromEntries(
        backends.flatMap((backend) => [
          [`${backend} real`, [backend, 'cloudNumbers', { sun: 45 }] as const],
          [`${backend} even`, [backend, 'cloudNumbers', { sun: 45, depth: 4 }] as const],
          [`${backend} rebuilt`, [backend, 'rebuilt', { stride: 3 }] as const],
        ]),
      ),
      low: ['webgpu', 'cloudNumbers', { sun: 15 }] as const,
      exact: ['webgpu', 'rebuilt', { stride: 1 }] as const,
      drift: ['webgpu', 'drift', {}] as const,
      ...Object.fromEntries(
        pictures.map(([name, settings, ev]) => [
          name,
          ['webgpu', 'clouds', { ...settings, ev }] as const,
        ]),
      ),
    }
    const found = await runAll(Object.values(runs))
    shots = Object.fromEntries(Object.keys(runs).map((name, i) => [name, found[i]]))
  })

  for (const [name, off, apartBy] of [
    ['webgpu real', 0.08, 0.12],
    ['webgl2 real', 0.08, 0.12],
    ['low', 0.15, 0.18],
  ] as const)
    test(`few steps see what 1500 even ones do: ${name}`, () => {
      const [found, exact] = ['test.march', 'test.brute'].map((id) =>
        places.map(([x, y]) => texel(shots[name].picture(2, id), x, y)),
      )
      const [a, b] = [found, exact].map((list) => mean(list.map((item) => item[0])))
      assert.ok(Math.abs(a / b - 1) < off, `light ${a}, exactly ${b}`)
      const gap = mean(found.map((item, i) => Math.abs(item[0] - exact[i][0]))) / b
      assert.ok(gap < apartBy, `light differs by ${gap} on average`)
      const through = mean(found.map((item, i) => Math.abs(item[1] - exact[i][1])))
      assert.ok(through < 0.01, `transmittance differs by ${through}`)
    })

  for (const backend of backends)
    test(`an even cloud gives the light of the formula: ${backend}`, () => {
      const found = shots[`${backend} even`].picture(2, 'test.march')
      for (const [x, y] of places) {
        const around = ((x + 0.5) / cloudTable.width) * 2 * Math.PI
        const up = 1.4 + (0.14 - 1.4) * ((y + 0.5) / cloudTable.height)
        // Down there the layer bends with the planet, and the formula does not.
        if (up < 0.4) continue
        const slab = {
          depth: 4,
          sun: Math.SQRT1_2,
          view: [Math.cos(up) * Math.cos(around), Math.sin(up), Math.cos(up) * Math.sin(around)],
        } as const
        const [light, through] = texel(found, x, y)
        assert.ok(Math.abs(light / lux / lobedSlab(slab) - 1) < 0.02, `${x},${y}: ${light / lux}`)
        assert.ok(Math.abs(through - Math.exp(-4 / Math.sin(up))) < 0.002)
      }
    })

  test('the map of the shadows holds the integral along the rays of the sun', () => {
    for (const backend of backends) {
      const even = shots[`${backend} even`].picture(2, 'test.shadow')
      const real = shots[`${backend} real`].picture(2, 'test.shadow')
      for (const [x, y] of places) {
        const [found, exact] = texel(even, x, y)
        assert.ok(Math.abs(found - exact) < 0.02 + 0.01 * exact, `${x},${y}: ${found} ${exact}`)
      }
      const pairs = places.map(([x, y]) => texel(real, x, y).slice(0, 2))
      // Texels of 78 m do not know where exactly an edge is, but the depth has to be right.
      const off = mean(pairs.map(([a, b]) => Math.abs(Math.exp(-a) - Math.exp(-b))))
      assert.ok(off < 0.08, `transmittance differs by ${off}`)
      const [a, b] = [0, 1].map((k) => mean(pairs.map((pair) => Math.min(pair[k], 200))))
      assert.ok(Math.abs(a / b - 1) < 0.06, `depth ${a}, exactly ${b}`)
    }
  })

  test('shadows on the ground have edges without steps', () => {
    for (const backend of backends) {
      const line = places.map(([x, y]) => texel(shots[`${backend} real`].picture(2, 'test.edge'), x, y))
      const [found, exact] = [0, 1].map((k) => line.map((item) => item[k]))
      assert.ok(Math.max(...found) > 0.95 && Math.min(...found) < 0.05, 'the line crosses a shadow')
      assert.ok(Math.abs(mean(found) - mean(exact)) < 0.03, `${mean(found)}, exactly ${mean(exact)}`)
      // A sharp edge spreads over texels of 78 m, of which 10 m are at most a twelfth.
      const step = Math.max(...found.slice(1).map((value, i) => Math.abs(value - found[i])))
      assert.ok(step < 0.1, `light changes by ${step} within 10 m`)
    }
  })

  test('pictures put together from a ninth of the rays are those of all rays', () => {
    const found = apart(
      shots.exact.picture(59, 'scene.color'),
      shots['webgpu rebuilt'].picture(59, 'scene.color'),
    )
    assert.ok(found.mean < 0.03 && found.most < 0.6, JSON.stringify(found))
  })

  test('sky, shadows and clouds change by even steps between their updates', () => {
    const frames = Array.from({ length: 40 }, (_, i) => shots.drift.picture(20 + i, 'scene.color'))
    const steps = frames.slice(1).map((frame, i) => apart(frames[i], frame).mean)
    const middle = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)]
    assert.ok(middle > 1e-5, 'nothing moves')
    assert.ok(Math.max(...steps) < 1.8 * middle, steps.map((step) => step.toExponential(2)).join(' '))
  })

  test('are the same on both backends', () => {
    const found = apart(
      shots['webgpu rebuilt'].picture(59, 'scene.color'),
      shots['webgl2 rebuilt'].picture(59, 'scene.color'),
    )
    assert.ok(found.mean < 0.005 && found.most < 0.1, JSON.stringify(found))
  })

  test('are saved at several coverages, heights of the sun and of the eye', () => {
    for (const [name] of pictures)
      savePicture(artifact(`cloud-${name}`), shots[name].picture(size.frames - 1, 'display.color'))
  })
})
