import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Picture } from '../../tools/images'
import { statistics } from '../../src/features/material/shaders/noise'
import * as reference from '../material-reference'
import { captureScene } from './material.kit'
import { faded, probeCell, probePoint, probes, probeSize } from './material-fields.scene'

const backends = ['webgpu', 'webgl2'] as const
type Jet = readonly [x: number, y: number, z: number, value: number]
const jetAt = (picture: Picture, i: number) =>
  [0, 1, 2, 3].map((c) => picture.data[i * 4 + c]) as unknown as Jet
const texels = Array.from({ length: probeSize ** 2 }, (_, i) => i)
/** The place of a texel in lattice steps of a pattern with this many steps per cell. */
const latticePoint = (i: number, steps: number) =>
  probePoint(i % probeSize, Math.floor(i / probeSize)).map((v, k) => (probeCell[k] + v / 1024) * steps)

/** The generators with a reference: function, lattice steps per cell of 1024 m, factor. */
const known = {
  value: [(p: readonly number[]) => reference.valueNoise(p, 7), 512, statistics.scale.value],
  gradient: [(p: readonly number[]) => reference.gradientNoise(p, 7), 512, statistics.scale.gradient],
  // 512 / 1.7, to the nearest multiple of 3.
  simplex: [(p: readonly number[]) => reference.simplexNoise(p, 7), 300, statistics.scale.simplex],
  distance: [(p: readonly number[]) => reference.cells(p, 5).distance, 512, 1],
  edge: [(p: readonly number[]) => reference.cells(p, 5).edge, 512, 1],
} as const

for (const backend of backends)
  test(`generators equal their reference on the CPU, across cells of the world (${backend})`, async () => {
    const ids = Object.keys(known) as (keyof typeof known)[]
    const shots = await captureScene(
      'material-fields',
      backend,
      ids.map((id) => `probe.${id}`),
    )
    for (const id of ids) {
      const [f, steps, scale] = known[id]
      let [worst, slope] = [0, 0]
      for (const i of texels) {
        const [x, y, z, value] = jetAt(shots[`probe.${id}`], i)
        const p = latticePoint(i, steps)
        worst = Math.max(worst, Math.abs(value - f(p) * scale))
        if (i % 7) continue
        const wanted = reference.gradientOf(f, p).map((v) => (v * scale * steps) / 1024)
        // The distance has creases, where a difference over both sides means nothing.
        const gap = Math.hypot(x - wanted[0], y - wanted[1], z - wanted[2])
        if (gap < 0.2) slope = Math.max(slope, gap)
        else assert.ok(id === 'distance' || id === 'edge', `${id} ${i} ${gap}`)
      }
      assert.ok(worst < 2e-3 && slope < 0.05, `${id}: value ${worst}, gradient ${slope}`)
    }
  })

test('lines and tiles keep their number across cells of the world', async () => {
  const shots = await captureScene('material-fields', 'webgpu', ['probe.stripe', 'probe.tile'])
  const place = (i: number) => latticePoint(i, 1024)
  const across = [0.3, 1].map((v) => Math.round((v / (5 * Math.hypot(0.3, 1))) * 1024) / 1024)
  const number = {
    stripe: ([x, y]: readonly number[]) => {
      const q = x * across[0] + y * across[1]
      return { id: `${Math.round(q)}`, margin: 0.5 - Math.abs(q - Math.round(q)) }
    },
    tile: ([x, y]: readonly number[]) => {
      const row = y / 2
      const column = x / 4 + 0.5 * Math.floor(row)
      const margin = Math.min(...[row, column].map((v) => 0.5 - Math.abs((((v % 1) + 1) % 1) - 0.5)))
      return { id: `${Math.floor(column)} ${Math.floor(row)}`, margin }
    },
  }
  for (const [name, of] of Object.entries(number)) {
    const seen = new Map<string, number>()
    for (const i of texels) {
      const { id, margin } = of(place(i))
      if (margin < 0.01) continue
      const value = jetAt(shots[`probe.${name}`], i)[3]
      assert.ok(Math.abs((seen.get(id) ?? value) - value) < 1e-6, `${name} ${id}`)
      seen.set(id, value)
    }
    assert.ok(new Set(seen.values()).size > 3 && new Set(seen.values()).size === seen.size, name)
  }
})

for (const backend of backends)
  test(`every operator carries the gradient of its result (${backend})`, async () => {
    const ids = Object.keys(probes)
    const shots = await captureScene(
      'material-fields',
      backend,
      ids.flatMap((id) => [`probe.${id}`, `check.${id}`]),
    )
    for (const id of ids) {
      const gaps: number[] = []
      let size = 0
      for (const i of texels) {
        const [x, y, z, value] = jetAt(shots[`probe.${id}`], i)
        const [dx, dy, dz] = jetAt(shots[`check.${id}`], i)
        assert.ok(Number.isFinite(value), `${id} ${i}`)
        gaps.push(Math.hypot(x - dx, y - dy, z - dz))
        size += Math.hypot(x, y, z) / texels.length
      }
      gaps.sort((a, b) => a - b)
      // Creases, such as the borders of cells, are left out: there are few of them.
      const p90 = gaps[Math.floor(gaps.length * 0.9)]
      if (['random', 'stripe', 'tile'].includes(id)) assert.equal(size, 0)
      else assert.ok(size > 0.02 && p90 < 0.03 * size + 2e-3, `${id}: ${p90} of ${size}`)
    }
  })

test('generators keep the statistics that filtering relies on, and trade detail for lost slope', async () => {
  const ids = ['value', 'gradient', 'simplex', 'distance', 'edge', 'facet'] as const
  const forms = ['', '.half', '.hidden']
  const shots = await captureScene(
    'material-fields',
    'webgpu',
    ids.flatMap((id) => forms.flatMap((form) => [`probe.${id}${form}`, `check.${id}${form}`])),
  )
  const mean = (f: (i: number) => number) => texels.reduce((sum, i) => sum + f(i), 0) / texels.length
  for (const id of ids) {
    // Two thirds of the gradient lie along a surface. Spacing 2 m, so slopes shrink by 2.
    const along = (name: string) =>
      mean((i) => {
        const [x, y, z] = jetAt(shots[name], i)
        return (2 / 3) * (x * x + y * y + z * z)
      })
    const lost = (name: string) => mean((i) => jetAt(shots[name], i)[3])
    const [whole, half, none] = forms.map((form) => along(`probe.${id}${form}`))
    const [kept, some, all] = forms.map((form) => lost(`check.${id}${form}`))
    assert.ok(kept < 1e-6 * whole && none === 0, `${id}: ${kept}, ${none}`)
    for (const sum of [half + some, all])
      assert.ok(Math.abs(sum / whole - 1) < 0.12, `${id}: ${sum} of ${whole}`)
    if (id === 'distance' || id === 'edge') {
      const average = mean((i) => jetAt(shots[`probe.${id}`], i)[3])
      assert.ok(Math.abs(average - statistics[id]) < 0.03, `${id}: ${average}`)
    } else if (id !== 'facet') {
      const deviation = Math.sqrt(mean((i) => jetAt(shots[`probe.${id}`], i)[3] ** 2))
      assert.ok(Math.abs(deviation * 3 - 1) < 0.08, `${id}: ${deviation}`)
    }
  }
  assert.ok(faded.shown < faded.half && faded.half < faded.hidden)
})
