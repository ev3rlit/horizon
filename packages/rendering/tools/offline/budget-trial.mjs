// One fresh OS process. No scene, executor, compilation or film cache may be shared.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { png } from '@everlight/cinematic-production/node'
import { nativeExecutor, publishFilm, verifyFilm } from '@everlight/rendering/offline/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { dataOf } from '../../src/offline/frame.ts'
import { inspectCut } from '../../src/offline/geometry/identity.ts'
import { digest, load64, mean, metrics, names, read, spp, statistics, zones } from './metrics.mjs'

const [name, dir, out, referenceDir] = process.argv.slice(2)
const { still, views } = read('shots')
const index = names.indexOf(name)
const { size, detail } = views[index]
const { workers } = read('criteria').machine
const pixels = Object.values(zones(name)).flat()
const reference = load64(join(referenceDir, 'stratified', name + '.mean.f64'))
const seal = JSON.parse(readFileSync(join(referenceDir, 'stratified', 'sealed.json')))
assert.equal(digest(reference), seal.results[name].mean)
assert.deepEqual(readdirSync(dir), [])
const started = new Date().toISOString()
const rss = [],
  prefixes = []
const log = (event, value) => console.log(name, event, JSON.stringify(value))
const start = performance.now()
const elapsed = () => (performance.now() - start) / 1000
function sample(stage) {
  rss.push({
    stage,
    seconds: elapsed(),
    bytes: process.memoryUsage.rss(),
    highWaterBytes: process.resourceUsage().maxRSS * 1024,
  })
}
sample('call')
const frame = scanFrame(index === 0 ? 0 : 1, { detail, time: still.seconds, travel: still.travel })
sample('frozen')
assert.deepEqual(frame.size, size)
const executor = nativeExecutor({ workers })
const view = executor.prepare(frame, scanPolicy(spp.at(-1), still.seed))
const prepareS = elapsed()
sample('prepared')
let firstTile
try {
  assert(!view.report.cachedGeometry)
  log('prepared', prepareS)
  const result = await view.render({
    onProgress(progress) {
      if (!firstTile) {
        firstTile = { ...progress, seconds: elapsed() }
        sample('first-tile')
        log('first', firstTile)
      }
    },
    onPrefix(count, readPixel) {
      if (!spp.includes(count)) return
      const seconds = elapsed()
      sample('spp-' + count)
      const values = new Float64Array(pixels.length * 9)
      for (const [j, pixel] of pixels.entries()) values.set(readPixel(pixel), j * 9)
      const errors = metrics(name, values, reference)
      const ok = Object.values(errors).every(
        (r) => r.nrmse <= statistics.maxNRMSE && Math.abs(r.bias) <= statistics.maxAbsRelativeBias,
      )
      const point = { count, seconds, evaluatedS: elapsed(), ok, errors, sha256: digest(values) }
      prefixes.push(point)
      log('prefix', point)
    },
  })
  const { film, rgb, deliveryKey, report } = result
  const { width, height } = film
  sample('developed')
  const image = png(rgb, width, height)
  sample('encoded')
  publishFilm(dir, film, { delivery: deliveryKey, rgb, png: image })
  const publishS = elapsed()
  sample('published')
  const publication = verifyFilm(dir)
  const verifiedS = elapsed()
  sample('readback')
  assert.equal(publication.key, film.key)
  assert.equal(publication.preview, digest(image) + '.png')
  assert.equal(film.paths, width * height * spp.at(-1))
  assert(film.counts.every((n) => n === spp.at(-1)))
  assert(film.maxPassError <= statistics.linearAbsolute)
  assert.deepEqual(
    prefixes.map((p) => p.count),
    spp,
  )
  const targetS = prefixes.at(-1).ok ? prefixes.find((p) => p.ok).seconds : null
  // Read the undisplaced source only after timing so it cannot prime a geometry cache.
  const {
    scene: { world },
  } = dataOf(frame)
  const before = inspectCut(world)
  const filmBytes = Object.values(film).reduce(
    (sum, a) => sum + (ArrayBuffer.isView(a) ? a.byteLength : 0),
    0,
  )
  const storage = {
    filmBytes,
    // runFilm allocates one mean and 12 compensation terms per pixel.
    accumulatorScratchBytes: width * height * 13 * Float64Array.BYTES_PER_ELEMENT,
    rgbBytes: rgb.byteLength,
    pngBytes: image.byteLength,
    channelBytes: publication.files.reduce((sum, a) => sum + a.bytes, 0),
    checkpointBytes: 0,
  }
  const variance = {
    mean: mean(film.variance),
    roi: Object.fromEntries(
      Object.entries(zones(name)).map(([k, region]) => [k, mean(region.map((i) => film.variance[i]))]),
    ),
  }
  sample('checked')
  const row = {
    name,
    started,
    frame,
    seed: still.seed,
    reference: digest(reference),
    report,
    before,
    storage,
    variance,
    firstTile,
    prefixes,
    prepareS,
    targetS,
    publishS,
    verifiedS,
    rss,
    publication,
  }
  writeFileSync(out, JSON.stringify(row, null, 2) + '\n', { flag: 'wx' })
  log('published', { targetS, publishS, verifiedS })
} finally {
  view.release()
  executor.close()
}
