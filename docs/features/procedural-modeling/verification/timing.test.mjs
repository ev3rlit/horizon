import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const archive = new URL('../measurements/b01/', import.meta.url)
function checkedBytes(file, expected) {
  const bytes = readFileSync(new URL(file, archive))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file)
  return bytes
}

test('P0-05: B01 archived clocks reproduce both API summaries and the P1-04 ranks', (t) => {
  // Pin the archived copy at 1a3349bd. The raw host reports had different paths and metadata.
  const manifest = JSON.parse(
    checkedBytes('manifest.json', 'd87e2b2c8b493954f3abf550f8d4015a007bfdc936d296117ec2afb70fccf8bf'),
  )
  const config = JSON.parse(checkedBytes('config.json', manifest.configSha256))
  const summary = JSON.parse(checkedBytes('summary.json', manifest.summarySha256))
  for (const [file, sha] of Object.entries(manifest.frames)) checkedBytes(file, sha)
  const prior = JSON.parse(readFileSync(new URL('../p1-04.json', archive)))
  assert.equal(config.build, prior.build)
  assert.equal(prior.status, 'complete')
  assert.equal(prior.firstDifference, null)

  const byApi = { webgl2: [], webgpu: [] }
  const images = new Set()
  const runs = manifest.runs.map(({ id, stamp, sha256 }) => {
    const run = JSON.parse(checkedBytes(id + '.json', sha256))
    const values = byApi[run.api]
    assert.equal(id, run.api + '-' + (values.length + 1))
    assert.equal(run.stamp, stamp)
    assert.equal(run.status, 'complete')
    assert.equal(run.lastConfirmed, 30)
    assert.equal(run.samples.length, 31)
    const observations = run.samples.map((sample, revision) => {
      const label = id + ' revision ' + revision
      assert.equal(sample.revision, revision, label)
      assert.equal(sample.display.displayed, revision, label)
      assert.ok(Object.hasOwn(manifest.frames, sample.image), label)
      images.add(sample.image)
      const { accepted, confirmed } = sample
      assert.ok(Number.isFinite(accepted) && Number.isFinite(confirmed) && confirmed >= accepted, label)
      if (revision) assert.ok(accepted >= run.samples[revision - 1].confirmed, label)
      const ms = confirmed - accepted
      assert.equal(ms, sample.elapsed, label)
      return { revision, ms }
    })
    // Exclude the initial display before sorting. The nearest rank is ceil(0.95 × 30) = 29.
    const edits = observations.slice(1).sort((a, b) => a.ms - b.ms)
    const { revision, ms } = edits[28]
    assert.equal(ms, run.p95, id)
    values.push(ms)
    return { id, edits: edits.length, rank29Revision: revision, recordedMs: run.p95, recomputedMs: ms }
  })
  assert.deepEqual(runs, prior.runs)
  assert.equal(prior.edits, runs.length * 30)
  assert.equal(prior.captures, runs.length * 31)
  assert.equal(prior.uniqueImages, images.size)
  assert.equal(images.size, Object.keys(manifest.frames).length)
  const computed = Object.entries(byApi).map(([api, runs]) => {
    assert.equal(runs.length, 3, api)
    const [min, median, max] = [...runs].sort((a, b) => a - b)
    t.diagnostic(`${api} p95 (ms): ${runs.join(', ')}; median ${median}`)
    return { api, runs, min, median, max }
  })
  assert.deepEqual(computed, summary)
})
