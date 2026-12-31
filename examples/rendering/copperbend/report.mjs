/** Recalculate from per-frame receipts, independently of the timed loop. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { output } from './build.mjs'

const home = join(output, 'measurements')
const labels = process.argv.slice(2)
if (!labels.length) labels.push('04A', '04B1')
const meadow = labels.length === 1 && labels[0] === 'meadow'
assert.ok(meadow || labels.every((label) => ['04A', '04B1', '04B2'].includes(label)))
const ledger = (await readFile(join(home, 'runs.jsonl'), 'utf8'))
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
assert.ok(ledger.filter((r) => r.kind === 'reserve').length <= 36)
const stands = new Map()
const read = async (path) => JSON.parse(await readFile(join(home, path), 'utf8'))
const order = (a, b) => a - b
const at = (values, k) => [...values].sort(order)[k]
const reduce = (values) => ({
  min: Math.min(...values),
  median: at(values, 1),
  max: Math.max(...values),
})
const groups = []
let identity, route
for (const name of labels) {
  const env = await read(name + '/environment.json')
  const { source, label, transfer, ...device } = env
  const html = await readFile(join(home, name, 'index.html'))
  assert.equal(createHash('sha256').update(html).digest('hex'), source)
  if (transfer) assert.equal(transfer, name === '04A' ? 'full' : 'pages')
  assert.equal(device.path ?? 3, meadow ? 8 : 3)
  assert.equal(device.intervals, 600)
  assert.equal(device.warmup, 120)
  assert.equal(device.rounds, 3)
  const log = ledger.filter((item) => item.label === label)
  assert.equal(log.length, 24)
  if (!identity) identity = device
  assert.deepEqual(device, identity)
  assert.equal(name, label)
  for (const api of ['webgpu', 'webgl2'])
    for (const height of [1080, 2160]) {
      const series = []
      for (let n = 1; n <= 3; n++) {
        const id = [api, height, n].join('-')
        const file = await read(name + '/' + id + '.json')
        const rows = log.filter((item) => item.id === id)
        assert.deepEqual(
          rows.map((item) => item.kind),
          ['reserve', 'finished'],
        )
        assert.equal(rows[0].source, source)
        assert.equal(rows[1].route, file.route)
        assert.equal(file.id, id)
        assert.equal(file.limits.backend, api)
        assert.deepEqual(file.anomalies, { orphan: 0, duplicate: 0, late: 0 })
        assert.deepEqual(file.errors, [])
        const { frames, timings, first, ledger } = file
        assert.equal(frames.length, 600)
        const p95 = (key) => at(frames.map(key), 569)
        const receipts = new Map(timings.map((t) => [t.frame, t]))
        assert.equal(timings.length, receipts.size)
        const submitted = frames.map((f) => [f.trees, f.counts, f.terrain, f.triangles, f.draws])
        if (!stands.has(height)) stands.set(height, submitted)
        assert.deepEqual(submitted, stands.get(height))
        const path = frames.map((f) => [f.time, f.pose])
        assert.equal(
          createHash('sha256')
            .update(JSON.stringify(frames.map((f) => [f.pose, f.time])))
            .digest('hex'),
          file.route,
        )
        route ??= path
        assert.deepEqual(path, route)
        assert.equal(ledger.unknown, 0)
        assert.equal(ledger.generation, 1)
        assert.ok(first.state.metrics['render.streaming.upload.bytes'] <= 16 * 2 ** 20)
        const ids = new Set()
        for (const [i, f] of frames.entries()) {
          assert.equal(f.k, i)
          assert.equal(f.deviceGeneration, 1)
          assert.deepEqual(f.output, [(height * 16) / 9, height])
          assert.equal(f.cost.submissions.length, 1)
          assert.equal(f.cost.submissions[0].submission, f.submission)
          assert.equal(f.cost.missing, null)
          assert.ok(Math.abs(f.time - (i * 15) / 600) < 1e-10)
          assert.deepEqual(f.output, f.size)
          assert.ok(f.uploaded <= 16 * 2 ** 20 && f.uploaded >= 0)
          assert.ok(!ids.has(f.submission))
          ids.add(f.submission)
          const raw = receipts.get(f.submission)
          assert.ok(raw && raw.gpu >= 0 && Number.isFinite(raw.gpu) && !raw.missing)
          assert.equal(f.cost.gpu, raw.gpu)
        }
        series.push({
          count: ids.size,
          ready: first.readyMs,
          initial: first.state.metrics['render.streaming.upload.bytes'],
          requests: p95((f) => f.ms),
          wall: p95((f) => f.wall),
          gpu: p95((f) => f.cost.gpu),
          cpu: p95((f) => f.cpu),
          transfer: p95((f) => f.uploaded),
          all: frames.reduce((n, f) => n + f.uploaded, 0),
          max: Math.max(...frames.map((f) => f.uploaded)),
          submitted: p95((f) => f.trees),
        })
      }
      const values = Object.fromEntries(
        Object.keys(series[0]).map((key) => [key, reduce(series.map((s) => s[key]))]),
      )
      const group = { name, api, height, ...values }
      const ref = groups.find((g) => g.api === api && g.height === height && g.name === '04A')
      if (meadow)
        group.inTarget =
          group.transfer.median <= 2 ** 20 && group.requests.median <= (height === 1080 ? 16.67 : 33.33)
      if (ref) {
        group.reduction = 1 - group.transfer.median / ref.transfer.median
        group.totalReduction = 1 - group.all.median / ref.all.median
        group.inTarget =
          group.reduction >= 0.1 &&
          group.transfer.median <= 2 ** 20 &&
          group.requests.median <= (height === 1080 ? 16.67 : 33.33)
      }
      groups.push(group)
      const m = Object.fromEntries(
        Object.keys(series[0]).map((key) => [key, +values[key].median.toFixed(3)]),
      )
      console.log(
        label,
        api,
        height,
        JSON.stringify({ ...m, saving: group.reduction, hit: group.inTarget }),
      )
    }
}
await writeFile(
  join(home, meadow ? 'meadow-measured.json' : 'measured.json'),
  JSON.stringify(groups, null, 2) + '\n',
)
