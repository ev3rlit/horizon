// Compare only complete diagnostic jobs. Never splice timing fragments,
// substitute a still film, or infer 720 quality observations from six.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fixture, hash, policies } from '../03/collect.mjs'
import { dist } from './ledger.mjs'
import { fingerprint } from './build.mjs'

const R = JSON.parse(
  readFileSync(
    new URL(
      '../../../../rendering/precomputed-lighting/evidence/04/b0/moving-films.json',
      import.meta.url,
    ),
  ),
)
const points = [0, 1, 2, 119, 359, 719]
const names = {
  start: ['cold', 'revisit'],
  end: ['edit', 'undo'],
  all: ['cold', 'revisit', 'edit', 'undo'],
  change: ['edit', 'undo'],
}
export function checkMotion(r, build) {
  const v = fixture.views.find((x) => x.id === r.id)
  assert.deepEqual(r.errors, [])
  assert.equal(r.timeout, false)
  assert.equal(r.build, build)
  assert.match(r.adapter, /Apple M1 Max/)
  assert(['webgpu', 'webgl2'].includes(r.api))
  assert(['A', 'B', 'V'].includes(r.variant))
  assert.deepEqual(r.size, v.size)
  assert.deepEqual(r.diagnostic.original.length, 64)
  assert.notEqual(r.diagnostic.original, r.diagnostic.withCallback)
  const parts = names[r.slice] ?? [r.slice]
  assert.deepEqual(r.phases, r.slice === 'end' ? ['revisit', ...parts] : parts)
  assert.equal(r.ledger.length, 720 * r.phases.length)
  assert.equal(r.records.length, parts.length * points.length)
  const ref = R.views.find((x) => x.id === v.id).observations
  let last = -1,
    epoch
  for (const [n, row] of r.ledger.entries()) {
    const [phase, i, source, view, t, e, sub] = row
    const expected = r.phases[Math.floor(n / 720)]
    assert(phase === expected && i === n % 720 && t === i / 60, 'phase, index or time')
    assert.equal(source, v.source[expected === 'edit' ? 1 : 0], 'unmatched light edit')
    assert.match(view, /^[a-f0-9]{64}$/)
    epoch ??= e
    assert(epoch === e && Number.isSafeInteger(sub) && sub > last, 'duplicate or foreign submission')
    last = sub
  }
  for (const [n, x] of r.records.entries()) {
    const phase = parts[Math.floor(n / 6)],
      i = points[n % 6]
    assert.equal(x.phase, phase)
    assert.equal(x.i, i)
    const films = ref.filter((a) => a.index === i && a.phase === (phase === 'edit' ? 'edit' : 'cold'))
    assert.deepEqual(
      films.map((a) => a.seed),
      [1306, 1879],
    )
    assert.deepEqual(
      x.reference,
      films.map((a) => a.record),
    )
    for (const f of films) {
      assert.deepEqual(x.frame, f.frame, 'different time or camera')
      assert.equal(f.paths, v.size[0] * v.size[1] * 256)
      assert.equal(x.regions.full.valid, f.hits, 'lost denominator')
    }
    const row = r.ledger[r.phases.indexOf(phase) * 720 + i]
    assert.deepEqual(row.slice(2, 7), [
      x.frame.sourceKey,
      x.frame.viewKey,
      x.frame.time,
      x.stats.epoch,
      x.stats.submitted,
    ])
    assert.equal(x.independent, r.variant === 'V')
    assert.equal(x.stats.pipeline, policies[r.variant])
    assert.equal(x.stats.policy, policies[r.variant])
    assert.equal(x.outside, 0, 'layer closure')
    assert.match(x.packed, /^[a-f0-9]{64}$/)
    assert.deepEqual(Object.keys(x.regions).sort(), ['full', ...Object.keys(v.roi)].sort())
    for (const s of Object.values(x.regions)) {
      assert(s.high >= 0 && s.high <= s.positive && s.missing >= 0 && s.missing + s.positive <= s.valid)
      for (const z of [s.total, s.indirect])
        assert(z.den > 0 && z.noise >= 0 && z.error >= 0 && Number.isFinite(z.den + z.error + z.noise))
    }
  }
  return r.records
}
function main(label, base = label) {
  const path = join(import.meta.dirname, 'movement', label)
  const build = fingerprint(
    join('artifacts/virtualized-gi', base === 'V0' ? '03/20261231-v0' : '04/' + base, 'standalone'),
  )
  const records = new Map(),
    jobs = []
  for (const file of readdirSync(path)
    .filter((n) => n.endsWith('.json.gz'))
    .sort()) {
    const bytes = readFileSync(join(path, file))
    const r = JSON.parse(gunzipSync(bytes))
    const { id, api, slice, variant, diagnostic } = r
    const job = {
      file,
      sha256: hash(bytes),
      id,
      api,
      slice,
      variant,
      diagnostic,
      rows: r.ledger?.length ?? 0,
      samples: r.records.length,
      errors: r.errors.slice(),
    }
    jobs.push(job)
    let accepted
    try {
      accepted = checkMotion(r, build)
    } catch (e) {
      job.rejected = true
      if (!job.errors.length) job.errors.push(e.message.slice(0, 420))
      continue
    }
    for (const x of accepted) {
      const key = [id, api, x.phase, x.i].join('/')
      const group = records.get(key) ?? { id, api, phase: x.phase, i: x.i }
      assert(!group[variant], 'a sample has two sources')
      group[variant] = { ...x, file }
      records.set(key, group)
    }
  }
  const rows = [],
    samples = []
  for (const { id, api, phase, i, A, B, V } of records.values()) {
    if (!A || !B || !V) continue
    const common = { id, api, phase, i }
    const full = V.regions.full
    samples.push({
      ...common,
      selected: !!V.stats.virtual?.selection,
      bound: V.stats.support,
      published: V.stats.published,
      valid: full.valid,
      high: full.high,
      positive: full.positive,
      missing: full.missing,
      files: [A.file, B.file, V.file],
    })
    for (const roi of Object.keys(V.regions))
      for (const channel of ['indirect', 'total']) {
        const [a, b, v] = [A, B, V].map((x) => x.regions[roi][channel])
        assert(a.den === v.den && b.den === v.den && a.noise === v.noise && b.noise === v.noise)
        rows.push({
          ...common,
          roi,
          channel,
          A: a.error,
          B: b.error,
          V: v.error,
          noise: v.noise,
          signal: a.error > v.noise,
          failA: v.error > Math.max(a.error, v.noise) + 1e-12,
          failB: v.error > Math.max(b.error, v.noise) + 1e-12,
        })
      }
  }
  const summary = []
  for (const v of fixture.views)
    for (const api of ['webgpu', 'webgl2'])
      for (const phase of names.all) {
        const matches = (r) => r.id === v.id && r.api === api && r.phase === phase
        const observed = samples.filter(matches)
        const entries = rows.filter(matches)
        const I = entries.filter((x) => x.roi === 'full' && x.channel === 'indirect')
        summary.push({
          id: v.id,
          api,
          phase,
          n: observed.length,
          selected: observed.filter((x) => x.selected).length,
          high: dist(observed.map((x) => x.high / x.valid)),
          positive: dist(observed.map((x) => x.positive / x.valid)),
          fullI: dist(I.map((x) => x.V)),
          maxRegressionFromB: dist(I.map((x) => x.V - x.B)).max,
          totalChecks: entries.length,
          failA: entries.filter((x) => x.failA).length,
          failB: entries.filter((x) => x.failB).length,
        })
      }
  const out = join(import.meta.dirname, 'reports', label + '-motion')
  writeFileSync(out + '.json', JSON.stringify({ build, jobs, summary, samples }, null, 2) + '\n')
  const cols = [
    'id',
    'api',
    'phase',
    'i',
    'roi',
    'channel',
    'A',
    'B',
    'V',
    'noise',
    'signal',
    'failA',
    'failB',
  ]
  writeFileSync(
    out + '.csv',
    [cols.join(','), ...rows.map((r) => cols.map((k) => r[k]).join(','))].join('\n') + '\n',
  )
  const bad = jobs.filter((x) => x.rejected)
  console.log(
    label,
    jobs.length,
    'rejected',
    bad.length,
    'paired points',
    samples.length,
    '/240',
    bad[0]?.errors[0],
  )
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(...process.argv.slice(2))
