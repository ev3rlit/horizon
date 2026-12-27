// Locate both the best and the worst *linear* changes against the unjittered
// reference. Do not choose examples by perceived sharpness or RGB differences.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { inputHash, sha } from '../verify/records.mjs'
import { checkRays } from '../verify/surface.mjs'
import { quantiles } from '../verify/clock.mjs'

const base = 'docs/features/graphics/v1/measurements/'
const open = (path) => gunzipSync(readFileSync(base + path + '.json.gz'))
export function effects(height, mode, version = 'covered') {
  assert([720, 1080].includes(height) && ['temporal', 'taa'].includes(mode))
  const bytes = readFileSync(base + 'input.json')
  assert.equal(sha(bytes), inputHash)
  const input = JSON.parse(bytes)
  const spec = input.files.find((f) => f.height === height),
    raw = open('masks/' + height)
  assert.equal(sha(raw), spec.hash)
  const mask = JSON.parse(raw)
  checkRays(input, spec, mask)
  const width = (height * 16) / 9
  const rows = [
    ['native', 'baseline'],
    [mode, 'baseline'],
    [mode, version],
  ].map(([m, v]) => {
    const r = JSON.parse(open('recovery/webgl2-' + height + '-' + m + '-' + v))
    assert.deepEqual([r.input, r.mode, r.version, r.height, r.api], [inputHash, m, v, height, 'webgl2'])
    return r.capture.data
  })
  const samples = mask.frames.flatMap(({ seq, reveals }, i) => {
    const values = rows.map((row) => {
      const p = row.pixels[i]
      assert.equal(p.seq, seq)
      assert.equal(p.values.reveals.length, reveals.length)
      return p.values.reveals
    })
    return reveals.map(([p, id, age], k) => {
      const [reference, before, after] = values.map((v) => v[k])
      const a = Math.abs(before - reference),
        b = Math.abs(after - reference)
      return {
        seq,
        x: p % width,
        y: Math.floor(p / width),
        id,
        age,
        reference,
        before,
        after,
        a,
        b,
        reduction: a - b,
      }
    })
  })
  const summarize = (all) => {
    const first = quantiles(all.map((v) => v.a)),
      last = quantiles(all.map((v) => v.b))
    const better = all.filter((v) => v.reduction > 0).length,
      worse = all.filter((v) => v.reduction < 0).length
    return {
      n: all.length,
      better,
      worse,
      same: all.length - better - worse,
      p95: [first.p95, last.p95],
      p99: [first.p99, last.p99],
      max: [first.max, last.max],
      mean: ['a', 'b'].map((k) => all.reduce((n, v) => n + v[k], 0) / all.length),
    }
  }
  const total = summarize(samples)
  assert.deepEqual(total.p95, [rows[1].metrics.revealed.p95, rows[2].metrics.revealed.p95])
  const ages = [0, 1, 2].map((i) => summarize(samples.filter((v) => v.age === i)))
  const increasing = [...samples].sort((a, b) => a.reduction - b.reduction)
  return { height, mode, version, total, ages, worst: increasing[0], best: increasing.at(-1) }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const h = process.argv.includes('--720') ? [720] : [720, 1080]
  const out = h.flatMap((height) => ['temporal', 'taa'].map((mode) => effects(height, mode)))
  console.log(JSON.stringify(out, null, 2))
}
