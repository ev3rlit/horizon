// 04 only. Common validation for recording devices and saved hardware captures.
import assert from 'node:assert/strict'
import {
  compareModelEvaluations,
  type ModelObservation,
} from '../../packages/engine/src/modeling/index.js'
import { assets, edits } from '../../docs/features/procedural-modeling/verification/p3-reference.mts'
import type { Evidence } from './integrated-check.js'
import { p95, type Api } from './measure-evidence.js'
import { initial, read, type Asset } from './p3-assets.js'

export type Capture = Evidence['captures'][number]
export type Edit = ReturnType<typeof edits> extends Generator<infer E> ? E : never
export const script = (asset: Asset) => [...edits(assets.find((row) => row.id === asset)!)]
export const trials = assets.flatMap(({ id }) =>
  (['webgl2', 'webgpu'] as const).flatMap((api) =>
    (['full', 'partial'] as const).map((mode) => ({ api, subject: id, mode, last: 30 })),
  ),
)
export type Trial = (typeof trials)[number]
export const emptyTargets = () => ({
  colorGeometry: 0,
  colorBytes: 0,
  neighbors: 0,
  binds: 0,
  resamples: 0,
  extractions: 0,
})
export type Targets = ReturnType<typeof emptyTargets>
export const met = (targets: Targets) => Object.values(targets).every((n) => n === 0)
export function improves(before: Targets, after: Targets) {
  const keys = Object.keys(before) as (keyof Targets)[]
  return (
    keys.every((k) => Number.isSafeInteger(after[k]) && after[k] >= 0 && after[k] <= before[k]) &&
    keys.some((k) => after[k] < before[k])
  )
}

export function paired(full: ModelObservation, candidate: ModelObservation) {
  const compare = read(compareModelEvaluations(full, candidate))
  if (compare.status !== 'match') throw Error('Observation mismatch ' + JSON.stringify(compare))
}

export function bytes(row: Pick<Capture, 'writes' | 'geometryBytes'>) {
  const labels: Record<string, number> = Object.create(null)
  for (const w of row.writes) {
    assert.ok(
      w.label && [w.bytes, w.offset, w.allocation].every((n) => Number.isSafeInteger(n) && n >= 0),
    )
    labels[w.label] = (labels[w.label] ?? 0) + w.bytes
  }
  const geometry = (labels['scene.vertices'] ?? 0) + (labels['scene.indices'] ?? 0)
  assert.equal(geometry, row.geometryBytes)
  return { labels, geometry, total: Object.values(labels).reduce((a, b) => a + b, 0) }
}

export function editWork(cost: NonNullable<Capture['cost']>, report: ModelObservation, row?: Edit) {
  assert.ok(
    cost.calls.length &&
      cost.calls.every((c) => c.call && c.use && (c.action === 'evaluate' || c.action === 'reuse')),
  )
  const executed = cost.calls.filter((c) => c.action === 'evaluate')
  const geometry = executed.filter((c) => /^(shape|face|edge|solid)\./.test(c.use))
  const fact = (key: string, field?: string) =>
    report.facts.find(
      (f) => f.path.length === (field ? 2 : 1) && f.path[0] === key && f.path[1] === field,
    )?.value
  const draws = fact('draws') as [string, string | null, string][]
  assert.ok(Array.isArray(draws) && draws.length === report.parts.length)
  const meshes = cost.meshes.map((id) => {
    const owners = draws.filter((draw) => draw[2] === id).map((draw) => draw[0])
    const xyz = fact(id, 'xyz'),
      data = fact(id)
    assert.ok(
      owners.length > 0 &&
        Array.isArray(xyz) &&
        xyz.length % 3 === 0 &&
        Array.isArray(data) &&
        Array.isArray(data[3]),
    )
    return { id, owners, vertices: xyz.length / 3, triangles: data[3].length / 3 }
  })
  const allowed = row?.asset === 'B04' ? 'personal' : 'lift'
  const neighbors =
    row?.field === 'lift'
      ? cost.fixed.length +
        geometry.filter((c) => c.call !== allowed).length +
        meshes.filter((m) => m.owners.some((id) => id !== row.target.join('/'))).length
      : 0
  return {
    evaluations: executed.length,
    reused: cost.calls.length - executed.length,
    generated: cost.fixed.length + geometry.length + meshes.length,
    prototypes: meshes,
    neighbors,
    vertices: meshes.reduce((n, m) => n + m.vertices, 0),
    triangles: meshes.reduce((n, m) => n + m.triangles, 0),
  }
}

export function markEdit(
  target: Targets,
  row: Edit,
  work: ReturnType<typeof editWork>,
  geometryBytes: number,
) {
  if (row.field === 'color') {
    target.colorGeometry += work.generated
    target.colorBytes += geometryBytes
  }
  target.neighbors += work.neighbors
}

export function checkResources(resource: Evidence['resources'][number]) {
  assert.ok(resource.allocated > 0)
  assert.equal(resource.released, resource.allocated)
  assert.equal(resource.remaining, 0)
}

