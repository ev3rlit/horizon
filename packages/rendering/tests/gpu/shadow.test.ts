import assert from 'node:assert/strict'
import { before, describe, test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Vec3 } from '../../src/host'
import { difference, savePicture, unpack, type Picture } from '../../tools/images'
import { withGpuPage } from './harness'
import type { Backend, Run, Scope } from './shadow.entry'
import {
  crumbCamera,
  elevations,
  experiments,
  grids,
  hazySun,
  lamps,
  panelLamp,
  rollingFrames,
  wanderFrames,
} from './shadow.experiments'
import { probeSize } from './shadow.kit'
import {
  camera,
  crumbs,
  contactReference,
  lampVisibility,
  panelVisibility,
  shapes,
  toward,
  unit,
  visibility,
} from './shadow.world'

const backends = ['webgpu', 'webgl2'] as const
const results = {} as Record<Backend, Record<string, Run>>
const shot = (backend: Backend, name: string, id: string): Picture =>
  unpack(results[backend][name].shots[id])
const artifact = (name: string) =>
  fileURLToPath(new URL(`../../../../artifacts/rendering/p1/shadow-${name}.png`, import.meta.url))

before(async () => {
  await withGpuPage(fileURLToPath(new URL('./shadow.entry.ts', import.meta.url)), async (page) => {
    for (const backend of backends) {
      results[backend] = {}
      for (const name of Object.keys(experiments))
        results[backend][name] = await page.evaluate(
          ([to, what]) => (globalThis as unknown as Scope).shadows(to, what),
          [backend, name] as const,
        )
    }
  })
})

const gridPoints = (name: keyof typeof grids): Vec3[] => {
  const { center, width } = grids[name]
  const at = (n: number) => ((n + 0.5) / probeSize - 0.5) * width
  return Array.from({ length: probeSize ** 2 }, (_, i) => [
    center[0] + at(i % probeSize),
    0,
    center[2] + at(Math.floor(i / probeSize)),
  ])
}
/** The visibility that cast rays give at every point of a grid. */
const references = new Map<string, Float32Array>()
function reference(name: keyof typeof grids, radius: number): Float32Array {
  const key = `${name} ${radius}`
  if (!references.has(key))
    references.set(
      key,
      Float32Array.from(gridPoints(name), (p) => visibility(shapes, p, toward, radius)),
    )
  return references.get(key)!
}
/** Compares a grid with cast rays, and counts points that are wrong though nothing changes there.
 * `width` compares the areas in half shadow, which a few penumbrae among many plain points need. */
function against(t: TestContext, found: Picture, wanted: Float32Array, label: string, channel = 0) {
  let [sum, wrong, plain, all] = [0, 0, 0, 0]
  const half = [0, 0]
  for (let y = 1; y < probeSize - 1; y++)
    for (let x = 1; x < probeSize - 1; x++) {
      const i = y * probeSize + x
      if (Number.isNaN(wanted[i])) continue
      const error = Math.abs(found.data[i * 4 + channel] - wanted[i])
      sum += error
      ;[found.data[i * 4 + channel], wanted[i]].forEach((v, k) => (half[k] += v * (1 - v)))
      all++
      const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => wanted[i + dy * probeSize + dx]))
      if (Math.max(...around) !== Math.min(...around)) continue
      plain++
      if (error > 0.1) wrong++
    }
  const mean = sum / all
  const width = half[0] / half[1]
  t.diagnostic(
    `${label}: mean error ${mean.toFixed(4)}, ${wrong} of ${plain} plain points wrong, penumbra ${width.toFixed(2)}`,
  )
  return { mean, wrong: wrong / plain, width }
}

