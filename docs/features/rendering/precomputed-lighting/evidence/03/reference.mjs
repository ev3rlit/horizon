// No device is opened by default. --render starts the two full native CPU reference films and can resume after interruption.
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as sampling from '../../../../../../examples/rendering/spatial-scan/sampling.ts'
import * as tracing from '@everlight/rendering/tracing'
import * as native from '@everlight/rendering/offline/node'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const { values: o } = parseArgs({
  options: {
    observation: { type: 'string' },
    segment: { type: 'string', default: 'cold' },
    index: { type: 'string' },
    render: { type: 'boolean' },
    out: { type: 'string', default: 'artifacts/hybrid-lighting/reference' },
    workers: { type: 'string', default: '2' },
  },
})
const view = observations.view(o.observation)
const index = o.index === undefined ? undefined : Number(o.index)
const pair = observations.reference(view, o.segment, index)
const [width, height] = view.size
const total = width * height * 256
const pin = JSON.parse(
  readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url), 'utf8'),
).views.find((v) => v.id === view.id)
const side = o.segment === 'edit' ? 1 : 0
const { frame } = pair[0]
assert.equal(frame.sourceKey, pin.source[side])
assert.deepEqual(frame.size, pin.size)
if (index === undefined) assert.equal(frame.viewKey, pin.stillView[side])
const inputs = pair.map(({ seed, spp, document }) => {
  const policy = tracing.readPolicy(document)
  assert.deepEqual([policy.spp, policy.seed], [256, seed])
  return { seed, spp, paths: total }
})
const folder = resolve(o.out, view.id, o.segment, index === undefined ? 'still' : String(index))
const plan = { schema: 'lighting.reference.1', frame, inputs }
console.log(JSON.stringify({ ...plan, mode: o.render ? 'render' : 'plan' }))
if (o.render) {
  const executor = native.nativeExecutor({ workers: Number(o.workers) })
  const records = []
  try {
    for (const { seed, spp } of inputs) {
      const target = join(folder, String(seed))
      const checkpoint = join(target, 'prefix')
      const resume = existsSync(join(checkpoint, 'checkpoint.json'))
      // Use the same light grouping and transport as the 01 CPU oracle, and keep the f64 linear layers.
      const prepared = executor.prepare(frame, sampling.scanPolicy(spp, seed))
      try {
        const { film, sourceKey, viewKey, deliveryKey, rgb } = await prepared.render({
          checkpoint: native.diskFilmStore(checkpoint),
          resume,
        })
        assert.deepEqual(
          [sourceKey, viewKey, film.width, film.height],
          [frame.sourceKey, frame.viewKey, width, height],
        )
        assert.equal(film.key, prepared.key)
        assert.equal(film.counts.length, width * height)
        assert(
          film.counts.every((n) => n === spp),
          'Missing or duplicate paths',
        )
        assert(film.paths <= total && (resume || film.paths === total), 'Unexpected path count')
        const publication = native.publishFilm(target, film, { delivery: deliveryKey, rgb })
        assert.equal(native.verifyFilm(target).publication, publication.publication)
        records.push({
          seed,
          build: prepared.report.build,
          key: prepared.key,
          delivery: deliveryKey,
          raw: true,
          ranges: [[0, spp]],
          publication: publication.publication,
          resume,
          newPaths: film.paths,
          reusedPaths: total - film.paths,
          paths: total,
        })
      } finally {
        prepared.release()
      }
    }
  } finally {
    executor.close()
  }
  metrics.verifySamples(records, observations.seeds)
  assert.notEqual(records[0].key, records[1].key)
  const file = join(folder, 'pair-' + Date.now() + '.json')
  writeFileSync(file, JSON.stringify({ ...plan, records }, null, 2) + '\n', { flag: 'wx' })
  console.log(file)
}
