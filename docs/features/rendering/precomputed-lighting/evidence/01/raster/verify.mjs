// CPU-only replay. Use --partial while collecting, never to certify the full matrix.
import { readFileSync, readdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const here = fileURLToPath(new URL('.', import.meta.url))
const path = (...parts) => join(here, ...parts)
const partial = process.argv.includes('--partial')
const raw = process.argv[2] && process.argv[2] !== '--partial' ? process.argv[2] : path('raw')
const read = (f) => JSON.parse(gunzipSync(readFileSync(f)))
const lines = (f) =>
  readFileSync(path(f), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
const inputs = lines('../inputs/observations.jsonl')
const apis = ['webgpu', 'webgl2']
const count = 5
const csv = execFileSync(process.execPath, [path('summarize.mjs'), raw], { encoding: 'utf8' }).trim()
const [columns, ...records] = csv.split('\n')
const rows = records.map((line) =>
  Object.fromEntries(
    line
      .split(',')
      .map((v, i) => [
        columns.split(',')[i],
        i === 0 || i === 2 || i === 4 ? v : v === '' ? null : Number(v),
      ]),
  ),
)
const median = (a) => {
  const sorted = a.slice().sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const range = (a) => [median(a), Math.min(...a), Math.max(...a)].map((x) => x.toFixed(2)).join('/')
const bundles = new Set()
const reports = readdirSync(raw).filter((f) => f.startsWith('preview-') && f.endsWith('.json.gz'))
for (const file of reports) {
  const { data: d, hash, job: j } = read(join(raw, file))
  assert.equal(file, ['preview', j.index, j.api, 720, j.repeat].join('-') + '.json.gz')
  assert.equal(j.mode, 'preview')
  const source = inputs[j.index]
  assert.equal(d.field, source.key)
  assert.equal(d.editable, true)
  assert.equal(j.shot, [0, 2].includes(j.index) ? 0 : 1)
  assert.equal(j.detail, j.index === 4)
  assert.equal(d.segments[0].sourceKey, source.stillSource)
  for (const [index, s] of d.segments.entries()) {
    assert(!s.incomplete)
    assert.equal(s.firstSubmission, 1 + index * 720)
    assert(s.rows[0][1] >= s.ready)
    if (index > 0) assert(s.start >= d.segments[index - 1].end)
    if (s.name === 'edit') assert.equal(s.sourceKey, source.editSource)
    if (s.name === 'undo') assert.equal(s.sourceKey, source.stillSource)
  }
  bundles.add(hash)
}
assert.equal(bundles.size, 1)
if (!partial) {
  assert.equal(reports.length, 30)
  assert.equal(rows.length, 120)
  assert.equal(
    rows.reduce((n, r) => n + r.N, 0),
    86400,
  )
  assert.equal(readFileSync(path('timings.csv'), 'utf8').trim(), csv)
}
console.log(
  'index/api/segment | completion fps median/min/max | p95 interval median/min/max | first ms median/min/max | median preview time | median GPU observations | median measured GPU ms',
)
for (let i = 0; i < count; i++)
  for (const api of apis)
    for (const s of ['cold', 'revisit', 'edit', 'undo']) {
      const group = rows.filter(
        (r) => r.index === i && r.api === api && r.mode === 'preview' && r.segment === s,
      )
      if (!partial)
        assert.deepEqual(
          group.map((r) => r.trial),
          [0, 1, 2],
        )
      if (group.length === 0) continue
      const v = (k) => group.map((r) => r[k])
      assert(v('N').every((x) => x === 720))
      console.log(
        [
          i,
          api,
          s,
          range(v('fps')),
          range(v('p95gap')),
          range(v('firstMs')),
          median(v('previewMs')),
          median(v('gpuCount')),
          median(v('gpuP50')),
        ].join(' '),
      )
    }
for (const api of apis) {
  const { data: d, errors } = read(path('room', 'room-1-' + api + '-42-0.json.gz'))
  assert.deepEqual(errors, [])
  const cases = Object.fromEntries(d.tests.map((t) => [t.name, t]))
  const { dim, mixed, dim2 } = cases
  assert.deepEqual(dim.read41, dim2.read41)
  assert.deepEqual(mixed.read6, mixed.read41)
  assert(mixed.read41.meanY > dim.read41.meanY)
  for (const t of d.tests) {
    const stable = t.rows.slice(12)
    const gpu = stable.filter((r) => r.gpu != null).map((r) => r.gpu)
    console.log(
      api,
      t.name,
      t.read41?.meanY ?? '-',
      gpu.length,
      median(gpu),
      median(stable.map((r) => r.elapsed)),
    )
  }
}
if (partial) process.exit(0)
const live = execFileSync(process.execPath, [path('summarize.mjs'), path('live')], {
  encoding: 'utf8',
})
assert.equal(live, readFileSync(path('live.csv'), 'utf8'))
assert.equal(live.trim().split('\n').length, 29)
for (const api of apis) {
  for (let i = 0; i < count; i++) {
    const { job, hash, data } = read(path('live', ['live', i, api, 720, 0].join('-') + '.json.gz'))
    assert.deepEqual(
      [job.mode, job.index, job.api, job.shot, job.detail],
      ['live', i, api, [0, 2].includes(i) ? 0 : 1, i === 4],
    )
    assert(bundles.has(hash))
    assert.equal(data.field, inputs[i].key)
    assert.equal(data.editable, job.shot === 0)
    assert(data.segments.every((s) => !s.incomplete && s.rows.length === 720))
  }
}
for (const host of ['scan', 'editor'])
  for (const api of apis)
    for (let i = 0; i < 3; i++) {
      const r = JSON.parse(readFileSync(path('screen', [host, api, i].join('-') + '.json'), 'utf8'))
      const input = inputs[i + 2]
      assert.deepEqual([r.host, r.api, r.index, r.errors], [host, api, i, []])
      assert.deepEqual([r.width, r.height], input.size)
      assert.deepEqual(
        r.rows.map((t) => t.expected),
        [input.stillView, input.stillEditView, input.stillView],
      )
      const [start, edit, undo] = r.rows
      assert(edit.changed > 0 && undo.total === 0)
      assert.equal(start.sha256, undo.sha256)
      if (host === 'scan' && api === 'webgpu')
        assert.equal(
          createHash('sha256')
            .update(readFileSync(path('screen', 'scan-webgpu-' + i + '-open.png')))
            .digest('hex'),
          start.sha256,
        )
      console.log(host, api, i, edit.changed, undo.total)
    }
console.log(
  'Validated 30 preview sessions, 120 intervals, 86400 submissions, 10 live sessions, 12 host tests, 2 room controls. Physical display not measured.',
)
