// Project rules for deciding whether a detail budget preserves gameplay.
import { Box3, Ray, Vector3 } from 'three'
import {
  combineAssembly,
  solidVolume,
  type Affine,
  type Assembled,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'
import { withLevels } from '../../packages/rendering/src/features'
import { modelWorld } from '../../packages/rendering/src/host'
import { corridor, styledCrate } from './corridor.js'
import { engineShapes, engineSource } from './engine.js'

const near = (a: readonly number[], b: readonly number[], tolerance = 1e-5) =>
  a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tolerance)

function transform(m: Affine, x: number, y: number, z: number) {
  const axis = (k: number) => x * m[k] + y * m[k + 3] + z * m[k + 6] + m[k + 9]
  return new Vector3(axis(0), axis(1), axis(2))
}

// Cast on the visual triangles separately from the four closed collision boxes.
// Cast at float32 coordinates so a boundary point lies exactly on its rendered edge.
function surfaces(points: Vector3[], indices: Uint32Array, x: number, z: number) {
  const ray = new Ray(new Vector3(Math.fround(x), 8, Math.fround(z)), new Vector3(0, -1, 0))
  const heights: number[] = []
  const hit = new Vector3()
  for (let i = 0; i < indices.length; i += 3)
    if (
      ray.intersectTriangle(
        points[indices[i]],
        points[indices[i + 1]],
        points[indices[i + 2]],
        false,
        hit,
      ) &&
      !heights.some((y) => Math.abs(y - hit.y) <= 1e-5)
    )
      heights.push(hit.y)
  return heights.sort((a, b) => a - b)
}

/** B01. Offer the first reduced level only when the protected bore still agrees with gameplay. */
export function protectCasing({ artifact, collision }: ReturnType<typeof styledCrate>) {
  const casing = artifact.instances.find((d) => d.part === 'casing')!
  const world = modelWorld(artifact)
  const draw = world.instances.find((d) => d.id === casing.id)!
  const original = world.meshes.find((m) => m.id === draw.mesh)!
  const candidate = withLevels(original, { levels: 1 }).levels?.[0]
  const points = Array.from({ length: original.positions.length / 3 }, (_, i) => {
    const [x, y, z] = original.positions.subarray(3 * i, 3 * i + 3)
    return transform(casing.matrix, x, y, z)
  })
  const boxes = collision.parts.map(({ matrix, solid }) =>
    new Box3().setFromPoints(solid.vertices.map(([x, y, z]) => transform(matrix, x, y, z))),
  )
  const volume = boxes.reduce((sum, b) => {
    const size = b.getSize(new Vector3())
    return sum + size.x * size.y * size.z
  }, 0)
  if (boxes.length !== 4 || Math.abs(volume - 844.8) > 1e-4) throw Error('B01 collision volume')
  const probes = [
    [0, 0],
    ...[-1, 1].flatMap((sign) => [
      ...[0.59, 0.6, 0.61].map((x) => [sign * x, 0]),
      ...[1.99, 2, 2.01].map((z) => [0, sign * z]),
    ]),
  ]
  const samples = probes.map(([x, z]) => {
    const expected = Math.abs(x) < 0.6 && Math.abs(z) < 2 ? [] : [-6, -2]
    const bounds = boxes.find((b) => b.containsPoint(new Vector3(x, -4, z)))
    const contacts = bounds ? [bounds.min.y, bounds.max.y] : []
    const full = surfaces(points, original.indices, x, z)
    if (!near(contacts, expected) || !near(full, expected))
      throw Error('B01 protected bore at ' + JSON.stringify({ x, z, contacts, full }))
    const reduced = candidate ? surfaces(points, candidate.indices, x, z) : []
    return { x, z, contacts, full, reduced }
  })
  const failed = samples.find((s) => !near(s.contacts, s.reduced))
  const accepted = !!candidate && !failed
  return {
    mesh: accepted ? { ...original, levels: [candidate] } : original,
    accepted,
    reason: !candidate ? 'noReduction' : failed ? 'bore' : 'preserved',
    proposedTriangles: candidate ? candidate.indices.length / 3 : 0,
    volume,
    samples,
  }
}

/** B02 and B03. Compare the gameplay carriers independently from visual triangle count. */
export function compareGameplay(reference: Assembled, candidate: Assembled) {
  const changed: string[] = []
  const missing = reference.attachments.filter(
    (a) => !candidate.attachments.some((b) => a.from === b.from && a.to === b.to),
  )
  for (const b of candidate.attachments) {
    if (
      !reference.attachments.some((a) => a.from === b.from && a.to === b.to) ||
      !(b.angle <= 1e-6 && b.distance <= 1e-5)
    )
      changed.push(b.from + ' -> ' + b.to)
  }
  for (const a of reference.clearances) {
    const b = candidate.clearances.find((b) => a.left === b.left && a.right === b.right)
    if (!b || b.minimum !== a.minimum || !near([a.gap], [b.gap]) || b.gap + 1e-9 < b.minimum)
      changed.push(a.left + ' / ' + a.right)
  }
  for (const a of reference.parts) {
    const b = candidate.parts.find((p) => a.id === p.id)
    if (
      !b ||
      a.shape !== b.shape ||
      Object.keys(a.anchors).length !== Object.keys(b.anchors).length ||
      !near(a.matrix, b.matrix) ||
      !near(a.solid.vertices.flat(), b.solid.vertices.flat()) ||
      !near([solidVolume(a.solid)], [solidVolume(b.solid)], 1e-4) ||
      JSON.stringify(a.solid.faces.map((f) => f.vertices)) !==
        JSON.stringify(b.solid.faces.map((f) => f.vertices))
    ) {
      changed.push(a.id)
      continue
    }
    for (const [id, anchor] of Object.entries(a.anchors)) {
      const other = b.anchors[id]
      if (!other || !near(anchor.position, other.position) || !near(anchor.axis, other.axis, 1e-6))
        changed.push(a.id + '#' + id)
    }
  }
  const counts = ['parts', 'attachments', 'clearances'] as const
  const ok =
    counts.every((key) => reference[key].length === candidate[key].length) &&
    !missing.length &&
    !changed.length
  return { ok, missing, changed }
}

if (import.meta.main) {
  const { mesh, ...report } = protectCasing(styledCrate())
  console.log(JSON.stringify({ asset: 'B01', displayTriangles: mesh.indices.length / 3, ...report }))
  const source = engineSource({ tallBolt: 'bolt3' })
  const shapes = engineShapes()
  const reference = combineAssembly(source, shapes)
  const detached = combineAssembly({ ...source, attachments: [] }, shapes)
  if (!reference.ok) throw new EngineFault(reference.error)
  if (!detached.ok) throw new EngineFault(detached.error)
  const check = compareGameplay(reference.value, detached.value)
  console.log(
    JSON.stringify({
      asset: 'B02',
      attachments: reference.value.attachments.length,
      clearances: reference.value.clearances.length,
      rejected: !check.ok,
      missing: check.missing,
    }),
  )
  if (check.ok || check.missing.length !== 1) process.exitCode = 1
  for (const seed of [42, 43])
    for (const pose of [0, 1] as const) {
      const high = corridor({ seed, pose, budget: 'high' }),
        low = corridor({ seed, pose, budget: 'low' })
      const status = compareGameplay(high.collision, low.collision)
      console.log(
        JSON.stringify({
          asset: 'B03',
          seed,
          pose,
          attachments: high.collision.attachments.length,
          ...status,
        }),
      )
      if (!status.ok) process.exitCode = 1
    }
}
