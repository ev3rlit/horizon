import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { dot, reflectance, reflected, rectangle, sphere, unit, type V3 } from '../lighting-reference'
import {
  areaMaterials,
  areas,
  furnace,
  lampMaterial,
  lamps,
  rough,
  views,
} from './lighting-numbers.scene'
import { backends, capture, difference, texel } from './lighting.kit'

for (const backend of backends)
  describe(`numbers of the lighting on ${backend}`, async () => {
    const [sums, ambient, area, table, lamp] = await capture('lighting-numbers', backend, [
      'test.furnace',
      'test.ambient',
      'test.areas',
      { id: 'lighting.tables', layer: 0 },
      'test.lamps',
    ])
    const each = (run: (name: keyof typeof furnace, nv: number, x: number, y: number) => void) =>
      (Object.keys(furnace) as (keyof typeof furnace)[]).forEach((name, i) => {
        for (let y = 0; y < rough.length; y++)
          for (let x = 0; x < views; x++) run(name, (x + 0.5) / views, x, i * rough.length + y)
      })

    test('the table of the reflected share follows from the terms of the BRDF', () => {
      for (const y of [0, 1, 4, 16, 40, 63])
        for (const x of [0, 2, 8, 30, 63]) {
          const wanted = reflectance((x + 0.5) / 64, (y + 0.5) / 64)
          const found = texel(table, x, y)
          for (const c of [0, 1])
            assert.ok(
              Math.abs(found[c] - wanted[c]) < 0.008,
              `${x},${y}: ${found[c]} is not ${wanted[c]}`,
            )
        }
    })

    test('a white surface in a white furnace sends back all light', () => {
      each((name, nv, x, y) => {
        const [red] = texel(sums, x, y)
        const [low, high] =
          name === 'halfMetal'
            ? [0, 1.005]
            : // One table for both directions of the grooves is an approximation.
              name === 'grooves'
              ? [0.86, 1.025]
              : [0.97, 1.012]
        assert.ok(red > low && red < high, `${name} ${rough[y % 8]} at ${nv}: ${red}`)
      })
    })

    test('light from everywhere gives the same as the light of the surroundings', () => {
      each((name, nv, x, y) => {
        if (name === 'grooves') return
        const [lamps, sky] = [texel(sums, x, y), texel(ambient, x, y)]
        for (const c of [0, 1, 2])
          assert.ok(
            Math.abs(lamps[c] - sky[c]) < 0.028,
            `${name} ${rough[y % 8]} at ${nv}: ${lamps[c]}, ${sky[c]}`,
          )
      })
    })

    test('lamps of every kind give the light that their candela say', () => {
      lamps.forEach((light, i) => {
        for (let x = 0; x < 8; x++) {
          const wanted = lampLight(i, x / 2, 8.5 / views)
          const found = texel(lamp, x, i)
          // The integral for large lamps is a fit, as the test below measures.
          const limit = ('radius' in light || light.kind === 'rectangle' ? 0.15 : 0.03) * wanted + 0.02
          assert.ok(
            Math.abs(found[0] - wanted) < limit,
            `${light.id} ${x}: ${found[0]} is not ${wanted}`,
          )
          assert.ok(Math.abs(found[1] - found[0] / 2) < 1e-3 * found[0] + 1e-6)
        }
      })
    })

    test('area lights agree with numerical integration', () => {
      const errors: number[] = []
      areas.forEach((light, i) => {
        const shape =
          light.kind === 'sphere'
            ? sphere(light.center, light.radius)
            : rectangle(light.center, light.x, light.y)
        areaMaterials.forEach((material, m) =>
          rough.forEach((roughness, j) => {
            for (const x of [1, 5, 9, 14]) {
              const nv = (x + 0.5) / views
              const wanted = reflected({ ...material, roughness }, nv, shape, 160)
              const found = texel(area, m * views + x, i * rough.length + j)
              for (const c of [0, 2]) errors.push(Math.abs(found[c] - wanted[c]))
            }
          }),
        )
      })
      errors.sort((a, b) => a - b)
      const mean = errors.reduce((sum, e) => sum + e, 0) / errors.length
      const p95 = errors[Math.floor(errors.length * 0.95)]
      // In units of the luminance of the light, so of what a mirror would show.
      assert.ok(mean < 0.012 && p95 < 0.055, `mean ${mean}, p95 ${p95}`)
    })
  })

