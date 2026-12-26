import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { savePicture, unpack } from '../../tools/images'
import type { Camera, Vec3 } from '../../src/host'
import { rotate } from '../../src/host'
import { withGpuPage } from './harness'
import { sheet } from './pictures'
import type { Found, Job, Runs } from './temporal.entry'
import type { Backend, Shot, Size } from './temporal.kit'
import { driftAt, redAt, turn, view, walk } from './temporal.world'

const backends = ['webgpu', 'webgl2'] as const
const two: Size = [1, 2]
const last = { steady: 9 }
const jobs = {
  'one sample': { path: 'still' },
  still: { path: 'still', options: {}, ...last },
  'still again': { path: 'still', options: {}, ...last },
  'still without thin': { path: 'still', options: { thin: false }, ...last },
  'still 1.5x': { path: 'still', options: {}, scale: [2, 3], ...last },
  'still 1.7x': { path: 'still', options: {}, scale: [10, 17], ...last },
  'still 2x': { path: 'still', options: {}, scale: two, ...last },
  'stretched 1.5x': { path: 'still', scale: [2, 3] },
  'stretched 1.7x': { path: 'still', scale: [10, 17] },
  'stretched 2x': { path: 'still', scale: two },
  'slow one sample': { path: 'slow' },
  slow: { path: 'slow', options: {}, moments: [12, 40, 80] },
  'slow 2x': { path: 'slow', options: {}, scale: two },
  'slow stretched 2x': { path: 'slow', scale: two },
  turn: { path: 'turn', options: {} },
  'turn one sample': { path: 'turn' },
  ball: { path: 'ball', options: {} },
  'ball one sample': { path: 'ball' },
  'ball 2x': { path: 'ball', options: {}, scale: two },
  cut: { path: 'cut', options: {}, moments: [20, 40] },
  'cut without a jump': { path: 'restart', options: {}, moments: [20, 40] },
  dynamic: { path: 'dynamic', options: {}, ...last },
} satisfies Record<string, Job>

type Scope = { temporal: Runs }
const films = {} as Record<Backend, Found>
const parts = {} as Record<Backend, Record<string, Shot>>
const artifact = (name: string) =>
  fileURLToPath(new URL(`../../../../artifacts/rendering/p2/temporal-${name}.png`, import.meta.url))

before(async () => {
  await withGpuPage(fileURLToPath(new URL('./temporal.entry.ts', import.meta.url)), async (page) => {
    for (const backend of backends) {
      films[backend] = await page.evaluate(
        ([to, what, known]) => (globalThis as unknown as Scope).temporal.films(to, what, known),
        [backend, jobs, films.webgpu?.references ?? {}] as const,
      )
      parts[backend] = await page.evaluate(
        (to) => (globalThis as unknown as Scope).temporal.parts(to),
        backend,
      )
    }
  })
  const { images, references } = films.webgpu
  const save = (name: string, box: Parameters<typeof sheet>[1], zoom: number, ...shots: Shot[]) => {
    savePicture(artifact(name), sheet(shots.map(unpack), [0, 0, 480, 270], 1))
    savePicture(artifact(`${name}-crop`), sheet(shots.map(unpack), box, zoom))
  }
  // Reference, before and after, from left to right and down.
  const still = references['still 40']
  save('still', [60, 50, 120, 100], 5, still, images['one sample'], images.still)
  save(
    ...(['upscaling', [60, 50, 120, 100], 5, still] as const),
    ...[images['stretched 1.5x'], images['still 1.5x'], images['stretched 1.7x']],
    ...[images['still 1.7x'], images['stretched 2x'], images['still 2x']],
  )
  save(
    'moving-object',
    [190, 110, 200, 90],
    4,
    references['ball 40'],
    images['ball one sample'],
    images.ball,
  )
  save(
    ...(['slow-camera', [60, 120, 140, 60], 5, references['slow 40']] as const),
    ...[images['slow one sample'], images['slow 40'], images['slow 2x']],
  )
  const shown = ['plain level', 'plain fade', 'temporal level', 'temporal fade']
  save('levels', [190, 80, 100, 100], 5, ...shown.map((name) => parts.webgpu[name]))
})

const size = [480, 270] as const
/** UV of a point and 1 / its distance along the view, by the rules of a pinhole camera. */
function place({ position, rotation: [x, y, z, w], fov }: Camera, point: Vec3): Vec3 {
  const away = point.map((v, i) => v - position[i]) as unknown as Vec3
  const [right, up, back] = rotate([-x, -y, -z, w], away)
  const height = 2 * -back * Math.tan(fov / 2)
  return [0.5 + right / (height * (size[0] / size[1])), 0.5 - up / height, -1 / back]
}

