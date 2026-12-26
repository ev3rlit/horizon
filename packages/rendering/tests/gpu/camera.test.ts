import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { savePicture, unpack, type Picture } from '../../tools/images'
import { rotate, type Vec3 } from '../../src/host'
import { portrait } from './camera.world'
import type { Job, Runs } from './camera.entry'
import { withGpuPage } from './harness'
import { sheet } from './pictures'
import type { Backend, Shot, Size } from './temporal.kit'

const backends = ['webgpu', 'webgl2'] as const
const large: Size = [960, 540]
const small: Size = [480, 270]
const dim = { linear: true, lamps: 2e4 } as const
const halfTurn = { shutterAngle: 180 }
const grey = 'return vec3f(0.18);'
/** A white dot of two pixels near the left upper corner. */
const dot = 'return vec3f(select(0.0, 8.0, all(pixel / 2u == vec2u(20u, 15u))));'
const wide = { blades: 6, turn: 15, largest: 0.06 } as const
const jobs = {
  sharp: { effects: {}, size: large, keep: 9 },
  focused: { effects: { depthOfField: {} }, size: large, keep: 9 },
  'focused again': { effects: { depthOfField: {} }, size: large, keep: 9 },
  'near focus': { effects: { depthOfField: {} }, size: large, camera: { focus: 2.3 } },
  blades: { effects: { depthOfField: wide }, size: large, camera: { aperture: 0.35, shutter: 3e-5 } },
  'lamps sharp': { effects: {}, ...dim },
  'lamps wide': { effects: { depthOfField: { rings: 6 } }, ...dim },
  'lamps narrow': { effects: { depthOfField: { rings: 6 } }, ...dim, camera: { aperture: 1.4 } },
  'pan sharp': { effects: {}, path: 'pan', linear: true },
  'pan blurred': { effects: { motionBlur: { ...halfTurn, samples: 64 } }, path: 'pan', linear: true },
  'pan velocity': {
    ...{ effects: { motionBlur: halfTurn }, path: 'pan', linear: true },
    resource: 'motionBlur.velocity',
  },
  'pan shutter': {
    ...{ effects: { motionBlur: {} }, path: 'pan', linear: true, camera: { shutter: 1 / 240 } },
    resource: 'motionBlur.velocity',
  },
  'pan 2x': {
    ...{ effects: { motionBlur: halfTurn }, path: 'pan', linear: true, scale: [1, 2] },
    resource: 'motionBlur.velocity',
  },
  'cut velocity': {
    ...{ effects: { motionBlur: halfTurn }, path: 'cut', linear: true },
    resource: 'motionBlur.velocity',
  },
  'ball sharp': { effects: {}, path: 'ball', size: large },
  'ball blurred': { effects: { motionBlur: halfTurn }, path: 'ball', size: large },
  'ball focused': { effects: { depthOfField: {} }, path: 'ball', size: large },
  'pan large sharp': { effects: {}, path: 'pan', size: large },
  'pan large': { effects: { motionBlur: halfTurn }, path: 'pan', size: large },
  vignette: { effects: { lensEffects: { aberration: 0 } }, formula: grey, linear: true, frames: 1 },
  dot: {
    effects: { lensEffects: { aberration: 0.02, vignette: 0 } },
    formula: dot,
    linear: true,
    frames: 1,
  },
  flat: {
    effects: { lensEffects: { aberration: 0.02, vignette: 0 } },
    formula: grey,
    linear: true,
    frames: 1,
  },
  grain: { effects: { filmGrain: { amount: 0.1 } }, formula: grey, linear: true, frames: 2, keep: 2 },
  'grain dark': {
    ...{ effects: { filmGrain: { amount: 0.1, size: 1, color: 0 } }, linear: true, frames: 1 },
    formula: 'return vec3f(0.045);',
  },
  lens: { effects: { lensEffects: { aberration: 0.01 }, filmGrain: { amount: 0.08 } }, size: large },
  everything: {
    effects: { depthOfField: {}, motionBlur: halfTurn, lensEffects: {}, filmGrain: {} },
    ...{ path: 'pan', size: large },
  },
} satisfies Record<string, Job>

