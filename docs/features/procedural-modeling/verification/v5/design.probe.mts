// CPU reference for the v5 contract. Run with Node 24 --import tsx.
// stdout is deterministic JSON. Timing samples and host information go to stderr.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpus, endianness } from 'node:os'
import { performance } from 'node:perf_hooks'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { linkQuery } from '../../../../../packages/engine/src/composition/record-query.ts'
import { kernels } from '../../../../../packages/engine/src/operation/kernels.ts'
import { indexed } from '../../../../../packages/engine/src/operation/geometry-mesh.ts'
import { materialize } from '../../../../../packages/engine/src/operation/geometry-artifact.ts'
import {
  collection,
  compile,
  inputs,
  math,
  vector,
  type Operand,
} from '../../../../../packages/engine/src/operation/index.ts'
import { sheetMesh } from '../../../../../packages/engine/src/geometry/tessellation/shapes.ts'
import type { Mesh, Vec3 } from '../../../../../packages/engine/src/geometry/tessellation/types.ts'
import { Press, type Finish } from '../../../../../examples/procedural-modeling/pickup/forming.ts'
import {
  defaults,
  keys,
  edit,
  presets,
  layout,
  read,
  type Values,
} from '../../../../../examples/procedural-modeling/pickup/parameters.ts'
import { sections, truck } from '../../../../../examples/procedural-modeling/pickup/truck.ts'
import type { Pickup } from '../../../../../examples/procedural-modeling/pickup/assembly.ts'

assert.equal(endianness(), 'LE')
const buffers = ['positions', 'normals', 'indices', 'uvs', 'tangents', 'colors'] as const
function bytes(m: Mesh) {
  return buffers.reduce((n, k) => n + (m[k]?.byteLength ?? 0), 0)
}
function counts({ meshes, instances }: Pick<Pickup['artifact'], 'meshes' | 'instances'>) {
  return {
    meshes: meshes.length,
    placements: instances.length,
    vertices: meshes.reduce((n, m) => n + m.positions.length / 3, 0),
    triangles: meshes.reduce((n, m) => n + m.indices.length / 3, 0),
    placedTriangles: instances.reduce((n, i) => n + i.mesh.indices.length / 3, 0),
    bufferBytes: meshes.reduce((n, m) => n + bytes(m), 0),
  }
}
// Revision numbers are session-local. Preserve the draw order, mesh identity,
// every exported attribute, editing keys and the part-to-control relation.
function receipt(p: Pickup, section?: string) {
  const all = p.artifact
  const instances = all.instances.filter((i) => !section || p.parts.get(i.id)?.id === section)
  const used = new Set(instances.map((i) => i.mesh))
  const meshes = all.meshes.filter((m) => used.has(m))
  assert.equal(used.size, meshes.length)
  assert.ok(meshes.length)
  const hash = createHash('sha256')
  const record = (data: unknown) => hash.update(JSON.stringify(data) + '\n')
  record(all.losses)
  record(
    instances.map(({ id, part, mesh, matrix, material, tint }) => {
      const binding = p.parts.get(id)!
      return [
        id,
        part,
        meshes.indexOf(mesh),
        matrix,
        material,
        tint,
        binding.id,
        binding.title,
        binding.inputs,
      ]
    }),
  )
  for (const m of meshes) {
    record([m.id, m.vertices, m.faces, m.faceRoles, m.charts])
    for (const k of buffers) {
      const b = m[k]
      record([k, b?.constructor.name, b?.byteLength])
      if (b) hash.update(Buffer.from(b.buffer, b.byteOffset, b.byteLength))
    }
  }
  return { ...counts({ meshes, instances }), sha256: hash.digest('hex') }
}
function measure(run: () => void) {
  const t = performance.now()
  run()
  return performance.now() - t
}
function median(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b)
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(4))
}

// A. Form a flat array of all samples using Collection. B. Pull the same
// expression from the sheet kernel. Both link the normalized, validated plan
// once and use the same trusted CPU query path. No per-point session creation.
function surface(columns: number, rows: number) {
  const tag = 'test'
  const wide = columns + 3,
    high = rows + 3
  const mesh = (at: (u: number, v: number) => Vec3) => sheetMesh(tag, { columns, rows, at })
  const reference = mesh((u, v) => [u, v, u * u])
  const point = (u: Operand<number>, v: Operand<number>) => vector.vec3(u, v, math.multiply(u, u))
  const shape = { u: z.number(), v: z.number() }
  const { u, v } = inputs(shape)
  const single = read(compile(point(u, v), { inputs: shape })).document
  const repeated = read(
    compile(
      collection.map(collection.range(0, wide * high), (i) =>
        point(
          math.divide(math.subtract(math.remainder(i, wide), 1), columns),
          math.divide(math.subtract(math.floor(math.divide(i, wide)), 1), rows),
        ),
      ),
    ),
  ).document
  const sample = linkQuery(single, kernels).open()
  const grid = linkQuery(repeated, kernels).open()
  const direct = () => mesh((u, v) => sample.read({ u, v }) as Vec3)
  const batch = () => {
    const points = grid.read({}) as Vec3[]
    return mesh((u, v) => points[(Math.round(v * rows) + 1) * wide + Math.round(u * columns) + 1])
  }
  for (const run of [direct, batch]) assert.deepEqual(run(), reference)
  const runs = [direct, batch],
    times = [[], []] as number[][]
  for (let round = -4; round < 15; round++)
    for (const n of round % 2 ? [0, 1] : [1, 0]) {
      const ms = measure(runs[n])
      if (round >= 0) times[n].push(ms)
    }
  console.error('surface ms', { columns, rows, pull: median(times[0]), rowsBatch: median(times[1]) })
  return { columns, rows, samples: wide * high, cornerNormal: Array.from(reference.normals.slice(0, 3)) }
}

