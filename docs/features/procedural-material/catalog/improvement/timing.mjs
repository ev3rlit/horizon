import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const sha = (b) => createHash('sha256').update(b).digest('hex')
const stage = sha(readFileSync(new URL('./stage.mjs', import.meta.url)))
const targets = { interval: 20, gpu: 16.67, first: 100, complete: 1000, atlas: 64 * 1024 * 1024 }
const number = (x) => Number.isFinite(x) && x >= 0
const p = (a, q = 0.95) => {
  assert.ok(a.length > 0 && a.every(number))
  return [...a].sort((a, b) => a - b)[Math.ceil(q * a.length) - 1]
}
const median = (a) => (a.every(number) ? p(a, 0.5) : null)
const ms = (value) => (value == null ? null : Number(value.toFixed(4)))
const maximum = (a) => p(a, 1)
const controls = ['legacy', 'oak', 'wear', 'pane', 'bottle', 'skin']
const apis = ['webgpu', 'webgl2']
const report = {
  stage,
  targets,
  environment: null,
  workloads: {},
  preview: {},
  counts: { runs: 0, frames: 0, edits: 0, valid: 0 },
}
const beforeOnly = process.argv.includes('--before')
const versions = beforeOnly ? ['before'] : ['before', 'after']
const anchors = new Map()
const medianKeys = (trials, keys) =>
  Object.fromEntries(keys.map((k) => [k, ms(median(trials.map((r) => r[k])))]))
const limits = (values) =>
  Object.fromEntries(
    Object.keys(values).map((k) => [
      k,
      values[k] === null ? 'unmeasured' : values[k] <= targets[k] ? 'pass' : 'fail',
    ]),
  )