for (const backend of backends)
  describe(backend, () => {
    test('shadows lie where cast rays say', (t) => {
      for (const name of ['near', 'middle', 'far'] as const) {
        const { mean, wrong } = against(
          t,
          shot(backend, name, '1 test.probe'),
          reference(name, 0.004654),
          name,
        )
        assert.ok(mean < 0.02 && wrong < 0.002, `${name} ${mean} ${wrong}`)
      }
    })
    test('penumbrae are as wide as the disc of the sun makes them', (t) => {
      const found = shot(backend, 'near hazy', '1 test.probe')
      const { mean, wrong, width } = against(t, found, reference('near', hazySun), 'hazy')
      assert.ok(mean < 0.01 && wrong < 0.01, `${mean} ${wrong}`)
      assert.ok(Math.abs(width - 1) < 0.15, `${width}`)
      const show = (name: string, data: Picture) =>
        savePicture(artifact(`${backend}-${name}`), data, ([v]) => [v, v, v])
      show('penumbra', found)
      if (backend === 'webgpu')
        show('penumbra-cast', {
          width: probeSize,
          height: probeSize,
          channels: 1,
          data: reference('near', hazySun),
        })
    })
    test('a plain that nothing shades is lit everywhere, also under a low sun', (t) => {
      for (const degrees of elevations) {
        const mask = shot(backend, `plain ${degrees}`, '1 lighting.shadow')
        let darkest = 1
        for (let i = 0; i < mask.data.length; i += 4) darkest = Math.min(darkest, mask.data[i])
        t.diagnostic(`${degrees} degrees: darkest pixel ${darkest}`)
        assert.equal(darkest, 1, `${degrees}`)
        const grid = shot(backend, `plain ${degrees}`, '1 test.probe')
        for (let i = 0; i < grid.data.length; i += 4) assert.equal(grid.data[i], 1, `${degrees} ${i}`)
      }
    })
    test('a roof of 1200 m, whose corners are far beyond the map, shades all beneath it', () => {
      const found = shot(backend, 'roof', '1 test.probe')
      for (let i = 0; i < found.data.length; i += 4) assert.ok(found.data[i] < 1e-5, `${i / 4}`)
    })
    test('ground far below the maps of near cascades gets its light from the next one', (t) => {
      const [open, roofed] = ['valley', 'valley roofed'].map((name) =>
        shot(backend, name, '1 test.probe'),
      )
      const cascades = new Set<number>()
      let [dark, leak] = [0, 0]
      for (let i = 0; i < open.data.length; i += 4) {
        cascades.add(open.data[i + 1])
        dark = Math.max(dark, 1 - open.data[i])
        leak = Math.max(leak, roofed.data[i])
      }
      t.diagnostic(`cascades ${[...cascades]}, darkest ${dark}, brightest under a roof ${leak}`)
      assert.ok(cascades.has(3) && cascades.size > 1, 'the border between two cascades is in view')
      assert.ok(dark < 1e-5 && leak < 1e-5, `${dark} ${leak}`)
    })
    test('shadows do not swim while the camera creeps and turns', (t) => {
      for (const name of ['wander', 'wander soft']) {
        const first = shot(backend, name, '0 test.probe')
        let [compared, changed, worst] = [0, 0, 0]
        for (let frame = 1; frame < wanderFrames; frame++) {
          const now = shot(backend, name, `${frame} test.probe`)
          for (let i = 0; i < now.data.length; i += 4) {
            // The same cascade alone has to answer in both frames.
            if (now.data[i + 1] !== first.data[i + 1]) continue
            if (now.data[i + 2] < 1 || first.data[i + 2] < 1) continue
            compared++
            const change = Math.abs(now.data[i] - first.data[i])
            worst = Math.max(worst, change)
            if (change > 0.02) changed++
          }
        }
        t.diagnostic(`${name}: ${compared} comparisons, ${changed} changed, by ${worst} at most`)
        assert.ok(compared > 50000, `${compared}`)
        // A map that moved by whole texels is not quite the same map: rounding puts a corner of a
        // caster into the next 1/256 of a texel, and one texel in a million at an edge flips. That is
        // one step in one place, while a map off the grid changes every edge.
        assert.ok(changed / compared < 5e-4 && worst < 0.13, `${changed} ${worst}`)
      }
    })
    test('maps that were kept are equal to maps drawn now', (t) => {
      const last = rollingFrames - 1
      for (const layer of [0, 1, 2, 3]) {
        const id = `${last} shadow.cascades@${layer}`
        const { max } = difference(shot(backend, 'cached', id), shot(backend, 'fresh', id), { unit: 1 })
        assert.equal(max, 0, `cascade ${layer}`)
      }
      const drawn = (name: string) =>
        results[backend][name].metrics.reduce(
          (sum, item) => sum + item['render.shadow.cascades.drawn'],
          0,
        )
      t.diagnostic(`cascades drawn: ${drawn('cached')} with a cache, ${drawn('fresh')} without`)
      assert.equal(drawn('fresh'), rollingFrames * 4)
      assert.ok(drawn('cached') < rollingFrames * 2)
    })
    test('lamps cast shadows where rays say, sharp and soft', (t) => {
      for (const [name, lamp] of Object.entries(lamps)) {
        const found = shot(backend, name, '1 test.probe')
        const ground = gridPoints('near')
        // The spot light says nothing about points outside of its cone.
        const counts = (p: Vec3) => {
          if (lamp.kind !== 'spot') return true
          const away = unit(p.map((v, i) => v - lamp.position[i]) as unknown as Vec3)
          return away.reduce((sum, v, i) => sum + v * lamp.direction[i], 0) > Math.cos(lamp.outer)
        }
        const wanted = Float32Array.from(ground, (p) =>
          counts(p) ? lampVisibility(shapes, p, lamp) : NaN,
        )
        const { mean, wrong, width } = against(t, found, wanted, name, 3)
        assert.ok(mean < 0.03 && wrong < 0.01, `${name} ${mean} ${wrong}`)
        // The others shine from a point, which has no penumbra.
        if (name === 'bulb') assert.ok(Math.abs(width - 1) < 0.15, `${width}`)
        savePicture(artifact(`${backend}-${name}`), shot(backend, name, '1 display.color'))
        if (name !== 'point') continue
        savePicture(
          artifact(`${backend}-${name}-atlas`),
          shot(backend, name, '1 shadow.atlas'),
          ([v]) => (v ? [v ** 0.3, v ** 0.3, v ** 0.3] : [0.1, 0.2, 0.5]),
        )
      }
    })
    test('rectangles cast shadows as rays to all of their surface do', (t) => {
      for (const [name, most, narrowest] of [
        ['panel', 0.015, 0.85],
        ['tube', 0.015, 0.75],
        ['long', 0.03, 0.5],
      ] as const) {
        const lamp = panelLamp(name)
        const lights = (p: Vec3) =>
          p.reduce((sum, v, i) => sum + (v - lamp.position[i]) * lamp.direction[i], 0) > 0
        const wanted = Float32Array.from(gridPoints('near'), (p) =>
          lights(p) ? panelVisibility(shapes, p, lamp) : NaN,
        )
        const found = shot(backend, name, '1 test.probe')
        const { mean, wrong, width } = against(t, found, wanted, name, 3)
        savePicture(artifact(`${backend}-${name}`), shot(backend, name, '1 display.color'))
        assert.ok(mean < most && wrong < 0.002, `${name} ${mean} ${wrong}`)
        assert.ok(width > narrowest && width < 1.15, `${name} ${width}`)
      }
    })
    test('contact shadows darken what rays find dark, and nothing else', (t) => {
      savePicture(artifact(`${backend}-crumbs`), shot(backend, 'crumbs', '1 display.color'))
      savePicture(
        artifact(`${backend}-crumbs-mask`),
        shot(backend, 'crumbs', '1 lighting.shadow'),
        ([sun, contact]) => [sun, sun * contact, sun * contact],
      )
      for (const [name, things, view] of [
        ['crumbs', crumbs, crumbCamera],
        ['picture', shapes, camera()],
      ] as const) {
        const { near, open } = contactReference(things, view)
        const mask = shot(backend, name, '1 lighting.shadow')
        const found = [0, 0]
        for (const i of near) if (mask.data[i * 4] * mask.data[i * 4 + 1] < 0.5) found[0]++
        for (const i of open) if (mask.data[i * 4 + 1] < 0.9) found[1]++
        t.diagnostic(`${name}: ${found[0]} of ${near.length} dark, ${found[1]} of ${open.length} open`)
        assert.ok(near.length > 50 && found[0] / near.length > 0.8, `${name} ${found[0]}`)
        assert.ok(found[1] / open.length < 5e-4, `${name} ${found[1]}`)
      }
    })
    test('tiles that were kept are equal to tiles drawn now', (t) => {
      const last = rollingFrames - 1
      for (const id of ['shadow.atlas', 'test.probe']) {
        const [kept, fresh] = ['lamp cached', 'lamp fresh'].map((name) =>
          shot(backend, name, `${last} ${id}`),
        )
        assert.equal(difference(kept, fresh, { unit: 1, channels: kept.channels }).max, 0, id)
      }
      const drawn = (name: string) =>
        results[backend][name].metrics.reduce((sum, item) => sum + item['render.shadow.tiles.drawn'], 0)
      t.diagnostic(`tiles drawn: ${drawn('lamp cached')} with a cache, ${drawn('lamp fresh')} without`)
      assert.equal(drawn('lamp fresh'), rollingFrames * 6)
      assert.ok(drawn('lamp cached') < rollingFrames * 3)
    })
    test('a crowd of lamps shares a small atlas', () => {
      savePicture(artifact(`${backend}-crowd`), shot(backend, 'crowd', '15 display.color'))
      savePicture(
        artifact(`${backend}-crowd-atlas`),
        shot(backend, 'crowd', '15 shadow.atlas'),
        ([v]) => (v ? [v ** 0.3, v ** 0.3, v ** 0.3] : [0.1, 0.2, 0.5]),
      )
    })
    test('passes that ask the slot get what the mask holds', (t) => {
      const found = difference(
        shot(backend, 'with mask', '1 display.color'),
        shot(backend, 'without mask', '1 display.color'),
      )
      t.diagnostic(JSON.stringify(found))
      // Only the noise in the penumbrae differs, which the mask smooths. A shadow in another place
      // would change about 60 steps over whole areas.
      assert.ok(found.mean < 0.5 && found.p99 < 20, JSON.stringify(found))
    })
    test('the mask at half the width and height keeps the edges of objects', (t) => {
      const half = shot(backend, 'half mask', '1 display.color')
      const found = difference(shot(backend, 'with mask', '1 display.color'), half)
      t.diagnostic(JSON.stringify(found))
      savePicture(artifact(`${backend}-half-mask`), half)
      // Something changes, or the lever would do nothing, but only at the edges of shadows.
      assert.ok(found.mean > 0 && found.mean < 1 && found.p99 < 40, JSON.stringify(found))
    })
    test('the picture', () => {
      savePicture(artifact(`${backend}-shapes`), shot(backend, 'picture', '1 display.color'))
      savePicture(
        artifact(`${backend}-mask`),
        shot(backend, 'picture', '1 lighting.shadow'),
        ([sun, contact]) => [sun, sun * contact, sun * contact],
      )
    })
  })

test('both backends draw the same shadows', (t) => {
  for (const [name, id] of [
    ['picture', '1 display.color'],
    ['picture', '1 lighting.shadow'],
    ['cached', `${rollingFrames - 1} display.color`],
  ]) {
    const found = difference(shot('webgpu', name, id), shot('webgl2', name, id))
    t.diagnostic(`${name} ${id}: ${JSON.stringify(found)}`)
    assert.ok(found.mean < 0.2, `${name} ${id} ${JSON.stringify(found)}`)
  }
})
