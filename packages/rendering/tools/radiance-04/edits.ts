/** Live Field edit -> select -> publish -> sparse preparation -> observation.
 * Calibration samples precede all scored trials and never include holdout timings. */
import assert from 'node:assert/strict'
import { freemem } from 'node:os'
import { getHeapStatistics } from 'node:v8'
import { tiles } from 'everlight-engine/field'
import { tiledBandHierarchy, type EditCosts } from '@everlight/rendering/radiance'
import { bytes, context, median, repetitions, shift, time } from './measure'

const trial = Number(process.argv[2]),
  count = Number(process.argv[3])
// Same device and same publication contract. A second pass runs blocks of
// one method so a dense replacement cannot always precede the auto path.
const paired = process.argv[4] === 'paired'
const staging = Number(process.env.RADIANCE_STAGING_BYTES ?? 0)
assert(Number.isSafeInteger(staging) && staging >= 0 && (!staging || paired))
const side = 10,
  cells = side ** 3
assert([1000, 10000, 100000, 110000, 1000000, 10000000].includes(count))
const options = { unit: 'W/(m^2*sr)', band: 'visible.500-600nm.v1' } as const
const scope = { id: 'grid', generation: 1 }
const spec = {
  scope,
  unit: options.unit,
  revision: 1,
  at: 1,
  origin: [0, 0, 0],
  originRevision: 0,
  counts: [count / cells, 1, 1],
  side,
  cellM: 1,
  missing: 'unknown',
} as const
const budget = 1024 ** 3
const policy = {
  strategy: 'sparse',
  regions: [{ minimum: [0, -1, -1] as const, maximum: [0.5, 1, 1] as const }],
} as const
const direction = [0, 0, 1] as const
const levels = Array.from({ length: cells }, (_, i) => 1 + ((i + 703) % 11))
const counts = [0, 1, count / 100, count / 10, count / 2, count]
const spec04 = context(trial, { spec, levels, counts, budget, policy, direction, band: options.band })
const profile = spec04.cpu + '/' + spec04.version + '/field'
const input = time(() =>
  [levels, Array<number>(cells).fill(0)].map((values) =>
    Array.from({ length: count / cells }, (_, i) => ({ index: [i, 0, 0] as const, values })),
  ),
)
const source = time(() =>
  input.value.map((pages) => {
    const value = tiles(spec, pages)
    assert(value.ok)
    return value.value
  }),
)
const [light, dark] = source.value
const geometry = (_: number, position: readonly [number, number, number]) => ({ position, area: 1 })
const initial = time(() => tiledBandHierarchy(light, options.band, geometry))
const tree = initial.value,
  view = tree.residency()
