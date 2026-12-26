import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { aces, agx, blackBody, encode, neutral, type Rgb } from '../post-reference'
import { backends, capture, difference, texel, type Picture } from './lighting.kit'
import { ground, share, size as bloomSize, spark } from './post-bloom.scene'
import { cutAt, frames, lightAt, options } from './post-exposure.scene'
import { tones } from './post-lut.scene'
import { colors, curves, rows } from './post-numbers.scene'

const near = (found: number, wanted: number, limit: number, what: string) =>
  assert.ok(Math.abs(found - wanted) <= limit, `${what}: ${found} is not ${wanted}`)
const luminance = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

for (const backend of backends)
  describe(`post passes on ${backend}`, () => {
    test('tone curves and grading give the published values', async () => {
      const [found] = await capture('post-numbers', backend, ['test.colors'])
      const row = (name: (typeof rows)[number]) =>
        colors.map((_, x) => texel(found, x, rows.indexOf(name)).slice(0, 3))
      const references = { agx, aces, neutral }
      for (const name of curves)
        row(name).forEach((value, x) => {
          // The curves of AgX ends between the steps of 32 bits, so 1e-3 is as good as it gets.
          references[name](colors[x]).forEach((wanted, c) =>
            near(value[c], wanted, 1e-3, `${name} ${colors[x]}`),
          )
        })
      const same = (
        name: (typeof rows)[number],
        change: (color: Rgb) => readonly number[],
        limit = 2e-3,
      ) =>
        row(name).forEach((value, x) => {
          const wanted = change(colors[x])
          wanted.forEach((v, c) => near(value[c], v, limit * Math.max(v, 0.01), `${name} ${colors[x]}`))
        })
      same('none', (color) => color)
      same('bright', (color) => color.map((v) => 2 * v))
      same('grey', (color) => [1, 1, 1].map(() => luminance(color)))
      // Above the linear foot of ACEScct a stop is a stop.
      row('stop').forEach((value, x) =>
        colors[x].forEach((v, c) => v > 0.0079 && near(value[c], 2 * v, 0.01 * v, `stop ${v}`)),
      )
      near(row('contrast')[3][0], 0.18, 2e-3, 'contrast of middle grey')
      near(row('contrast')[5][0], 0.18 * (1 / 0.18) ** 1.4, 0.05, 'contrast of white')
      const warm = row('warm')[3]
      assert.ok(warm[2] > warm[1] && warm[1] > warm[0], 'light of 3200 K as white makes grey blue')
      const light = blackBody(3200)
      assert.ok(light[0] > light[1] && light[1] > light[2])
      const tinted = row('tinted')[3]
      assert.ok(
        tinted[1] < tinted[0] && tinted[1] < tinted[2],
        'green light as white makes grey magenta',
      )
    })

    test('the table of the chain replaces it within a step of 8 bits', async () => {
      const pictures: Picture[] = []
      for (const name of ['post-ramp', 'post-ramp33', 'post-ramp65'])
        pictures.push(...(await capture(name, backend, ['frame'])))
      const [narrow, wide] = [1, 2].map((i) => difference(pictures[0], pictures[i]))
      assert.ok(narrow.mean < 0.6 && narrow.p99 <= 3, JSON.stringify(narrow))
      assert.ok(wide.mean < 0.3 && wide.p99 <= 2, JSON.stringify(wide))
    })

    test('a table changes the picture, and dithering keeps the mean between two steps', async () => {
      const [found] = await capture('post-lut', backend, ['frame'])
      const mean = [0, 1, 2].map((c) => {
        let sum = 0
        for (let i = 0; i < 128 * 128; i++) sum += found.data[i * found.channels + c]
        return (sum / 128 ** 2) * 255
      })
      const wanted = [tones[2], tones[0], 0.5 * tones[1]].map((v) => v * 255)
      // The table holds half floats, whose error near 0.7 is 0.06 steps.
      wanted.forEach((v, c) => near(mean[c], v, 0.08, `channel ${c}`))
      const steps = new Set(Array.from({ length: 128 }, (_, x) => found.data[x * found.channels + 1]))
      assert.ok(steps.size >= 2)
    })

    test('bloom moves light without making any', async () => {
      const [found] = await capture('post-bloom', backend, ['scene.resolved'])
      const at = (x: number, y: number) => texel(found, x, y)[0]
      let sum = 0
      for (let y = 0; y < bloomSize[1]; y++)
        for (let x = 0; x < bloomSize[0]; x++) sum += at(x, y) - ground
      near(sum / (spark - ground), 1, 0.01, 'light in the picture')
      near(at(4, 4), ground, 0.01, 'far from the light')
      near(at(256, 256) / spark, 1 - share, 0.03, 'the light itself')
      // The glow falls with distance, and nearly alike to all sides.
      const glow = (d: number) => [
        at(256 + d, 256),
        at(256 - d, 256),
        at(256, 256 + d),
        at(256, 256 - d),
      ]
      let before = Infinity
      for (const d of [3, 8, 16, 32]) {
        const values = glow(d).map((v) => v - ground)
        const [least, most] = [Math.min(...values), Math.max(...values)]
        assert.ok(most < before && least > 0.6 * most, `${d}: ${values}`)
        before = least
      }
    })

    test('the exposure follows the picture at its speed and jumps at a cut', async () => {
      const [found] = await capture('post-exposure', backend, ['test.record'], frames)
      let adapted = 0
      for (let frame = 0; frame < frames; frame++) {
        const [ev, metered, exposure] = texel(found, frame, 0)
        // The percentiles leave as much of the dark half as of the bright one.
        near(metered, lightAt(frame) + 1 + 3, 0.13, `metered in frame ${frame}`)
        const speed = metered > adapted ? options.brighten : options.darken
        const jumps = frame === 0 || frame === cutAt
        adapted = jumps ? metered : adapted + (metered - adapted) * (1 - Math.exp(-speed / 60))
        near(ev, adapted, 1e-3, `adapted in frame ${frame}`)
        near(exposure * 1.2 * 2 ** (ev - options.compensation), 1, 1e-4, 'exposure')
      }
    })
  })

test('the encoded picture of both backends is the same', async () => {
  const [a] = await capture('post-ramp', 'webgpu', ['frame'])
  const [b] = await capture('post-ramp', 'webgl2', ['frame'])
  const found = difference(a, b)
  assert.ok(found.max <= 1 && found.mean < 0.02, JSON.stringify(found))
  // The first colour, by hand.
  const hue = (0.5 / 128) * 2 * Math.PI
  const scale = 2 ** (-9 + 14 * (200.5 / 256))
  const color = [0, 2.1, 4.2].map(
    (shift) => (0.55 + 0.45 * Math.cos(hue + shift)) * scale,
  ) as unknown as Rgb
  agx(color).forEach((v, c) => near(texel(a, 200, 0)[c], encode(v), 1 / 255, `channel ${c}`))
})