// Count pre-merge mesh occurrences including the explicit door grids. UVs of
// both sheet producers are laid out in rows. Do not count repeated sites again.
class Census extends Press {
  rawBytes = 0
  emissions = 0
  sheets = 0
  samples = 0
  largestSheet = 0
  override add(role: Finish, m: Mesh, at?: Vec3, turn?: Vec3) {
    this.rawBytes += bytes(m)
    this.emissions++
    if (m.id === 'skin' || m.id === 'door') {
      const uv = m.uvs!
      let width = 0
      while (uv[2 * width + 1] === 0) width++
      const height = m.positions.length / 3 / width
      assert.equal(m.indices.length, 6 * (width - 1) * (height - 1))
      const samples = (width + 2) * (height + 2)
      this.sheets++
      this.samples += samples
      this.largestSheet = Math.max(this.largestSheet, samples)
    }
    super.add(role, m, at, turn)
  }
}
const targets = ['frontDoor', 'wiper', 'wheel']
function inspect(preview: boolean) {
  const d = layout(defaults)
  const conversion = []
  const total = { emissions: 0, rawBytes: 0, sheets: 0, samples: 0, largestSheet: 0 }
  for (const section of sections) {
    const press = new Census(preview)
    section.build(press, d)
    total.emissions += press.emissions
    total.rawBytes += press.rawBytes
    total.sheets += press.sheets
    total.samples += press.samples
    total.largestSheet = Math.max(total.largestSheet, press.largestSheet)
    if (!targets.includes(section.id)) continue
    const original = [...press.bake(section.id).values()]
    const convert = () => read(materialize(original.map(indexed))).meshes
    const converted = convert()
    assert.equal(converted.length, original.length)
    const changed = buffers.filter((k) =>
      original.some((m, i) => !isDeepStrictEqual(m[k], converted[i][k])),
    )
    conversion.push({ id: section.id, changed, bytes: converted.reduce((n, m) => n + bytes(m), 0) })
    const times: number[] = []
    for (let i = -4; i < 15; i++) {
      const ms = measure(() => {
        const g = new Press(preview)
        section.build(g, d)
        g.bake(section.id)
      })
      if (i >= 0) times.push(ms)
    }
    console.error('build + bake ms', section.id, preview ? 'preview' : 'detail', median(times))
    const roundtrip = []
    for (let i = -4; i < 15; i++) {
      const ms = measure(convert)
      if (i >= 0) roundtrip.push(ms)
    }
    console.error(
      'indexed + materialize ms',
      section.id,
      preview ? 'preview' : 'detail',
      median(roundtrip),
    )
  }
  return { ...total, conversion }
}

console.error(process.version, process.platform, process.arch, cpus()[0]?.model)
const surfaces = [surface(2, 2), surface(18, 16), surface(36, 36), surface(72, 30)]
const census = { preview: inspect(true), detail: inspect(false) }
const frames = []
const limits = []
const sweep: Values[] = [
  ...presets.map((p) => p.values),
  ...keys.flatMap((k) => [edit(defaults, k, -1e5), edit(defaults, k, 1e5)]),
  ...[-1e5, 1e5].map((n) => keys.reduce<Values>((p, k) => edit(p, k, n), defaults)),
]
for (const preview of [true, false]) {
  for (const { name, values } of presets) {
    const s = truck(values)
    try {
      const p = s.evaluate(values, preview)
      frames.push({
        name,
        preview,
        all: receipt(p),
        ...Object.fromEntries(targets.map((id) => [id, receipt(p, id)])),
      })
    } finally {
      s.dispose()
    }
  }
  const session = truck()
  try {
    const results = sweep.map((p) => counts(session.evaluate(p, preview).artifact))
    const max = Object.fromEntries(
      (Object.keys(results[0]) as (keyof (typeof results)[0])[]).map((k) => [
        k,
        Math.max(...results.map((r) => r[k])),
      ]),
    )
    limits.push({ preview, cases: results.length, max })
  } finally {
    session.dispose()
  }
}
console.log(JSON.stringify({ surfaces, census, limits, frames }, null, 2))
