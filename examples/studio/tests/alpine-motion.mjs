// Revisit the largest residuals of the recorded lift. Isolate time from
// perspective at native pixel scale, then repeat the identical draw.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { onLandscape } from './landscape-host.mjs'
import { alpineCase } from './alpine-cases.mjs'
import { digest } from './landscape-metrics.mjs'
const root = process.env.OUT ?? 'artifacts/alpine-ascent'
const json = async (name) => JSON.parse(await readFile(join(root, name), 'utf8'))
const audit = await json('audit.json'),
  motion = await json('motion.json')
const bytes = await readFile('examples/studio/worlds/' + motion.id + '.json')
assert.equal(digest(bytes), audit.sha256)
const original = JSON.parse(bytes)
const { width, height } = motion
const indices = [audit.modes.hybrid.worst.i, audit.modes.instanced.worst.i]
const rows = indices.map((i) =>
  motion.versions.hybrid.frames.slice(i - 1, i + 1).map(({ frame, pose }) => ({ frame, pose })),
)
const observations = {}
await onLandscape({ width, height }, async ({ load, page, device, system, errors }) => {
  for (const layer of [
    'instanced',
    'surface',
    'body',
    'shell',
    'trace',
    'coarse',
    'straight',
    'hybrid',
  ]) {
    await load(alpineCase(original, layer), layer !== 'instanced')
    const records = await page.evaluate((pairs) => {
      function diff(a, b) {
        let sum = 0,
          max = 0,
          changed = 0,
          count = 0
        const bins = new Uint32Array(256)
        for (let i = 0; i < a.length; i += 4)
          for (let c = 0; c < 3; c++) {
            const value = Math.abs(a[i + c] - b[i + c])
            if (value) changed++
            bins[value]++
            sum += value
            max = Math.max(value, max)
            count++
          }
        let p99 = 0,
          total = bins[0]
        while (total < count * 0.99 && p99 < 255) total += bins[++p99]
        return { mean: +(sum / count).toFixed(7), p99, max, changed }
      }
      const sample = (k) => go.patch(k, 320, 180)
      return pairs.map(([a, b]) => {
        const base = sample(a)
        const time = sample({ ...a, frame: b.frame })
        const camera = sample({ ...b, frame: a.frame })
        const both = sample(b)
        const still = sample(b)
        const later = Array.from({ length: 5 }, () => diff(still, sample(b)))
        // Is a repeatable defect tied to the variant, the time step, or the
        // first draws while a new set of materials reaches the pipeline?
        const steady = []
        for (let j = 0; j < 8; j++) {
          sample(a)
          const moved = sample(b)
          const held = sample(b)
          steady.push({ pass: j + 1, repeat: diff(moved, held), settled: diff(held, sample(b)) })
        }
        return {
          frame: b.frame,
          time: diff(base, time),
          camera: diff(base, camera),
          combined: diff(base, both),
          repeat: diff(both, still),
          later,
          steady,
        }
      })
    }, rows)
    assert.deepEqual(errors, [])
    for (const row of records) {
      const all = [row.repeat, ...row.later, ...row.steady.flatMap((s) => [s.repeat, s.settled])]
      const peak = Math.max(...all.map((r) => r.max))
      const changed = all.filter((r) => r.changed)
      if (peak)
        console.log(
          layer,
          row.frame,
          'changed',
          changed.length,
          'peak',
          peak,
          'max channels',
          Math.max(...all.map((r) => r.changed)),
        )
    }
    observations[layer] = records
    console.log(
      layer,
      records.map(({ time, camera, combined }) => [time.mean, camera.mean, combined.mean]),
    )
  }
  await writeFile(
    join(root, 'isolation.json'),
    JSON.stringify(
      { system, device, width, height, id: motion.id, sha256: motion.document, rows, observations },
      null,
      2,
    ) + '\n',
  )
  for (const rows of Object.values(observations))
    for (const row of rows) {
      // Preserve all outliers, including the single-channel maximum, in
      // isolation.json. The visible error budget is the same as pixels.mjs.
      for (const r of [row.repeat, ...row.later, ...row.steady.flatMap((s) => [s.repeat, s.settled])]) {
        assert.ok(r.mean <= 0.5 && r.p99 <= 3)
      }
    }
})
