import { Box3, Ray, Triangle, Vector3 } from 'three'
import type { ArtifactInstance } from '../../../packages/engine/src/modeling'
import datum from '../../../docs/features/procedural-modeling/verification/v3/design/datum.json'
import { matrix, type Car } from './parts'

const { anchors, edits, vehicle } = datum
const positionLimit = 0.05
const coord = (x: number, y: number, z: number) => new Vector3(x, y, z)
const difference = (a: Vector3, b: Vector3) => new Vector3().subVectors(a, b)

function world(draw: ArtifactInstance) {
  const m = matrix(draw.matrix)
  const { positions, indices, uvs } = draw.mesh
  const points = Array.from({ length: positions.length / 3 }, (_, i) =>
    new Vector3()
      .fromArray(positions, 3 * i)
      .applyMatrix4(m)
      .multiplyScalar(1000),
  )
  const bounds = new Box3().setFromPoints(points)
  // UV endpoints identify the authored rails only. All distances, normals and rays use world triangles.
  function rail(axis: 0 | 1, end: 0 | 1) {
    const edges: Edge[] = []
    if (!uvs) return edges
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = indices[i + j],
          b = indices[i + ((j + 1) % 3)]
        if (uvs[2 * a + axis] !== end || uvs[2 * b + axis] !== end) continue
        const c = indices[i + ((j + 2) % 3)]
        const normal = Triangle.getNormal(points[a], points[b], points[c], new Vector3())
        if (normal.y < 0) normal.negate()
        const left = points[a],
          right = points[b]
        edges.push(left.z < right.z ? { a: left, b: right, normal } : { a: right, b: left, normal })
      }
    }
    return edges
  }
  function depth(ray: Ray) {
    if (!ray.intersectsBox(bounds)) return Infinity
    const p = new Vector3()
    let best = Infinity
    for (let i = 0; i < indices.length; i += 3)
      if (
        ray.intersectTriangle(
          points[indices[i]],
          points[indices[i + 1]],
          points[indices[i + 2]],
          false,
          p,
        )
      )
        best = Math.min(best, p.distanceTo(ray.origin))
    return best
  }
  return {
    id: draw.part,
    points,
    rail,
    depth,
    origin: new Vector3().applyMatrix4(m).multiplyScalar(1000),
  }
}
type Mesh = ReturnType<typeof world>
type Edge = { a: Vector3; b: Vector3; normal: Vector3 }
type Blocker = (ray: Ray, length: number) => string | undefined