export function checkFrame(
  c: Capture,
  input: Trial,
  tick: number,
  observation: ModelObservation,
  row?: Edit,
) {
  assert.ok(c.sample && c.cost)
  assert.equal(c.subject, input.subject)
  assert.deepEqual([c.frame, c.tick, c.revision, c.field], [tick, tick, tick, row?.field])
  const { cut } = observation.input
  assert.equal(cut.request, tick)
  assert.equal(cut.baseRevision, Math.max(0, tick - 1))
  assert.deepEqual(cut.assets, [{ id: input.subject, version: '1' }])
  assert.equal(cut.scope.id, 'preview/' + input.subject)
  assert.equal(cut.seed, 42)
  assert.equal(cut.quality, 'full')
  assert.equal(cut.precision, 'cpu64')
  assert.equal(observation.parts.length, input.subject === 'B04' ? 1024 : 5)
  assert.equal(observation.facts.find((f) => f.path[0] === 'displayInput')?.value, tick)
  const position = input.subject === 'B04' ? [186, 300, 124] : [0, 36, 0]
  assert.deepEqual(c.camera.position, position)
  const down = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]
  assert.ok(down.every((v, i) => Math.abs(v - c.camera.rotation[i]) < 1e-8))
  assert.equal(c.camera.near, 0.1)
  assert.equal(c.camera.fov, 2 * Math.atan(0.5))
  const target = assets.find((a) => a.id === input.subject)!
  const expected = row?.expected ?? {
    position: target.origin,
    color: '#315C84',
    capY: target.origin[1] + 2.5,
  }
  const edit = { ...initial }
  for (const step of script(input.subject).slice(0, tick))
    Object.assign(edit, { [step.field]: step.value })
  assert.deepEqual(observation.input.values, { edit, options: {} })
  const distance = position[1] - expected.capY
  const id = target.target.join('/')
  const index = observation.parts.findIndex((part) => part.id === id)
  assert.ok(index >= 0)
  assert.equal(c.sample.hit.part, id)
  assert.equal(c.sample.hit.face[1], 'cap')
  const draws = observation.facts.find((f) => f.path[0] === 'draws')?.value as string[][]
  assert.equal(draws[index][0], id)
  const data = observation.facts.find((f) => f.path[0] === draws[index][2] && f.path.length === 1)?.value
  assert.ok(Array.isArray(data))
  assert.deepEqual(c.sample.hit.face, data[1][c.sample.triangle])
  if (!tick) assert.ok(c.geometryBytes > 0, 'The initial view must upload its geometry')
  if (input.mode === 'full') assert.ok(c.cost.calls.every((c) => c.action === 'evaluate'))
  assert.equal(c.sample.stamp, 1 + index + tick * 2048)
  assert.equal(c.sample.relativeX, expected.position[0] - position[0])
  assert.ok(Math.abs(c.sample.depth - 0.1 / distance) <= 1e-6)
  const red = Number.parseInt(expected.color.slice(1, 3), 16) / 255
  assert.ok(Math.abs(c.sample.red - ((red + 0.055) / 1.055) ** 2.4) < 1e-5)
  assert.deepEqual(c.sample.pixel, [
    Math.floor(640 + (720 * (expected.position[0] - position[0])) / distance),
    Math.floor(360 + (720 * (expected.position[2] - position[2])) / distance),
  ])
  const t = c.times
  let last = 0
  for (const n of [t.accepted, t.evaluated, t.ready, t.submitted, t.confirmed, t.readback]) {
    assert.ok(Number.isFinite(n) && n >= last)
    last = n
  }
  assert.ok(c.elapsed >= 0 && c.elapsed <= 15000)
  return { latency: t.confirmed - t.accepted, ...editWork(c.cost, observation, row), ...bytes(c) }
}

export type Measured = ReturnType<typeof checkFrame> & { field: Edit['field'] }
const counters = [
  'evaluations',
  'reused',
  'generated',
  'neighbors',
  'vertices',
  'triangles',
  'geometry',
  'total',
] as const
export function compareCosts(api: Api, subject: Asset, full: Measured[], partial: Measured[]) {
  function summary(data: Measured[]) {
    const ordered = script(subject)
    assert.deepEqual(
      data.map((d) => d.field),
      ordered.map((r) => r.field),
    )
    return p95(data.map((d) => d.latency))
  }
  const before = summary(full),
    after = summary(partial)
  const byField = ['color', 'offsetX', 'lift'].map((field) => {
    const costs = counters.map((key) => {
      const total = (rows: Measured[]) =>
        rows.filter((r) => r.field === field).reduce((s, r) => s + r[key], 0)
      const a = total(full),
        b = total(partial)
      return { key, full: a, partial: b, delta: b - a }
    })
    const labels = new Set([...full, ...partial].flatMap((r) => Object.keys(r.labels)))
    const writes = [...labels].sort().map((label) => {
      const sum = (rows: Measured[]) =>
        rows.reduce((n, r) => (r.field === field ? n + (r.labels[label] ?? 0) : n), 0)
      const a = sum(full),
        b = sum(partial)
      return { label, full: a, partial: b, delta: b - a }
    })
    return { field, costs, writes }
  })
  return {
    api,
    subject,
    pairs: full.length,
    p95: { full: before, partial: after, delta: after - before },
    byField,
  }
}