/** Root mean square difference of two shots in steps of 1/255. */
function apart(a: Shot, b: Shot, scale = 255): number {
  const [x, y] = [unpack(a).data, unpack(b).data]
  let sum = 0
  for (let i = 0; i < x.length; i++) sum += (x[i] - y[i]) ** 2
  return Math.sqrt(sum / x.length) * scale
}

for (const backend of backends)
  describe(`temporal resolve on ${backend}`, () => {
    const of = (name: string) => films[backend].numbers[name]
    const below = (value: number, limit: number, what: string) =>
      assert.ok(value < limit, `${what}: ${value} is not below ${limit}`)

    test('a still picture comes near to many samples per pixel', (t) => {
      const [one, many] = [of('one sample'), of('still')]
      t.diagnostic(`error of 1 sample ${one.all.toFixed(2)}, of the resolve ${many.all.toFixed(2)}`)
      below(many.all, 0.68 * one.all, 'error')
      // Steps along wires and poles are what one sample cannot show at all.
      below(many.wires, 0.4 * one.wires, 'error of thin wires')
      below(many.flicker, 0.35, 'flicker')
    })

    test('thin wires stay whole, which takes the memory for them', () => {
      below(of('still').wires, 0.75 * of('still without thin').wires, 'error of wires')
      below(of('still 2x').wires, 3, 'error of wires at half size')
    })

    test('upscaling shows more than the frame that it starts from', (t) => {
      for (const [ratio, limit] of [
        ['1.5x', 0.62],
        ['1.7x', 0.55],
        ['2x', 0.5],
      ] as const) {
        const [plain, found] = [of(`stretched ${ratio}`), of(`still ${ratio}`)]
        t.diagnostic(`${ratio}: stretched ${plain.all.toFixed(2)}, temporal ${found.all.toFixed(2)}`)
        below(found.all, limit * plain.all, ratio)
        // Close to what the same resolve makes from all pixels.
        below(found.all, 1.35 * of('still').all, `${ratio} against native`)
        below(found.flicker, 0.6, `flicker at ${ratio}`)
        assert.ok(found.detail > 0.9 * found.wanted, `detail at ${ratio}`)
      }
    })

    test('a slow camera does not blur the picture more and more', (t) => {
      const [early, middle, late] = [12, 40, 80].map((frame) => of(`slow ${frame}`))
      t.diagnostic([early, middle, late].map((item) => item.detail.toFixed(2)).join(', '))
      assert.ok(late.detail > 0.97 * middle.detail && late.detail > 0.95 * late.wanted)
      below(late.all, 1.08 * early.all, 'error')
      below(middle.all, 0.75 * of('slow one sample').all, 'error against one sample')
      below(of('slow 2x').all, 0.65 * of('slow stretched 2x').all, 'error at half size')
      below(of('turn').all, 0.95 * of('turn one sample').all, 'error of a fast turn')
    })

    test('nothing follows a moving object', () => {
      // Where the ball has been, the picture is as good as where it never was.
      below(of('ball').trail, 1.05 * of('still').trail, 'error behind the ball')
      below(of('ball').all, 0.7 * of('ball one sample').all, 'error')
      below(of('ball 2x').trail, 1.3 * of('still 2x').trail, 'error at half size')
    })

    test('a cut leaves no trace', () => {
      // Bit for bit the same as if the camera had always been here.
      const { images } = films[backend]
      for (const frame of [20, 40])
        assert.equal(images[`cut ${frame}`].base64, images[`cut without a jump ${frame}`].base64)
      below(of('cut 40').all, 1.02 * of('still').all, 'error later')
    })

    test('the render size may change in every frame', () => {
      below(of('dynamic').all, 1.25 * of('still 1.5x').all, 'error')
      below(of('dynamic').flicker, 0.6, 'flicker')
    })

    test('equal frames give equal pictures', () => {
      assert.equal(films[backend].images.still.base64, films[backend].images['still again'].base64)
    })

    test('all pixels know how they moved', () => {
      const check = (name: string, now: Camera, then: Camera, points: readonly [Vec3, Vec3][]) => {
        const { data, width, channels } = unpack(parts[backend][name])
        for (const [here, there] of points) {
          const [a, b] = [place(now, here), place(then, there)]
          const [x, y] = [Math.floor(a[0] * size[0]), Math.floor(a[1] * size[1])]
          const found = data.slice((y * width + x) * channels, (y * width + x) * channels + 3)
          const wanted = [a[0] - b[0], a[1] - b[1], b[2]]
          // The middle of the pixel is up to half a pixel away from the point.
          ;[0, 1].forEach((c) =>
            assert.ok(
              Math.abs(found[c] - wanted[c]) * size[c] < 0.15,
              `${name} ${here}: ${found} is not ${wanted}`,
            ),
          )
          assert.ok(
            Math.abs(found[2] - wanted[2]) < 0.02 * wanted[2] + 1e-4,
            `${name} ${here}: distance`,
          )
        }
      }
      const still = (p: Vec3): [Vec3, Vec3] => [p, p]
      const ground = [still([0.5, 0, 2]), still([-2, 0, 0]), still([1, 0, -9])]
      // So far away that it is a direction: nothing draws there, and the camera alone moves it.
      const sky = still([-3e5, 2.5e5, -1e6])
      check('walk', walk(1).camera, walk(0).camera, [...ground, sky])
      check('turn', turn(1).camera, turn(0).camera, [...ground, sky])
      const front = (i: number): Vec3 => {
        const [x, y, z] = redAt(i)
        return [x, y, z + 0.5]
      }
      check('ball', view(), view(), [[front(1), front(0)], ...ground])
      // Vertices that a material moves.
      check('drift', view(), view(), [[driftAt(1 / 60), driftAt(0)], ...ground])
    })

    test('a noisy signal becomes its mean, and starts again where something was uncovered', (t) => {
      const { data, channels } = unpack(parts[backend].signal)
      let [sum, squares] = [0, 0]
      for (let i = 0; i < data.length; i += channels) {
        sum += data[i]
        squares += data[i] ** 2
      }
      const count = data.length / channels
      const deviation = Math.sqrt(squares / count - (sum / count) ** 2)
      t.diagnostic(`deviation ${deviation.toFixed(4)}, in theory ${(Math.sqrt(1 / 12) / 4).toFixed(4)}`)
      assert.ok(Math.abs(sum / count - 0.5) < 0.005)
      assert.ok(Math.abs(deviation / (Math.sqrt(1 / 12) / 4) - 1) < 0.06)
      const known = unpack(parts[backend]['known ball'])
      const at = (x: number, y: number) => known.data[(y * known.width + x) * known.channels]
      const [x, y] = place(view(), redAt(16)).map((v, i) => v * (size[i] ?? 1))
      const edge = Math.floor(x) - Math.ceil((0.5 / 6.5) * 320) - 1
      assert.ok(at(edge - 2, Math.floor(y)) <= 3, 'just uncovered')
      assert.ok(at(edge - 14, Math.floor(y)) < at(edge - 40, Math.floor(y)), 'uncovered for longer')
      assert.equal(at(Math.floor(x), Math.floor(y)), 16)
      assert.equal(at(440, 220), 16)
    })

    test('what a reactive mask covers keeps no history', () => {
      const { data, width, channels } = unpack(parts[backend].weight)
      const weight = (x: number) => data[(200 * width + x) * channels + 3]
      assert.ok(weight(100) < 2 && weight(380) > 8, `${weight(100)} ${weight(380)}`)
    })

    test('a change of the exposure does not change the picture', () => {
      const [a, b] = ['steady light', 'changed light'].map((name) => unpack(parts[backend][name]).data)
      let [change, whole] = [0, 0]
      for (let i = 0; i < a.length; i++) {
        change += Math.abs(a[i] - b[i])
        whole += a[i]
      }
      below(change / whole, 0.02, 'share of the light')
    })

    test('the dither between two levels of detail disappears', (t) => {
      const speckle = (name: string) => {
        const { data, width, channels } = unpack(parts[backend][name])
        // Differences of a pixel from its neighbours to both sides, inside of the ball.
        let sum = 0
        for (let y = 100; y < 160; y++)
          for (let x = 212; x < 268; x++) {
            const i = (y * width + x) * channels
            sum += Math.abs(data[i] - 0.5 * (data[i - channels] + data[i + channels]))
          }
        return (sum / (60 * 56)) * 255
      }
      const [before, after] = ['plain', 'temporal'].map((name) => speckle(`${name} fade`))
      const [smooth, resolved] = ['plain', 'temporal'].map((name) => speckle(`${name} level`))
      t.diagnostic([before, smooth, after, resolved].map((v) => v.toFixed(2)).join(', '))
      assert.ok(before > 2 * smooth, 'there is a dither to remove')
      below(after, 1.6 * resolved, 'what is left')
    })
  })

test('both backends resolve to the same pictures', () => {
  for (const name of Object.keys(films.webgpu.images)) {
    const found = apart(films.webgpu.images[name], films.webgl2.images[name])
    assert.ok(found < 0.1, `${name}: ${found}`)
  }
  for (const name of ['signal', 'known', 'plain fade', 'temporal fade'])
    assert.ok(apart(parts.webgpu[name], parts.webgl2[name], 1) < 0.05, name)
})