// Half-open intervals count an ordinary shared endpoint once. Overlapping segments
// and a segment contained by the cut are ambiguous even when coordinates coincide.
function crossings(rail: Edge[], origin: Vector3, axis: Vector3) {
  const hits: { point: Vector3; edge: Edge }[] = []
  for (const edge of rail) {
    const da = difference(edge.a, origin).dot(axis),
      db = difference(edge.b, origin).dot(axis)
    if (da === 0 && db === 0) {
      hits.push({ point: edge.a, edge }, { point: edge.b, edge })
      continue
    }
    if ((da <= 0 && db > 0) || (da >= 0 && db < 0))
      hits.push({ point: edge.a.clone().lerp(edge.b, da / (da - db)), edge })
  }
  return hits
}
function gap(side: number, wing: Mesh, bonnet: Mesh, blocker: Blocker) {
  const outer = wing.rail(1, 1),
    inner = bonnet.rail(0, side < 0 ? 0 : 1)
  const samples = 128
  const missed: number[] = [],
    ambiguous: number[] = [],
    bridges: { z: number; part: string }[] = []
  const sections = []
  // Sample every 6 mm inside the design interval [826, 1594]. The wing edge sets
  // the cut plane, and the two geometric skin normals define the shared normal.
  for (let i = 0; i < samples; i++) {
    const z = 826 + 6 * (i + 0.5)
    const seed = crossings(outer, coord(0, 0, z), coord(0, 0, 1))
    if (seed.length !== 1) {
      ;(seed.length ? ambiguous : missed).push(z)
      continue
    }
    const { point, edge } = seed[0]
    const tangent = difference(edge.b, edge.a).normalize()
    const a = crossings(outer, point, tangent),
      b = crossings(inner, point, tangent)
    if (a.length !== 1 || b.length !== 1) {
      ;(a.length > 1 || b.length > 1 ? ambiguous : missed).push(z)
      continue
    }
    const normal = a[0].edge.normal.clone().add(b[0].edge.normal).projectOnPlane(tangent).normalize()
    const across = new Vector3().crossVectors(normal, tangent).multiplyScalar(side)
    const delta = difference(a[0].point, b[0].point)
    const width = delta.dot(across),
      step = delta.dot(normal)
    const midpoint = a[0].point.clone().lerp(b[0].point, 0.5)
    // Begin outside the skin, so a thick bridging solid cannot hide the entry face.
    const blocked = blocker(new Ray(midpoint.addScaledVector(normal, 100), normal.clone().negate()), 101)
    if (blocked) bridges.push({ z, part: blocked })
    sections.push({ z, wing: a[0].point.toArray(), bonnet: b[0].point.toArray(), width, step })
  }
  const min = sections.toSorted((a, b) => a.width - b.width)[0]
  const max = sections.toSorted((a, b) => b.width - a.width)[0]
  const worst = sections.toSorted((a, b) => Math.abs(b.step) - Math.abs(a.step))[0]
  const pass =
    sections.length === samples &&
    !bridges.length &&
    min.width >= edits.hoodGap - edits.halfGapTolerance &&
    max.width <= edits.hoodGap + edits.halfGapTolerance &&
    Math.abs(worst.step) <= edits.stepLimit
  return {
    pass,
    parts: [wing.id, bonnet.id],
    samples,
    measured: sections.length,
    missed,
    ambiguous,
    bridges,
    minMm: min?.width ?? null,
    maxMm: max?.width ?? null,
    maxStepMm: worst ? Math.abs(worst.step) : null,
    min,
    max,
    worst,
  }
}
function lamp(
  side: number,
  seat: Mesh,
  bucket: Mesh,
  lens: Mesh,
  bowl: Mesh,
  bulb: Mesh,
  blocker: Blocker,
) {
  const [left, y, z] = anchors.lampLeft,
    x = -side * left
  const perimeter = seat.rail(1, 0).flatMap((edge) => [edge.a, edge.b])
  const radii = perimeter.map((p) => Math.hypot(p.x - x, p.y - y))
  const center = new Box3().setFromPoints(bucket.points).getCenter(new Vector3())
  const offset = Math.max(
    Math.hypot(center.x - x, center.y - y),
    bucket.origin.distanceTo(coord(x, y, z)),
  )
  const closed = []
  // Test the view into the bucket, including the centre. The lens must span the
  // visible hole and the painted shell must leave that opening clear.
  let probes = 0
  for (const radius of [0, 65, 100, 120]) {
    for (let i = 0; i < (radius ? 24 : 1); i++) {
      probes++
      const angle = (i * Math.PI) / 12
      const ray = new Ray(
        coord(x + radius * Math.cos(angle), y + radius * Math.sin(angle), z + 140),
        coord(0, 0, -1),
      )
      // Only count painted sheet metal between the viewer and the actual optical target.
      const target = Math.min(bowl.depth(ray), bulb.depth(ray))
      const part = !Number.isFinite(target)
        ? 'missing reflector'
        : lens.depth(ray) >= target
          ? 'missing lens'
          : blocker(ray, target)
      if (part)
        closed.push({
          radius,
          angle: i * 15,
          part,
          from: ray.origin.toArray(),
          to: Number.isFinite(target) ? ray.at(target, new Vector3()).toArray() : null,
        })
    }
  }
  const minRadius = radii.length ? Math.min(...radii) : null,
    maxRadius = radii.length ? Math.max(...radii) : null
  const pass =
    !closed.length &&
    offset <= positionLimit &&
    minRadius !== null &&
    maxRadius !== null &&
    Math.max(Math.abs(minRadius - 147), Math.abs(maxRadius - 147)) <= positionLimit
  return {
    pass,
    parts: [seat.id, bucket.id, lens.id, bowl.id, bulb.id],
    minRadius,
    maxRadius,
    offset,
    probes,
    closed,
  }
}
function arch(side: number, flare: number, wing: Mesh, liner: Mesh, blocker: Blocker) {
  const [, y, z] = anchors.frontLeftHub
  const root = wing.rail(1, 0),
    fold = liner.rail(1, 0).flatMap((e) => [e.a, e.b])
  const probes = crossings(root, coord(0, 0, z), coord(0, 0, 1))
  const tip = probes.length === 1 ? probes[0].point : undefined
  const outer = side * (vehicle.width / 2 + (side < 0 ? flare : 0))
  const offset = tip ? tip.distanceTo(coord(outer, 710, z)) : null
  const maxReturn =
    root.length && fold.length
      ? Math.max(
          ...root.flatMap((e) => [e.a, e.b]).map((v) => Math.min(...fold.map((p) => p.distanceTo(v)))),
        )
      : null
  const closed = []
  for (let i = 0; i <= 17; i++) {
    const a = (i * Math.PI) / 16,
      r = i === 17 ? 0 : vehicle.tireRadius
    const ray = new Ray(coord(side * 1200, y + r * Math.sin(a), z + r * Math.cos(a)), coord(-side, 0, 0))
    const part = blocker(ray, 600)
    if (part)
      closed.push({
        index: i,
        part,
        from: ray.origin.toArray(),
        to: ray.at(600, new Vector3()).toArray(),
      })
  }
  const pass =
    !closed.length &&
    offset !== null &&
    offset <= positionLimit &&
    maxReturn !== null &&
    maxReturn <= positionLimit
  return {
    pass,
    parts: [wing.id, liner.id],
    tip: tip?.toArray() ?? null,
    offset,
    maxReturn,
    probes: 18,
    closed,
  }
}

/** Independent measurements on the submitted full assembly, in mm. Ink inserts
 * are distinct from painted bridges. These probes do not certify swept clearance. */
export function checkSeams(car: Car) {
  const draws = car.artifact().instances
  const panels = draws.filter((draw) => draw.material === 'body' || draw.material === 'ivory').map(world)
  const missing: string[] = []
  const get = (id: string): Mesh => {
    const panel = panels.find((p) => p.id === id)
    if (panel) return panel
    const draw = draws.find((p) => p.part === id)
    if (draw) return world(draw)
    missing.push(id)
    return { id, rail: () => [], depth: () => Infinity, points: [], origin: new Vector3() }
  }
  const blocker: Blocker = (ray, length) => panels.find((panel) => panel.depth(ray) <= length)?.id
  const sides = [-1, 1].map((side) => {
    const name = side < 0 ? 'Left' : 'Right'
    const wing = get(name + 'FrontFender')
    const measurements = {
      gap: gap(side, wing, get('BonnetPanel'), blocker),
      lamp: lamp(
        side,
        get('FrontFairing' + side),
        get(name + 'LightBucket'),
        get(name + 'LightCover'),
        get(name + 'LightBowl'),
        get(name + 'LightBulb'),
        blocker,
      ),
      arch: arch(side, car.state.flare, wing, get(name + 'FrontReturn'), blocker),
    }
    return { name, ...measurements, pass: Object.values(measurements).every((x) => x.pass) }
  })
  return { unit: 'mm', pass: !missing.length && sides.every((s) => s.pass), missing, sides }
}
