// Recompute the report from saved receipts. With --bundle, also check the current source build.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const data = (path) => JSON.parse(readFileSync(new URL(path + '.json', import.meta.url)))
const sum = (a) => a.reduce((s, x) => s + x, 0)
const observations = data('observations')
const pixels = sum(observations.views.map((v) => v.size[0] * v.size[1]))
assert.equal(observations.views.length, 5)
assert.equal(observations.still.paths, pixels * 2 * 256)
assert.equal(observations.motion.paths, pixels * 2 * 256 * 2 * 6)
for (const v of observations.views) {
  assert.deepEqual(v.revisions, [1, 1, 1, 2, 3, 3])
  assert.deepEqual(v.programCounts, [1, 2, 2, 2, 2, 3])
  assert.equal(v.cutBuilds, 1)
}
const bundles = new Map()
for (const api of ['webgpu', 'webgl2']) {
  for (const { id, frame, hits, selections } of data('lattice').frames) {
    const baseline = data('../receivers').frames.find((f) => f.id === id)
    assert.deepEqual(frame, baseline.frame)
    for (const key of ['base', 'obb', 'rankedBase', 'rankedObb']) {
      const row = selections[key]
      assert.equal(row.positive + row.outside + row.normalRejected, hits)
      for (const field of ['positive', 'atLeast08'])
        assert.equal(row[field], baseline.variants[key][field])
    }
    const [r, s] = ['receiver', 'split'].map((mode) => {
      const x = data(mode + '/' + api + '-' + id)
      assert.deepEqual(
        [x.api, x.id, x.size, x.source, x.key, x.time, x.errors],
        [api, id, frame.size, frame.sourceKey, frame.viewKey, 7.68, []],
      )
      assert.equal(x.bundle, bundles.get(mode) ?? x.bundle)
      bundles.set(mode, x.bundle)
      return x
    })
    assert.equal(r.count, 240)
    assert.equal(Object.keys(r.grids).length, 6)
    for (const size of Object.values(r.grids)) assert.deepEqual(size, frame.size)
    assert.equal(sum(Object.values(r.decisions)), r.count)
    assert.equal(r.admitted, r.decisions.ready)
    const cells = Math.floor(r.admitted / 10)
    assert.deepEqual(r.changes.at(-1), { step: 239, state: [16, cells, cells, 0] })
    assert.deepEqual(r.changes[0], { step: 0, state: [16, 0, 0, 0] })
    const first = r.changes.find((x) => x.state[2] > 0).step
    const bound = sum(
      r.changes.map(({ step, state }, i) => (state[2] ? (r.changes[i + 1]?.step ?? r.count) - step : 0)),
    )
    assert.equal(bound, r.bound)
    const positive = sum(r.table.positive)
    assert.equal(sum(Object.values(r.dominant)), positive)
    assert.equal(sum(r.table.zero) + positive, r.visible)
    assert(r.high <= positive && r.high > 0 === r.peak >= 0.8)
    assert.equal(s.stable, true)
    assert.deepEqual(s.columns, ['both-none', 'reflection-none', 'diffuse-none', 'both-reflection'])
    const changed = s.groups.zero[0]
    assert(changed > 0)
    assert.deepEqual(s.groups.zero, [changed, changed, 0, 0])
    console.log(api, id, {
      first,
      bound,
      cells,
      positive,
      high: r.high,
      indirect: r.table.zero[1] + r.table.positive[1],
      splitCells: s.cells.length,
      reflectionOnlyAtZero: changed,
    })
  }
  for (const mode of ['distance', 'moments']) {
    const x = data('chamber/' + api + '-' + mode)
    assert.deepEqual([x.api, x.mode, x.size, x.errors, x.reset], [api, mode, [1920, 1080], [], false])
    const t = x.result
    const [on, off, closedOn, closedOff, repeated] = t.log.map((f) => f.meanIndirect)
    assert.deepEqual(
      [t.light, t.blocked, t.noise],
      [Math.abs(on - off), Math.abs(closedOn - closedOff), Math.abs(on - repeated)],
    )
    assert(t.light > t.noise && t.ratio === t.blocked / t.light && t.ratio <= 0.05)
  }
}
if (process.argv.includes('--bundle')) {
  const { build } = await import('vite')
  for (const [mode, digest] of bundles) {
    const result = await build({
      configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
      logLevel: 'error',
      build: {
        write: false,
        rollupOptions: {
          input: resolve(import.meta.dirname, mode + '-browser.mjs'),
          output: { entryFileNames: 'probe.js' },
        },
      },
    })
    const bytes = result.output.find((x) => x.fileName === 'probe.js').code
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      digest,
      mode + ' source bundle changed',
    )
  }
}
console.log(
  'Five observations, four receiver runs, four lobe comparisons, four wall measurements checked.',
)
