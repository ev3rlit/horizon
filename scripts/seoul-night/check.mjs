import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { summarize } from './summary.mjs'

const base = 'docs/features/virtualized-radiance/seoul'
const archive = (name) => JSON.parse(gunzipSync(readFileSync(join(base, name + '.json.gz'))))
const apis = ['webgpu', 'webgl2']
const cadence = archive('cadence')
assert.equal(cadence.runs.length, 2)
for (const { tests, edits } of cadence.runs) {
  assert.equal(edits.length, 44)
  for (const { times, summary } of tests) {
    assert.equal(times.length, 720)
    assert.equal(+(719000 / (times.at(-1) - times[0])).toFixed(2), summary.fps)
  }
}
for (const name of ['uncapped', 'dynamic', 'walk']) {
  const { runs, hash } = archive(name)
  const labels = name === 'walk' ? ['fixed', 'cached', 'full', 'live'] : [undefined]
  assert.equal(runs.length, 6 * labels.length)
  if (name === 'uncapped') assert.equal(hash, cadence.hash)
  if (process.argv[2]) {
    const file = join(process.argv[2], (name === 'uncapped' ? 'fixed' : name) + '.html')
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex')
    console.log(file, actual, hash === actual ? 'matches historical artifact' : 'different build')
  }
  for (const api of apis) {
    for (const label of labels) {
      const group = runs.filter((r) => r.api === api && r.label === label)
      assert.deepEqual(
        group.map((r) => r.r),
        [1, 2, 3],
      )
      for (const r of group) {
        assert.equal(r.setup.api, api)
        assert.equal(r.setup.count ?? r.setup.emitters, 102592)
        assert.equal(r.setup.w ?? r.setup.width, 1920)
        assert.equal(r.setup.h ?? r.setup.height, 1080)
        assert(r.wall.every((x, i) => !i || x > r.wall[i - 1]))
        assert(r.done >= r.wall.at(-1))
        assert.deepEqual(summarize(r), r.summary)
        if (name !== 'uncapped') assert.equal(r.submitted, r.summary.frames)
        if (name === 'walk') {
          assert.equal(r.submitted, 720)
          assert.equal(r.after.epoch - r.before.epoch, ['full', 'live'].includes(label) ? 720 : 0)
          assert(r.after.passes.includes('projectLayers'))
        }
      }
      const median = group.map((r) => r.summary.fps).sort((a, b) => a - b)[1]
      console.log(api, name, label || '', median, 'fps')
    }
    if (name === 'uncapped') continue
    const rows = JSON.parse(readFileSync(join(base, name + '-' + api + '.json'), 'utf8'))
    if (name === 'walk') {
      const lookup = (label) => rows.find((r) => r.label === label)
      for (const pose of ['start', 'left', 'right']) {
        assert.equal(lookup(pose).sha, lookup('full' + pose).sha)
        assert(!lookup(pose).passes.includes('solveEachFrame'))
        assert(lookup('full' + pose).passes.includes('solveEachFrame'))
      }
      assert.equal(lookup('return').sha, lookup('start').sha)
      assert.equal(lookup('back').sha, lookup('right').sha)
      assert.notEqual(lookup('left').sha, lookup('right').sha)
    }
    const proofs = name === 'walk' ? rows.map((r) => r.proof).filter(Boolean) : rows
    assert.equal(proofs.length, 2)
    for (const p of proofs) {
      assert.equal(p.live, 102592)
      assert.equal(p.m, 7904)
      assert.equal(p.livePairs, 1873720)
      assert(p.maxL < 0.0001 && p.maxE < 0.0001)
    }
  }
}