const phases = { still: [0, 120], movement: [120, 360], inputs: [360, 480], return: [480, 600] }
function measure(frames) {
  const valid = frames.filter((f) => f.missing === undefined && number(f.gpu))
  const worst = maximum(frames.map((f) => f.interval))
  const peak = frames.findIndex((f) => f.interval === worst)
  const drops = frames.filter((f) => f.interval > 20).length
  const gpu = valid.length >= frames.length * 0.95 ? p(valid.map((v) => v.gpu)) : null
  return {
    valid: valid.length,
    interval: p(frames.map((f) => f.interval)),
    gpu,
    over20: drops,
    cpu: p(frames.map((f) => f.cpu)),
    peak,
    peakMs: ms(worst),
    peakCpu: ms(maximum(frames.map((f) => f.cpu))),
    generated: frames.reduce((s, f) => s + (f.generated ?? 0), 0),
    maxGenerated: maximum(frames.map((f) => f.generated ?? 0)),
    evicted: frames.reduce((s, f) => s + (f.evicted ?? 0), 0),
    deferred: maximum(frames.map((f) => f.deferred ?? 0)),
  }
}
const earlier = process.argv.includes('--first')
for (const variant of versions) {
  const batch = earlier && variant === 'after' ? 'first' : variant
  const runs = (report.workloads[variant] = {})
  const preview = (report.preview[variant] = {})
  let build
  for (const backend of apis) {
    const samples = read(
      (variant === 'before' ? 'before/' : earlier ? 'timing/first/' : '') +
        'sphere-' +
        backend +
        '.json',
    )
    assert.equal(samples.api, backend === 'webgpu' ? 'WebGPU' : 'WebGL 2')
    assert.equal(samples.observations.length, 3)
    const proof = samples.observations.map((r) => {
      assert.equal(r.frames.length, 600)
      assert.equal(r.edits.length, 30)
      for (const e of r.edits) assert.ok(e.first > 0 && e.first <= e.complete && e.backend === backend)
      const first = p(r.edits.map((e) => e.first)),
        complete = p(r.edits.map((e) => e.complete)),
        interval = p(r.frames)
      assert.equal(first, r.summary.first)
      assert.equal(complete, r.summary.complete)
      assert.equal(interval, r.summary.frame)
      return { first, complete, interval }
    })
    const values = medianKeys(proof, ['first', 'complete', 'interval'])
    preview[backend] = {
      values,
      gate: limits({
        first: median(proof.map((t) => t.first)),
        complete: median(proof.map((t) => t.complete)),
        interval: median(proof.map((t) => t.interval)),
      }),
      scope: samples.case,
    }
    for (const work of controls) {
      const key = work + '/' + backend,
        summary = []
      const all = Array.from({ length: 3 }, (_, i) =>
        read('timing/' + batch + '/' + work + '-' + backend + '-' + (i + 1) + '.json'),
      )
      for (const [i, data] of all.entries()) {
        const { env, edits, frames, short, info } = data
        const { variant: version, script, buildHash, ...details } = env
        assert.equal(version, variant)
        assert.equal(script, stage)
        assert.equal(data.backend, backend)
        assert.equal(data.work, work)
        assert.equal(short, false)
        assert.deepEqual(data.size, [1920, 1080])
        assert.equal(data.warm, 120)
        assert.equal(frames.length, 600)
        assert.equal(data.execution, 720)
        assert.equal(edits.length, 30)
        assert.ok(
          frames.every((f, j) => number(f.interval) && number(f.cpu) && f.id === frames[0].id + j),
        )
        assert.deepEqual(
          edits.map((e) => e.i),
          Array.from({ length: 30 }, (_, j) => 360 + 4 * j),
        )
        report.environment ??= details
        assert.deepEqual(details, report.environment)
        build ??= buildHash
        assert.equal(buildHash, build)
        assert.ok(info.atlasBytes <= targets.atlas)
        for (const image of [data.before, data.after]) {
          assert.deepEqual([image.width, image.height], data.size)
          assert.equal(image.values.length, 16 * 12 * image.channels)
          assert.ok(image.values.every(Number.isFinite) && new Set(image.values).size > 3)
        }
        assert.notDeepEqual(data.before.values, data.after.values)
        const anchor = edits.map((e) => {
          const { cpu, tick, steps, ...fixed } = e
          return fixed
        })
        if (!anchors.has(work)) anchors.set(work, anchor)
        assert.deepEqual(anchor, anchors.get(work))
        const m = measure(frames)
        assert.equal(m.valid, data.result.valid)
        assert.equal(m.gpu, data.result.gpu)
        assert.equal(m.interval, data.result.frame)
        if (work === 'wear') {
          assert.ok(m.evicted > 0 && m.generated > 0)
          if (variant === 'after') assert.equal(m.maxGenerated, 1)
        }
        summary.push({ ...m, editTick: p(edits.map((e) => e.tick)) })
        report.counts.runs++
        report.counts.frames += frames.length
        report.counts.edits += edits.length
        report.counts.valid += m.valid
      }
      const g = median(summary.map((t) => t.gpu)),
        f = median(summary.map((t) => t.interval))
      runs[key] = {
        values: medianKeys(summary, [
          'interval',
          'gpu',
          'cpu',
          'peakMs',
          'peakCpu',
          'over20',
          'maxGenerated',
          'generated',
          'deferred',
          'evicted',
          'editTick',
        ]),
        gate: limits({ interval: f, gpu: g, atlas: all[0].info.atlasBytes }),
        valid: summary.map((t) => t.valid),
        peak: summary.map((t) => [t.peak, t.peakMs]),
        phases: Object.fromEntries(
          Object.entries(phases).map(([label, [lo, hi]]) => [
            label,
            medianKeys(
              all.map((r) => measure(r.frames.slice(lo, hi))),
              ['interval', 'gpu', 'cpu', 'peakMs'],
            ),
          ]),
        ),
        first: medianKeys(
          all.map((r) => r.startup),
          ['device', 'build', 'submit'],
        ),
        atlasBytes: all[0].info.atlasBytes,
      }
    }
  }
  report[variant + 'Build'] = build
}
if (!beforeOnly)
  writeFileSync(
    new URL(earlier ? './timing-first.json' : './timing.json', import.meta.url),
    JSON.stringify(report, null, 2) + '\n',
  )
console.log(JSON.stringify({ counts: report.counts, preview: report.preview[versions.at(-1)] }))
for (const [key, r] of Object.entries(report.workloads[versions.at(-1)])) {
  const { interval, gpu, peakMs, maxGenerated } = r.values
  console.log(key, interval, gpu, peakMs, maxGenerated, r.gate.gpu)
}
