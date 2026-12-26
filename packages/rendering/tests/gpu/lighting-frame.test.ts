import assert from 'node:assert/strict'
import { test } from 'node:test'
import { angularRadius, fov, illuminance, width } from './lighting-disc.scene'
import { furnace, rough, views } from './lighting-numbers.scene'
import { assertAlike, backends, capture, texel } from './lighting.kit'

const near = (found: number, wanted: number, limit: number, what: string) =>
  assert.ok(Math.abs(found - wanted) <= limit, `${what}: ${found} is not ${wanted}`)

for (const backend of backends) {
  test(`forward and deferred lighting are the same on ${backend}`, async () => {
    const [deferred, forward] = await capture('lighting-frame', backend, ['scene.color', 'test.forward'])
    let compared = 0
    for (let y = 0; y < forward.height; y++)
      for (let x = 0; x < forward.width; x++) {
        const [a, b] = [texel(deferred, x, y), texel(forward, x, y)]
        // Deferred lighting limits its two halves to what half floats hold.
        if (b[3] === 0 || Math.max(...b.slice(0, 3)) > 16000) continue
        compared++
        for (const c of [0, 1, 2]) near(a[c], b[c], 0.004 * b[c] + 0.01, `${x},${y}`)
      }
    assert.ok(compared > 60000, `${compared} pixels`)
  })

  test(`the disc of the sun has its size and gives its light on ${backend}`, async () => {
    const [found] = await capture('lighting-disc', backend, ['scene.color'])
    const step = (2 * Math.tan(fov / 2)) / width
    let sum = 0
    for (let y = 0; y < width; y++)
      for (let x = 0; x < width; x++) {
        const [dx, dy] = [(x + 0.5 - width / 2) * step, (y + 0.5 - width / 2) * step]
        // Solid angle of a pixel times the cosine towards the middle.
        sum += (texel(found, x, y)[0] * step ** 2) / (1 + dx * dx + dy * dy) ** 2
      }
    near(sum / illuminance, 1, 0.01, 'illuminance')
    const luminance = illuminance / (Math.PI * Math.sin(angularRadius) ** 2)
    near(texel(found, width / 2, width / 2)[0] / luminance, 1, 0.001, 'luminance')
    assert.equal(texel(found, 4, 4)[0], 0)
  })

  test(`shadow, occlusion, indirect light and reflections of other features count on ${backend}`, async () => {
    const [found] = await capture('lighting-optional', backend, ['scene.color'])
    for (const [x, metal] of [
      [12, false],
      [48, true],
    ] as const)
      for (let y = 20; y < 40; y += 2) {
        const [open, hidden] = [0, 1].map((row) =>
          [0, 1, 2, 3].map((k) => texel(found, x + k, y + row)[0]),
        )
        assert.ok(open[0] > 100, `sun ${open[0]}`)
        near(open[1] / open[0], 0.25, 0.005, 'a mask of a half in both channels')
        // White paint sends back both kinds of light, and white metal the reflection.
        near(open[2], 100, 1.5, `known light on ${metal ? 'metal' : 'paint'}`)
        near(open[3], 50, 0.8, 'half known light under a black sky')
        // Occlusion hides the surroundings and not the sun.
        near(hidden[0] / open[0], 1, 0.005, 'sun')
        near(hidden[2], 0, 0.1, 'hidden light')
      }
  })

  test(`other terms of the BRDF keep the energy of metals on ${backend}`, async () => {
    const [own] = await capture('lighting-numbers', backend, ['test.furnace'])
    const [found] = await capture('lighting-terms', backend, ['test.furnace'])
    const row = Object.keys(furnace).indexOf('whiteMetal') * rough.length
    let changed = 0
    for (let y = 0; y < rough.length; y++)
      for (let x = 0; x < views; x++) {
        near(texel(found, x, row + y)[0], 1, 0.03, `${rough[y]} at ${x}`)
        // The diffuse layer of plastic is not the same any more.
        if (Math.abs(texel(found, x, y)[0] - texel(own, x, y)[0]) > 0.02) changed++
      }
    assert.ok(changed > 20, `${changed} values changed`)
  })

  test(`a sky that is captured at a rate gives the same light on ${backend}`, async () => {
    const [once] = await capture('lighting-sky', backend, ['test.sky'])
    const [again] = await capture('lighting-rate', backend, ['test.sky'], 24)
    for (let y = 0; y < once.height; y++)
      for (let x = 0; x < once.width; x++)
        for (const c of [0, 1, 2]) near(texel(again, x, y)[c], texel(once, x, y)[c], 0.002, `${x},${y}`)
  })
}

test('the spheres and the room look the same on both backends', async () => {
  for (const [name, frames] of [
    ['lighting-spheres', 3],
    ['lighting-room', 30],
  ] as const) {
    const pictures = await Promise.all(
      backends.map(async (backend) => (await capture(name, backend, ['frame'], frames))[0]),
    )
    assertAlike(pictures[0], pictures[1])
  }
})
