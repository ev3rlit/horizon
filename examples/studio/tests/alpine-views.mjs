// Pixel observations are taken in a separate browser session from timings.
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onLandscape } from './landscape-host.mjs'
import { positive, digest } from './landscape-metrics.mjs'
import { sites, layers, switches, alpineCase, heights, plotPose, surveyPose } from './alpine-cases.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'
import { patternMetrics } from './turf-pattern.mjs'

const settings = {
  width: positive('WIDTH', 1920, 480, 8192),
  height: positive('HEIGHT', 800, 200, 8192),
  gl: process.env.GL === '1',
}
const out = process.env.OUT ?? (settings.gl ? 'artifacts/alpine-gl' : 'artifacts/alpine')
await mkdir(out, { recursive: true })
const tests = [
  'examples/studio/tests/alpine-views.mjs',
  'examples/studio/tests/alpine-cases.mjs',
  'examples/studio/tests/alpine-observation.mjs',
  'examples/studio/tests/turf-pattern.mjs',
  'tests/pixels.mjs',
]
for (const dir of [
  'packages/engine/src',
  'src/three',
  'packages/scene/src',
  'examples/studio/assets/alpine',
  'examples/studio/assets/tundra',
  'examples/studio/worlds/relief',
  'examples/studio/worlds/relief/surround',
]) {
  for (const file of await readdir(dir, { withFileTypes: true }))
    if (file.isFile() && !file.name.startsWith('.')) tests.push(join(dir, file.name))
}
await onLandscape(settings, async ({ page, system, device, load, errors }) => {
  const evidence = { system, device, settings, sources: {}, worlds: {} }
  for (const f of tests) evidence.sources[f] = digest(await readFile(f))
  const save = () => writeFile(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n')
  for (const id of [...sites, 'rainline', '05-landmannalaugar']) {
    const document =
      (id === 'rainline' ? 'docs/references/worlds/' : 'examples/studio/worlds/') + id + '.json'
    const bytes = await readFile(document)
    const w = JSON.parse(bytes)
    const swiss = id === sites[0],
      norwegian = id === sites[1]
    const entry = (evidence.worlds[id] = { document, sha256: digest(bytes), shots: {}, pairs: {} })
    const path = (name) => join(out, id + '-' + name + '.png')
    const capture = async (name, key, control) => {
      const { image, ...meta } = await page.evaluate((k) => go.snapshot(k), key)
      assert.ok(meta.clearance > 0.2, 'camera too low ' + name)
      const buffer = Buffer.from(image, 'base64')
      await writeFile(path(name), buffer)
      assert.deepEqual(errors, [])
      entry.shots[name] = { key, sha256: digest(buffer), ...meta }
      if (control) await pair(control, name)
      return buffer
    }
    async function pair(a, b, repeat = false) {
      for (const k of ['pose', 'seconds'])
        assert.deepEqual(entry.shots[a][k], entry.shots[b][k], k + ' ' + a + ' ' + b)
      const observe = repeat ? compare : measureRGB
      return (entry.pairs[a + '__' + b] = observe(await readFile(path(a)), await readFile(path(b))))
    }
    const marks = w.bookmarks.map((b) => b.id)
    const views = swiss
      ? ['field', 'cushion', 'underleaf', 'heath', 'pass']
      : ['riverside', 'stones', 'reach', 'trail', 516, 'pass']
    const alternate = async (mode) => {
      const change = await load(alpineCase(w, mode), true)
      assert.ok(change.shared, 'unexpected rebuild ' + mode)
    }
    console.log('views', id)
    await load(w)
    for (const k of [0, 186, 396, 516, 720, ...marks]) await capture('hybrid-' + k, k)
    if (!swiss && !norwegian) {
      await capture('return', 0)
      await pair('hybrid-0', 'return', true)
      await save()
      continue
    }
    if (swiss) {
      const cuts = await page.evaluate(async (h) => {
        const { grassReach } = await import('/packages/engine/src/sward.ts')
        const { turfGrid } = await import('/packages/engine/src/turf.ts')
        const [a, b, c] = grassReach(47, innerHeight, h)
        const { leafCurveDistance } = await import('/src/three/alpine-herbs.ts')
        return {
          shoots: turfGrid.shoots,
          leaves: leafCurveDistance,
          fibres: turfGrid.fibres,
          body: turfGrid.near,
          flatten: turfGrid.far,
          blade: a,
          clump: b,
          fringe: c,
        }
      }, w.terrain.elevation.alpine.grassHeight)
      entry.cutScale = 0.0004
      const rows = Object.entries(cuts).map(([name, distance]) => ({
        name,
        distance,
        frames: [-1, 0, 1].map((i) => surveyPose(distance * (1 + i * entry.cutScale))),
      }))
      entry.cuts = await page.evaluate(async (rows) => {
        const { observeCuts } = await import('/examples/studio/tests/alpine-observation.mjs')
        return observeCuts(go, rows)
      }, rows)
      console.log(
        'LOD',
        entry.cuts.map((c) => [
          c.name,
          +c.distance.toFixed(2),
          +c.deltaY.toFixed(3),
          c.before.p99,
          c.after.p99,
        ]),
      )
      for (const c of entry.cuts) {
        assert.ok(c.sigma > 3 && Math.abs(c.deltaY) < 1 && Math.abs(c.deltaGreen) < 1, JSON.stringify(c))
      }
      for (const h of heights) await capture('hybrid-h' + h, surveyPose(h))
    }
    for (const motion of ['spin', 'walk', 'low']) {
      const frames = await page.evaluate((m) => go.motion(m, 13), motion)
      for (const i of motion === 'low' ? [6] : [0, 3, 6, 9, 12]) {
        await capture(motion + '-' + i, frames[i])
      }
    }
    // Verify the tile cache after a long jump and after a pose is restored
    // immediately in the same animation tick without a readback in between.
    for (const k of views.slice(0, 3)) {
      await page.evaluate(
        ([far, k]) => {
          go.patch(far, 2, 2)
          go.patch(k, 2, 2)
        },
        [720, k],
      )
      await capture('return-' + k, k)
      await pair('hybrid-' + k, 'return-' + k, true)
    }
    await save()
    const variants = swiss
      ? [...layers.slice(0, -1), ...switches]
      : [
          'mineral',
          'instanced',
          'surface',
          'trace',
          'coarse',
          'straight',
          'cards',
          'unculled',
          'perVertex',
          'fullSky',
          'noReflection',
        ]
    for (const mode of variants) {
      if (settings.gl && ['perVertex', 'unculled', 'unshadowed', 'fullSky'].includes(mode)) continue
      await alternate(mode)
      const keys = swiss && mode === 'periodic' ? ['cushion', 'field', 'pass'] : views
      for (const k of keys) await capture(mode + '-' + k, k, 'hybrid-' + k)
      if (swiss && ['instanced', 'trace'].includes(mode)) {
        for (const h of heights) await capture(mode + '-h' + h, surveyPose(h), 'hybrid-h' + h)
      }
      if (swiss && mode === 'mineral') {
        const bare = alpineCase(w, mode)
        bare.meadows = []
        await load(bare, true)
        await capture('unseeded', 'cushion')
        await pair('mineral-cushion', 'unseeded', true)
      }
      if (['unculled', 'perVertex'].includes(mode))
        for (const k of keys) {
          const pair = entry.pairs['hybrid-' + k + '__' + mode + '-' + k]
          assert.ok(
            pair.mean < 0.1 && pair.p99 <= 2,
            id + ' ' + mode + ' ' + k + ' ' + JSON.stringify(pair),
          )
        }
      if (swiss && mode === 'trace')
        for (const h of [345, 510]) {
          const pair = entry.pairs['hybrid-h' + h + '__trace-h' + h]
          assert.ok(pair.mean < 0.1 && pair.p99 <= 2, JSON.stringify(pair))
        }
      console.log(
        ' ',
        mode,
        'largest p99',
        Math.max(...keys.map((k) => entry.pairs['hybrid-' + k + '__' + mode + '-' + k].p99)),
      )
      await save()
    }
    if (swiss) {
      for (const [a, b] of [
        ['mineral', 'surface'],
        ['surface', 'body'],
        ['body', 'shell'],
        ['shell', 'trace'],
        ['body', 'trace'],
      ]) {
        for (const k of ['cushion', 'underleaf', 'field']) await pair(a + '-' + k, b + '-' + k)
      }
      entry.pattern = {}
      for (const mode of ['singleTile', 'scatterTiles']) {
        await load(alpineCase(w, mode), true)
        const img = await capture(mode, plotPose(settings.width, settings.height))
        entry.pattern[mode] = patternMetrics(img)
      }
      await pair('singleTile', 'scatterTiles')
      const { singleTile, scatterTiles } = entry.pattern
      const peak = (pair) => Math.max(...pair.map((s) => s.r))
      for (const k of ['fine', 'wide'])
        assert.ok(peak(scatterTiles[k]) < peak(singleTile[k]) * 0.6, JSON.stringify(entry.pattern))
      assert.ok(scatterTiles.rms > singleTile.rms * 0.8)
      console.log('tiling', entry.pattern)
    }
    await load(w)
    for (const k of views.slice(0, 3)) {
      await capture('reload-' + k, k)
      await pair('hybrid-' + k, 'reload-' + k, true)
    }
    await save()
  }
})
