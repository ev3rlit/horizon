// The 04 visual and input checks can be verified independently of the long
// completion runs. This report cannot grant performance or display approval.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
const [root] = process.argv.slice(2)
const read = (name) => JSON.parse(readFileSync(join(root, name + '.json')))
const { views } = JSON.parse(
  readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url)),
)
const picture = (n, id) =>
  createHash('sha256')
    .update(readFileSync(join(root, n, id + '.png')))
    .digest('hex')
const expected = (v, kind) => (kind === 'undo' ? v.undo : v.edit)
const pin = (id) => views.find((v) => v.id === id)
const hosts = ['standalone', 'editor']
const apis = ['webgpu', 'webgl2']
const readHost = (rows, host, api, id) => {
  const group = rows.filter((r) => r.host === host && r.api === api && r.id === id)
  assert.equal(group.length, 1)
  return group[0]
}
const results = {}
for (const n of ['b0', 'b2', 'b6']) {
  const reviews = read(n + '/review')
  const controls = read(n + '/edits')
  assert.equal(reviews.length, 20)
  assert.equal(controls.length, 12)
  for (const host of hosts) {
    const plans = new Set([...reviews, ...controls].filter((r) => r.host === host).map((r) => r.build))
    assert.equal(plans.size, 1)
  }
  const summary = (results[n] = { views: [], controls: [] })
  for (const api of apis) {
    for (const { id, size, roi } of views) {
      const rows = hosts.map((host) => readHost(reviews, host, api, id))
      const [first, second] = rows
      for (const row of rows) {
        assert.deepEqual(row.size, size)
        assert.equal(row.keys[0], pin(id).stillView[0])
        assert.equal(row.pictures.length, 3)
        assert.deepEqual(Object.keys(row.stats).sort(), ['full', ...Object.keys(roi)].sort())
      }
      if (api === 'webgpu' && (n === 'b6' || Object.keys(roi).length)) {
        // B0 has a separate still capture. The settled cache may differ
        // between fresh sessions even at the same frozen view.
        if (n === 'b0') {
          const capture = read(n + '/' + id + '.capture')
          const [shot] = capture.images
          assert.deepEqual(
            [capture.build, shot.key, shot.size, shot.source, shot.policy, capture.errors],
            [first.build, first.keys[0], size, pin(id).source[0], 'hybrid', []],
          )
          assert.equal(picture(n, id), shot.sha256)
        } else assert.equal(picture(n, id), first.pictures[0])
      }
      summary.views.push({
        api,
        id,
        size,
        build: first.build,
        samePixels: first.pictures[0] === second.pictures[0],
        mean: first.stats.full.mean,
        black: first.stats.full.black,
        white: first.stats.full.white,
        ring: first.stats.ring,
        editDifference: rows.map((r) => r.editUndo.changed),
      })
    }
    for (const id of ['tower', 'basin', 'detail'])
      for (const host of hosts) {
        const sample = readHost(controls, host, api, id)
        assert.deepEqual(sample.size, pin(id).size)
        const pair = { api, id, host }
        for (const type of ['edit', 'undo']) {
          const { first, p95, observed } = expected(sample, type)
          assert.equal(observed.length, 20)
          assert.equal(p95, observed.slice().sort((a, b) => a - b)[18])
          pair[type] = { first, p95 }
        }
        summary.controls.push(pair)
      }
  }
}
for (const n of ['b3', 'b5']) {
  const rows = read(n + '/stills')
  for (const { id, sha256, api, size } of rows) {
    assert.deepEqual(size, pin(id).size)
    if (api === 'webgpu') assert.equal(picture(n, id), sha256)
  }
}
const quality = []
const signals = read('b6/signals')
const frozen = read('b6/still')
const publication = read('b6/publication')
const finalReviews = read('b6/review')
assert.equal(signals.length, 10)
assert.equal(frozen.rows.length, 10)
assert.equal(publication.length, 20)
for (const api of apis) {
  const reference = read('b6/' + api + '/summary')
  const elements = {}
  const failures = []
  const convergence = []
  for (const { id, size, roi } of views) {
    const data = read('b6/' + api + '/' + id)
    const sample = signals.find((r) => r.api === api && r.id === id)
    const view = results.b6.views.find((r) => r.api === api && r.id === id)
    assert.equal(sample.build, reference.build)
    assert.equal(sample.build, data.build)
    assert.equal(sample.build, view.build)
    assert(sample.fixed)
    assert.equal(sample.regions.full.pixels, size[0] * size[1])
    assert.equal(sample.regions.full.mismatch, 0)
    assert.deepEqual(Object.keys(data.regions).sort(), ['full', ...Object.keys(roi)].sort())
    for (const [name, values] of Object.entries(data.regions)) {
      elements[id + '.' + name] = values.indirect
      for (const channel of ['total', 'indirect']) {
        const { base, next, noise } = values[channel]
        if (next > Math.max(base, noise)) failures.push({ id, name, channel, base, next, noise })
      }
    }
    const checks = frozen.rows.filter((r) => r.api === api && r.id === id)
    assert.equal(checks.length, 1)
    const [sweep] = checks
    assert.deepEqual(
      [sweep.build, sweep.size, sweep.visible, sweep.mismatchesB, sweep.rasterVisible],
      [
        frozen.build,
        size,
        data.coverage.visible,
        data.coverage.mismatchesB,
        sample.regions.full.visible,
      ],
    )
    for (const host of hosts) {
      const review = readHost(finalReviews, host, api, id)
      const receipt = readHost(publication, host, api, id)
      assert.deepEqual(
        [receipt.build, receipt.size, receipt.shots.map((s) => s.key)],
        [review.build, review.size, review.keys],
      )
      if (host === 'editor') {
        const { changed } = receipt.stillDifference
        if (view.samePixels) assert.equal(changed, 0)
        view.stillDifference = receipt.stillDifference
        view.samePixels = changed === 0
      }
    }
    convergence.push({
      id,
      snapshot: data.coverage,
      maxByDeadline: sweep.maxByDeadline,
      firstConfirmedMs: sweep.firstConfirmedMs,
      aboveThresholdAfterDeadline: sweep.floorAfter >= 0.9,
    })
  }
  const target = ([a, b]) => {
    const left = elements[a],
      right = elements[b ?? a]
    const base = (left.base + right.base) * 0.5
    const after = (left.next + right.next) * 0.5
    return { base, after, improvement: base > 0 ? 1 - after / base : null }
  }
  const chamber = {}
  for (const mode of ['moments', 'distance', 'reset']) {
    const row = read('b6/chamber/' + api + '-' + mode)
    assert.deepEqual(row.errors, [])
    assert.deepEqual(row.size, [1920, 1080])
    assert.equal(row.result.changes, Number(mode === 'reset'))
    const { reset, log, ratio } = row.result
    const frames = log.map((r) => r.frame)
    assert.equal(log.length, reset ? 2 : 5)
    assert(log.every((r) => r.first.cells === 0 && r.rows === 1))
    const passed = reset
      ? reset.before > 0 && reset.after > 0 && reset.difference <= 0.001 * reset.before
      : Number.isFinite(ratio) && ratio <= 0.05
    chamber[mode] = { frames, ratio, reset, passed }
  }
  quality.push({
    api,
    structure: target(['tower.bridge']),
    desert: target(['basin.shoulder', 'detail.left']),
    contrast: reference.byScene,
    failures,
    convergence,
    chamber,
  })
}
console.log(
  JSON.stringify(
    { schema: 'lighting.04.quality', display: 'unmeasured', throughput: 'unmeasured', results, quality },
    null,
    2,
  ),
)
