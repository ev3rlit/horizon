// Acceptance boundaries for the future collector. All rows here are synthetic.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
const { views, frames, segments, hz } = JSON.parse(
  readFileSync(
    new URL('../../../../rendering/precomputed-lighting/fixtures/02/observations.json', import.meta.url),
  ),
)
const stages = ['visibility', 'depth', 'surface', 'lighting', 'composite', 'present']
const period = 50000 // 3 MHz, exactly 1/60 second
const limit = 128 * 2 ** 20
const p95 = (xs) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]
const natural = (n) => Number.isSafeInteger(n) && n >= 0
const check = (v, why) => {
  if (!v) throw Error(why)
}
const id = (s) => typeof s === 'string' && s.length > 0
function timing(
  { schema, run, device, build, host, api, trial, view, phase, requested, mode, clockHz, epoch },
  rows,
) {
  check(
    schema === 1 &&
      [run, device, build].every(id) &&
      ['editor', 'standalone'].includes(host) &&
      ['webgpu', 'webgl2'].includes(api) &&
      [1, 2, 3].includes(trial) &&
      ['A', 'B', 'V'].includes(requested) &&
      mode === 'timing' &&
      clockHz === 3000000 &&
      natural(epoch),
    'scope',
  )
  const target = views.find((v) => v.id === view),
    edit = Number(phase === 'edit')
  check(target && segments.includes(phase) && rows.length === 720, 'count')
  if (phase === 'cold') check(rows[0].pathUsed === 'A', 'policy.cold')
  let adopted = 0
  for (const [i, r] of rows.entries()) {
    check(
      r.i === i &&
        r.time === i / 60 &&
        r.travel === Math.sin((Math.PI * r.time) / 12) &&
        r.source === target.source[edit] &&
        r.path === target.motion[edit] &&
        id(r.viewKey),
      'input',
    )
    check(
      r.epoch === epoch &&
        natural(r.submit) &&
        natural(r.done) &&
        natural(r.doneTick) &&
        r.submit === r.done &&
        (!i || r.submit > rows[i - 1].submit) &&
        r.accepted === true,
      'receipt',
    )
    check(
      stages.every(
        (s) => r.grids[s]?.length === 2 && target.size.every((n, k) => n === r.grids[s][k]),
      ) && r.native === true,
      'grid',
    )
    check(natural(r.bytes) && r.bytes <= limit, 'memory')
    for (const x of [r.mainMs, r.updateMs]) check(x === null || (Number.isFinite(x) && x >= 0), 'cost')
    check(
      r.pathUsed === requested ||
        (phase === 'cold' &&
          ['B', 'V'].includes(requested) &&
          r.pathUsed === 'A' &&
          r.pipeline === 'A' &&
          r.reason === 'preparing' &&
          !adopted),
      'policy',
    )
    if (r.pathUsed === requested) {
      check(r.pipeline === requested && r.reason === null, 'pipeline')
      if (requested === 'V')
        check(
          id(r.selection) && id(r.receiverPass) && id(r.resolvePass) && r.passSubmit === r.submit,
          'attestation',
        )
      adopted++
    }
  }
  check(adopted > 0, 'policy.incomplete')
  function cadence(times) {
    const gaps = times.slice(1).map((t, i) => t - times[i])
    check(
      gaps.every((dt) => dt > 0),
      'order',
    )
    return times.at(-1) - times[0] <= 719 * period && p95(gaps) <= period
  }
  let display = 'display.unknown'
  const shown = rows.filter((r) => r.present !== null)
  for (const [i, r] of shown.entries())
    check(
      r.present.submit === r.submit &&
        natural(r.present.id) &&
        natural(r.present.tick) &&
        (!i ||
          (r.present.id - shown[i - 1].present.id === r.i - shown[i - 1].i &&
            r.present.tick > shown[i - 1].present.tick)),
      'display.order',
    )
  if (shown.length === 720) display = cadence(rows.map((r) => r.present.tick))
  const cost = (field, budget) =>
    rows.some((r) => r[field] === null) ? 'unknown' : p95(rows.map((r) => r[field])) <= budget
  return {
    completion: cadence(rows.map((r) => r.doneTick)),
    display,
    main: cost('mainMs', 12),
    update: cost('updateMs', 2),
    adopted,
  }
}
const scope = {
  schema: 1,
  run: 'synthetic',
  device: 'fake',
  build: 'fixture',
  host: 'standalone',
  api: 'webgpu',
  trial: 1,
  view: 'tower-fhd',
  phase: 'revisit',
  requested: 'V',
  mode: 'timing',
  clockHz: 3000000,
  epoch: 8,
}
const rows = Array.from({ length: 720 }, (_, i) => ({
  i,
  time: i / 60,
  travel: Math.sin((Math.PI * (i / 60)) / 12),
  source: views[0].source[0],
  path: views[0].motion[0],
  viewKey: 'synthetic-' + i,
  epoch: 8,
  submit: i,
  done: i,
  doneTick: period * (1 + i),
  accepted: true,
  present: { submit: i, id: i, tick: period * (2 + i) },
  grids: Object.fromEntries(stages.map((k) => [k, [1080, 1920]])),
  native: true,
  bytes: limit,
  mainMs: 12,
  updateMs: 2,
  pathUsed: 'V',
  pipeline: 'V',
  reason: null,
  selection: 'read',
  receiverPass: 'hits',
  resolvePass: 'surface',
  passSubmit: i,
}))
test('P5: 720 unique submissions, six native extents, V proof and separate completion and presentation', () => {
  assert.deepEqual([views.length, frames, segments.length, hz], [5, 720, 4, 60])
  assert.equal(2 * views.length * 3 * segments.length * frames, 86400)
  assert.deepEqual(timing(scope, rows), {
    completion: true,
    display: true,
    main: true,
    update: true,
    adopted: 720,
  })
  const modify = (change) => rows.map((r, i) => (i === 1 ? { ...r, ...change } : r))
  for (const [change, reason] of [
    [{ i: 0 }, /input/],
    [{ epoch: 9 }, /receipt/],
    [{ passSubmit: 0 }, /attestation/],
    [{ receiverPass: null }, /attestation/],
    [{ pipeline: 'B' }, /pipeline/],
    [{ present: rows[0].present }, /display.order/],
    [{ bytes: limit + 1 }, /memory/],
    [{ native: false }, /grid/],
    [{ grids: { ...rows[0].grids, depth: [540, 960] } }, /grid/],
    [{ mainMs: NaN }, /cost/],
    [{ pathUsed: 'B' }, /policy/],
  ]) {
    assert.throws(() => timing(scope, modify(change)), reason)
  }
  assert.throws(() => timing(scope, rows.slice(1)), /count/)
  const fallback = {
    pathUsed: 'A',
    pipeline: 'A',
    reason: 'preparing',
    receiverPass: null,
    resolvePass: null,
  }
  const cold = { ...scope, phase: 'cold' }
  const first = { ...rows[0], ...fallback }
  assert.throws(() => timing(cold, rows), /policy.cold/)
  for (const host of ['standalone', 'editor'])
    for (const api of ['webgpu', 'webgl2']) {
      assert.equal(timing({ ...cold, host, api }, [first, ...rows.slice(1)]).adopted, 719)
      for (const requested of ['A', 'B']) {
        const plain = rows.map((r) => ({
          ...r,
          pathUsed: requested,
          pipeline: requested,
          selection: null,
          receiverPass: null,
          resolvePass: null,
        }))
        assert.equal(timing({ ...scope, host, api, requested }, plain).adopted, 720)
      }
    }
  assert.throws(
    () => timing(cold, [first, rows[1], { ...rows[2], ...fallback }, ...rows.slice(3)]),
    /policy/,
  )
  assert.throws(
    () =>
      timing(
        cold,
        rows.map((r) => ({ ...r, ...fallback })),
      ),
    /policy.incomplete/,
  )
  assert.equal(timing(scope, modify({ present: null })).display, 'display.unknown')
  assert.equal(timing(scope, modify({ mainMs: null })).main, 'unknown')
  assert.equal(
    timing(
      scope,
      rows.map((r) => ({ ...r, updateMs: 2.01 })),
    ).update,
    false,
  )
  assert.equal(
    timing(
      scope,
      rows.map((r) => ({ ...r, mainMs: 12.01 })),
    ).main,
    false,
  )
  assert.equal(
    timing(
      scope,
      rows.map((r) => ({ ...r, doneTick: r.doneTick + r.i })),
    ).completion,
    false,
  )
  // Exactly 35 versus 36 slow gaps at the same total elapsed time.
  for (const n of [35, 36]) {
    const altered = rows.map((r) => ({
      ...r,
      doneTick: r.doneTick + Math.max(0, Math.min(r.i, 2 * n - r.i)),
    }))
    assert.equal(timing(scope, altered).completion, n === 35)
  }
})
function input(coldExtra, delays) {
  return delays.length >= 20 && delays.every(natural) && p95(delays) <= 2 * period && coldExtra <= period
}
test('P5: first usable frame and 20 edit/undo events per operation', () => {
  const taps = Array(20).fill(2 * period)
  assert(input(period, taps))
  assert(!input(period + 1, taps))
  assert(!input(0, taps.slice(1)))
  assert(
    !input(
      0,
      taps.map((x) => x + 1),
    ),
  )
})
function spans(blocks) {
  for (const seed of [1306, 1879]) {
    let next = 0
    for (const [s, lo, hi] of blocks.filter((r) => r[0] === seed).sort((a, b) => a[1] - b[1])) {
      check(s === seed && lo === next && natural(hi) && hi > lo, 'range')
      next = hi
    }
    check(next === 256, 'incomplete')
  }
  check(
    blocks.every(([s]) => [1306, 1879].includes(s)),
    'seed',
  )
}
test('R: per pixel, reject gaps, overlap, missing tail and other seeds even after resume', () => {
  const ok = [
    [1306, 128, 256],
    [1879, 0, 256],
    [1306, 0, 128],
  ]
  spans(ok)
  assert.throws(() => spans(ok.slice(1)), /incomplete/)
  assert.throws(() => spans([...ok, ok[0]]), /range/)
  assert.throws(() => spans([[1306, 129, 256], ...ok.slice(1)]), /range/)
  assert.throws(() => spans([...ok, [1999, 0, 256]]), /seed/)
})
const y = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const difference = (a, b) => sum(a.map((v, i) => Math.abs(v - b[i])))
function errors(data) {
  const [x, z, a, b, v] = data.map((row) => row.map(y))
  check(
    x.length > 0 &&
      [x, z, a, b, v].every((row) => row.length === x.length && row.every(Number.isFinite)),
    'pixels',
  )
  const ref = x.map((n, i) => (n + z[i]) / 2),
    signal = sum(ref.map(Math.abs)),
    den = Math.max(signal, 0.01 * x.length)
  const [A, B, V] = [a, b, v].map((row) => difference(row, ref) / den)
  const noise = difference(x, z) / den
  return { A, B, V, noise, signal }
}
const stable = ({ A, B, V, noise }) => V <= Math.max(A, noise) && V <= Math.max(B, noise)
function improves(regions) {
  check([1, 2].includes(regions.length), 'roi')
  if (regions.every((x) => x.A <= x.noise) || regions.some((x) => !x.signal)) return 'unknown'
  return sum(regions.map((x) => x.V)) <= 0.8 * sum(regions.map((x) => x.A))
}
const energy = (total, ...terms) =>
  Math.abs(total - sum(terms)) <= Math.max(0.0001, 0.001 * Math.abs(total))
