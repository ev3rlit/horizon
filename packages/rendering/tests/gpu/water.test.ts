import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { createWaveField, waterQuery } from '../../src/features'
import { surfaceGrid, waves } from './water.experiments'
import { backends, runAll, texel, type Run, type Shots } from './water.kit'

const time = 100
const kinds = ['spectral', 'trains'] as const
const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length
/** Share of light that flat water reflects. */
const fresnel = (cosine: number, eta = 1.333) => {
  const t = Math.sqrt(1 - (1 - cosine ** 2) / eta ** 2)
  const s = ((cosine - eta * t) / (cosine + eta * t)) ** 2
  const p = ((eta * cosine - t) / (eta * cosine + t)) ** 2
  return (s + p) / 2
}

describe('water', { timeout: 600_000 }, () => {
  let shots: Record<string, Shots>
  before(async () => {
    const both = (name: string, run: (backend: (typeof backends)[number]) => Run) =>
      backends.map((backend) => [`${backend} ${name}`, run(backend)] as const)
    shots = await runAll(
      Object.fromEntries([
        ...kinds.flatMap((kind) => both(kind, (b) => [b, 'numbers', { kind, time, x: 3000.7 }])),
        ...both('flow', (b) => [b, 'numbers', { time, flow: 1.5 }]),
        ...both('mesh', (b) => [b, 'mesh', {}]),
        ...both('mesh above', (b) => [b, 'mesh', { height: 160, pitch: -35 }]),
        ...both('white', (b) => [b, 'furnace', {}]),
        ...both('waved', (b) => [b, 'furnace', { waved: true }]),
        ...both('black', (b) => [b, 'furnace', { absorb: 100, scatter: 0, pitch: -25 }]),
        ...both('posts', (b) => [b, 'posts']),
        ...both('caustics', (b) => [b, 'caustics']),
        ...both('glitter', (b) => [b, 'glitter']),
      ]),
    )
  })

  for (const backend of backends) {
    test(`the sums of the GPU are those of the CPU: ${backend}`, () => {
      const field = createWaveField(waves.spectral)
      field.waves.cascades.forEach(({ size, turn }, i) => {
        const picture = shots[`${backend} spectral`].picture(1, `waves.displacement@${i}`)
        const height = field.waves.heights[i]
        // What a cascade adds is what is there with it and not without it.
        const [without, with_] = [i, i + 1].map((cascades) => {
          const part = createWaveField(waves.spectral, { cascades })
          part.advance(time)
          return part
        })
        let most = 0
        for (let m = 0; m < 64; m += 5)
          for (let n = 0; n < 64; n += 3) {
            const [u, v] = [(n * size) / 64, (m * size) / 64]
            const [x, z] = [
              u * Math.cos(turn) - v * Math.sin(turn),
              u * Math.sin(turn) + v * Math.cos(turn),
            ]
            const found = texel(picture, n, m)
            const before = without.displacement(x, z)
            const wanted = with_.displacement(x, z).map((value, axis) => value - before[axis])
            for (let axis = 0; axis < 3; axis++)
              most = Math.max(most, Math.abs(found[axis] - wanted[axis]) / height)
          }
        assert.ok(most < 3e-3, `cascade ${i} differs by ${most} of its height`)
      })
    })

    for (const kind of [...kinds, 'flow'] as const)
      test(`game logic finds the surface of the shaders: ${kind}, ${backend}`, () => {
        const picture = shots[`${backend} ${kind}`].picture(1, 'test.surface')
        const query = waterQuery({
          waves: createWaveField(waves[kind === 'flow' ? 'spectral' : kind]),
          level: 0,
          ...(kind === 'flow' && { flow: [1.5, 0] }),
        })
        query.update(time)
        let most = 0
        for (let j = 0; j < surfaceGrid.height; j++)
          for (let i = 0; i < surfaceGrid.width; i++) {
            const [height] = texel(picture, i, j)
            const x = (kind === 'flow' ? 0 : 3000.7) + (i - 12) * surfaceGrid.step
            const z = 40 + (j - 12) * surfaceGrid.step
            most = Math.max(most, Math.abs(height + 5 - query.height(x, z)!))
          }
        assert.ok(most < 0.02, `apart by ${most} m`)
      })

    test(`what is too small to show becomes variance: ${backend}`, () => {
      for (const kind of kinds) {
        const picture = shots[`${backend} ${kind}`].picture(1, 'test.variance')
        const rows = Array.from({ length: 8 }, (_, i) => texel(picture, i, 0))
        const sums = rows.map(([slope, lost]) => slope + lost)
        const wanted = createWaveField(waves[kind]).waves.spectrum.slopeVariance()
        for (const sum of sums)
          assert.ok(Math.abs(sum / wanted - 1) < 0.2, `${kind}: ${sum} instead of ${wanted}`)
        assert.ok(rows[7][0] < 0.02 * wanted, 'from far away the water is smooth')
        assert.ok(rows[0][1] < rows[3][1] && rows[3][1] < rows[7][1])
      }
    })

    for (const name of ['mesh', 'mesh above'])
      test(`the drawn surface is where the CPU has it, without gaps or swimming: ${name}, ${backend}`, () => {
        const query = waterQuery({ waves: createWaveField(waves.spectral), level: 0 })
        query.update(50)
        const height = name === 'mesh' ? 9 : 160
        for (const frame of [1, 2]) {
          const picture = shots[`${backend} ${name}`].picture(frame, 'test.place')
          const eye = [1000.3 + frame * 0.83, height, -700 + frame * 0.31]
          const gaps: number[] = []
          let holes = 0
          for (let y = 150; y < 360; y += 3)
            for (let x = 0; x < 640; x += 5) {
              const [px, py, pz, there] = texel(picture, x, y)
              if (!there) holes++
              else if (Math.hypot(px, pz) < 60)
                gaps.push(Math.abs(py + eye[1] - query.height(px + eye[0], pz + eye[2])!))
            }
          assert.equal(holes, 0, 'every pixel below the horizon shows water')
          if (name === 'mesh') {
            assert.ok(gaps.length > 1000)
            // Waves are 1.4 m high here. The mesh leaves out those shorter than two of its squares.
            assert.ok(mean(gaps) < 0.02, `frame ${frame}: ${mean(gaps)} m on average`)
            assert.ok(Math.max(...gaps) < 0.15, `frame ${frame}: ${Math.max(...gaps)} m at most`)
          }
        }
      })

    test(`water that swallows nothing gives back all light: ${backend}`, () => {
      for (const [name, off] of [
        ['white', 0.04],
        ['waved', 0.05],
      ] as const) {
        const picture = shots[`${backend} ${name}`].picture(2, 'scene.color')
        const values = Array.from({ length: 96 }, (_, x) => texel(picture, x, 48)[1] / 1000)
        assert.ok(Math.abs(mean(values) - 1) < off, `${name}: ${mean(values)}`)
      }
    })

    test(`black water mirrors by Fresnel: ${backend}`, () => {
      const picture = shots[`${backend} black`].picture(2, 'scene.color')
      for (const y of [5, 20, 48, 80, 95]) {
        const up = Math.tan((20 * Math.PI) / 180) * (1 - (2 * (y + 0.5)) / 96)
        const pitch = (-25 * Math.PI) / 180 + Math.atan(up)
        const across = Math.tan((20 * Math.PI) / 180) / 96
        const cosine = -Math.sin(pitch) / Math.hypot(1, across / Math.hypot(1, up))
        const found = texel(picture, 48, y)[1] / 1000
        const wanted = fresnel(cosine)
        assert.ok(Math.abs(found / wanted - 1) < 0.02, `row ${y}: ${found} instead of ${wanted}`)
      }
    })

    test(`nothing in front of the water leaks into it: ${backend}`, () => {
      const color = shots[`${backend} posts`].picture(2, 'scene.color')
      const water = shots[`${backend} posts`].picture(2, 'water.depth')
      const [shown, posts] = [[] as number[], [] as number[]]
      for (let i = 0; i < color.width * color.height; i++) {
        const red = color.data[i * color.channels]
        if (water.data[i * water.channels] > 0) shown.push(red)
        else if (red > 500) posts.push(red)
      }
      assert.ok(posts.length > 2000, 'the posts are in the picture')
      assert.ok(shown.length > 50000)
      const most = shown.reduce((a, b) => Math.max(a, b), 0)
      assert.ok(most < 2, `water has a red of ${most} beside posts of 1000`)
    })

    test(`gathered light is only moved, not made: ${backend}`, () => {
      const picture = shots[`${backend} caustics`].picture(1, 'water.caustics')
      const values: number[] = []
      for (let y = 40; y < 472; y++) for (let x = 40; x < 472; x++) values.push(texel(picture, x, y)[0])
      const level = mean(values)
      assert.ok(Math.abs(level - 1) < 0.04, `mean ${level}`)
      const spread = Math.sqrt(mean(values.map((value) => (value - level) ** 2)))
      assert.ok(spread > 0.15, `they gather it, by ${spread}`)
    })

    test(`the glitter holds the light that Fresnel reflects: ${backend}`, () => {
      const picture = shots[`${backend} glitter`].picture(0, 'test.glitter')
      for (let i = 0; i < 4; i++) {
        const [light, cosines, share] = texel(picture, i, 0)
        assert.ok(Math.abs(cosines / Math.PI - 1) < 0.01)
        // The sun lights level water by its cosine.
        const back = light / (1 / Math.hypot(0.5, 1, 0.2))
        assert.ok(Math.abs(back / share - 1) < 0.2, `variance ${i}: ${back} instead of ${share}`)
      }
    })
  }

  test('both APIs show the same water', () => {
    for (const name of ['mesh', 'waved', 'caustics'] as const) {
      const [frame, id] =
        name === 'mesh'
          ? [2, 'test.place']
          : name === 'waved'
            ? [2, 'scene.color']
            : [1, 'water.caustics']
      const [a, b] = backends.map((backend) =>
        shots[`${backend} ${name}`].picture(frame as number, id as string),
      )
      let [apart, level] = [0, 0]
      a.data.forEach((value, i) => {
        // Where rays pass over the horizon, distances have no limit.
        if (Math.abs(value) > 2000 || Math.abs(b.data[i]) > 2000) return
        apart += Math.abs(value - b.data[i])
        level += Math.abs(value)
      })
      assert.ok(apart / level < 0.01, `${name}: ${apart / level}`)
    }
  })
})
