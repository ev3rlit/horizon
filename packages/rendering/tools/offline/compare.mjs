// Fixed camera paths evaluated only after both independent halves have been sealed.
// The three prefixes share the exact same binary64 path records.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { freezeFrame, pathTrace, renderFilm } from '@everlight/rendering/offline'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { roomFrame } from '../../../../examples/rendering/demos/reference/offline.ts'
import {
  digest,
  load64,
  mean,
  metrics,
  names,
  reference,
  seeds,
  spp,
  statistics,
  stats,
  zones,
} from './metrics.mjs'
const [raw, out, mode = 'uniform', ...shots] = process.argv.slice(2)
const seal = readFileSync(join(raw, 'sealed.json'))
const { results, reference: condition, implementation } = JSON.parse(seal)
assert.deepEqual(reference, condition)
assert.equal(implementation, digest(readFileSync(join(raw, 'sources.sha256'))))
const which = shots.length ? shots : names
const known = new Map()
for (const name of which) {
  assert(names.includes(name))
  const { halves, mean, zones } = results[name]
  const values = load64(join(raw, name + '.mean.f64'))
  assert.equal(digest(values), mean)
  const [a, b] = reference.seeds.map((s, i) => {
    const part = load64(join(raw, name + '.' + s + '.f64'))
    assert.equal(digest(part), halves[i])
    return part
  })
  assert.deepEqual(
    values,
    a.map((v, i) => (v + b[i]) * 0.5),
  )
  for (const [zone, r] of Object.entries(metrics(name, a, values, b))) {
    assert(
      zones[zone].stable &&
        r.nrmse <= reference.maxSplitNRMSE &&
        Math.abs(r.bias) <= reference.maxSplitBias,
      'unstable ' + name + '.' + zone,
    )
  }
  known.set(name, values)
}

async function develop(samples, pixels, spp, seed) {
  const step = samples.length / (pixels.length * 9)
  const film = await renderFilm(
    {
      center: () => ({ instance: -1, depth: 0, normal: [0, 0, 0] }),
      sample: (i, _y, j) => {
        const k = (i * step + j) * 9
        return {
          emission: samples.subarray(k, k + 3),
          direct: samples.subarray(k + 3, k + 6),
          indirect: samples.subarray(k + 6, k + 9),
        }
      },
    },
    { width: pixels.length, height: 1, spp, key: 'probe.' + seed },
  )
  assert(film.counts.every((c) => c === spp) && film.paths === pixels.length * spp)
  const a = new Float64Array(pixels.length * 9)
  for (let i = 0; i < pixels.length; i++) {
    for (const [j, layer] of [film.emission, film.direct, film.indirect].entries())
      a.set(layer.subarray(i * 3, i * 3 + 3), i * 9 + j * 3)
  }
  assert(
    a.every(Number.isFinite) &&
      film.radiance.every(Number.isFinite) &&
      film.variance.every(Number.isFinite),
  )
  return { a, pass: film.maxPassError, rounding: film.maxRoundingError, variance: mean(film.variance) }
}

mkdirSync(out, { recursive: true })
const engine = nativeExecutor({ workers: 8 })
try {
  for (const name of which) {
    const frame =
      name === 'room'
        ? freezeFrame(roomFrame('red'), { time: 0, diffuse: true })
        : scanFrame(name === 'structure' ? 0 : 1, { detail: name === 'detail' })
    const input = JSON.parse(readFileSync(join(raw, name + '.input.json')))
    assert.deepEqual(frame, input.frame, 'source or observation changed')
    assert.equal(results[name].input, input.sha256)
    const areas = zones(name)
    const pixels = Uint32Array.from(Object.values(areas).flat())
    const rows = []
    let report
    for (const seed of seeds) {
      const policy = (mode === 'uniform' ? pathTrace : scanPolicy)(spp.at(-1), seed)
      const start = performance.now()
      const view = engine.prepare(frame, policy)
      report ??= view.report
      try {
        const { values, paths, shadow, rays } = view.read(pixels, 0, spp.at(-1))
        const sampleMs = performance.now() - start
        assert.equal(paths, pixels.length * spp.at(-1))
        for (const n of spp) {
          const { a, pass, rounding, variance } = await develop(values, pixels, n, seed)
          const file = name + '.' + seed + '.' + n + '.f64'
          writeFileSync(join(out, file), a)
          rows.push({
            seed,
            spp: n,
            file,
            sha256: digest(a),
            pass,
            rounding,
            variance,
            ...(n === spp.at(-1) && { paths, shadow, rays, sampleMs }),
            zones: metrics(name, a, known.get(name)),
          })
        }
      } finally {
        view.release()
      }
    }
    const summary = {}
    for (const zone of Object.keys(areas)) {
      const at = spp.map((n) => {
        const all = rows.filter((r) => r.spp === n).map((r) => r.zones[zone])
        return {
          spp: n,
          rmse: stats(all.map((r) => r.rmse)),
          nrmse: stats(all.map((r) => r.nrmse)),
          bias: mean(all.map((r) => r.bias)),
        }
      })
      const end = at.at(-1)
      const pass =
        end.rmse.median < at[0].rmse.median &&
        end.nrmse.median <= statistics.maxNRMSE &&
        Math.abs(end.bias) <= statistics.maxAbsRelativeBias
      summary[zone] = { at, pass }
      console.log(
        name,
        zone,
        pass ? 'pass' : 'miss',
        ...at.map((a) => a.nrmse.median.toFixed(4)),
        end.bias.toFixed(5),
      )
    }
    const maxPassError = Math.max(...rows.map((r) => r.pass))
    const result = {
      frame,
      mode,
      report,
      seal: digest(seal),
      maxPassError,
      summary,
      rows,
      pass: maxPassError <= statistics.linearAbsolute && Object.values(summary).every((v) => v.pass),
    }
    writeFileSync(join(out, name + '.json'), JSON.stringify(result, null, 2) + '\n')
  }
} finally {
  engine.close()
}