type Scope = { camera: Runs }
const shots = {} as Record<Backend, Record<string, Shot[]>>
before(async () => {
  await withGpuPage(fileURLToPath(new URL('./camera.entry.ts', import.meta.url)), async (page) => {
    for (const backend of backends) {
      shots[backend] = {}
      for (const [name, job] of Object.entries(jobs))
        Object.assign(
          shots[backend],
          await page.evaluate(([to, what]) => (globalThis as unknown as Scope).camera.photos(to, what), [
            backend,
            { [name]: job as Job },
          ] as const),
        )
    }
  })
  const picture = (name: keyof typeof jobs) => unpack(shots.webgpu[name].at(-1)!)
  const save = (
    name: string,
    box: Parameters<typeof sheet>[1],
    zoom: number,
    ...names: (keyof typeof jobs)[]
  ) => {
    const file = (tail: string) =>
      new URL(`../../../../artifacts/rendering/p2/camera-${name}${tail}.png`, import.meta.url)
    savePicture(fileURLToPath(file('')), sheet(names.map(picture), [0, 0, ...large], 1))
    savePicture(fileURLToPath(file('-crop')), sheet(names.map(picture), box, zoom))
  }
  // Before and after, from left to right and down.
  save('depth-of-field', [60, 20, 360, 160], 3, 'sharp', 'focused', 'near focus', 'blades')
  save('motion-blur-ball', [480, 180, 330, 200], 3, 'ball sharp', 'ball blurred', 'ball focused')
  save('motion-blur-pan', [200, 120, 400, 200], 3, 'pan large sharp', 'pan large', 'everything')
  save('lens', [0, 0, 240, 180], 4, 'sharp', 'lens')
})

const size = small
/** Where a point of the row is on screen, pixels. */
const place = (point: Vec3): readonly [number, number] => {
  const { position, rotation, fov } = portrait
  const [x, y, z, w] = rotation
  const [right, up, back] = rotate(
    [-x, -y, -z, w],
    point.map((v, i) => v - position[i]) as unknown as Vec3,
  )
  const height = -2 * back * Math.tan(fov / 2)
  return [(0.5 * size[0]) / size[1] + right / height, 0.5 - up / height].map(
    (v) => v * size[1],
  ) as unknown as readonly [number, number]
}
/** Light and mean square distance of a blurred lamp above what surrounds it. */
function lamp({ data, width, channels }: Picture, [cx, cy]: readonly [number, number], reach = 13) {
  const at = (x: number, y: number) => data[(y * width + x) * channels + 1]
  let [edge, count] = [0, 0]
  const all: (readonly [number, number])[] = []
  for (let y = Math.floor(cy) - reach; y <= cy + reach; y++)
    for (let x = Math.floor(cx) - reach; x <= cx + reach; x++) {
      const away = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (away > reach) continue
      all.push([away, at(x, y)])
      if (away > reach - 2) {
        edge += at(x, y)
        count++
      }
    }
  const ground = edge / count
  const light = all.reduce((sum, [, v]) => sum + v - ground, 0)
  return { light, square: all.reduce((sum, [r, v]) => sum + r * r * (v - ground), 0) / light }
}

