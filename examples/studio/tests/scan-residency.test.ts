import { strict as assert } from 'node:assert'
import test from 'node:test'
import * as T from 'three/webgpu'
import { readFileSync } from 'node:fs'
import {
  scanDistance,
  scanMotion,
  scanResidency,
  scanTier,
  type ScanSet,
  type ScanTier,
} from '../../../src/three/virtual/scan-residency'
import { matterhornPass } from '../host/matterhorn-rocks'
import { parseWorld } from '../../../packages/engine/src/index'
import { sceneKey } from '../../../src/three/scene-key'

test('Adaptive scan policy changes the cache key but keeps existing fixed modes and geometry', () => {
  const source = readFileSync('examples/studio/worlds/09-matterhorn.json', 'utf8')
  const presets = ([false, true, 'auto', 'predictive'] as const).map((mode) =>
    parseWorld(matterhornPass(source, 'virtual', false, mode)),
  )
  assert.equal(new Set(presets.map((w) => sceneKey(w))).size, 4)
  const auto = presets[2].render.virtualGeometry!.scans!
  assert.equal(auto.multiscale, 'auto')
  delete auto.multiscale
  assert.deepEqual(presets[2], presets[0])
})

test('Distance follows the transformed face, including an interior point far from its vertices', () => {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute([-10, 0, -10, 10, 0, -10, 0, 0, 10], 3))
  g.setIndex([0, 1, 2])
  const measure = scanDistance(g, new T.Matrix4().makeTranslation(4760, 180, -1560))
  const eye = new T.Vector3(4760, 181, -1560)
  assert.equal(measure(eye), 1)
  assert.equal(measure(eye), 1)
  eye.y += 30
  assert.equal(measure(eye), 31)
  g.dispose()
})

test('Thresholds retain the previous quality during small reversals', () => {
  let tier: ScanTier = 'off'
  const route = [1.4, 2, 2.49, 2.51, 2, 27, 28, 27, 25, 1.49]
  assert.deepEqual(
    route.map((d) => (tier = scanTier(d, tier))),
    [
      'original',
      'original',
      'original',
      'multiscale',
      'multiscale',
      'multiscale',
      'far',
      'far',
      'multiscale',
      'original',
    ],
  )
})

function fixture(smooth = false) {
  const jobs: {
    key: ScanSet
    signal: AbortSignal
    resolve: () => void
    reject: (e: Error) => void
    disposed: number
  }[] = []
  const published: ScanTier[] = []
  let notifications = 0
  const cache = scanResidency<ScanSet>(
    (key, signal) => {
      let resolve!: () => void, reject!: (e: Error) => void
      const ready = new Promise<void>((yes, no) => {
        resolve = yes
        reject = no
      })
      const job = { key, signal, resolve, reject, disposed: 0 }
      jobs.push(job)
      return {
        value: key,
        ready,
        dispose() {
          job.disposed++
        },
      }
    },
    (tier, get) => {
      if (tier === 'original') assert.equal(get('original'), 'original')
      if (tier === 'far' || tier === 'multiscale') assert.equal(get('base'), 'base')
      if (tier === 'multiscale') assert.equal(get('detail'), 'detail')
      published.push(tier)
    },
    () => {
      notifications++
    },
    smooth,
  )
  return {
    cache,
    published,
    jobs,
    get notifications() {
      return notifications
    },
  }
}

test('Cold far view loads only base, shares it in mid range, and drops detail and all invisible maps', async () => {
  const { cache, jobs, published } = fixture()
  cache.update('far')
  assert.deepEqual(
    jobs.map((j) => j.key),
    ['base'],
  )
  jobs[0].resolve()
  await cache.idle()
  cache.update('far')
  cache.update('multiscale')
  assert.equal(cache.stats.tier, 'far')
  assert.equal(cache.stats.pending, true)
  assert.deepEqual(
    jobs.map((j) => j.key),
    ['base', 'detail'],
  )
  jobs[1].resolve()
  await cache.idle()
  cache.update('multiscale')
  cache.update('far')
  assert.deepEqual(
    jobs.map((j) => j.disposed),
    [0, 1],
  )
  cache.update('off')
  cache.dispose()
  assert.deepEqual(
    jobs.map((j) => j.disposed),
    [1, 1],
  )
  assert.deepEqual(published, ['far', 'multiscale', 'far', 'off'])
})

test('Hold the original until both replacement planes finish, cancel stale upgrades and ignore late completion', async () => {
  const f = fixture(),
    { cache, jobs, published } = f
  cache.update('original')
  jobs[0].resolve()
  await cache.idle()
  cache.update('original')
  cache.update('multiscale')
  jobs[2].resolve()
  await Promise.resolve()
  cache.update('multiscale')
  assert.equal(jobs[0].disposed, 0)
  assert.equal(cache.stats.tier, 'original')
  jobs[1].resolve()
  await cache.idle()
  cache.update('multiscale')
  assert.equal(jobs[0].disposed, 1)
  cache.update('original')
  cache.update('multiscale')
  assert.ok(jobs[3].signal.aborted)
  const before = f.notifications
  jobs[3].resolve()
  await Promise.resolve()
  assert.equal(f.notifications, before)
  assert.deepEqual(published, ['original', 'multiscale'])
  cache.update('original')
  cache.dispose()
  jobs[4].resolve()
  await Promise.resolve()
  cache.update('far')
  assert.equal(f.notifications, before)
  assert.ok(jobs.every((j) => j.disposed === 1))
})

