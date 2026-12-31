// Run at repository root with node --import tsx. CPU only, no frame or device cache.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import * as native from '@everlight/rendering/offline/node'
import * as published from '../../../../../../../examples/rendering/spatial-scan/gpu-export.mjs'
import * as scan from '../../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as sampling from '../../../../../../../examples/rendering/spatial-scan/sampling.ts'
import {
  digest,
  load64,
  names,
  read,
  seeds,
  zones,
  statistics,
} from '../../../../../../../packages/rendering/tools/offline/metrics.mjs'
import { oracle } from '../../../../../../../packages/rendering/tools/offline/trace-metrics.mjs'

const root = 'docs/features/rendering/offline-path-tracing/evidence/03-native/'
const json = (file) => JSON.parse(readFileSync(root + file))
const samples = 256
const pair = seeds.slice(0, 2)
const { views } = read('shots')
// Optional local production files. Reading them neither opens a graphics device nor renders a frame.
if (process.argv[2] === '--published') {
  for (const name of names.slice(0, 3)) {
    const frame = json('production/' + name + '.json').results[0]
    const saved = await published.loadFrame('artifacts/pt-release/exports', frame)
    assert(saved, name + ': missing frame 184')
    console.log(name, saved.paths, saved.packet.counts.length, saved.sha256)
  }
} else if (process.argv[2] === '--oracle') {
  const { seeds, sppEach } = read('criteria').reference
  const rows = {}
  for (const name of names.slice(0, 3)) {
    const mean = oracle(name)
    const [a, b] = seeds.map((s) => load64(root + 'stratified/' + name + '.' + s + '.f64'))
    let p = 0
    rows[name] = {}
    for (const [zone, indices] of Object.entries(zones(name))) {
      let indirect = 0,
        total = 0,
        difference = 0
      for (let j = 0; j < indices.length; j++, p++) {
        indirect += light([2], mean, p)
        total += light([0, 1, 2], mean, p)
        difference += Math.abs(light([2], a, p) - light([2], b, p))
      }
      assert(total > 0 && indirect > 0)
      rows[name][zone] = {
        indirectShare: indirect / total,
        splitIndirect: difference / Math.max(indirect, statistics.blackFloor * indices.length),
      }
    }
    assert.equal(p * 9, mean.length)
  }
  console.log(JSON.stringify({ seeds, sppEach, rows }, null, 2))
} else {
  assert.equal(process.argv.length, 2)
  compareRegions()
}

function light(layers, src, p) {
  let y = 0
  for (const layer of layers) {
    const off = 9 * p + 3 * layer
    y += 0.2126 * src[off] + 0.7152 * src[off + 1] + 0.0722 * src[off + 2]
  }
  return y
}

function compareRegions() {
  const executor = native.nativeExecutor({ workers: 2 })
  const report = { seconds: 7.68, travel: 0, samples, seeds: pair, workers: 2, views: [] }
  try {
    for (const [i, { detail, size, roi }] of views.entries()) {
      const name = names[i]
      const expected = json('stratified/' + name + '.input.json')
      const target = scan.scanFrame(i ? 1 : 0, { time: 7.68, travel: 0, detail, size })
      assert.deepEqual(target, expected.frame)
      const reference = oracle(name)
      const areas = zones(name)
      const pixels = Uint32Array.from(Object.values(areas).flat())
      assert.equal(pixels.length, expected.pixels)
      assert.equal(new Set(pixels).size, pixels.length)
      assert.equal(reference.length, pixels.length * 9)
      const production = json('production/' + name + '.json').results[0]
      assert.equal(production.sourceKey, target.sourceKey)
      assert.notEqual(production.viewKey, target.viewKey)
      assert.equal(production.time, 184 / 24)
      assert.equal(production.paths, size[0] * size[1] * samples)
      assert.equal(production.checkpoint.committedPaths, production.paths)
      const gpu = {}
      for (const api of ['webgpu', 'webgl2']) {
        const files = readdirSync(root + 'metrics').filter(
          (f) => f.startsWith(api + '.' + name + '.metrics.') && f.includes('.256.-1.'),
        )
        assert.equal(files.length, 1)
        const capture = json('metrics/' + files[0])
        assert.deepEqual(capture.errors, [])
        assert.deepEqual(capture.options.size, size)
        assert.deepEqual(capture.options.seeds, seeds)
        const expectedPairs = new Set(Object.keys(roi).flatMap((k) => seeds.map((s) => k + '.' + s)))
        for (const row of capture.results) {
          assert(expectedPairs.delete(row.zone + '.' + row.seed))
          assert.equal(row.viewKey, target.viewKey)
          assert.equal(row.sourceKey, target.sourceKey)
          assert.equal(row.time, 7.68)
          assert.equal(row.spp, samples)
          assert.equal(row.paths, row.width * row.height * samples)
          const region = capture.options.regions.find((r) => r.zone === row.zone)
          assert.deepEqual(region.roi, roi[row.zone])
          assert.equal(row.width, region.tile.width)
          assert.equal(row.height, region.tile.height)
          assert(row.metrics.raw.hash && row.metrics.restored.hash)
        }
        assert.equal(expectedPairs.size, 0)
        gpu[api] = capture.results.length
      }
      const records = []
      const films = []
      for (const seed of pair) {
        const view = executor.prepare(target, sampling.scanPolicy(samples, seed))
        try {
          const { paths, values } = view.read(pixels, 0, samples)
          assert.equal(paths, pixels.length * samples)
          assert.equal(values.length, 9 * paths)
          const film = new Float64Array(pixels.length * 9)
          for (let p = 0; p < pixels.length; p++)
            for (let j = 0; j < samples; j++)
              for (let c = 0; c < 9; c++) film[p * 9 + c] += values[(p * samples + j) * 9 + c] / samples
          assert(film.every(Number.isFinite))
          films.push(film)
          records.push({
            seed,
            paths,
            linear: digest(film),
            build: view.report.build,
            triangles: view.report.triangles,
          })
        } finally {
          view.release()
        }
      }
      const [a, b] = films
      const average = a.map((v, j) => (v + b[j]) / 2)
      const epsilon = statistics.blackFloor
      const comparison = {}
      let start = 0
      for (const [zone, indices] of Object.entries(areas)) {
        function relative(layers, lhs, rhs, denominator) {
          let delta = 0,
            base = 0
          for (let p = start; p < start + indices.length; p++) {
            delta += Math.abs(light(layers, lhs, p) - light(layers, rhs, p))
            base += Math.abs(light(layers, denominator, p))
          }
          return delta / Math.max(epsilon * indices.length, base)
        }
        comparison[zone] = {
          pixels: indices.length,
          splitTotal: relative([0, 1, 2], a, b, average),
          splitIndirect: relative([2], a, b, average),
          meanVsOracleTotal: relative([0, 1, 2], average, reference, reference),
          meanVsOracleIndirect: relative([2], average, reference, reference),
        }
        start += indices.length
      }
      report.views.push({
        name,
        size,
        frame: target,
        gpu,
        production: {
          time: production.time,
          viewKey: production.viewKey,
          seed: production.seed,
          paths: production.paths,
        },
        records,
        comparison,
      })
    }
    console.log(JSON.stringify(report, null, 2))
  } finally {
    executor.close()
  }
}
