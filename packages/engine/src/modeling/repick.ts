import { sameData, freeze } from '../declarations.js'
import type { EvaluatedModel } from './evaluate.js'
import { normalized3 } from '../direction.js'
import { attempt, type Result } from '../result.js'
import { pickModelFace, type ArtifactInstance, type ModelArtifact } from './artifact.js'
import type { XYZ } from './schema.js'
import type { ElementKey } from './solid.js'
import { checked, fail } from './source.js'
import { cross, dot, minus } from './topology.js'

export type ModelRay = Readonly<{
  revision: number
  /** The visible draw from the same view, frame, device and detail selection. */
  instance: string
  origin: XYZ
  direction: XYZ
  /** Ignore detailed intersections closer than this distance along the ray, in metres. */
  near?: number
}>
export type ModelRepick = Readonly<{
  part: string
  instance: string
  face?: ElementKey
  triangle?: number
  role?: string
  material?: string
  distance?: number
  surface?: Readonly<{ source: string; patch: string; parameter: readonly [number, number] }>
}>

function worldVertex({ mesh, matrix: m }: ArtifactInstance, index: number): XYZ {
  const [x, y, z] = mesh.positions.subarray(index * 3, index * 3 + 3)
  const axis = (i: number) => m[i] * x + m[i + 3] * y + m[i + 6] * z + m[i + 9]
  return [axis(0), axis(1), axis(2)]
}

// Two-sided ray/triangle intersection. Shared boundaries are inclusive so a coarse hit
// exactly on a crease can report an ambiguity instead of choosing by draw order.
function distance(origin: XYZ, direction: XYZ, a: XYZ, b: XYZ, c: XYZ) {
  const ab = minus(b, a),
    ac = minus(c, a)
  const p = cross(direction, ac),
    det = dot(ab, p)
  if (Math.abs(det) <= Number.EPSILON * Math.hypot(...ab) * Math.hypot(...ac)) return
  const delta = minus(origin, a),
    u = dot(delta, p) / det
  const q = cross(delta, ab),
    v = dot(direction, q) / det
  if (Math.min(u, v, 1 - u - v) < -1e-9) return
  return { distance: dot(ac, q) / det, u, v }
}

/** Re-intersect a visible placement using the detailed display geometry and the original
 * world-space ray. Ambiguous and missing correspondences retain only the part address. */
export function repickModelFace(artifact: ModelArtifact, ray: ModelRay): Result<ModelRepick> {
  return attempt(
    () => {
      if (artifact.revision !== ray.revision) fail('staleDisplay', ['revision'])
      const draw = artifact.instances.find((i) => i.id === ray.instance)
      if (!draw) fail('selectionOwner', ['instance'])
      const near = ray.near ?? 0
      if (!Number.isFinite(near) || near < 0) fail('distance', ['near'])
      if (ray.origin.length !== 3 || !ray.origin.every(Number.isFinite)) fail('ray', ['origin'])
      if (ray.direction.length !== 3 || !ray.direction.every(Number.isFinite)) fail('ray', ['direction'])
      const direction = normalized3(ray.direction) ?? fail('ray', ['direction'])
      const fallback = { part: draw.part, instance: draw.id }
      const hits: { index: number; distance: number; u: number; v: number }[] = []
      let closest = Infinity
      const { indices, faces } = draw.mesh
      const points = draw.mesh.vertices.map((_, i) => worldVertex(draw, i))
      for (let i = 0; i < indices.length; i += 3) {
        const t = distance(
          ray.origin,
          direction,
          points[indices[i]],
          points[indices[i + 1]],
          points[indices[i + 2]],
        )
        if (!t || !(t.distance >= near && t.distance > 0 && Number.isFinite(t.distance))) continue
        closest = Math.min(closest, t.distance)
        hits.push({ index: i / 3, ...t })
      }
      const first = hits.filter((h) => h.distance - closest <= 1e-5)
      if (!first.length) return fallback
      const nearest = first.find((h) => h.distance === closest)!
      const triangle = nearest.index
      function recover({ index, u, v }: typeof nearest): ModelRepick['surface'] {
        const chart = draw!.mesh.charts?.[index]
        if (!chart) return
        const [a, b, c] = chart.parameters
        const at = (k: number) => a[k] * (1 - u - v) + b[k] * u + c[k] * v
        return { source: chart.source, patch: chart.patch, parameter: [at(0), at(1)] }
      }
      const surface = recover(nearest)
      if (surface) {
        for (const hit of first) {
          const other = recover(hit)
          if (
            !other ||
            other.source !== surface.source ||
            other.patch !== surface.patch ||
            other.parameter.some((n, i) => Math.abs(n - surface.parameter[i]) > 1e-6)
          )
            return fallback
        }
        // Some seams are split into different material draw calls. A coincident
        // second owner at that depth cannot authorize an edit on the first.
        for (const other of artifact.instances) {
          if (other === draw || !other.mesh.charts) continue
          const data = other.mesh.indices
          for (let k = 0; k < data.length; k += 3) {
            const t = distance(
              ray.origin,
              direction,
              worldVertex(other, data[k]),
              worldVertex(other, data[k + 1]),
              worldVertex(other, data[k + 2]),
            )
            if (t && t.distance >= near && Math.abs(t.distance - closest) <= 1e-5) return fallback
          }
        }
      } else if (
        new Set(first.map((h) => JSON.stringify(faces[h.index]))).size !== 1 ||
        !faces[triangle]
      )
        return fallback
      const selection = checked(
        pickModelFace(artifact, { revision: ray.revision, instance: draw.id, triangle }),
      )
      return {
        ...selection,
        instance: draw.id,
        distance: closest,
        triangle,
        ...(surface && { surface }),
      }
    },
    'validation',
    'model.repick',
  )
}