test('Failure keeps the last complete material and retries only on a new request', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const { cache, jobs } = fixture()
  cache.update('far')
  jobs[0].resolve()
  await cache.idle()
  cache.update('far')
  cache.update('original')
  jobs[1].reject(Error('unavailable'))
  await cache.idle()
  cache.update('original')
  assert.equal(cache.stats.failed, true)
  assert.equal(cache.stats.pending, false)
  assert.equal(cache.stats.tier, 'far')
  assert.equal(jobs.length, 2)
  cache.update('far')
  cache.update('original')
  jobs[2].resolve()
  await cache.idle()
  cache.update('original')
  assert.equal(cache.stats.failed, false)
  assert.equal(cache.stats.tier, 'original')
  cache.dispose()
})

test('Motion uses world velocity, clamps lookahead and resets after a stop, reversal or seek', () => {
  const predict = scanMotion()
  const move = (x: number, ms: number) => predict(new T.Vector3(x, 0, 0), ms)
  assert.equal(move(5000, 0), undefined)
  assert.equal(move(5001, 50), undefined)
  const future = move(5002, 100)!
  assert.equal(future.ahead.x, 5006)
  assert.equal(future.soon.x, 5005.6)
  assert.equal(move(5001, 150), undefined)
  assert.equal(move(5000, 200)!.ahead.x, 4996)
  assert.equal(move(5000, 250), undefined)
  assert.equal(move(4990, 300), undefined)
  assert.equal(move(4989, 600), undefined)
  assert.equal(move(4988, 701), undefined)
  assert.equal(move(4987, 701), undefined)
})

test('Predictive prefetch waits for the fade window, shares a single load and reverses continuously', async () => {
  const { cache, jobs } = fixture(true)
  cache.update('multiscale')
  jobs.forEach((j) => j.resolve())
  await cache.idle()
  cache.update('multiscale')
  cache.update('multiscale', { ahead: 'original', soon: 'multiscale' }, 0)
  assert.equal(cache.stats.prefetch, 'original')
  assert.equal(cache.stats.pending, false)
  jobs[2].resolve()
  await cache.idle()
  const forecast = { ahead: 'original', soon: 'original' } as const
  cache.update('multiscale', forecast, 10)
  cache.update('multiscale', forecast, 100)
  assert.equal(cache.stats.weight, 0.5)
  cache.update('multiscale', undefined, 145)
  assert.equal(cache.stats.weight, 0.15625)
  cache.update('original', undefined, 190)
  assert.equal(cache.stats.weight, 0.5)
  assert.equal(cache.stats.ready, true)
  assert.deepEqual(
    jobs.map((j) => j.disposed),
    [0, 0, 0],
  )
  cache.update('original', undefined, 280)
  assert.equal(cache.stats.tier, 'original')
  assert.equal(cache.stats.pending, false)
  assert.deepEqual(
    jobs.map((j) => j.disposed),
    [1, 1, 0],
  )
  cache.dispose()
})

test('An abandoned forecast cancels the request, a failed prefetch retries on demand and off releases both sets', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const { cache, jobs } = fixture(true)
  cache.update('far')
  jobs[0].resolve()
  await cache.idle()
  const hint = { ahead: 'original', soon: 'far' } as const
  cache.update('far')
  cache.update('far', hint)
  cache.update('far')
  assert.ok(jobs[1].signal.aborted)
  jobs[1].resolve()
  cache.update('far', hint)
  jobs[2].reject(new Error('prefetch'))
  await cache.idle()
  cache.update('far', hint)
  assert.equal(jobs.length, 3)
  assert.equal(cache.stats.failed, false)
  cache.update('original')
  jobs[3].resolve()
  await cache.idle()
  cache.update('original')
  assert.equal(cache.stats.blending, 'original')
  cache.update('off')
  assert.equal(cache.stats.pending, false)
  assert.ok(jobs.every((job) => job.disposed === 1))
  cache.dispose()
})

test('Still export finishes a blend immediately and reuses the already decoded maps', async () => {
  const { cache, jobs } = fixture(true)
  cache.update('original')
  jobs[0].resolve()
  await cache.idle()
  cache.update('original')
  cache.update('multiscale')
  jobs.slice(1).forEach((j) => j.resolve())
  await cache.idle()
  cache.update('multiscale', undefined, 0)
  cache.update('multiscale', undefined, 80, true)
  assert.equal(cache.stats.tier, 'multiscale')
  assert.equal(cache.stats.pending, false)
  assert.equal(jobs.length, 3)
  cache.dispose()
})
