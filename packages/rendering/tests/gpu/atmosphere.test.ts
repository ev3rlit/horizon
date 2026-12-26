import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { allScattered, sunDirection, transmittance, viewDirection } from '../atmosphere-reference'
import { heights, skyTable } from './atmosphere.experiments'
import { apart, artifact, backends, runAll, savePicture, texel, type Shots } from './atmosphere.kit'

const lux = 128000
const degree = Math.PI / 180
const suns = [60, 20, 3] as const
const pictures = [
  ['noon', { sun: 60, azimuth: 60, pitch: 12, tall: 900, height: 1000 }, 14.5],
  ['evening', { sun: 6, azimuth: 25, pitch: 8, tall: 900, height: 1000 }, 12.5],
  ['sunset', { sun: 0.5, azimuth: 10, pitch: 8, tall: 900, height: 1000 }, 10.5],
  ['dusk', { sun: -5, azimuth: 0, pitch: 12, tall: 900, height: 1000 }, 5],
  ['space', { sun: 25, height: 400000, pitch: -15, azimuth: 40 }, 14],
] as const
describe('the atmosphere', { timeout: 600_000 }, () => {
  let numbers: Shots[]
  let views: Shots[]
  before(async () => {
    const all = await runAll([
      ...backends.flatMap((backend) =>
        suns.map((sun) => [backend, 'numbers', { sun, height: 1 }] as const),
      ),
      ...pictures.map(([, settings, ev]) => ['webgpu', 'clear', { ...settings, ev }] as const),
      ...backends.map((backend) => [backend, 'clear', { ...pictures[1][1] }] as const),
    ])
    numbers = all.slice(0, 6)
    views = all.slice(6)
  })

  test('lets through the light of the sun that an integral with 4000 steps does', () => {
    for (const [i, sun] of suns.entries()) {
      const found = numbers[i].picture(2, 'test.sun')
      heights.slice(0, 4).forEach((height, k) => {
        const exact = transmittance(height, Math.sin(sun * degree))
        exact.forEach((value, c) => {
          const share = texel(found, k, 0)[c] / lux
          assert.ok(Math.abs(share / value - 1) < 0.005, `${sun} deg, ${height} m: ${share} ${value}`)
        })
      })
    }
  })

  test('is as bright as light paths over all orders of scattering', () => {
    const places = [
      [0, 2],
      [12, 12],
      [0, 18],
      [6, 22],
      [3, 20],
      [12, 28],
    ] as const
    for (const [i, sun] of suns.slice(0, 2).entries()) {
      const found = numbers[i].picture(2, 'test.sky')
      for (const [x, y] of places) {
        const direction = viewDirection(
          ((y + 0.5) / skyTable.height) * Math.PI,
          ((x + 0.5) / skyTable.width) * Math.PI,
        )
        const exact = allScattered(1, direction, sunDirection(sun * degree), 6000)
        exact.forEach((value, c) => {
          const share = texel(found, x, y)[c] / lux / value
          // Hillaire 2020 finds the same loss of blue at the horizon with his tables.
          assert.ok(share > 0.84 && share < 1.08, `${sun} deg at ${x},${y}, colour ${c}: ${share}`)
        })
      }
    }
  })

  test('has the luminance of a clear day', () => {
    const noon = numbers[0].picture(2, 'test.sky')
    const luminance = (x: number, y: number) => {
      const [r, g, b] = texel(noon, x, y)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const zenith = luminance(12, 1)
    const horizon = luminance(12, 22)
    assert.ok(zenith > 1000 && zenith < 6000, `zenith ${zenith}`)
    assert.ok(horizon > 5000 && horizon < 15000, `horizon ${horizon}`)
    const [r, , b] = texel(noon, 12, 4)
    assert.ok(b > 2.5 * r, 'the zenith is blue')
  })

  test('is the same on both backends', () => {
    for (const i of suns.keys())
      for (const id of ['test.sky', 'test.sun']) {
        const a = numbers[i].picture(2, id)
        const b = numbers[i + 3].picture(2, id)
        a.data.forEach((value, k) =>
          assert.ok(
            Math.abs(value - b.data[k]) <= 0.01 * Math.abs(value) + 1,
            `${id} ${value} ${b.data[k]}`,
          ),
        )
      }
    const [gpu, gl] = views.slice(-2).map((shots) => shots.picture(2, 'scene.color'))
    const { mean, most } = apart(gpu, gl)
    assert.ok(mean < 0.002 && most < 0.05, `pictures differ by ${mean}, ${most}`)
  })

  test('is saved at several heights of the sun', () => {
    pictures.forEach(([name], i) =>
      savePicture(artifact(`sky-${name}`), views[i].picture(2, 'display.color')),
    )
  })
})
