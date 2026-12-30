// Replay the final ten pairs from raw durations, without importing the runtime.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

const dir = import.meta.dirname
const json = (file) => JSON.parse(readFileSync(file))
const unpack = (file) => JSON.parse(gunzipSync(readFileSync(file)))
const hash = (s) => createHash('sha256').update(s).digest('hex')
const original = json(join(dir, '../04/checkpoint/evidence.json'))
const before = json(join(dir, '../04/checkpoint/builds.json')).builds.B3
const prior = unpack(join(dir, '../04/observed/data-node/pair-61.json.gz')).pair.B
const order = ['AB', 'BA', 'BA', 'AB', 'AB']
const median = (a) => a.toSorted((a, b) => a - b)[2]
const ms = (a) => (median(a) / 1000).toFixed(2)
const data = join(dir, 'checkpoint')
const source = process.argv[2]
let final
for (const host of ['node', 'web']) {
  const archive = join(data, host + '.json.gz')
  if (source) {
    const work = join(source, 'dist/multicore-04/checkpoint', host)
    const run = readFileSync(join(work, 'run.json'), 'utf8')
    const records = order.map((_, i) => unpack(join(work, 'pair-' + (i + 1) + '.json.gz')))
    mkdirSync(data, { recursive: true })
    writeFileSync(archive, gzipSync(JSON.stringify({ run, records })), { flag: 'wx' })
  }
  const { run, records } = unpack(archive)
  const { A, B, order: sequence, host: machine } = JSON.parse(run)
  assert.equal(host, machine)
  assert.deepEqual(sequence, order)
  assert.deepEqual(A, before)
  assert.equal(B.id, 'Final')
  const audit = unpack(join(dir, 'independent/raw/Final', host, 'audit.json.gz'))
  assert.equal(B.tree, audit.build.tree)
  assert.equal(B.source, audit.build.source)
  final ??= B
  assert.deepEqual(B, final)
  assert.equal(records.length, 5)
  const measured = { A: [], B: [] }
  for (const [i, { pair, run: digest, i: n }] of records.entries()) {
    assert.equal(n, i + 1)
    assert.equal(digest, hash(run))
    assert.equal(pair.order, order[i])
    assert.equal(pair.image, original.image)
    assert.equal(pair.continued, original.continued)
    for (const side of ['A', 'B']) {
      const r = pair[side]
      assert.deepEqual(r.ticks, prior.ticks)
      assert.deepEqual(r.commits, prior.commits)
      assert.equal(r.hash, prior.hash)
      assert.equal(r.bytes, prior.bytes)
      assert.equal(r.resume.commit, 208)
      assert.equal(r.placement.selected, 'resident')
      assert.equal(r.placement.reason, 'measured')
      assert.deepEqual(r.placement.owners, prior.placement.owners)
      assert.equal(r.stopped.launched, 4)
      for (const k of ['used', 'bytes', 'pending', 'alive', 'retiring']) assert.equal(r.stopped[k], 0)
      assert(r.stopped.high <= (host === 'web' ? 128 : 256) * 1048576)
      const times = r.timing.map(({ elapsed, packets, managed }, index) => {
        assert(elapsed > 0 && managed <= r.stopped.high)
        const saves = packets
          .filter((p) => p[5] === 'checkpoint')
          .map((p) => p[1])
          .sort()
        assert.deepEqual(saves, index === 20 || index === 84 ? [0, 1, 2, 3] : [])
        return elapsed
      })
      assert.equal(times.length, 100)
      measured[side].push({
        periodic: times[20] + times[84],
        total: times.reduce((x, y) => x + y),
        p95: times.toSorted((x, y) => x - y)[94],
        p99: times.toSorted((x, y) => x - y)[98],
        save: r.save.elapsed,
        resume: r.resume.elapsed,
      })
    }
  }
  for (const metric of Object.keys(measured.A[0])) {
    const a = measured.A.map((row) => row[metric])
    const b = measured.B.map((row) => row[metric])
    console.log(host, metric, ms(a), ms(b), a.filter((v, i) => b[i] < v).length, 'of 5')
  }
}
console.log('Final input and JS digests', final.tree, final.source)
