// Delegate the independent denominator, linear RGB, film verification and protected areas to H0.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fixture, hash } from '../03/collect.mjs'

const [label, trial = '1'] = process.argv.slice(2)
assert(['1', '2', '3'].includes(trial))
const source = join('artifacts/virtualized-gi/04', label, 'layers')
const info = join(import.meta.dirname, 'quality', trial === '1' ? label : label + '-S' + trial)
const score = (...args) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'docs/features/rendering/precomputed-lighting/evidence/03/score.mjs', ...args],
      { encoding: 'utf8' },
    ),
  )
const read = (p) => JSON.parse(readFileSync(p))
const stats = []
for (const api of ['webgpu', 'webgl2']) {
  const dest = join(info, api)
  mkdirSync(dest, { recursive: true })
  for (const view of fixture.views) {
    const shot = view.id
    const base = (r) => join(source, ['standalone', api, shot, r, trial, 'layers'].join('-') + '.json')
    const ref = join('artifacts/hybrid-lighting/04/reference', shot, 'cold/still/pair.json')
    for (const r of ['A', 'B', 'V']) {
      if (!existsSync(base(r) + '.gz')) continue
      const meta = JSON.parse(gunzipSync(readFileSync(base(r) + '.gz')))
      assert.deepEqual(
        [meta.host, meta.api, meta.view, meta.size, meta.requested, meta.trial, meta.mode, meta.input],
        ['standalone', api, shot, view.size, r, Number(trial), 'layers', hash(JSON.stringify(view))],
      )
      const m = meta.capture
      stats.push([
        api,
        shot,
        r,
        m?.startupMs,
        m?.completedMs,
        m?.stats?.demanded,
        m?.stats?.published,
        m?.stats?.support,
        m?.coverage?.visible,
        m?.coverage?.nonzero,
        m?.coverage?.covered,
        m?.coverage?.ratio,
        m?.closure?.outside,
        meta.errors.length,
      ])
      const folder = join(dest, 'receipts')
      mkdirSync(folder, { recursive: true })
      for (const file of [base(r), base(r) + '.gz']) {
        if (!existsSync(file)) continue
        const id = join(folder, file.split('/').at(-1))
        const bin = readFileSync(file)
        if (!existsSync(id)) writeFileSync(id, bin, { flag: 'wx' })
        else if (hash(bin) !== hash(readFileSync(id))) throw Error('Layer changed')
      }
    }
    if (
      !['A', 'B', 'V'].every(
        (r) =>
          existsSync(base(r)) &&
          existsSync(base(r) + '.gz') &&
          !JSON.parse(gunzipSync(readFileSync(base(r) + '.gz'))).errors.length,
      )
    )
      continue
    const report = join(dest, shot + '.json')
    if (!existsSync(report)) {
      try {
        const result = score(
          '--observation',
          shot,
          '--a',
          base('A'),
          '--b',
          base('B'),
          '--v',
          base('V'),
          '--reference',
          ref,
          '--out',
          report,
        )
        console.log(label, api, shot, result.coverage.ratio, result.regions.full.indirect)
      } catch (e) {
        console.error(label, api, shot, e.stderr?.toString().slice(0, 400))
        process.exitCode = 1
      }
    }
  }
  if (fixture.views.every((v) => existsSync(join(dest, v.id + '.json')))) {
    const report = join(dest, 'summary.json')
    if (!existsSync(report)) console.log(score('--summary', dest, '--out', report))
  }
}
writeFileSync(
  join(info, 'layers.csv'),
  'api,shot,policy,startupMs,completedMs,demands,published,boundRows,visibleInternal,positiveInternal,highInternal,ratioInternal,closureErrors,errors\n' +
    stats.map((r) => r.join(',')).join('\n') +
    '\n',
)
