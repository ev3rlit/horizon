// Run the engine's already-declared policy variants over a common native motion
// window. Timestamp reads are present in *all* WebGPU runs in this file. These
// are cost diagnostics only; the 288-interval acceptance report is separate.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import {
  timing,
  distribution,
  unpack,
  percentile,
} from '../../../../../../../packages/rendering/tools/offline/native-live-score.mjs'
const root = dirname(fileURLToPath(import.meta.url))
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const labels = {
  webgpu: ['base', 'hybrid', 'direct', 'indirect', 'resolve'],
  webgl2: ['base', 'resolve'],
}
const shots = ['structure', 'desert', 'detail']
const range = (f) => Array.from({ length: 16 }, (_, i) => f(i + 177))
function analyze(label, rows) {
  const source = unpack(join(root, label + '.json.gz'))
  const bundle = source[0].bundle
  const results = {}
  const all = new Set()
  for (const [api, variants] of Object.entries(labels)) {
    for (const [index, shot] of shots.entries()) {
      const reference = source.find((r) => r.api === api && r.index === index && r.mode === 'fixed')
      let views
      for (const variant of variants) {
        const name = [api, shot, variant].join('.')
        const group = rows
          .filter((r) => r.api === api && r.index === index && r.variant === variant)
          .sort((a, b) => a.started.localeCompare(b.started))
        assert.deepEqual(
          group.map((r) => r.run),
          [0, 1, 2, 3],
        )
        for (const row of group) {
          all.add(row)
          assert(!row.failure && !row.errors.length && row.complete && row.motion)
          assert.equal(row.mode, 'window')
          assert(row.durationMs > 0 && row.durationMs < 90000)
          for (const key of ['api', 'size', 'host', 'chrome', 'driver', 'device', 'source', 'bundle'])
            assert.deepEqual(row[key], reference[key])
          const { steps, ...settings } = row.policy
          const { steps: baseSteps, ...base } = reference.policy
          assert.deepEqual(settings, {
            ...base,
            hybrid: variant === 'hybrid',
            reuseDirect: variant === 'direct',
            reuseIndirect: variant === 'indirect',
            nativeResolve: variant === 'resolve',
          })
          assert(baseSteps.every((s) => steps.includes(s)))
          assert.equal(row.timer, api === 'webgpu')
          assert.deepEqual(
            row.frames.map((f) => f.frame),
            range((i) => i),
          )
          const keys = row.frames.map((f) => f.viewKey)
          assert.equal(new Set(keys).size, 16)
          assert.deepEqual(keys, (views ??= keys))
          for (const [i, frame] of row.frames.entries()) {
            assert.equal(frame.stats.triangles, reference.first.stats.triangles)
            assert.equal(frame.stats.uploads, 0)
            assert.equal(frame.stats.readbackBytes, 0)
            assert.equal(frame.stats.historyFrames, Math.min(i + 1, 8))
            assert.equal(frame.paths, row.size[0] * row.size[1])
          }
        }
        const measured = group.slice(1)
        const stats = measured.map((r) => timing(r.frames))
        const full = measured.flatMap((r) => r.frames)
        const valid = full.filter((f) => f.gpu?.valid)
        const peak = Math.max(...group.flatMap((r) => [r.first, ...r.frames]).map((f) => f.stats.bytes))
        const interval = distribution(stats.map((t) => t.interval))
        const ref = results[[api, shot, 'base'].join('.')]
        results[name] = {
          interval,
          change: interval.median / (ref?.interval.median ?? interval.median) - 1,
          latency: distribution(stats.map((t) => t.latency)),
          first: distribution(measured.map((r) => r.first.interval)),
          peak,
          valid: valid.length,
          guidesMs: valid.length
            ? percentile(
                valid.map((f) => f.gpu['trace.guides']),
                0.5,
              )
            : null,
          transportMs: valid.length
            ? percentile(
                valid.map((f) => f.gpu['trace.transport']),
                0.5,
              )
            : null,
          images: [...new Set(group.map((r) => r.image.sha256))],
        }
      }
    }
  }
  assert.equal(rows.length, all.size)
  return { bundle, trials: rows.length, frames: rows.length * 16, results }
}
function show(label, score, rows) {
  console.log(label, score.trials, 'trials', score.frames, 'observations')
  for (const [name, r] of Object.entries(score.results)) {
    if (process.argv.includes('--tails')) {
      const group = rows.filter(
        (item) => item.run > 0 && [item.api, shots[item.index], item.variant].join('.') === name,
      )
      // At sixteen observations the nearest-rank p95 is the maximum.
      const stats = group.map((x) => timing(x.frames))
      console.log(
        name,
        ...['latencyP95', 'intervalP95'].map((k) =>
          distribution(stats.map((t) => t[k])).median.toFixed(2),
        ),
      )
      continue
    }
    console.log(
      name,
      r.interval.median.toFixed(2),
      (100 * r.change).toFixed(1) + '%',
      r.valid,
      'valid',
      r.images.length,
      'distinct images',
    )
  }
}
if (process.argv[2] === '--pack' || process.argv[2] === '--compare') {
  const [dir, label] = process.argv.slice(3)
  assert(/^(A|B[1-6])$/.test(label))
  const rows = readdirSync(dir)
    .filter((f) => f.startsWith('window.') && f.endsWith('.json'))
    .sort()
    .map((f) => read(join(dir, f)))
  const score = analyze(label, rows)
  show(label, score, rows)
  if (process.argv[2] === '--pack') {
    writeFileSync(
      join(root, label + '.policies.json.gz'),
      gzipSync(JSON.stringify(rows), { level: 9 }),
      {
        flag: 'wx',
      },
    )
    writeFileSync(join(root, label + '.policies.json'), JSON.stringify(score, null, 2) + '\n', {
      flag: 'wx',
    })
  }
} else {
  for (const file of readdirSync(root)
    .filter((f) => /^(A|B[1-6])\.policies\.json\.gz$/.test(f))
    .sort()) {
    const label = file.split('.')[0]
    const rows = unpack(join(root, file))
    const score = analyze(label, rows)
    assert.deepEqual(score, read(join(root, label + '.policies.json')))
    show(label, score, rows)
  }
}
