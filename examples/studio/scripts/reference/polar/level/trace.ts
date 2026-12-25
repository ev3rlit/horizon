import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'
import { winterIndex, type Winter } from '../../../../polar-relay/trace'
import { winterLight } from '../../../../polar-relay/lighting'
import { views } from '../../../../polar-relay/views'
import { Film, sharedFilm } from '../../../../../../packages/reference/src/film'
import { counters } from '../../../../../../packages/reference/src/integrator'
import { renderer, type RenderOptions } from '../../../../../../packages/reference/src/render'
import { sha256, sourceHash } from '../../../../../../scripts/reference/record'
import { input, type production } from './prepare'

export function winterHash() {
  return sha256(
    [
      sourceHash(),
      sourceHash('examples/studio/polar-relay/reference'),
      ...[
        'archive',
        'cover',
        'layout',
        'lighting',
        'relief',
        'scene',
        'snow',
        'surface',
        'trace',
        'views',
      ].map((n) => sha256(readFileSync('examples/studio/polar-relay/' + n + '.ts'))),
      ...['trace.ts', 'worker.mjs', 'prepare.ts', 'winter.ts'].map((n) =>
        sha256(readFileSync(new URL(n, import.meta.url))),
      ),
    ].join('\n'),
  )
}

function share(data: Uint8Array) {
  const shared = new Uint8Array(new SharedArrayBuffer(data.byteLength))
  shared.set(data)
  return shared
}
export function traceInputs(level: ReturnType<typeof production>, view: string): Winter {
  const { station, lit, plan, archive, caps, altitude, source, snow } = level
  if (view !== 'main' && !Object.hasOwn(views, view)) throw Error('Unknown winter view ' + view)
  return {
    station,
    lit: view === 'main' ? lit : winterLight(station.scene, views[view]),
    plan,
    archive,
    caps,
    source: share(source),
    snow: share(snow),
    altitude: new Uint16Array(share(new Uint8Array(altitude.buffer)).buffer),
    library: JSON.parse(input('materials.json').toString()),
    fields: share(gunzipSync(input('fields.bin.gz'))),
    finishes: share(gunzipSync(input('finishes.bin.gz'))),
  }
}

type Task = {
  data: Winter
  options: RenderOptions
  spp: number
  storage: SharedArrayBuffer
  queue: Int32Array
}
export function draw({ data, options, spp, storage, queue }: Task) {
  const { index, stats: geometry } = winterIndex(data)
  const job = renderer(data.lit, options, () => index, storage)
  job.accumulate(spp, false, queue)
  return { geometry, rays: job.stats }
}
export async function traceWinter(data: Winter, options: RenderOptions, spp: number, jobs: number) {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) throw Error('Expected 1 to 8 jobs')
  const storage = sharedFilm(options.width, options.height)
  const queue = new Int32Array(new SharedArrayBuffer(4))
  const workerData: Task = { data, options, spp, queue, storage }
  const workers: Worker[] = []
  const run = () =>
    new Promise<ReturnType<typeof draw>>((resolve, reject) => {
      const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
        workerData,
        resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 48 },
      })
      workers.push(worker)
      let result: ReturnType<typeof draw> | undefined
      worker.once('error', reject)
      worker.once('message', (value) => (result = value))
      worker.once('exit', (code) => {
        if (code !== 0 || !result) reject(new Error('Winter tile worker exited with code ' + code))
        else resolve(result)
      })
    })
  const start = performance.now()
  try {
    const parts = jobs === 1 ? [draw(workerData)] : await Promise.all(Array.from({ length: jobs }, run))
    const ms = performance.now() - start
    const rays = counters()
    const geometry = parts[0].geometry
    for (const part of parts) {
      assert.deepEqual(part.geometry, geometry)
      for (const k of Object.keys(rays) as (keyof typeof rays)[]) {
        rays[k] = k === 'maxScatter' ? Math.max(rays[k], part.rays[k]) : rays[k] + part.rays[k]
      }
    }
    const film = new Film(options.width, options.height, storage)
    assert.ok(film.counts.every((n) => n === spp))
    assert.equal(rays.camera, spp * options.width * options.height)
    const audit = film.audit()
    assert.equal(audit.nonFinite, 0)
    assert.ok(audit.maxPassError <= 1e-10)
    return { film, stats: { ...options, spp, jobs, ms, geometry, rays, ...audit } }
  } catch (e) {
    await Promise.allSettled(workers.map((w) => w.terminate()))
    throw e
  }
}