function converged(elapsedTicks, mask, support) {
  check(mask.length === support.length, 'denominator')
  const pixels = support.filter((_, i) => mask[i])
  if (!pixels.length) return 'unknown'
  return (
    natural(elapsedTicks) &&
    elapsedTicks <= 6000000 &&
    pixels.filter((p) => p.current && p.valid && p.c >= 0.8 && p.c <= 1).length >= 0.9 * pixels.length
  )
}
test('P3/P5: independent mask, 2 seconds, linear closure, two-seed comparisons and both regression caps', () => {
  const mask = Array(10).fill(true)
  const points = mask.map((_, i) => ({ c: 0.8, current: i !== 0, valid: true }))
  assert(converged(6000000, mask, points))
  assert(!converged(6000001, mask, points))
  assert(!converged(6000000, mask, points.with(1, { ...points[1], c: 0.79999 })))
  assert.throws(() => converged(0, mask, points.slice(1)), /denominator/)
  assert(energy(0, 0.0001))
  assert(!energy(0, 0.000101))
  assert(energy(100, 1, 2, 97))
  assert(!energy(100, 1, 2, 96.89))
  const grey = (v) => [[v, v, v]]
  const e = errors([10, 10, 15, 14, 14].map(grey))
  assert(improves([e]) && stable(e))
  assert(!improves([e, { ...e, V: 0.40001 }]))
  assert(improves([e, { ...e, V: 0.39999 }]))
  assert(!stable({ ...e, B: 0.39 }))
  assert(!stable({ ...e, A: 0.39 }))
  assert.equal(improves([{ ...e, noise: e.A }]), 'unknown')
  assert.equal(improves([errors([0, 0, 1, 0, 0].map(grey))]), 'unknown')
  assert.throws(() => errors([grey(1), grey(1), [], grey(1), grey(1)]), /pixels/)
})
