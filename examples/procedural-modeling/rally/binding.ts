import { z } from 'zod'
import {
  modelDisplayId,
  modelSurfaceAddress,
  openModelDocument,
  repickModelFace,
  resolveModelSurface,
  workshopV4,
  type ArtifactInstance,
  type ModelArtifact,
  type ModelFrame,
  type ModelSource,
} from '../../../packages/engine/src/modeling'
import { EngineFault, issue } from '../../../packages/engine/src/result'
import { value } from './fender'
import { type Car, matrix } from './parts'
import { paint, finish } from './paint'

const id = z.string().min(1),
  sha = z.string().regex(/^[a-f0-9]{64}$/)
const seed = z.number().int().min(0).max(1_000_000)
const rowSchema = z.strictObject({
  instance: id,
  part: id,
  path: z.array(id).min(1),
  role: id,
  finish: id,
  owner: z.union([
    z.strictObject({ kind: z.literal('assembly') }),
    z.strictObject({ kind: z.literal('source'), document: id, part: id, source: id }),
  ]),
  coordinates: z.union([
    z.strictObject({ kind: z.literal('part'), seed }),
    z.strictObject({ kind: z.enum(['chart', 'assemblyBake']), seed, chartId: id, basisDigest: sha }),
  ]),
  optics: z.union([
    z.strictObject({ kind: z.literal('opaque') }),
    z.strictObject({ kind: z.literal('sheet'), section: id, thicknessM: z.number().positive() }),
  ]),
})
export const bindingSchema = z.strictObject({
  version: z.literal(1),
  document: z.literal('rally07/2'),
  definition: z.literal(workshopV4.contentId),
  sourceDigest: sha,
  assemblyDigest: sha,
  rows: z.array(rowSchema),
})
type Row = z.infer<typeof rowSchema>
type Binding = z.infer<typeof bindingSchema>
function fail(reason: string, path: string[], expected?: unknown, actual?: unknown): never {
  throw new EngineFault(
    issue('rally.binding', {
      path,
      context: { reason, expected: String(expected), actual: String(actual) },
    }),
  )
}

/** Stable across file names, sessions, insertion order and process boundaries. */
export function canonical(data: unknown): string {
  if (Array.isArray(data)) return '[' + data.map(canonical).join(',') + ']'
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(record[k]))
        .join(',') +
      '}'
    )
  }
  if ((typeof data === 'number' && !Number.isFinite(data)) || data === undefined)
    throw Error('Non-JSON input')
  return JSON.stringify(data)
}
export async function fingerprint(input: unknown) {
  const bytes =
    input instanceof Uint8Array ? Uint8Array.from(input) : new TextEncoder().encode(canonical(input))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
}

const owners: Record<string, [string, string]> = {
  LeftFrontFender: ['left', 'flare'],
  RightFrontFender: ['right', 'wing'],
}
const panes: Record<string, number> = { glass: 0.004, lens: 0.003, dialGlass: 0.003 }
const cache = new WeakMap<Car, ReturnType<typeof indexCar>>()
function rowsFor(car: Car): Row[] {
  return car.parts.map(({ id, role, parent }) => {
    const owner = owners[id],
      thicknessM = panes[role]
    return {
      instance: id,
      part: id,
      path: [parent, id],
      role,
      finish: role === 'body' ? 'bodyPaint' : role,
      owner: owner
        ? { kind: 'source', document: 'frontWing', part: owner[0], source: owner[1] }
        : { kind: 'assembly' },
      coordinates: { kind: 'part', seed: 42 },
      optics: thicknessM ? { kind: 'sheet', section: id, thicknessM } : { kind: 'opaque' },
    }
  })
}
function indexCar(car: Car, rows = rowsFor(car)) {
  const map = new Map<string, Row>()
  const expected = new Map(rowsFor(car).map((r) => [r.instance, r]))
  for (const row of rows) {
    if (map.has(row.instance)) fail('duplicate', row.path)
    const ref = expected.get(row.instance)
    if (!ref) fail('missing', row.path)
    for (const key of ['path', 'part', 'owner', 'role', 'finish', 'optics', 'coordinates'] as const) {
      if (canonical(row[key]) !== canonical(ref[key]))
        fail(key === 'path' || key === 'part' ? 'owner' : key, row.path, ref[key], row[key])
    }
    for (const v of Object.values(row)) if (typeof v === 'object') Object.freeze(v)
    map.set(row.instance, Object.freeze(row))
  }
  for (const ref of expected.values()) if (!map.has(ref.instance)) fail('missing', ref.path)
  const row = (i: ArtifactInstance) => {
    const r = map.get(i.id)
    if (!r) fail('missing', [i.id])
    if (r.part !== i.part) fail('owner', r.path)
    if (r.role !== i.material) fail('role', r.path, r.role, i.material)
    return r
  }
  return {
    row,
    rows: Object.freeze(rows),
    check(a: ModelArtifact) {
      const seen = new Set<string>()
      for (const i of a.instances) {
        const r = row(i)
        if (seen.has(i.id)) fail('duplicate', r.path)
        seen.add(i.id)
        const d = matrix(i.matrix).determinant()
        if (!Number.isFinite(d) || Math.abs(d) < 1e-12) fail('coordinates', r.path)
        if (r.owner.kind === 'source' && !i.mesh.charts?.length) fail('owner', r.path)
      }
      if (seen.size !== map.size) fail('missing', [])
    },
  }
}

