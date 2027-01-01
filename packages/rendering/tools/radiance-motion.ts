/** Synthetic CPU geometry only. Run with node --import tsx packages/rendering/tools/radiance-motion.ts */
import assert from 'node:assert/strict'
import { freemem, cpus } from 'node:os'
import {
  bandHierarchy,
  visibilityFrom,
  type BandElement,
  type BandChange,
  type HierarchyQuery,
} from '@everlight/rendering/radiance'

const options = { band: 'visible.500-600nm.v1', unit: 'W/(m^2*sr)', leafSize: 32 } as const
const seed = 703,
  groups = 5000,
  elements = 20,
  stable = groups * elements,
  moving = 10000
const centre = (group: number) =>
  [((group % 100) + 0.5) * 40, (Math.floor(group / 100) + 0.5) * 50] as const
const timed = <T>(f: () => T) => {
  const start = performance.now()
  const result = f()
  return { ms: performance.now() - start, result }
}
type Frame = { tick: number; group: number; z: number; turn: number; state: 'night' | 'off' | 'day' }
const sequence: readonly Frame[] = [
  { tick: 0, group: 0, z: 512, turn: 0, state: 'night' },
  { tick: 0, group: 0, z: 512, turn: 0, state: 'night' },
  { tick: 60, group: 0, z: 96, turn: 0, state: 'night' },
  { tick: 120, group: 0, z: 20, turn: 0, state: 'night' },
  { tick: 180, group: 1, z: 10, turn: 0, state: 'night' },
  { tick: 240, group: 4999, z: 10, turn: 1, state: 'off' },
  { tick: 300, group: 0, z: 10, turn: 0, state: 'off' },
  { tick: 360, group: 0, z: 10, turn: 0, state: 'night' },
  { tick: 420, group: 0, z: 10, turn: 0, state: 'day' },
  { tick: 480, group: 0, z: 10, turn: 0, state: 'night' },
]
function source(id: number, f: Frame): BandElement {
  if (id >= stable) {
    const j = id - stable
    const [x, y] = centre(j % groups)
    return {
      position: [
        (x + (j < groups ? 0 : 3) + (f.tick * (j < groups ? 1 : -1)) / 8 + 4000) % 4000,
        y + 10,
        1,
      ],
      area: 0.5,
      radiance: f.state === 'day' ? 0 : 1 + ((j + f.tick / 60 + seed) % 5),
    }
  }
  const group = Math.floor(id / elements)
  const [x, y] = centre(group)
  const dark = f.state === 'day' || (f.state === 'off' && group < 50)
  return {
    position: [x + (id % 5) - 2, y + Math.floor((id % 20) / 5) - 2, 2],
    area: 1,
    radiance: dark ? 0 : 1 + ((id + seed) % 11),
  }
}
const close = (x: number, y: number) =>
  assert.ok(Math.abs(x - y) < 1e-9 * Math.max(1, Math.abs(y)), JSON.stringify({ x, y }))
function motion() {
  const build = timed(() => bandHierarchy(stable + moving, (i) => source(i, sequence[0]), options))
  const h = build.result,
    view = h.residency()
  let prior = sequence[0]
  const frames = sequence.map((f) => {
    const update = timed(() => {
      const edits: BandChange[] = []
      if (f.state !== prior.state) {
        const n = f.state === 'day' || prior.state === 'day' ? stable : 50 * elements
        for (let i = 0; i < n; i++) edits.push({ index: i, radiance: source(i, f).radiance })
      }
      if (f.tick !== prior.tick)
        for (let index = stable; index < stable + moving; index++)
          edits.push({ index, ...source(index, f) })
      return h.update(edits)
    })
    if (update.result.changed) assert.throws(() => view.query())
    const [x, y] = centre(f.group),
      eye = [x, y, f.z] as const
    const prepare = timed(() => view.prepare({ strategy: 'clipmap', eye, radius: 64 }, 8 * 1024 * 1024))
    const direction = [f.turn ? -1 : 1, 0, 1] as const
    const q: HierarchyQuery = { direction }
    const cut = timed(() => view.query(q))
    const full = timed(() => h.query({ ...q, mode: 'full' }))
    assert.equal(cut.result.status, 'ready')
    close(cut.result.value, full.result.value)
    const rebuild = timed(() => bandHierarchy(stable + moving, (i) => source(i, f), options))
    const oracle = rebuild.result.query({ ...q, mode: 'full' })
    close(cut.result.value, oracle.value)
    assert.equal(cut.result.active, oracle.active)
    // A moved emitter's changing position must affect irradiance even if its
    // directional intensity and the static area mean happen to be unchanged.
    const from = f.group * elements
    const local = { receiver: { position: eye, normal: [0, 0, -1] as const }, from, to: from + elements }
    const active = view.query(local)
    const exact = rebuild.result.query({ ...local, mode: 'full' })
    if (f.z <= 64) {
      assert.equal(active.status, 'ready')
      close(active.value, exact.value)
      assert.equal(active.value === 0, f.state === 'day' || (f.group < 50 && f.state === 'off'))
    } else if (active.status === 'unresolved') assert.equal(active.reason, 'residency')
    const ray = { receiver: local.receiver, from: stable, to: stable + moving, tolerance: 0.001 }
    const movingCut = h.query(ray),
      movingFull = rebuild.result.query({ ...ray, mode: 'full' })
    assert.equal(movingCut.status, 'ready')
    assert(Math.abs(movingCut.value - movingFull.value) <= movingCut.error + 1e-9)
    if (f.state === 'day') assert.equal(cut.result.value, 0)
    const remote = view.query({ from: f.group === 4999 ? 0 : 99980, to: f.group === 4999 ? 20 : 100000 })
    assert.equal(remote.reason, 'residency')
    prior = f
    const { incoming, reused, pages, peak, elements: resident } = prepare.result
    return {
      ...f,
      changed: update.result.changed,
      rebuiltRows: update.result.evaluated,
      editMs: update.ms,
      writeBytes: update.result.writtenBytes,
      rebuildMs: rebuild.ms,
      prepareMs: prepare.ms,
      incoming,
      reused,
      pages,
      peak,
      resident,
      active: cut.result.active,
      localResult: active.status === 'ready' ? active.value : active.reason,
      fluxPerSr: cut.result.value,
      cutMs: cut.ms,
      fullMs: full.ms,
      movingError: Math.abs(movingCut.value - movingFull.value),
      movingBound: movingCut.error,
    }
  })
  assert.equal(frames[1].incoming, 0)
  assert.equal(frames[0].fluxPerSr, frames[1].fluxPerSr)
  assert.equal(frames[6].localResult, 0)
  assert.equal(frames[7].localResult, frames[9].localResult)
  return {
    seed,
    groups,
    stable,
    moving,
    areaM2: 4000 * 2500,
    treeBytes: h.bytes,
    buildMs: build.ms,
    frames,
  }
}

