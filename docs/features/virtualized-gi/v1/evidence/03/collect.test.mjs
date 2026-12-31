// Synthetic receipts and clocks. Only the frame inputs come from the original example.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { playback, view } from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { collect, fixture, hash } from './collect.mjs'

const target = fixture.views[0]
const play = playback(view(target.id))
const stages = ['visibility', 'depth', 'surface', 'lighting', 'composite', 'present']
const raw = {
  status: 'done',
  frames: 4,
  size: target.size,
  unit: 'ms',
  observation: target.id,
  api: 'webgpu',
  start: 0,
  rows: fixture.segments.flatMap((segment, k) =>
    Array.from({ length: 4 }, (_, id) => {
      const { viewKey, sourceKey, time } = play(segment, id)
      const n = k * 4 + id,
        policy = n ? 'virtual' : 'direct'
      const stats = {
        submitted: n + 1,
        epoch: 2,
        policy,
        pipeline: policy,
        preparing: !n,
        plan: policy + '.test',
        admitted: 0,
        support: 0,
        pendingSelection: n === 1,
        virtual: n ? { selection: n === 1 ? null : 'page.' + n, peakBytes: 128 * 2 ** 20 } : undefined,
        steps: ['lighting.observeSurface', 'lighting.ambient'],
        proof:
          n > 1
            ? {
                provider: 'lighting.surfaceDiffuse',
                receiverPass: 'lighting.observeSurface',
                resolvePass: 'lighting.ambient',
                passSubmit: n + 1,
                version: { scope: 'fake' },
                sequence: n,
                program: 'sample',
                page: 'page',
              }
            : undefined,
        timing:
          n === 2
            ? {
                submission: 1,
                deviceGeneration: 2,
                gpu: 10,
                passes: [
                  { label: 'render.a', begin: 0, end: 7, milliseconds: 7 },
                  { label: 'render.b', begin: 4, end: 9, milliseconds: 5 },
                  { label: 'lighting.collectReceivers', begin: 9, end: 10, milliseconds: 1 },
                ],
              }
            : null,
      }
      return {
        segment,
        id,
        time,
        sourceKey,
        viewKey,
        input: n * 20,
        ready: n * 20 + 1,
        submit: n * 20 + 2,
        done: n * 20 + 5,
        pending: 1,
        grids: Object.fromEntries(stages.map((s) => [s, target.size])),
        stats,
        completion: { submission: n + 1, epoch: 2 },
      }
    }),
  ),
}
const sample = {
  run: 'synthetic',
  build: 'fixture',
  host: 'standalone',
  api: 'webgpu',
  trial: 1,
  view: target.id,
  requested: 'V',
  mode: 'timing',
  adapter: 'fake',
  raw,
  input: hash(JSON.stringify(target)),
}

test('raw ledger retains both kinds of startup, delayed GPU clocks and missing physical display', () => {
  const t = collect(sample)
  assert.deepEqual(t.transition, { firstReady: 2, readyFrames: 14 })
  assert.deepEqual(t.events.selected.first, { submit: 3, ms: 42 })
  const first = t.phases[0]
  assert.equal(t.strictPolicy, 'unselected-startup')
  assert.equal(first.completion, 'smoke')
  assert.equal(first.display, 'display.unknown')
  assert.deepEqual(
    first.rows.map((r) => r.pathUsed),
    ['A', null, 'V', 'V'],
  )
  assert.deepEqual(
    first.rows.map((r) => r.reason),
    ['preparing', 'pending-selection', null, null],
  )
  assert.equal(first.rows[0].mainMs, 9)
  assert.equal(first.rows[0].updateMs, 1)
  assert.equal(first.rows[1].mainMs, null)
  assert.equal(first.rows[1].doneTick, 75000)
  assert.equal(first.rows[0].present, null)
})
test('raw ledger rejects foreign receipts, changed camera and depth grid, partial passes and false support', () => {
  const bad = (i, change) => {
    const copy = structuredClone(sample)
    change(copy.raw.rows[i])
    assert.throws(() => collect(copy))
  }
  bad(1, (r) => (r.stats.support = 1))
  bad(1, (r) => (r.stats.admitted = 1))
  bad(2, (r) => r.completion.submission++)
  bad(2, (r) => (r.stats.proof.page = 'other'))
  bad(2, (r) => r.stats.steps.push('lighting.readReceivers'))
  bad(2, (r) => (r.viewKey = 'different'))
  bad(3, (r) => (r.grids.depth = [960, 540]))
  bad(4, (r) => (r.stats.pendingSelection = true))
  bad(5, (r) => r.stats.submitted--)
  bad(7, (r) => r.completion.epoch++)
  bad(9, (r) => (r.stats.timing = raw.rows[2].stats.timing && { ...raw.rows[2].stats.timing, gpu: 1 }))
})

test('score keeps legacy comparison and protects both original baselines in a V summary', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'virtual-gi-score-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const cli = fileURLToPath(
    new URL('../../../../rendering/precomputed-lighting/evidence/03/score.mjs', import.meta.url),
  )
  function run(virtual, hybrid = 0.9) {
    for (const target of fixture.views) {
      const regions = {}
      for (const name of ['full', ...Object.keys(target.roi)]) {
        const band = { base: 1, next: 0.75, noise: 0.02, signal: 3 }
        const prior = { ...band, base: hybrid }
        regions[name] = {
          total: band,
          indirect: band,
          ...(virtual && { hybrid: { total: prior, indirect: prior } }),
        }
      }
      writeFileSync(
        join(folder, target.id + '.json'),
        JSON.stringify({
          schema: virtual ? 'lighting.virtual.score.1' : 'lighting.score.1',
          api: 'webgpu',
          build: 'fixture',
          observation: target.id,
          regions,
        }),
      )
    }
    return JSON.parse(
      execFileSync(process.execPath, ['--import', 'tsx', cli, '--summary', folder], {
        encoding: 'utf8',
      }),
    )
  }
  assert.equal(run(false).pass, true)
  assert.equal(run(true).pass, true)
  assert.equal(run(true, 0.7).pass, false)
})
