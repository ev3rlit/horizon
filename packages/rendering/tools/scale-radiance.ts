/** CPU comparison only. Run with node --import tsx packages/rendering/tools/scale-radiance.ts */
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import {
  bandHierarchy,
  visibilityFrom,
  type BandElement,
  type HierarchyQuery,
  type TilePolicy,
} from '@everlight/rendering/radiance'

const count = 131072
const input = { band: 'visible.500-600nm.v1', unit: 'W/(m^2*sr)' } as const
const source = (index: number): BandElement => ({
  position: [index, 0, 0],
  area: 1,
  radiance: 1 + (index % 7),
})
const shadow = () => visibilityFrom([0, 0, 4], [{ minimum: [4, -1, 2], maximum: [257, 1, 2] }])
const policy: TilePolicy = {
  strategy: 'sparse',
  regions: [{ minimum: [0, -1, -1], maximum: [550, 1, 1] }],
}
type Visibility = NonNullable<HierarchyQuery['visibility']>
const discontinuity: Visibility = ({ from, to }) => (to - from === 1 ? from % 2 : null)
function time<T>(run: () => T) {
  const start = performance.now()
  const value = run()
  return { ms: performance.now() - start, value }
}
function median(values: number[]) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
}

// Independent flat baseline specialised for constant area, orientation and Y,Z.
// Precompile X/radiance pairs only. Copy its compact payload once, then only
// the edited range. Both paths include the same geometric visibility test.
function direct() {
  const rows = new Float64Array(2 * count)
  for (let i = 0; i < count; i++) {
    const e = source(i)
    rows[2 * i] = e.position[0]
    rows[2 * i + 1] = e.radiance
  }
  return rows
}
function full(rows: Float64Array, visibility: Visibility) {
  let sum = 0
  for (let i = 0; i < count; i++) {
    const minimum = [rows[2 * i], 0, 0] as const
    const visible = visibility({ from: i, to: i + 1, minimum, maximum: minimum })
    if (typeof visible !== 'number') throw new Error('Unresolved centre')
    sum += visible * rows[2 * i + 1]
  }
  return sum
}
const direction = [0, 0, 1] as const
function trial() {
  const a = time(direct)
  const b = time(() => bandHierarchy(count, source, input))
  const h = b.value
  const view = h.residency()
  const copy = time(() => a.value.slice())
  const initial = time(() => view.prepare(policy))
  const stages = []
  for (const [step, size] of [0, 1, 32, 512].entries()) {
    const modifications = Array.from({ length: size }, (_, i) => ({
      index: i,
      position: [i + 0.25 * step, 0, 0] as const,
      radiance: step === 3 ? 0 : 2,
    }))
    const simple = time(() => {
      for (const e of modifications) {
        a.value[2 * e.index] = e.position[0]
        a.value[2 * e.index + 1] = e.radiance
      }
      copy.value.set(a.value.subarray(0, 2 * size))
    })
    const update = time(() => h.update(modifications))
    const transfer = time(() => view.prepare(policy))
    const mask = time(shadow)
    const baseline = time(() => full(copy.value, mask.value))
    const fixed = time(() => h.query({ mode: 'full', direction, visibility: mask.value }))
    const cut = time(() => view.query({ direction, visibility: mask.value }))
    const q = cut.value
    assert.equal(q.status, 'ready')
    assert.equal(q.value, baseline.value)
    assert.equal(fixed.value.value, baseline.value)
    assert.equal(q.error, 0)
    stages.push({
      size,
      visibilityMs: mask.ms,
      flatEditCopyMs: simple.ms,
      flatEditBytes: 16 * size,
      treeEditMs: update.ms,
      treeCopyMs: transfer.ms,
      treeCopyBytes: transfer.value.incoming,
      reused: transfer.value.reused,
      pages: transfer.value.pages,
      peak: transfer.value.peak,
      flatMs: baseline.ms,
      fullMs: fixed.ms,
      cutMs: cut.ms,
      visited: q.visited,
      evaluated: q.evaluated,
      skipped: q.skipped,
      value: q.value,
      error: q.error,
    })
  }
  h.update(Array.from({ length: 512 }, (_, index) => ({ index, ...source(index) })))
  const hard = { direction, visibility: discontinuity }
  const hardFull = time(() => h.query({ ...hard, mode: 'full' }))
  const hardTree = time(() => h.query(hard))
  assert.equal(hardFull.value.value, hardTree.value.value)
  assert.equal(hardTree.value.evaluated, count)
  return {
    flatBuildMs: a.ms,
    treeBuildMs: b.ms,
    flatCopyMs: copy.ms,
    treeCopyMs: initial.ms,
    flatBytes: copy.value.byteLength,
    treeBytes: h.bytes,
    viewBytes: initial.value.bytes,
    stages,
    hard: { fullMs: hardFull.ms, treeMs: hardTree.ms },
  }
}
trial()
const rows = Array.from({ length: 3 }, trial)
const med = (fn: (r: (typeof rows)[number]) => number) => median(rows.map(fn))
const setupDelta = med((r) => r.treeBuildMs + r.treeCopyMs - r.flatBuildMs - r.flatCopyMs)
const results = rows[0].stages.map(({ size }, index) => {
  const flat = med((r) => {
    const q = r.stages[index]
    return q.flatEditCopyMs + q.flatMs + q.visibilityMs
  })
  const cut = med((r) => {
    const q = r.stages[index]
    return q.treeEditMs + q.treeCopyMs + q.cutMs + q.visibilityMs
  })
  return {
    size,
    flat,
    cut,
    reuseAt: flat > cut ? Math.max(1, Math.ceil(setupDelta / (flat - cut))) : null,
  }
})
const fullMs = med((r) => r.hard.fullMs),
  treeMs = med((r) => r.hard.treeMs)
const profile = 'alternating'
const verify = bandHierarchy(count, source, input)
const selected = verify.query({
  direction,
  visibility: discontinuity,
  mode: 'auto',
  costs: {
    profile,
    full: { profile, cpuMs: fullMs, gpuMs: 0, setupMs: 0 },
    tree: { profile, cpuMs: treeMs, gpuMs: 0, setupMs: 0 },
  },
})
assert.equal(selected.mode, treeMs <= fullMs ? 'tree' : 'full')
console.log(
  JSON.stringify(
    {
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0].model,
      node: process.version,
      count,
      rows,
      setupDelta,
      results,
      alternating: { fullMs, treeMs, selected: selected.mode },
    },
    null,
    2,
  ),
)