const first = time(() => view.prepare(policy))
const perTile = levels.reduce((a, b) => a + b, 0)
const flux = (perTile * count) / cells
const atStart = bytes()
type Route = 'patch' | 'replace' | 'auto'
function pair(affected: number) {
  const full = Math.floor(affected / cells)
  const rem = affected % cells
  const off = dark.pages.slice(0, full)
  if (rem) off.push({ index: [full, 0, 0], values: levels.map((v, i) => (i < rem ? 0 : v)) })
  const on = light.pages.slice(0, off.length)
  const loss = perTile * full + levels.slice(0, rem).reduce((a, b) => a + b, 0)
  return [
    { pages: off, expected: flux - loss, action: 'off' },
    { pages: on, expected: flux, action: 'on' },
  ] as const
}
function compare(affected: number) {
  if (count >= 1000000) global.gc?.()
  const before = bytes()
  const data = time(() => pair(affected))
  // Refuse a trial that cannot safely stage the packed tree and the two JS edit
  // arrays. This preflight never selects a faster route for the product.
  const free = freemem(),
    heapLimit = getHeapStatistics().heap_size_limit
  const estimate = affected * 320
  const available = staging || Math.max(0, free - 512 * 1024 ** 2)
  const blocked = affected > 0 && (estimate > available || estimate > heapLimit - before.heapUsed)
  const routes: Route[] =
    affected === 0 ? ['patch', 'auto'] : blocked ? ['replace'] : ['patch', 'replace', 'auto']
  const control: EditCosts = {
    stageBytes: budget,
    profile,
    sample: { count, affected, profile, patchMs: 1, replaceMs: 0 },
  }
  const samples: EditCosts[] = []
  const route = (method: Route) =>
    data.value.map(({ pages, action, expected }, i) => {
      const previous = tree.field
      const change = {
        scope,
        unit: options.unit,
        baseRevision: previous.spec.revision,
        at: previous.spec.at + 1,
        pages,
      }
      const start = performance.now()
      const selection = method === 'auto' ? samples[i] : method === 'replace' ? control : undefined
      const result = tree.edit(change, selection)
      const published = performance.now()
      const { incoming, reused, pages: pageCount, peak, bytes: resident } = view.prepare(policy)
      const ready = performance.now()
      const q = view.query({ direction })
      const end = performance.now()
      assert.equal(q.status, 'ready')
      assert.equal(q.value, expected)
      assert.equal(q.unit, 'W/sr')
      assert.equal(q.spec.revision, change.baseRevision + 1)
      assert.equal(q.spec.at, change.at)
      assert.equal(result.fieldWork.cells, affected)
      if (method !== 'auto') assert.equal(result.method, method)
      if (!affected) {
        assert.equal(result.work.visited, 0)
        assert.equal(incoming, 0)
      }
      const { allocated, retained, inspected, summaries } = result.fieldWork
      return {
        method,
        action,
        selected: result.method,
        editMs: published - start,
        copyMs: ready - published,
        queryMs: end - ready,
        totalMs: end - start,
        work: result.work,
        field: { allocated, retained, inspected, summaries },
        incoming,
        reused,
        pageCount,
        peak,
        resident,
        value: q.value,
        active: q.active,
        skipped: q.skipped,
        evaluated: q.evaluated,
      }
    })
  const fixed = routes.filter((method) => method !== 'auto')
  // Warm paths independently before collecting the profile, including both polarities.
  const warm = shift(fixed, trial).flatMap(route)
  const calibrations = count >= 1000000 ? 1 : 3
  const training = Array.from({ length: calibrations }, (_, i) =>
    shift(fixed, i + trial).flatMap(route),
  ).flat()
  for (const { action } of data.value) {
    const estimate = (method: Route) =>
      median(training.filter((x) => x.action === action && x.method === method).map((x) => x.totalMs))
    if (!blocked)
      samples.push({
        profile,
        stageBytes: budget,
        sample: {
          profile,
          count,
          affected,
          patchMs: estimate('patch'),
          replaceMs: affected ? estimate('replace') : estimate('patch'),
        },
      })
  }
  const rounds = count >= 1000000 ? 1 : count === 110000 ? 15 : 9
  const runs = paired
    ? shift(routes, trial - 1).flatMap((method) => {
        const total = training.filter((x) => {
          if (method !== 'auto') return x.method === method
          const { patchMs, replaceMs } = samples[Number(x.action === 'on')].sample
          return x.method === (patchMs <= replaceMs ? 'patch' : 'replace')
        })
        const workMs = median(total.map((x) => x.totalMs))
        // Target at least 40 ms of steady work per polarity for micro-edits.
        // For multi-second transactions use one independent observation per session.
        const repeats = repetitions(workMs)
        if (workMs < 200) route(method)
        return Array.from({ length: repeats }, () => route(method)).flat()
      })
    : Array.from({ length: rounds }, (_, i) => shift(routes, i + trial - 1).flatMap(route)).flat()
  let probe = light
  const diagnostic = data.value.map(({ pages, action }) => {
    const r = time(() =>
      probe.edit({
        scope,
        unit: options.unit,
        baseRevision: probe.spec.revision,
        at: probe.spec.at + 1,
        pages,
      }),
    )
    assert(r.value.ok)
    probe = r.value.value
    assert.equal(probe.work.cells, affected)
    return { action, fieldOnlyMs: r.ms, changed: probe.work.cells }
  })
  const reuse = Array.from({ length: 9 }, () => {
    const start = performance.now()
    const page = view.prepare(policy)
    const value = view.query({ direction })
    const end = performance.now()
    assert.equal(value.value, flux)
    assert.equal(page.incoming, 0)
    return end - start
  })
  return {
    affected,
    setupMs: data.ms,
    preflight: { blocked, free, heapLimit, estimate, available },
    before,
    diagnostic,
    warm,
    training,
    samples,
    runs,
    reuse,
    after: bytes(),
  }
}
const cases = (trial === 2 ? counts.toReversed() : shift(counts, trial === 3 ? 3 : 0)).map(compare)
const compact = (p: typeof first.value) => ({
  bytes: p.bytes,
  peak: p.peak,
  incoming: p.incoming,
  pages: p.pages,
})
console.log(
  JSON.stringify({
    ...spec04,
    paired,
    staging,
    count,
    inputsMs: input.ms,
    constructFieldsMs: source.ms,
    buildMs: initial.ms,
    treeBytes: tree.bytes,
    initialCopyMs: first.ms,
    first: compact(first.value),
    atStart,
    cases,
    final: bytes(),
  }),
)
