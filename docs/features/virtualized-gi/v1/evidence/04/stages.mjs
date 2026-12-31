// Postprocess sensor runs separately. A fence is not a GPU clock. A bound row is not a supported pixel.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { hash, fixture } from '../03/collect.mjs'
import { dist } from './ledger.mjs'
const count = (xs) =>
  xs.reduce((a, k) => {
    a[k] = (a[k] ?? 0) + 1
    return a
  }, {})
const runs = (pattern) => (r) => r.ran.some((id) => pattern.test(id))
const gates = {
  selected: (r) => r.accepted && r.ready,
  visible: runs(/^lighting\.observeSurface$/),
  sampled: runs(/^lighting\.(collect|read)Receivers$/),
  hit: (r) => r.observed > 0,
  candidate: (r) => r.candidates > 0,
  demand: (r) => r.req > 0,
  admit: (r) => r.admitted > 0,
  capture: runs(/^probes\.face/),
  project: runs(/^lighting\.partial/),
  projected: runs(/^lighting\.publish$/),
  filtered: runs(/^lighting\.filter/),
  complete: (r) => r.completed > 0,
  published: (r) => r.published > 0,
  bound: (r) => r.boundInput > 0,
  shader: (r) => r.boundInput > 0 && runs(/^lighting\.ambient$/)(r),
}
export function sequence(rows) {
  return Object.fromEntries(
    Object.entries(gates).map(([key, test]) => {
      const events = rows.filter(test),
        first = events[0]
      return [key, { count: events.length, first: first ? [first.seq, first.issued, first.done] : null }]
    }),
  )
}
export function traced(r) {
  const d = r.data
  if (!d?.rows?.length || r.policy === 'A01') return { errors: r.errors }
  const { id, api, mode, policy, errors } = r
  const v = fixture.views.find((v) => v.id === id)
  assert.deepEqual(d.frame.size, v.size)
  assert.equal(d.frame.viewKey, v.stillView[0])
  const rows = d.rows
  assert(
    rows.every(
      (row, i) =>
        row.seq === i + 1 &&
        row.done >= row.issued &&
        row.issued >= row.from &&
        row.bound <= 16 &&
        row.boundInput === row.bound,
    ),
  )
  const ready = rows.filter((x) => x.req > 0),
    main = ready.map((r) => r.main).filter(Number.isFinite)
  const cpu = Object.fromEntries(
    [
      'records',
      'aligned',
      'addresses',
      'claims',
      'tried',
      'valid',
      'area',
      'decodeMs',
      'alignMs',
      'rankMs',
    ].map((k) => [k, dist(d.batches.map((b) => b[k]))]),
  )
  let curve = null
  if (d.curve) {
    assert(
      d.curve.every(
        (row) =>
          row.visible === r.reference.visible &&
          row.covered <= row.positive &&
          row.positive <= row.visible,
      ),
    )
    const first = (k) => d.curve.find((r) => r[k] > 0) ?? null
    curve = {
      firstPositive: first('positive'),
      firstHigh: first('covered'),
      first90: d.curve.find((x) => x.ratio >= 0.9) ?? null,
      before: d.curve.filter((r) => r.done <= 2000).at(-1) ?? null,
      after: d.curve.find((r) => r.done >= 2000) ?? null,
      last: d.curve.at(-1),
      lost: d.curve.reduce((a, r) => a + r.lost, 0),
      readMs: dist(d.curve.map((r) => r.readMs)),
    }
  }
  const changed = d.split
  if (changed) {
    assert.equal(changed.offTotal + changed.offIndirect, 0)
    assert.equal(changed.groups.zero[2] + changed.groups.zero[3], 0, 'diffuse without support')
    if (d.solarAndLamps) assert.equal(new Set(d.solarAndLamps).size, 1)
  }
  return {
    id,
    api,
    mode,
    policy,
    errors,
    fromOpenMs: d.ready - d.start,
    frames: rows.length,
    elapsed: rows.at(-1).done,
    events: sequence(rows),
    demanded: ready.length,
    decisions: count(ready.map((r) => r.admit)),
    minimumMain: main.length ? Math.min(...main) : null,
    main: dist(main),
    timer: count(ready.map((r) => r.timer)),
    stageCount: count(rows.flatMap((r) => r.ran)),
    firstPackets: d.packets
      .slice(0, 4)
      .map((hits) => [hits.length, hits.reduce((s, h) => s + h.area, 0)]),
    packets: d.batches.length,
    cpu,
    latest: d.result.bound,
    atTwo: d.atTwo,
    last: d.last,
    split: changed ?? null,
    directStable: d.solarAndLamps ? new Set(d.solarAndLamps).size === 1 : null,
    comparison: d.comparison ?? null,
    curve,
  }
}
function run(label) {
  const base = import.meta.dirname,
    dir = join(base, 'lab', label),
    rows = []
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json.gz'))
    .sort()) {
    const data = readFileSync(join(dir, file)),
      v = JSON.parse(gunzipSync(data))
    if (v.policy === 'A01') continue
    const x = { file, sha256: hash(data), ...traced(v) }
    rows.push(x)
    console.log(
      file,
      x.errors.length,
      x.frames,
      x.events?.admit.count,
      x.latest,
      x.atTwo?.high,
      x.last?.high,
      x.minimumMain?.toFixed(2),
      x.cpu?.rankMs?.p95?.toFixed(2),
      x.split?.groups?.zero,
    )
  }
  const out = join(base, 'reports')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, label + '-stages.json'), JSON.stringify(rows, null, 2) + '\n')
  const chamber = join(base, 'room', label)
  if (existsSync(chamber)) {
    const runs = readdirSync(chamber)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const a = JSON.parse(readFileSync(join(chamber, f)))
        const { mode, api, errors, verdict } = a,
          { stable, ratio, backRatio, exposed, leak, light, blocked, noise } = a.data ?? {}
        return {
          mode,
          api,
          errors,
          verdict,
          stable,
          ratio,
          backRatio,
          exposed,
          leak,
          light,
          blocked,
          noise,
        }
      })
    writeFileSync(join(out, label + '-room.json'), JSON.stringify(runs, null, 2) + '\n')
    for (const r of runs)
      console.log(
        r.api,
        r.mode,
        r.verdict,
        r.ratio,
        r.backRatio,
        r.errors.map((e) => e.slice(0, 140)),
      )
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  for (const label of process.argv.slice(2)) run(label)
