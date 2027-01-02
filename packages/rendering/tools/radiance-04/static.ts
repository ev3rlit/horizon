/** Static far-field CPU comparison. Same ordered sources, visibility and projection.
 * A response prepared for one direction cannot answer the next direction. */
import assert from 'node:assert/strict'
import * as field from 'everlight-engine/field'
import {
  bandHierarchy,
  visibilityFrom,
  type BandElement,
  type HierarchyQuery,
} from '@everlight/rendering/radiance'
import { angularCut } from '../../src/radiance/angular'
import { select } from '../../src/radiance/hierarchy-plan'
import { bytes, context, median, shift, time } from './measure'

const trial = Number(process.argv[2]),
  count = 131072,
  cells = 512
const band = 'visible.500-600nm.v1',
  unit = 'W/(m^2*sr)'
const eye = [0, 0, 4] as const
const box = { minimum: [4, -1, 2], maximum: [257, 1, 2] } as const
const front = [0, 0, 1] as const,
  side = [1, 0, 0] as const
const conditions = ['clear', 'simple', 'turn', 'alternating', 'wall'] as const
type Condition = (typeof conditions)[number]
const meta = context(trial, { count, cells, band, unit, eye, box, conditions, tolerance: 0.005 })
const source = time(() => Array.from({ length: count }, (_, i) => 1 + (i % 7)))
const values = source.value
// Field pages cover contiguous IDs and one normal. Every row has the same area.
const geometry = time(() =>
  Array.from({ length: count }, (_, i): BandElement => ({
    position: [i, 0, 0],
    area: 1,
    radiance: values[i],
    normal: Math.floor(i / cells) % 3 === 1 ? side : front,
  })),
)
const rows = geometry.value
const tiled = time(() =>
  field.tiles(
    {
      scope: { id: 'bench', generation: 1 },
      revision: 1,
      at: 1,
      originRevision: 0,
      counts: [count / cells, 1, 1],
      side: 8,
      cellM: 1,
      unit,
      missing: 'unknown',
      origin: [0, 0, 0],
    },
    Array.from({ length: count / cells }, (_, i) => ({
      index: [i, 0, 0] as const,
      values: values.slice(i * cells, (i + 1) * cells),
    })),
  ),
)
assert(tiled.value.ok)
const grid = tiled.value.value
const build = time(() => bandHierarchy(count, (i) => rows[i], { band, unit }))
const tree = build.value
const profile = meta.cpu + '/static'
const fullWork = {
  revision: 0,
  from: 0,
  to: count,
  count,
  leafSize: 32,
  maxVisits: Number.MAX_SAFE_INTEGER,
}
function workload(kind: Condition) {
  const mask = time((): HierarchyQuery['visibility'] =>
    kind === 'alternating'
      ? ({ from, to }) => (to - from === 1 ? from % 2 : null)
      : kind === 'clear'
        ? undefined
        : visibilityFrom(eye, [box]),
  )
  const visibility = mask.value
  const direction = kind === 'turn' ? side : front
  const request: HierarchyQuery =
    kind === 'wall'
      ? { receiver: { position: eye, normal: [0, 0, -1] }, tolerance: 0.005, visibility }
      : { direction, visibility }
  const fixed = (mode: 'tree' | 'full') => tree.query({ ...request, mode })
  const cold = shift(['full', 'tree'] as const, trial - 1).map((mode) => time(() => fixed(mode)))
  const reference = cold.find((r) => r.value.mode === 'full')!.value
  assert.equal(reference.status, 'ready')
  assert(reference.evaluated === count)
  const output = tree.query({ ...request, trace: true })
  assert.equal(output.status, 'ready')
  assert(
    Math.abs(reference.value - output.value) <= output.error + 1e-9 &&
      output.error <= (request.tolerance ?? 0),
  )
  const trace = output.ranges.toSorted((a, b) => a.from - b.from)
  assert.equal(
    trace.reduce((sum, r, i) => {
      assert(r.from >= 0 && r.to <= count && r.from < r.to && (i === 0 || trace[i - 1].to <= r.from))
      return sum + r.to - r.from
    }, 0) + output.evaluated,
    count,
  )
  const fixedTrial = (mode: 'tree' | 'full') => {
    const result = time(() => fixed(mode))
    assert.equal(result.value.value, mode === 'full' ? reference.value : output.value)
    return { mode, ms: result.ms }
  }
  const calibration = Array.from({ length: 3 }, (_, i) =>
    shift(['full', 'tree'] as const, trial + i).map(fixedTrial),
  ).flat()
  const measure = (mode: 'tree' | 'full') => ({
    profile,
    cpuMs: median(calibration.filter((x) => x.mode === mode).map((x) => x.ms)),
    gpuMs: 0,
    setupMs: 0,
  })
  const costs = { profile, tree: measure('tree'), full: measure('full') }
  const automatic = () => tree.query({ ...request, mode: 'auto', costs })
  const expected = select(costs, fullWork)
  assert.equal(automatic().mode, expected)
  const plans = Array.from({ length: 51 }, () => time(() => select(costs, fullWork)).ms)
  // Time a zero-tolerance receiver cut separately to show the cost of resolving
  // every nonconstant bound. Never substitute that accuracy in the scored run.
  const refinement =
    kind === 'wall'
      ? [0, 0.005].map((tolerance) => {
          const r = time(() => tree.query({ ...request, tolerance }))
          assert.equal(r.value.status, 'ready')
          assert(Math.abs(r.value.value - reference.value) <= r.value.error + 1e-9)
          return {
            ms: r.ms,
            tolerance,
            observed: Math.abs(r.value.value - reference.value),
            bound: r.value.error,
            evaluated: r.value.evaluated,
            visited: r.value.visited,
            tests: r.value.visibilityTests,
          }
        })
      : null
  function prepare() {
    const response = time(() =>
      rows.map(({ normal, position }, i) => {
        const v = visibility
          ? visibility({ from: i, to: i + 1, minimum: position, maximum: position })
          : 1
        if (typeof v !== 'number') throw Error('Missing response')
        return v * normal![kind === 'turn' ? 0 : 2]
      }),
    )
    const weights = response.value
    const angular = time(() => angularCut(values, weights))
    // Certify each equal-response page first. Edges and alternating shadows
    // require the original directional terms, even if the average is known.
    const pages = time(() =>
      grid.pages.map(({ index }, i) => {
        const summary = grid.summary(0, index)
        assert(summary.ok)
        const from = i * cells,
          to = from + cells
        let equal = true
        for (let j = from + 1; j < to; j++)
          if (weights[j] !== weights[from]) {
            equal = false
            break
          }
        return { from, to, term: equal ? summary.value.sum * weights[from] : null }
      }),
    )
    function integratePages() {
      let value = 0,
        individual = 0
      for (const { term, from, to } of pages.value) {
        if (term !== null) value += term
        else
          for (let j = from; j < to; j++) {
            value += values[j] * weights[j]
            individual++
          }
      }
      return { value, individual }
    }
    const direct = () => {
      let value = 0
      for (let i = 0; i < count; i++) value += values[i] * weights[i]
      return { value, individual: count }
    }
    const angularQuery = () => angular.value(0)
    const initial = [direct, angularQuery, integratePages].map((f) => time(f))
    for (const x of initial) assert.equal(x.value.value, reference.value)
    return {
      run: { weighted: direct, angular: angularQuery, pages: integratePages },
      stats: {
        responseMs: response.ms,
        angularBuildMs: angular.ms,
        pagesMs: pages.ms,
        summarized: pages.value.filter((p) => p.term !== null).map(({ from, to }) => [from, to]),
        initial,
      },
    }
  }
  const prepared = kind === 'wall' ? null : prepare()
  const routes = [
    'full',
    'tree',
    'auto',
    ...(prepared ? (['weighted', 'angular', 'pages'] as const) : []),
  ] as const
  const runs = Array.from({ length: 18 }, (_, i) =>
    shift(routes, i + trial - 1).map((mode) => {
      if (mode === 'full' || mode === 'tree') return fixedTrial(mode)
      if (mode === 'auto') {
        const r = time(automatic)
        assert.equal(r.value.mode, expected)
        assert.equal(r.value.value, expected === 'full' ? reference.value : output.value)
        return { mode, ms: r.ms }
      }
      const r = time(prepared!.run[mode])
      assert.equal(r.value.value, reference.value)
      return { mode, ms: r.ms }
    }),
  )
  return {
    kind,
    visibilityMs: mask.ms,
    cold,
    calibration,
    expected,
    plans,
    refinement,
    preparation: prepared?.stats,
    runs,
    output,
    reference,
    after: bytes(),
  }
}
const cases = shift(conditions, trial - 1).map(workload)
console.log(
  JSON.stringify({
    ...meta,
    sourceMs: source.ms,
    geometryMs: geometry.ms,
    fieldMs: tiled.ms,
    buildMs: build.ms,
    treeBytes: tree.bytes,
    cases,
  }),
)
