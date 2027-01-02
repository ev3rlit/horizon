import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type MaterialScatterSite } from '@everlight/rendering/material'
import { extraOptics } from '../../../libraries/materials/catalog/extra'
import { waxSheet, waxSurface, scatterSheet } from '../../../libraries/materials/subsurface'

function faces(thickness: number) {
  const sites: MaterialScatterSite[] = []
  for (const sign of [1, -1])
    for (let j = -4; j <= 4; j++)
      for (let i = -4; i <= 4; i++) {
        sites.push({
          island: 'patch',
          areaM2: 2.5e-7,
          positionM: [0.0005 * i, 0.0005 * j, sign === 1 ? 0 : -thickness],
          normal: [0, 0, sign],
          incoming: i === 0 && j === 0 && sign === 1 ? 1 : 0,
        })
      }
  sites.push({ ...sites[40], island: 'tab', incoming: 0 }, { ...sites[40], visible: false, incoming: 0 })
  return sites
}

const sum = (x: Float64Array) => x.reduce((a, b) => a + b, 0)
test('skin and wax redistribute only the reserved scatter flux on the illuminated island', () => {
  for (const sheet of [
    extraOptics('skin', 'edge'),
    extraOptics('skin', 'balanced'),
    waxSheet(0.001),
    waxSheet(0.007),
  ]) {
    const layer = sheet.layers.find((l) => l.kind === 'subsurface')!
    const sites = faces(layer.thicknessM)
    const result = scatterSheet(sheet, sites)
    assert.equal(result.length, 3)
    for (const { reflection, transmission, absorption, diffusion } of result) {
      assert.ok(
        Math.abs(sum(reflection) + sum(transmission) + sum(absorption) + sum(diffusion) - 1) < 1e-12,
      )
      assert.equal(diffusion[162] + diffusion[163], 0)
      assert.ok(diffusion[40] > diffusion[41] && diffusion[41] > diffusion[42])
      assert.ok(diffusion[121] > 0 && diffusion[121] < diffusion[40])
    }
    const planar = scatterSheet(sheet, sites, 0)
    assert.equal(sum(planar[0].diffusion.slice(81)), 0)
  }
})
test('opposite face receives a smaller share of the scattered light in thicker wax', () => {
  const fraction = (d: number) => {
    const { diffusion } = scatterSheet(waxSheet(d), faces(d))[0]
    return sum(diffusion.slice(81)) / sum(diffusion)
  }
  assert.ok(fraction(0.001) > fraction(0.007))
  assert.ok(waxSurface(0.001))
  assert.throws(() => waxSheet(-1))
  assert.throws(() => waxSheet(0.002, 0))
  assert.throws(() => scatterSheet({ ...waxSheet(0.001), layers: [] }, faces(0.001)))
})
