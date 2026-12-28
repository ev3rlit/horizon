import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { vantage } from './camera'
import { extended, drawBands, type Band } from './planting'
import {
  bladeTaper,
  area,
  bladeJoin,
  earJoin,
  ribbons,
  sourceLayer,
  rootsPerDraw,
  type RibbonBand,
} from './ribbons'
import { capacity, selectCells } from './patches'

const terrain = {
  trees: new Float32Array(),
  data: new Uint16Array(),
  height: (x: number, z: number) => 0.045 * x - 0.11 * z + 0.19 * Math.sin(x * 0.25),
  shadeAtEye: () => 0,
}
test('packed and curved roots exactly partition the original colour and caster cells', () => {
  for (const id of [1, 2, 4, 8] as const) {
    const source = extended(id)
    const actual = ribbons(source)
    if (id <= 2) assert.deepEqual(actual, drawBands(source))
    for (const pose of [vantage(1), vantage(3), { ...vantage(2), x: -1024.21, z: 1023.91, yaw: -3.2 }]) {
      const collect = (bands: readonly RibbonBand[], name: Band['id']) => {
        const cells = new Map<string, boolean>()
        for (const band of bands) {
          if (sourceLayer(band.id) !== name) continue
          const { data, cast } = selectCells(band, pose, terrain)
          assert.ok(data.length / 4 <= capacity(band))
          assert.equal(cast % rootsPerDraw(band), 0)
          for (let i = 0; i < data.length; i += 4) {
            const key = data[i] + ',' + data[i + 1]
            assert.ok(!cells.has(key))
            cells.set(key, (i / 4) * area < cast)
          }
        }
        return cells
      }
      for (const name of ['blades', 'ears'] as const)
        assert.deepEqual(collect(actual, name), collect(drawBands(source), name))
    }
  }
})
test('a whole distant cell uses one isolated quad per blade with unique root indices', () => {
  const layout = ribbons(extended(8))
  const tips = layout.find((b) => b.id === 'filaments')!
  assert.equal('after' in tips && tips.after, bladeJoin)
  assert.equal(layout.find((b) => b.id === 'ears')!.until, earJoin)
  const packed = rootsPerDraw(tips)
  assert.equal(packed, area)
  assert.equal(tips.vertices, 4)
  const seen = new Uint32Array(3 * area)
  for (let cell = 0; cell < 3; cell++) {
    for (let index = 0; index < packed * tips.vertices; index++) {
      const root = cell * area + Math.floor(index / tips.vertices)
      seen[root] |= 1 << (index % tips.vertices)
    }
  }
  assert.ok(seen.every((mask) => mask === 15))
})

test('the far taper preserves the area of the bent ribbon over its full range of curvature', () => {
  for (let i = 0; i <= 128; i++) {
    const curl = i / 128
    let total = 0
    for (let j = 0; j <= 2; j++) {
      const t = j / 3,
        next = (j + 1) / 3
      const y = (q: number) => q * (1 - 0.51 * curl * q * q)
      const w = (q: number) => 1 - 0.963 * q * q
      total += (y(next) - y(t)) * (w(t) + w(next)) * 0.5
    }
    assert.ok(Math.abs(total - 0.5 * bladeTaper(curl) * (1 - 0.51 * curl)) < 1e-12)
  }
})