for (const backend of backends)
  describe(`camera effects on ${backend}`, () => {
    const of = (name: keyof typeof jobs, back = 1) => unpack(shots[backend][name].at(-back)!)
    /** Root mean square difference in a box, in steps of 1/255. */
    const apart = (a: Picture, b: Picture, [x0, y0, w, h]: readonly number[]) => {
      let sum = 0
      for (let y = y0; y < y0 + h; y++)
        for (let x = x0; x < x0 + w; x++)
          for (let c = 0; c < 3; c++) {
            const i = (y * a.width + x) * a.channels + c
            sum += (a.data[i] - b.data[i]) ** 2
          }
      return Math.sqrt(sum / (3 * w * h)) * 255
    }
    const near = (found: number, wanted: number, share: number, what: string) =>
      assert.ok(Math.abs(found / wanted - 1) <= share, `${what}: ${found} is not ${wanted}`)

    test('a point out of focus becomes the disc of a thin lens and keeps its light', (t) => {
      const at = place([0.6, 1.7, -16])
      const sharp = lamp(of('lamps sharp'), at)
      for (const [name, aperture] of [
        ['lamps wide', 0.7],
        ['lamps narrow', 1.4],
      ] as const) {
        const found = lamp(of(name), at)
        // The mean square distance of an even disc is half of its squared radius.
        const radius = Math.sqrt(2 * (found.square - sharp.square))
        const [focal, plane, distance] = [0.085, 6.5, 22.5]
        const disc = ((focal * focal) / (aperture * (plane - focal))) * (1 - plane / distance)
        const wanted = (0.5 * disc * size[1]) / 0.024
        t.diagnostic(
          `f/${aperture}: ${radius.toFixed(2)} of ${wanted.toFixed(2)} px, light ${(found.light / sharp.light).toFixed(3)}`,
        )
        near(radius, wanted, 0.12, `radius at f/${aperture}`)
        near(found.light, sharp.light, 0.08, `light at f/${aperture}`)
      }
    })

    test('what is in focus stays sharp and does not leak into the blur', () => {
      const [sharp, focused] = [of('sharp'), of('focused')]
      // The rod in focus with the wall far behind it, and the wall two pixels beside it.
      const rod = [306, 200, 6, 60]
      assert.ok(apart(sharp, focused, rod) < 2.5, `rod ${apart(sharp, focused, rod)}`)
      for (const x of [299, 315]) {
        const found = apart(sharp, focused, [x, 180, 3, 60])
        assert.ok(found < 2, `beside the rod at ${x}: ${found}`)
      }
      // The ground far behind loses its lines.
      assert.ok(apart(sharp, focused, [420, 300, 60, 60]) > 6)
    })

    test('the blur is as steady as the picture that it starts from', (t) => {
      const flicker = (name: 'sharp' | 'focused') =>
        Array.from({ length: 8 }, (_, i) =>
          apart(of(name, i + 1), of(name, i + 2), [0, 0, ...large]),
        ).reduce((a, b) => a + b, 0) / 8
      t.diagnostic(`${flicker('focused').toFixed(3)} against ${flicker('sharp').toFixed(3)}`)
      assert.ok(flicker('focused') < 1.3 * flicker('sharp'))
    })

    test('a turn of the camera becomes the mean along the way of each pixel', (t) => {
      const [sharp, blurred, velocity] = [of('pan sharp'), of('pan blurred'), of('pan velocity')]
      let [error, change, whole] = [0, 0, 0]
      const value = (x: number, y: number) => {
        const [x0, y0] = [Math.floor(x), Math.floor(y)]
        const read = (i: number, j: number) => sharp.data[(j * sharp.width + i) * sharp.channels]
        const [f, g] = [x - x0, y - y0]
        return (
          (read(x0, y0) * (1 - f) + read(x0 + 1, y0) * f) * (1 - g) +
          (read(x0, y0 + 1) * (1 - f) + read(x0 + 1, y0 + 1) * f) * g
        )
      }
      for (let y = 40; y < 230; y += 3)
        for (let x = 60; x < 420; x += 3) {
          const i = y * velocity.width + x
          const way = [0, 1].map((c) => velocity.data[i * velocity.channels + c])
          let mean = 0
          for (let k = 0; k < 64; k++) {
            const share = ((k + 0.5) / 64) * 2 - 1
            mean += value(x + way[0] * share, y + way[1] * share) / 64
          }
          const at = (item: Picture) => item.data[(y * item.width + x) * item.channels]
          error += (at(blurred) - mean) ** 2
          change += (at(sharp) - mean) ** 2
          whole++
        }
      t.diagnostic(
        `error ${Math.sqrt(error / whole).toFixed(1)} of ${Math.sqrt(change / whole).toFixed(1)} cd/m^2`,
      )
      assert.ok(Math.sqrt(error / change) < 0.15)
    })

    test('the length of the blur follows the shutter and not the render size', () => {
      const middle = (item: Picture) => {
        const i = (100 * item.width + 240) * item.channels
        return Math.hypot(item.data[i], item.data[i + 1])
      }
      // 0.02 of the distance per frame, half of it open and half of that to each side.
      const wanted = (0.25 * 0.02 * size[1]) / (2 * Math.tan(portrait.fov / 2))
      near(middle(of('pan velocity')), wanted, 0.03, '180 degrees')
      near(middle(of('pan shutter')), wanted / 2, 0.03, '1/240 s at 60 frames per second')
      near(middle(of('pan 2x')), wanted, 0.03, 'half size')
      assert.equal(middle(of('cut velocity')), 0)
    })

    test('a moving object smears over a background that stays sharp', () => {
      const [sharp, blurred] = [of('ball sharp'), of('ball blurred')]
      assert.ok(apart(sharp, blurred, [200, 100, 200, 120]) < 0.05, 'far away')
      assert.ok(apart(sharp, blurred, [700, 400, 200, 100]) < 0.6, 'the ground beside it')
      // Across the left edge: more pixels between both colours.
      const steps = (item: Picture) => {
        const row = Array.from({ length: 60 }, (_, i) => {
          const at = (340 * item.width + 505 + i) * item.channels
          return item.data[at] - item.data[at + 1]
        })
        const [low, high] = [Math.min(...row), Math.max(...row)]
        return row.filter((v) => v > low + 0.2 * (high - low) && v < low + 0.8 * (high - low)).length
      }
      assert.ok(steps(blurred) >= steps(sharp) + 2, `${steps(blurred)} ${steps(sharp)}`)
    })

    test('corners darken by the fourth power of the cosine', () => {
      const found = of('vignette')
      const slope = 2 * Math.tan(0.5)
      for (const [x, y] of [
        [0, 0],
        [240, 135],
        [479, 135],
        [100, 200],
      ]) {
        const across = ((x + 0.5 - 240) / 270) * slope
        const up = ((y + 0.5 - 135) / 270) * slope
        const wanted = 0.18 / (1 + across ** 2 + up ** 2) ** 2
        near(found.data[(y * found.width + x) * found.channels], wanted, 0.003, `${x}, ${y}`)
      }
    })

    test('colours split along the way to the corner, and white stays white', () => {
      const found = of('dot')
      const middle = [0, 2].map((c) => {
        let [sum, x, y] = [0, 0, 0]
        for (let j = 0; j < 80; j++)
          for (let i = 0; i < 100; i++) {
            const v = found.data[(j * found.width + i) * found.channels + c]
            sum += v
            x += v * (i + 0.5)
            y += v * (j + 0.5)
          }
        return [x / sum, y / sum, sum]
      })
      const [red, blue] = middle
      const away = [41 - 240, 31 - 135]
      const corner = Math.hypot(240, 135)
      // Red and blue stand for the middle of their bands, three quarters of the whole range apart.
      const wanted = ((0.02 * 270 * Math.hypot(...away)) / corner) * 0.77
      const split = [red[0] - blue[0], red[1] - blue[1]]
      near(Math.hypot(...split), wanted, 0.08, 'distance')
      near(
        (split[0] * away[0] + split[1] * away[1]) / Math.hypot(...split),
        Math.hypot(...away) * Math.sign(split[0] * away[0]),
        0.01,
        'direction',
      )
      near(red[2], blue[2], 0.02, 'light')
      const flat = of('flat')
      for (const c of [0, 1, 2])
        near(flat.data[(8 * flat.width + 8) * flat.channels + c], 0.18, 0.001, 'white')
    })

    test('grain has the deviation of its setting, no other mean, and changes with the frame', () => {
      const about = (item: Picture) => {
        let [sum, squares] = [0, 0]
        const count = item.data.length / item.channels
        for (let i = 0; i < item.data.length; i += item.channels) {
          sum += item.data[i]
          squares += item.data[i] ** 2
        }
        return [sum / count, Math.sqrt(squares / count - (sum / count) ** 2)]
      }
      // Exposed by 1 / 1.2.
      const deviation = (light: number) => 0.1 * Math.sqrt((0.18 * light) / 1.2) * 1.2
      const [mean, spread] = about(of('grain'))
      near(mean, 0.18, 0.003, 'mean')
      near(spread, deviation(0.18), 0.04, 'deviation')
      const [darkMean, dark] = about(of('grain dark'))
      near(darkMean, 0.045, 0.005, 'mean of the dark')
      near(dark, deviation(0.045), 0.04, 'deviation in the dark')
      assert.ok(apart(of('grain'), of('grain', 2), [0, 0, ...small]) > 3)
    })

    test('equal frames give equal pictures', () => {
      assert.deepEqual(
        shots[backend].focused.map((item) => item.base64),
        shots[backend]['focused again'].map((item) => item.base64),
      )
    })
  })

test('both backends take the same photographs', () => {
  for (const name of Object.keys(jobs)) {
    const [a, b] = backends.map((backend) => unpack(shots[backend][name].at(-1)!))
    let [sum, whole] = [0, 0]
    for (let i = 0; i < a.data.length; i++) {
      sum += (a.data[i] - b.data[i]) ** 2
      whole += a.data[i] ** 2
    }
    assert.ok(Math.sqrt(sum / whole) < 3e-3, `${name}: ${Math.sqrt(sum / whole)}`)
  }
})
