// node profile.mjs [probe-directory] | cmp - profile.json
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.argv[2] ?? fileURLToPath(new URL('probes/', import.meta.url))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const inputs = {}
function read(name) {
  const file = name === 'runtime.json' ? new URL(name, import.meta.url) : join(root, name)
  const bytes = readFileSync(file)
  inputs[name] = sha(bytes)
  return JSON.parse(bytes)
}
const runtime = read('runtime.json')
const round = (n) => Number(n.toFixed(3))
const mean = (xs) => xs.reduce((s, n) => s + n, 0) / xs.length
function median(xs) {
  xs.sort((a, b) => a - b)
  return round((xs[Math.floor((xs.length - 1) / 2)] + xs[Math.floor(xs.length / 2)]) / 2)
}
const { adapter, chrome, bundle, reconstruction, spp } = runtime.structure
assert.match(bundle, /^[0-9a-f]{64}$/)
assert.equal(spp, 1)
assert.deepEqual(reconstruction, { iterations: 3, frames: 8, stable: true })
const profile = {
  adapter,
  chrome,
  runtimeBundle: bundle,
  api: 'webgpu',
  spp,
  reconstruction,
  probe: { seed: 1306, frames: [182, 193], warmup: 2, counterFrames: [182, 185] },
  scope: [
    'runtime.json supplies UI intervals. The probe builds were separate and their changes remain unapplied. New UI fps and full-sequence quality remain unverified.',
    'The probe harness sets the seed and measures through grading, before hashing and timestamp resolution. The receipts omit probe bundle identifiers.',
    'Each case starts with fresh history. Shorter quarter and double runs end at 191 and 188. RGB matches compare all recorded display hashes to timing/base at the same frame.',
    'Counter runs replace the final output vector, including guide positions. Only traversal counts from these four frames are used.',
  ],
  cases: {
    base: '3 bounces, 128 px tiles, 8-instance leaves',
    control: 'repeat base',
    single: '352 px tiles',
    finite: 'indexed finite checks',
    grade: 'skip unused desert default display',
    hostCombined: 'single + finite + desert grade',
    treeCombined: 'hostCombined + sah2',
    tree: 'TLAS only. leaf2 changes leaf size. sah2 and sah8 use 16-bin surface area splits, suffix is leaf size.',
    scale: 'quarter, half and double apply to both axes. one-bounce and b1 cap depth at 1.',
  },
  countersPerPixel: ['instanceNodes', 'meshNodes', 'triangleTests', 'rayQueries'],
  inputsSha256: inputs,
}
for (const shot of ['structure', 'desert']) {
  const r = runtime[shot],
    desert = shot === 'desert'
  const native = desert ? [344, 144] : [160, 240]
  assert.equal(r.size, native.join('x'))
  assert.equal(r.look, desert ? 'amber -4 EV' : 'AgX')
  assert.deepEqual(r.warnings, [])
  assert.equal(r.paths, native[0] * native[1] * r.frames * spp)
  assert.deepEqual(
    [r.adapter, r.chrome, r.bundle, r.spp, r.reconstruction, r.frames],
    [adapter, chrome, bundle, spp, reconstruction, 288],
  )
  const { intervalsMs, fps, matchingFrames } = r.display
  assert.deepEqual(matchingFrames, [185, 208])
  assert.equal(intervalsMs.length, 24)
  assert(intervalsMs.every((ms) => Number.isFinite(ms) && ms > 0))
  assert(Math.abs(1000 / fps - mean(intervalsMs)) < 0.0051) // intervals rounded to 0.01 ms
  const out = (profile[shot] = {
    size: r.size,
    look: r.look,
    ui: { intervals: intervalsMs.length, matchingFrames, fps: round(fps) },
  })
  const suites = {
    timing: ['base', 'quarter', 'half', 'double', 'one-bounce', 'single', 'control'],
    host: desert
      ? ['base', 'finite', 'grade', 'combined', 'control']
      : ['base', 'finite', 'combined', 'control'],
    tree: desert
      ? ['base', 'sah2', 'combined']
      : ['base', 'leaf2', 'sah8', 'sah2', 'combined', 'control'],
    counts: ['b3', 'b1'],
    ...(!desert && { treecounts: ['base', 'sah2'] }),
  }
  let reference, counts
  for (const [mode, labels] of Object.entries(suites)) {
    const data = read(shot + '-' + mode + '.json')
    assert.deepEqual(
      [data.shot, data.mode, data.adapter, data.chrome, data.errors],
      [shot, mode, adapter, chrome, []],
    )
    assert(!data.failure && data.features.includes('timestamp-query'))
    assert.deepEqual(
      data.results.map((r) => r.label),
      labels,
    )
    const counters = mode.endsWith('counts'),
      rows = (out[mode] = {})
    for (const { label, frames, size, limit, edge } of data.results) {
      const scale = { quarter: 0.25, half: 0.5, double: 2 }[label] ?? 1
      assert.deepEqual(
        size,
        native.map((n) => n * scale),
      )
      assert.equal(edge, ['single', 'combined'].includes(label) ? 352 : 128)
      assert.equal(limit, ['one-bounce', 'b1'].includes(label) ? 1 : 3)
      assert.equal(frames.length, counters ? 4 : label === 'quarter' ? 10 : label === 'double' ? 7 : 12)
      const [w, h] = size,
        pixels = w * h
      reference ??= frames
      for (const [i, f] of frames.entries()) {
        assert.equal(f.frame, 182 + i)
        assert.match(f.hash, /^[0-9a-f]{64}$/)
        assert(Number.isInteger(f.hits) && f.hits > 0 && f.hits <= pixels)
        if (scale === 1) assert.equal(f.hits, reference[i].hits)
        assert.equal(f.stats.submissions, 2 * Math.ceil(w / edge) * Math.ceil(h / edge))
        if (i >= 2) assert.deepEqual([f.stats.uploads, f.stats.builds], [0, 0])
        if (counters) {
          assert.deepEqual(f.gpu, {})
          for (const a of [f.guideCounters, f.transportCounters])
            assert(a.length === 4 && a.every((n) => Number.isSafeInteger(n) && n > 0))
          assert.equal(f.guideCounters[3], pixels)
          if (label === 'b1') assert.deepEqual(f.guideCounters, counts[i].guideCounters)
          if (mode === 'treecounts' && label === 'base') {
            assert.deepEqual(f.guideCounters, counts[i].guideCounters)
            assert.deepEqual(f.transportCounters, counts[i].transportCounters)
          }
          continue
        }
        assert.equal(f.stats.historyLength, Math.min(i + 1, 8))
        const { guide, transport, spatial } = f.gpu
        assert(
          [guide, transport, spatial, f.stats.traceMs, f.stats.restoreMs, f.elapsed].every(
            (n) => Number.isFinite(n) && n > 0,
          ),
        )
        assert(
          [
            f.setup,
            f.prepare,
            f.run,
            f.display,
            f.look,
            f.guideWall,
            f.transportWall,
            f.motion,
            f.temporal,
          ].every((n) => Number.isFinite(n) && n >= 0),
        )
        assert(Math.abs(f.elapsed - f.setup - f.prepare - f.run - f.look) < 0.001)
        assert(f.stats.traceMs >= guide + transport && f.stats.totalMs <= f.run + 0.001)
        if (mode !== 'timing') assert(Number.isFinite(f.checks) && f.checks >= 0)
      }
      if (counters) {
        if (label === 'b3') counts = frames
        const perPixel = (key) =>
          [0, 1, 2, 3].map((i) => round(mean(frames.map((f) => f[key][i])) / pixels))
        rows[label] = {
          n: frames.length,
          guide: perPixel('guideCounters'),
          transport: perPixel('transportCounters'),
        }
        continue
      }
      const warm = frames.slice(2),
        med = (fn) => median(warm.map(fn))
      const gpu = (f) => f.gpu.guide + f.gpu.transport
      const display = (f) => f.display + f.look
      if (frames === reference) {
        assert.equal(new Set(reference.map((f) => f.hash)).size, reference.length)
        const avg = (fn) => round(mean(warm.map(fn)))
        out.baseRgbSequenceSha256 = sha(reference.map((f) => f.hash).join(''))
        out.meanMs = {
          n: warm.length,
          elapsed: avg((f) => f.elapsed),
          gpuGuide: avg((f) => f.gpu.guide),
          gpuTransport: avg((f) => f.gpu.transport),
          traceResidual: avg((f) => f.stats.traceMs - gpu(f)),
          restore: avg((f) => f.stats.restoreMs),
          display: avg(display),
          other: avg((f) => f.elapsed - f.stats.traceMs - f.stats.restoreMs - display(f)),
          withinTraceResidual: {
            dispatchMinusGpu: avg((f) => f.guideWall + f.transportWall - gpu(f)),
            film: avg((f) => f.stats.traceMs - f.guideWall - f.transportWall),
          },
          withinRestore: {
            motion: avg((f) => f.motion),
            temporal: avg((f) => f.temporal),
            gpuSpatial: avg((f) => f.gpu.spatial),
          },
          withinDisplay: { default: avg((f) => f.display), look: avg((f) => f.look) },
        }
      }
      const matches = frames.filter((f, i) => f.hash === reference[i].hash).length
      assert.equal(
        matches,
        scale === 1 && limit === 3 ? frames.length : 0,
        shot + ' ' + mode + ' ' + label + ' RGB',
      )
      rows[label] = {
        n: warm.length,
        medianMs: med((f) => f.elapsed),
        gpuTraceMedianMs: med(gpu),
        ...(mode === 'host' && { checksMedianMs: med((f) => f.checks), displayMedianMs: med(display) }),
        rgbMatches: matches + '/' + frames.length,
      }
    }
  }
}
console.log(JSON.stringify(profile, null, 2))