/** One table per immutable assembly. Both the scene and static delivery consume the same row. */
export function placements(car: Car) {
  let map = cache.get(car)
  if (!map) {
    map = indexCar(car)
    map.check(car.artifact())
    cache.set(car, map)
  }
  return map
}
export async function bindingTable(
  car: Car,
  source: ModelSource,
  assets: unknown,
  construction: unknown,
) {
  const definition = workshopV4.contentId
  const sourceDigest = await fingerprint({ definition, source, assets, seed: source.seed })
  const rows = placements(car).rows
  const assemblyDigest = await fingerprint({ sourceDigest, construction, generator: 'rally07/2', rows })
  return bindingSchema.parse({
    version: 1,
    document: 'rally07/2',
    definition,
    sourceDigest,
    assemblyDigest,
    rows,
  })
}
export function verifyBindings(car: Car, expected: Binding, data: unknown) {
  const read = bindingSchema.safeParse(data)
  if (!read.success) fail('revision', read.error.issues[0].path.map(String))
  for (const k of ['sourceDigest', 'assemblyDigest'] as const)
    if (read.data[k] !== expected[k]) fail('revision', [k], expected[k], read.data[k])
  const map = indexCar(car, read.data.rows)
  map.check(car.artifact())
  return map
}

export function boundFinish(car: Car) {
  const { row } = placements(car)
  return {
    placement: (i: ArtifactInstance) => row(i).path,
    paint: (i: ArtifactInstance, s: Car['state']) => paint(i, s, row(i)),
    finish: (i: ArtifactInstance) => finish(i, row(i)),
  }
}

let generation = 0
/** A confirmed frame leases its own full hit mesh, even if a reduced mesh was submitted. */
export function publication(source: ModelSource, fileRevision = 'new') {
  const doc = value(
    openModelDocument(source, {
      scope: { id: 'Rally07', generation: ++generation },
      definitions: workshopV4,
      fileRevision,
    }),
  )
  let current: { token: ModelFrame; map: ReturnType<typeof placements> } | undefined
  return {
    doc,
    async present(
      car: Car,
      full: ModelArtifact,
      shown: ModelArtifact,
      quality: 'detail' | 'preview',
      device: number,
      submit: (signal: AbortSignal) => Promise<number>,
    ) {
      const map = placements(car)
      if (full.revision !== shown.revision) fail('revision', [], full.revision, shown.revision)
      const tick = full.revision
      const token = value(
        await doc.present({
          view: 'rally',
          device,
          tick,
          quality,
          displayRevision: full.revision,
          async submit(model, signal) {
            const pose = { tick, owner: modelDisplayId(model), editRevision: model.plan.revision }
            return { value: { ...full, pose }, confirmed: submit(signal), release() {} }
          },
        }),
      )
      current = { token, map }
      return token
    },
    pick(token: ModelFrame, ray: Parameters<typeof repickModelFace>[1]) {
      const { model, view, evaluation } = doc.read()
      if (
        !current ||
        view !== current.token ||
        token !== current.token ||
        token.evaluation !== evaluation ||
        ray.revision !== token.displayRevision
      )
        throw new EngineFault(issue('model.staleDisplay'))
      const held = value(doc.retain())
      try {
        const a = held.value.artifact
        const hit = value(repickModelFace(a, ray))
        const i = a.instances.find((p) => p.id === hit.instance)!
        const { owner } = current.map.row(i)
        if (!hit.surface || owner.kind === 'assembly' || token.quality === 'preview') return { hit }
        if (owner.document !== model.plan.source.id || owner.source !== hit.surface.source)
          fail('owner', [hit.instance])
        const address = value(modelSurfaceAddress(model, { ...hit, part: owner.part }))
        const resolved = value(resolveModelSurface(model, address))
        return { hit, address, resolved }
      } finally {
        held.release()
      }
    },
    invalidate(device: number) {
      doc.invalidate('rally', device)
    },
    dispose() {
      doc.dispose()
      current = undefined
    },
  }
}
