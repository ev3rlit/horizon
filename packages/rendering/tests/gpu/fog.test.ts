import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import {
  apart,
  artifact,
  backends,
  runAll,
  savePicture,
  texel,
  type Picture,
  type Shots,
} from './atmosphere.kit'

const thin = {
  'ground.extinction': 0.008,
  'ground.falloff': 12,
  'ground.depth': 3,
  width: 961,
  tall_: 541,
}
const exact = { 'march.divisor': 1, 'march.steps': 400 }
const below = (picture: Picture, row: number): Picture => ({
  ...picture,
  height: picture.height - row,
  data: picture.data.subarray(row * picture.width * picture.channels),
})
describe('fog', { timeout: 600_000 }, () => {
  let even: Shots[]
  let hills: Shots[]
  before(async () => {
    const all = await runAll([
      ...backends.map((backend) => [backend, 'evenFog'] as const),
      ...backends.map((backend) => [backend, 'fog', thin] as const),
      ['webgpu', 'fog', { ...thin, ...exact }],
      ['webgpu', 'fog', { sun: 5, azimuth: 60, 'ground.follow': 0, 'ground.base': 25 }],
    ])
    even = all.slice(0, 2)
    hills = all.slice(2)
  })

  test('of one density gives the light and the transmittance of the formula', () => {
    for (const shots of even) {
      const light = shots.picture(2, 'volume.light')
      const reach = shots.picture(2, 'volume.reach')
      // Rays that end together, near the middle of the picture.
      const end = 2 ** texel(reach, 16, 16)[0]
      const [r, , , through] = texel(light, 16, 16)
      assert.ok(end > 50 && end < 64, `the ray ends after ${end} m`)
      assert.ok(Math.abs(through - Math.exp(-0.02 * end)) < 0.004, `${through} after ${end} m`)
      const expected = (0.5 * 128000 * (1 - through)) / (4 * Math.PI)
      assert.ok(Math.abs(r / expected - 1) < 0.01, `${r}, expected ${expected}`)
    }
  })

  test('at a third of the resolution looks like at the full one, also at edges', () => {
    const [low, , full] = hills.map((shots) => shots.picture(3, 'scene.color'))
    const found = apart(full, low)
    assert.ok(found.mean < 0.02, JSON.stringify(found))
    // Below the row 235 posts are wider than a block, so their edges have to be right.
    const near = apart(...([full, low].map((picture) => below(picture, 235)) as [Picture, Picture]))
    assert.ok(near.mean < 0.01 && near.most < 0.25, JSON.stringify(near))
    savePicture(artifact('fog-hills'), hills[0].picture(3, 'display.color'))
    savePicture(artifact('fog-hills-exact'), hills[2].picture(3, 'display.color'))
    savePicture(artifact('fog-level'), hills[3].picture(3, 'display.color'))
  })

  test('is the same on both backends', () => {
    const [a, b] = hills.map((shots) => shots.picture(3, 'scene.color'))
    const found = apart(a, b)
    assert.ok(found.mean < 0.003 && found.most < 0.1, JSON.stringify(found))
  })
})
