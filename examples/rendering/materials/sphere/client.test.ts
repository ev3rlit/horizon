import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openCatalogEntry } from '../../../../libraries/materials/catalog'
import { baker, previewCache, resolutions } from './client'
import { bakeSphereMaps, type SphereBakeRequest, type SphereBakeResult, type SphereMaps } from './bake'

const source = openCatalogEntry('concrete_debris')
const sample = bakeSphereMaps({ source, size: 4 })
function controlledBaker() {
  const jobs: { request: SphereBakeRequest; reply: (data: SphereBakeResult) => void }[] = []
  const create = () => {
    const w = {
      onmessage: ({ data }: { data: SphereBakeResult }) => {
        void data
      },
      postMessage(request: SphereBakeRequest) {
        const handler = w.onmessage
        jobs.push({ request, reply: (data) => handler({ data }) })
      },
      terminate() {},
    }
    return w as unknown as Worker
  }
  const frames: SphereMaps[] = []
  const failures: string[] = []
  const queue = baker(create, true)
  return {
    jobs,
    frames,
    failures,
    queue,
    run(size: number, previous?: 'edit' | 'resolution') {
      queue.run(
        { source },
        size,
        (maps) => frames.push(maps),
        (reason) => failures.push(reason),
        previous,
      )
    },
  }
}

test('the highest preset refines one physical graph and ignores superseded completions', () => {
  const { jobs, frames, failures, queue, run } = controlledBaker()
  run(resolutions[0])
  const reply = (i: number) =>
    jobs[i].reply({ ok: true, maps: { ...sample, size: jobs[i].request.size } })
  reply(0)
  reply(1)
  assert.deepEqual(
    jobs.map(({ request: r }) => [r.size, r.device]),
    [
      [48, undefined],
      [512, 'webgl2'],
      [2048, 'webgl2'],
    ],
  )
  run(256, 'resolution')
  reply(2)
  reply(3)
  assert.deepEqual(
    frames.map((m) => m.size),
    [48, 512, 256],
  )
  assert.ok(jobs.every((j) => j.request.source === source))
  run(1024, 'edit')
  assert.equal(jobs[4].request.size, 48)
  assert.equal(jobs[4].request.device, undefined)
  reply(4)
  assert.equal(jobs[5].request.size, 1024)
  assert.equal(jobs[5].request.device, 'webgl2')
  queue.close()
  reply(5)
  assert.equal(frames.length, 4)
  assert.deepEqual(failures, [])
})

test('a rejected GPU job retries the same grid with CPU strips and rejects invalid quality', () => {
  const { jobs, frames, failures, queue, run } = controlledBaker()
  run(128, 'resolution')
  assert.equal(jobs[0].request.device, 'webgl2')
  jobs[0].reply({ ok: false, error: 'mock device unavailable' })
  assert.ok(jobs.length > 1)
  for (const { request, reply } of jobs.slice(1).reverse()) {
    assert.equal(request.device, undefined)
    assert.equal(request.size, 128)
    reply({ ok: true, maps: bakeSphereMaps(request) })
  }
  assert.deepEqual(frames, [bakeSphereMaps({ source, size: 128 })])
  assert.deepEqual(failures, [])
  run(8192)
  assert.equal(failures.length, 1)
  queue.close()
})

test('preview cache evicts by actual byte cost and recent use, including replacements', () => {
  const bytes = 4 * 4 * 4 * 4
  const cache = previewCache(2 * bytes)
  cache.set('a', sample)
  cache.set('b', sample)
  assert.equal(cache.get('a'), sample)
  cache.set('c', sample)
  assert.equal(cache.get('b'), undefined)
  cache.set('a', sample)
  assert.equal(cache.get('c'), sample)
  cache.set('large', bakeSphereMaps({ source, size: 8 }))
  assert.equal(cache.get('large'), undefined)
  assert.equal(cache.get('a'), sample)
})
