import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { auditTiming, hash } from '../scripts/alpine-audit.mjs'
const dir = 'docs/measurements/ta/alpine/'
const read = (file) => readFileSync(dir + file)
const data = (name) => JSON.parse(read(name + '.json'))
const results = data('results')
const samples = read('samples.json.gz')
const raw = JSON.parse(gunzipSync(samples))
const frames = data('evidence')
const checks = data('verification')
test('Alpine release record can be checked with the raw clocks and no GPU', () => {
  assert.equal(hash(samples), results.samplesSha256)
  assert.equal(checks.samplesSha256, results.samplesSha256)
  for (const [k, v] of Object.entries(auditTiming(raw, results))) assert.equal(checks[k], v, k)
  const modified = structuredClone(results)
  modified.worlds['07-jungfrau'].layers.hybrid.interval.p95 -= 0.25
  assert.throws(() => auditTiming(raw, modified), /p95/)
})
test('Every published pixel pair has a common camera, time and immutable survey', () => {
  let pictures = 0,
    pairs = 0
  for (const [id, world] of Object.entries(frames.worlds)) {
    if (results.worlds[id]) assert.equal(world.sha256, results.worlds[id].sha256)
    pictures += Object.keys(world.shots).length
    for (const [k, summary] of Object.entries(world.pairs)) {
      const [a, b] = k.split('__').map((name) => world.shots[name])
      assert.deepEqual(a.pose, b.pose, k)
      assert.equal(a.seconds, b.seconds, k)
      assert.equal(summary.width, results.settings.width)
      assert.equal(summary.height, results.settings.height)
      assert.ok(summary.mean >= 0 && summary.max >= summary.p99 && summary.max <= 255)
      pairs++
    }
  }
  assert.deepEqual([pictures, pairs], [checks.pictures, checks.pairs])
  const e = frames.worlds['07-jungfrau']
  const peak = (v) => Math.max(...v.map((x) => x.r))
  for (const key of ['fine', 'wide'])
    assert.ok(peak(e.pattern.scatterTiles[key]) < peak(e.pattern.singleTile[key]) * 0.6)
  assert.ok(e.pattern.scatterTiles.rms > e.pattern.singleTile.rms * 0.8)
  assert.equal(e.cuts.length, 8)
  for (const record of e.cuts) assert.ok(Math.abs(record.deltaY) < 1 && Math.abs(record.deltaGreen) < 1)
  for (const height of [345, 510])
    assert.equal(e.pairs['hybrid-h' + height + '__trace-h' + height].p99, 0)
  assert.equal(data('viewer-test').hash, checks.sha256)
})
test('Alpine reference photography has its own attribution and stays out of the runtime', () => {
  const photos = JSON.parse(readFileSync('docs/references/alpine/photos.json'))
  for (const { path, sha256, source, author, terms } of photos) {
    assert.match(source, /^https:\/\/commons.wikimedia.org\/wiki\/File:/)
    assert.ok(author && terms)
    assert.equal(hash(readFileSync(path)), sha256)
    assert.equal(results.sources[path], undefined)
    assert.equal(frames.sources[path], undefined)
  }
})
