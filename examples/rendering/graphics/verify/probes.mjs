import assert from 'node:assert/strict'
import { checkStats, elapsed, near } from './clock.mjs'

// For a zero-jitter unit lattice, find the two nearest points by enumeration.
// Approximate the gradient of their distance gap with symmetric differences.
function cell(i) {
  const point = [((i % 4) + 0.5) / 4, i & 4 ? 9 / 16 : 7 / 16, i & 8 ? 17 / 32 : 15 / 32]
  function candidates(p) {
    const list = []
    for (const x of [-0.5, 0.5, 1.5])
      for (const y of [-0.5, 0.5, 1.5])
        for (const z of [-0.5, 0.5, 1.5]) {
          const delta = [p[0] - x, p[1] - y, p[2] - z]
          list.push([...delta, Math.hypot(...delta)])
        }
    return list.sort((a, b) => a[3] - b[3])
  }
  function gap(p) {
    const [a, b] = candidates(p)
    return 0.5 * (b[3] - a[3])
  }
  const [nearest, next] = candidates(point)
  const gradient = point.map((_, k) => {
    const p = point.slice(),
      m = point.slice()
    p[k] += 1e-6
    m[k] -= 1e-6
    return (gap(p) - gap(m)) / 2e-6
  })
  return { nearest, next, edge: [...gradient, gap(point)] }
}

// 04 kept the per-pass timestamps of the small day scene only in the local files.
function day(result, raw, legacy) {
  const { values, valid, idle, ratio, gpu, counts } = result
  const source = raw?.data.rounds.filter((r) => r.role === 'cost')
  if (source)
    assert.deepEqual(
      source.map((r) => r.sequence.length),
      [31, 31, 31, 31],
    )
  assert.equal(values.length, 120)
  const times = [],
    ratios = []
  values.forEach(([seq, submissions, revision, submitMs, idleMs, total, missing, query], i) => {
    const view = Math.floor(i / 30)
    assert.equal(seq, 1 + (i % 30))
    assert.equal(revision, 2 * seq + 1)
    assert.deepEqual(submissions, [32 + view * 31 + seq])
    const original = source?.[view].sequence[seq]
    if (original) {
      const r = original,
        t = r.timing
      assert.deepEqual(
        [r.seq, t.submissions, r.revision, r.submitMs, r.idleMs, t.gpu, t.missing, t.rawQueryMs ?? null],
        values[i],
      )
      if (!legacy && query === null) {
        const spans = t.passes
          .filter((p) => p.milliseconds !== null)
          .map((p) => [Math.round(1e6 * p.begin), Math.round(1e6 * p.end)])
        near(total, elapsed(spans), 'day submission')
      }
    }
    // The first WebGL profile predates rawQueryMs. Missing values stay missing.
    if (legacy && total === null) {
      assert(query === null && missing === 'range')
      return
    }
    const duration = query ?? total
    assert(Number.isFinite(duration) && duration > 0 && idleMs >= submitMs && submitMs > 0)
    if (query !== null) ratios.push(query / idleMs)
    if (duration <= idleMs + 0.35) {
      assert(total === duration && missing === null)
      times.push(duration)
    } else assert(total === null && missing === 'range')
  })
  assert.equal(valid, times.length)
  assert.deepEqual(counts, valid === 120 ? { valid } : { valid, range: 120 - valid })
  checkStats(
    idle,
    values.map((v) => v[4]),
  )
  if (ratios.length) checkStats(ratio, ratios)
  if (times.length >= 114) checkStats(gpu, times)
  else assert.equal(gpu, null)
  return times.length
}

export function qualify(record, input, loadRaw) {
  assert.equal(record.input, input)
  const profiles = {}
  for (const { api, profile, results } of record.checks) {
    const name = api + '-' + profile
    assert(!profiles[name])
    const tags = results.map((r) => r.tag)
    const required = ['field', 'cells', 'sky', 'visibility', 'first', 'short', 'half-1']
    if (name !== 'webgl2-default') required.push('half-2', 'base-1', 'base-2')
    assert.deepEqual(tags.sort(), required.sort())
    const samples = {}
    for (const result of results) {
      const { tag, values: v } = result
      const raw = loadRaw?.(
        (profile === 'default' ? '' : profile + '/') + 'gates/' + api + '/' + tag + '.json',
      )
      if (raw) {
        assert.equal(raw.id, result.id)
        assert.equal(raw.input, input)
        assert.equal(raw.data.pass, result.pass)
        if (raw.data.values) assert.deepEqual(raw.data.values, v)
      }
      assert(result.adapter.fallback === false && result.timer)
      if (tag === 'field') {
        assert.deepEqual(
          v.map((e) => e.cpu),
          [0.2, 0.8],
        )
        v.forEach(({ cpu, pixels }) =>
          assert(pixels.count === 16 && Math.abs(pixels.first - cpu) < 1e-6 && pixels.error < 1e-6),
        )
      } else if (tag === 'visibility') {
        assert(v.flat[3] === 1 && v.empty[3] === 1 && v.corner[3] > 0 && v.corner[3] < 0.99)
        assert.deepEqual(v.unoccluded.slice(0, 2), [40, 50])
        assert.deepEqual(v.occluded.slice(0, 2), [10, 12.5])
      } else if (tag === 'cells') {
        const cells = Array.from({ length: 16 }, (_, i) => cell(i))
        for (const key of ['nearest', 'next', 'edge']) {
          const { expected, actual } = v[key]
          assert.equal(actual.length, 16)
          assert.equal(expected.flat().length, 64)
          assert.equal(actual.flat().length, 64)
          const target = cells.flatMap((c) => c[key])
          expected.flat().forEach((x, i) => near(x, target[i], 'cell ' + key))
          actual.flat().forEach((x, i) => assert(Math.abs(x - target[i]) <= 1e-5))
        }
      } else if (tag === 'sky') {
        assert.equal(v.evaluations, 61)
        assert.deepEqual(
          v.frames.map((x) => x.completed),
          [1, 1, 1, 1, 5, 5],
        )
        for (const { outputs } of v.frames) {
          assert.equal(outputs.length, 2)
          for (const { soil, color } of outputs) {
            assert(soil.count === 4 && color.count === 1024)
            assert(Math.abs(soil.first - 0.2) < 1e-6 && Math.abs(color.first - 0.22 * 0.9) <= 1 / 255)
            assert(soil.error <= 1e-6 && color.error <= 1 / 255)
          }
        }
      } else if (tag === 'first' || tag === 'short') {
        assert.equal(result.frames, tag === 'first' ? 1 : 5)
        if (raw) assert.equal(raw.data.rounds[0].sequence.length, result.frames)
      } else samples[tag] = day(result, raw, name === 'webgl2-default')
      assert.equal(result.pass, !(tag in samples) || samples[tag] >= 114)
    }
    profiles[name] = {
      samples,
      qualified: Object.keys(samples).length === 4 && Object.values(samples).every((n) => n >= 114),
    }
  }
  assert.deepEqual(Object.keys(profiles).sort(), ['webgl2-commands', 'webgl2-default', 'webgpu-default'])
  return profiles
}