const MiB = 1024 ** 2
// Backing arrays only. Reserve OS headroom and avoid a second copy of the population.
function budget(n: number, cap: number) {
  const leafCount = 2 ** Math.ceil(Math.log2(Math.ceil(n / options.leafSize)))
  const required = n * 80 + 2 * leafCount * 160
  const free = freemem()
  return {
    required,
    cap,
    free,
    reason:
      required > cap ? 'numeric-buffer-cap' : required + 512 * MiB > free ? 'free-memory-reserve' : null,
  }
}
function ladder(count: number, axis: 'density' | 'extent', cap: number) {
  const preflight = budget(count, cap)
  if (preflight.reason) return { count, axis, preflight }
  const width = axis === 'density' ? 4000 : 4000 * Math.sqrt(count / stable)
  const height = (width * 2500) / 4000
  const columns = Math.ceil(Math.sqrt(count * 1.6))
  const rows = Math.ceil(count / columns)
  const start = timed(() =>
    bandHierarchy(
      count,
      (i) => ({
        position: [
          (((i % columns) + 0.5) * width) / columns,
          ((Math.floor(i / columns) + 0.5) * height) / rows,
          0,
        ],
        area: 1,
        radiance: 1 + ((i + seed) % 11),
      }),
      options,
    ),
  )
  const tree = start.result
  assert.equal(tree.bytes, preflight.required)
  const clear = timed(() => tree.query({ direction: [0, 0, 1] }))
  const reference = timed(() => tree.query({ direction: [0, 0, 1], mode: 'full' }))
  assert.equal(clear.result.value, reference.result.value)
  assert.equal(clear.result.skipped, count)
  const targets = []
  for (const fraction of [0.01, 0.1, 0.5]) {
    const visibility = visibilityFrom(
      [0, 0, 4],
      [{ minimum: [0, -1, 2], maximum: [(width * fraction) / 2, height, 2] }],
    )
    const cut = timed(() => tree.query({ visibility }))
    const full = timed(() => tree.query({ visibility, mode: 'full' }))
    assert.equal(cut.result.status, 'ready')
    close(cut.result.value, full.result.value)
    targets.push({
      fraction,
      cutMs: cut.ms,
      fullMs: full.ms,
      visibilityTests: cut.result.visibilityTests,
      evaluated: cut.result.evaluated,
      skipped: cut.result.skipped,
    })
  }
  return {
    count,
    axis,
    preflight,
    areaM2: width * height,
    buildMs: start.ms,
    clearMs: clear.ms,
    fullMs: reference.ms,
    targets,
  }
}
const small = budget(10000000, 64 * MiB)
assert.equal(small.reason, 'numeric-buffer-cap')
const data = motion()
console.log(JSON.stringify({ node: process.version, cpu: cpus()[0].model, small, data }))
for (const n of [1000, 10000, 100000, 1000000, 10000000]) {
  for (const axis of ['density', 'extent'] as const) {
    console.log(JSON.stringify(ladder(n, axis, 1024 * MiB)))
  }
}