/** What lamp number i gives a surface at (x, 0, 0), from its candela alone. */
function lampLight(i: number, x: number, nv: number): number {
  const light = lamps[i]
  const center: V3 = [-x, 2, 0]
  const squared = dot(center, center)
  const l = unit(center)
  const window = Math.max(1 - (squared / light.range ** 2) ** 2, 0) ** 2
  // A small sphere whose luminance gives the intensity stands for a point.
  const ball = (radius: number) =>
    reflected(lampMaterial, nv, sphere(center, radius), 400)[0] *
    (light.candela / (Math.PI * radius ** 2))
  switch (light.kind) {
    case 'point':
      return window * ball('radius' in light ? light.radius : 0.1)
    case 'spot': {
      const [c, inner, outer] = [l[1], Math.cos(light.inner), Math.cos(light.outer)]
      return window * ball(0.1) * Math.min(Math.max((c - outer) / (inner - outer), 0), 1) ** 2
    }
    case 'rectangle': {
      const n = unit(light.direction)
      const facing = -dot(l, n)
      if (facing <= 0) return 0
      const up: V3 = [n[1], -n[0], 0]
      const scale = (v: V3, s: number): V3 => [v[0] * s, v[1] * s, v[2] * s]
      const shape = rectangle(center, scale(light.right, light.width / 2), scale(up, light.height / 2))
      return (
        (window * reflected(lampMaterial, nv, shape, 400)[0] * light.candela) /
        (light.width * light.height)
      )
    }
  }
}
for (const backend of backends)
  test(`many lamps light a scene alike with and without clusters on ${backend}`, async () => {
    const wanted = ['scene.color', 'lighting.clusters']
    const [sorted, bits] = await capture('lighting-lamps', backend, wanted)
    const [all] = await capture('lighting-lamps-all', backend, ['scene.color'])
    const found = difference(sorted, all, { unit: 1 })
    assert.equal(found.max, 0)
    assert.ok(sorted.data.some((value, i) => i % 4 < 3 && value > 1))
    // Most cells know most lights to be out of reach.
    let count = 0
    for (let word of bits.data as Uint32Array | Float32Array)
      for (word = Math.round(word); word; word = Math.floor(word / 2)) count += word % 2
    const cells = 16 * 9 * 24
    assert.ok(count / cells < 60 && count > cells, `${count / cells} lights per cell`)
  })

for (const backend of backends)
  test(`bumps do not carry light through a wall on ${backend}`, async () => {
    const [seen] = await capture('lighting-leak', backend, ['scene.color'])
    // The middle of each wall, without its edges.
    const lit = [0.32, 0.68].map((center) => {
      let count = 0
      for (let y = 80; y < 176; y++)
        for (let x = -40; x < 40; x++)
          if (texel(seen, Math.round(center * seen.width) + x, y)[1] > 0.05) count++
      return count
    })
    assert.equal(lit[0], 0)
    assert.ok(lit[1] > 500, `Only ${lit[1]} pixels of the wall without a shadow catch light`)
  })

/** Mean cosine and mean of (3 cos^2 - 1) / 2 of what a rough surface seen from above reflects. */
function blurOf(roughness: number): readonly [number, number] {
  const alpha = Math.max(roughness ** 2, 1e-4)
  let [first, second, weights] = [0, 0, 0]
  for (let i = 0; i < 20000; i++) {
    const x = (i + 0.5) / 20000
    const squared = (1 - x) / (1 + (alpha * alpha - 1) * x)
    const l = 2 * squared - 1
    if (l <= 0) continue
    first += l * l
    second += (l * (3 * l * l - 1)) / 2
    weights += l
  }
  return [first / weights, second / weights]
}
for (const backend of backends)
  test(`the captured sky lights surfaces as the integrals say on ${backend}`, async () => {
    const [found] = await capture('lighting-sky', backend, ['test.sky'])
    for (let x = 0; x < 32; x++) {
      const angle = ((x + 0.5) / 32) * Math.PI
      const [dx, dy] = [0.6 * Math.sin(angle), Math.cos(angle)]
      // The cosine lobe keeps 2/3 of the first band and 1/4 of the second.
      const irradiance = [1, 1 + dy / 3, 1 + (dx * dy) / 8].map((v) => v * Math.PI)
      irradiance.forEach((wanted, c) => {
        const value = texel(found, x, 0)[c]
        assert.ok(Math.abs(value - wanted) < 0.01, `irradiance ${x} ${c}: ${value} is not ${wanted}`)
      })
      for (let y = 0; y < rough.length; y++) {
        const [one, two] = blurOf(y / (rough.length - 1))
        const radiance = [1, 1 + 0.5 * dy * one, 1 + 0.5 * dx * dy * two]
        radiance.forEach((wanted, c) => {
          const value = texel(found, x, y + 1)[c]
          assert.ok(
            Math.abs(value - wanted) < 0.02,
            `radiance ${x} ${y} ${c}: ${value} is not ${wanted}`,
          )
        })
      }
    }
  })