export type ModelSurfaceAddress = NonNullable<ModelRepick['surface']> &
  Readonly<{
    document: string
    definition: string
    part: string
    placements: readonly (readonly string[])[]
  }>
/** Bind a confirmed surface hit to semantic source keys rather than a display triangle. */
export function modelSurfaceAddress(
  model: EvaluatedModel,
  hit: ModelRepick,
): Result<ModelSurfaceAddress> {
  return attempt(
    () => {
      const part = model.parts.find((p) => p.id === hit.part)
      const chart = part?.solid.faces.find((f) => sameData(f.key, hit.face))?.chart
      if (
        !part ||
        !hit.surface ||
        !chart ||
        chart.source !== hit.surface.source ||
        chart.patch !== hit.surface.patch
      )
        fail('selectionOwner', ['part'])
      return freeze({
        document: model.plan.source.id,
        definition: model.plan.contentId,
        part: part.id,
        placements: part.placements ?? [],
        ...structuredClone(hit.surface),
      })
    },
    'validation',
    'model.address',
  )
}

/** Rebind to a chart after subdivision. Missing, replaced or ambiguous owners reject the edit. */
export function resolveModelSurface(model: EvaluatedModel, address: ModelSurfaceAddress) {
  return attempt(
    () => {
      const part = model.parts.find((p) => p.id === address.part)
      if (
        !part ||
        model.plan.source.id !== address.document ||
        model.plan.contentId !== address.definition ||
        !sameData(part.placements ?? [], address.placements)
      )
        fail('selectionOwner', ['part'])
      const [u, v] = address.parameter
      if (address.parameter.length !== 2 || ![u, v].every((x) => Number.isFinite(x) && x >= 0 && x <= 1))
        fail('selectionOwner', ['parameter'])
      const matches = part.solid.faces.filter(({ chart }) => {
        if (!chart || chart.source !== address.source || chart.patch !== address.patch) return false
        // Include adjacent cells on the same chart. The address remains unique even
        // if several triangles include a knot on the edge of their parameter domain.
        const [a, b, c] = chart.parameters
        const cross = (p: typeof a, q: typeof b) =>
          (q[0] - p[0]) * (v - p[1]) - (q[1] - p[1]) * (u - p[0])
        const turns = [cross(a, b), cross(b, c), cross(c, a)]
        return turns.every((t) => t >= -1e-12) || turns.every((t) => t <= 1e-12)
      })
      if (!matches.length) fail('selectionOwner', ['patch'])
      return { part, faces: matches }
    },
    'validation',
    'model.resolveSurface',
  )
}

export type ModelLevelPolicy = Readonly<{
  /** Parts omitted procedurally, removed from both the draw list and its picking table. */
  omit: readonly string[]
  /** An attachment requires its placement. A required opening must preserve each original triangle. */
  required: readonly Readonly<{ part: string; face?: ElementKey }>[]
  /** Reduced index lists share the full mesh's vertex rows. */
  reductions?: readonly Readonly<{ mesh: string; indices: Uint32Array }>[]
}>

/** Validate omissions and required face coverage before publishing a level. Keep full triangles
 * only for the visible parts so reduced triangle numbers can never index the source face table. */
export function selectModelLevel(source: ModelArtifact, policy: ModelLevelPolicy) {
  return attempt(
    () => {
      const omit = new Set(policy.omit)
      if (omit.size !== policy.omit.length) fail('duplicateKey', ['omit'])
      for (const [i, part] of policy.omit.entries())
        if (!source.instances.some((draw) => draw.part === part)) fail('missing', ['omit', i])
      const instances = source.instances.filter((i) => !omit.has(i.part))
      const shown = new Set(instances.map((i) => i.mesh))
      const meshes = source.meshes.filter((m) => shown.has(m))
      const reduced = new Map<string, Uint32Array>()
      for (const [i, entry] of (policy.reductions ?? []).entries()) {
        const mesh = meshes.find((m) => m.id === entry.mesh)
        if (!mesh) fail('missing', ['reductions', i, 'mesh'])
        if (reduced.has(mesh.id)) fail('duplicateKey', ['reductions', i, 'mesh'])
        const { indices } = entry
        if (!indices.length || indices.length % 3 || indices.some((k) => k >= mesh.vertices.length))
          fail('index', ['reductions', i, 'indices'])
        reduced.set(mesh.id, indices.slice())
      }
      for (const [i, { part, face }] of policy.required.entries()) {
        const draws = instances.filter((draw) => draw.part === part)
        if (!draws.length) fail('requiredPart', ['required', i, 'part'], { part })
        if (!face) continue
        const token = JSON.stringify(face)
        let covered = false
        for (const { mesh } of draws) {
          const level = reduced.get(mesh.id)
          const retained = new Set<string>()
          if (level)
            for (let j = 0; j < level.length; j += 3) retained.add(level.subarray(j, j + 3).join('/'))
          for (const [j, key] of mesh.faces.entries()) {
            if (JSON.stringify(key) !== token) continue
            if (level && !retained.has(mesh.indices.subarray(3 * j, 3 * j + 3).join('/')))
              fail('requiredFace', ['required', i, 'face'], { part, key: token })
            covered = true
          }
        }
        if (!covered) fail('requiredFace', ['required', i, 'face'], { part, key: token })
      }
      return { artifact: { ...source, meshes, instances }, reduced }
    },
    'validation',
    'model.level',
  )
}
