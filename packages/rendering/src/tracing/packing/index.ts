/** Host-side lowering for the shared vec4 storage-buffer / float-texture traversal. @module */
import { fail } from '../../ir/fault'
import type { Document } from '../../ir/types'
import { dataOf, linkFrame, type FixedFrame } from '../../offline/frame'
import { displaceWorld } from '../../offline/geometry'
import { binaryKey, byteOrder } from '../../offline/identity'
import { sequenceBase } from '../../offline/transport/camera'
import { directional, lightIntervals } from '../../offline/transport/lights'
import type { LightGroups } from '../../offline/types'
import { cross, dot, normalize, rotate, scaleVector, subtract } from '../../scene/math'
import type { Light, Surface, ViewCamera, Vec3 } from '../../scene/types'
import { check, packMeshes, packPlacements, type GeometryTable } from './bvh'
import { partition, type Partition } from './placement-tree'

export type PackedScene = {
  geometry: Float32Array
  /** Contiguous snapshot, materialized only for a cold upload or explicit inspection. */
  readonly scene: Float32Array
  readonly sceneHead: Float32Array
  readonly sceneLength: number
  geometryKey: string
  /** Writes after this float offset can be omitted if sceneKey is unchanged. */
  scenePrefix: number
  sceneKey: string
  placementKey: string
  shaderKey: string
  triangles: number
  builds: number
  camera: ViewCamera
  inputOffset: number
  inputNames: readonly string[]
  surfaces: readonly Surface[]
  widths: readonly number[]
  document: Document
}
const zero: Vec3 = [0, 0, 0]
const kind = { directional: 0, point: 1, spot: 2, rectangle: 3 }
function lightTable(list: readonly Light[]) {
  const lights = [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const rows: number[] = []
  for (const light of lights) {
    if (
      ('direction' in light && !(dot(light.direction, light.direction) > 0)) ||
      ('range' in light && !(light.range > 0))
    )
      fail('light.value', ['lights', light.id], 'Expected a valid axis and positive range')
    if (
      !(light.kind === 'directional' ? light.illuminance : light.candela) ||
      !light.color.some((c) => c > 0)
    )
      continue
    if (light.kind === 'directional') {
      const disk = directional(light)
      rows.push(
        ...disk.radiance,
        kind.directional,
        ...zero,
        0,
        ...disk.axis,
        disk.cosine,
        ...zero,
        disk.pdf,
        ...zero,
        0,
      )
      continue
    }
    const n = 'direction' in light ? normalize(light.direction) : zero
    if (light.kind === 'rectangle') {
      const axis = subtract(light.right, scaleVector(n, dot(light.right, n)))
      if (!(light.width > 0 && light.height > 0 && dot(axis, axis) > 0))
        fail('light.rectangle', ['lights', light.id], 'Expected two independent axes and positive size')
      const right = normalize(axis)
      rows.push(
        ...scaleVector(light.color, light.candela / (light.width * light.height)),
        kind.rectangle,
        ...light.position,
        light.range,
        ...n,
        0,
        ...right,
        light.width,
        ...cross(n, right),
        light.height,
      )
    } else {
      rows.push(
        ...scaleVector(light.color, light.candela),
        kind[light.kind],
        ...light.position,
        light.range,
        ...n,
        light.kind === 'spot' ? Math.cos(light.outer) : 0,
        ...zero,
        light.kind === 'spot' ? Math.cos(light.inner) : 0,
        ...zero,
        0,
      )
    }
  }
  return rows
}
type Resident = {
  source: string
  geometry: GeometryTable
  placement: ReturnType<typeof packPlacements>
}

/** Keep the most recent two scene cuts. No device or frame history is shared across packers. */
export function createPacker(options?: Partial<Partition>) {
  const layout = partition(options)
  const cache: Resident[] = []
  function pack(frame: FixedFrame, groups?: LightGroups, seed = 1306, stable = false): PackedScene {
    const {
      scene: { world, document, camera: c },
      options,
    } = dataOf(frame)
    const { lens, sky, heights } = options
    const link = linkFrame(frame)
    const lights = lightTable(world.lights)
    const inputNames = Object.keys(world.environment).sort(byteOrder)
    const surfaces = world.surfaces
    const widths = surfaces.map((s) => {
      const h = heights?.find((x) => x.surface === s.id)
      return h ? (h.widthM ?? 0.0005) : 0
    })
    const inputOffset = 11 + lights.length / 4
    const base = inputOffset + inputNames.length
    const shaderKey = binaryKey('trace.shader.1', { document, surfaces, widths, inputNames })
    // Height programs cannot read arbitrary signals. Recompute a projected cut
    // only when its declared inputs, constraints or refinement window change.
    const source = binaryKey('trace.source.1', {
      source: frame.sourceKey,
      layout,
      ordered: surfaces.map((s) => s.id),
      base,
      max: options.maxTriangles,
      inputs: Array.from(link.heightInputs, (id) => [id, world.environment[id]]),
      views: heights?.some((h) => h.curvatureBound) ? link.geometry.views : undefined,
    })
    let builds = 0
    const index = cache.findIndex((item) => item.source === source)
    let resident = cache[index]
    if (resident) cache.splice(index, 1)
    else {
      const cut = displaceWorld(world, link.geometry)
      const created = packMeshes(cut, cache[0]?.geometry)
      builds = created.builds
      const geometry = created.geometry
      resident = { source, geometry, placement: packPlacements(cut, geometry, link.emits, base, layout) }
    }
    cache.unshift(resident)
    if (cache.length > 2) cache.pop()
    const { geometry, placement } = resident
    const [width, height] = frame.size
    const sequence = sequenceBase({ ...options, seed })
    const ortho = c.projection === 'orthographic'
    const span = ortho ? c.height : 2 * Math.tan(c.fov / 2)
    const horizon = sky?.horizon ?? zero,
      zenith = sky?.zenith ?? zero
    const n = lights.length / 20
    const { s, l, e, total, skyP, lightP, emitterP } = lightIntervals(
      horizon.some((x) => x > 0) || zenith.some((x) => x > 0),
      n,
      placement.emitters,
      groups,
    )
    // A prepared observation can be queued, cancelled or submitted after another
    // view. Its header is private, and it retains a read-only static allocation.
    const scene = new Float32Array(base * 4)
    scene.set([
      placement.root,
      11,
      placement.emitter,
      inputOffset,
      width,
      height,
      sequence & 65535,
      sequence >>> 16,
      ...c.position,
      c.near,
      ...rotate(c.rotation, [0, 0, -1]),
      ortho ? c.far : 1e30,
      ...rotate(c.rotation, [1, 0, 0]),
      span / height,
      ...rotate(c.rotation, [0, 1, 0]),
      +ortho,
      ...horizon,
      lens?.focusM ?? 1,
      ...zenith,
      lens ? lens.sensorHeightM / (span * 2 * c.aperture!) : 0,
      s,
      l,
      e,
      total,
      skyP,
      lightP,
      emitterP,
      +!!options.diffuse,
      n,
      placement.emitters,
      +stable,
      0,
    ])
    scene.set(lights, 44)
    inputNames.forEach((name, i) => {
      const x = world.environment[name],
        values = typeof x === 'number' ? [x] : x
      if (values.length > 4)
        fail('trace.capability', ['inputs', name], 'A packed input may contain up to four values')
      scene.set(values, (inputOffset + i) * 4)
    })
    check(scene)
    let contiguous: Float32Array | undefined
    return {
      get scene() {
        if (!contiguous) {
          contiguous = placement.bytes.slice()
          contiguous.set(scene)
        }
        return contiguous
      },
      sceneHead: scene,
      sceneLength: placement.bytes.length,
      geometry: geometry.bytes,
      geometryKey: geometry.key,
      scenePrefix: base * 4,
      sceneKey: source,
      placementKey: placement.key,
      shaderKey,
      triangles: placement.triangles,
      builds,
      camera: c,
      inputOffset,
      inputNames,
      surfaces,
      widths,
      document,
    }
  }
  return {
    pack,
    clear() {
      cache.length = 0
    },
  }
}
