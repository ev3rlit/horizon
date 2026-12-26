import { Ray, Vector3 } from 'three'
import type {
  ModelArtifact,
  ArtifactInstance,
  XYZ,
  ElementKey,
} from '../../packages/engine/src/modeling/index.js'
import { evaluateField, fields } from '../../packages/rendering/src/features'
import { cameraValues, projectPoint } from '../../packages/rendering/src/host'
import { corridorCamera, p2Size } from './p2-scene'
import { scratchAt, wearField } from './p2-style'
import { marks } from './p2-marks'

function place({ matrix: m }: ArtifactInstance, [x, y, z]: XYZ): XYZ {
  const axis = (i: number) => m[i] * x + m[i + 3] * y + m[i + 6] * z + m[i + 9]
  return [axis(0), axis(1), axis(2)]
}
const top = ['plate', 'face', '+Y']
const same = (a: ElementKey, b: ElementKey) => JSON.stringify(a) === JSON.stringify(b)
const wear = evaluateField(fields.slot('surface.wear'), { slots: { 'surface.wear': wearField } })

// Resolve visible geometry at the actual pixel centre independently of the material samples.
function visibility(artifact: ModelArtifact) {
  const triangles = artifact.instances.flatMap((draw) => {
    const { mesh } = draw
    const points = mesh.vertices.map((_, k) => {
      const [x, y, z] = mesh.positions.subarray(k * 3, k * 3 + 3)
      return new Vector3(...place(draw, [x, y, z]))
    })
    return mesh.faces.map((_, triangle) => ({
      draw,
      triangle,
      points: [0, 1, 2].map((i) => points[mesh.indices[triangle * 3 + i]]),
    }))
  })
  return ([x, y]: readonly number[]) => {
    const ray = new Ray(
      new Vector3(...corridorCamera.position),
      new Vector3(x + 0.5 - p2Size[0] / 2, -p2Size[1], y + 0.5 - p2Size[1] / 2).normalize(),
    )
    let hit: { draw: ArtifactInstance; triangle: number; centreDepth: number } | undefined
    const p = new Vector3()
    for (const {
      draw,
      triangle,
      points: [a, b, c],
    } of triangles) {
      if (!ray.intersectTriangle(a, b, c, true, p)) continue
      const depth = corridorCamera.near / (ray.origin.y - p.y)
      if (depth > 1 || depth <= 0) continue
      if (!hit || hit.centreDepth < depth) hit = { draw, triangle, centreDepth: depth }
    }
    return hit
  }
}

/** Reconstruct the fixed inspection addresses from the displayed plate fans.
 * Barycentric weights belong to the original chart, never to a moved UV or a rounded pixel. */
export function cpuSamples(artifact: ModelArtifact, seed: number, pose: 0 | 1) {
  const { values } = cameraValues(corridorCamera, {
    render: p2Size,
    output: p2Size,
    frame: pose,
    time: pose / 60,
    delta: 1 / 60,
    jitter: false,
    seed,
    previous: null,
  })
  const visible = visibility(artifact)
  return Array.from({ length: 8 }, (_, i) => {
    const part = 'm' + i
    const draws = artifact.instances.filter(
      (d) => d.part === part && d.mesh.faces.some((f) => same(f, top)),
    )
    if (draws.length !== 1) throw Error('Expected one visible chart for ' + part)
    const draw = draws[0],
      mesh = draw.mesh
    const uv = mesh.uvs
    if (!uv || uv.length !== mesh.vertices.length * 2) throw Error('Missing UV for ' + part)
    const triangles = mesh.faces.flatMap((key, t) => (same(key, top) ? [t] : []))
    if (triangles.length !== 2) throw Error('Unexpected plate topology for ' + part)
    const loop = [6, 7, 3, 2].map((n) => [
      'plate',
      'vertex',
      n & 1 ? '+X' : '-X',
      '+Y',
      n & 4 ? '+Z' : '-Z',
    ])
    return marks.map(([id, s, t], row) => {
      const fan = s > t ? [0, 1, 2] : [0, 2, 3]
      const weights: XYZ = s > t ? [1 - s, s - t, t] : [1 - t, s, t - s]
      const triangle = triangles.find((tri) =>
        fan.every((k, j) => same(mesh.vertices[mesh.indices[tri * 3 + j]], loop[k])),
      )
      if (triangle === undefined) throw Error('Missing keyed triangle for ' + part + '/' + id)
      const vertices = fan.map((_, k) => mesh.indices[triangle * 3 + k])
      const corners = fan.map((k) => [top, loop[k], loop[(k + 1) % 4]])
      const mix = (data: Float32Array, size: number, axis: number) =>
        vertices.reduce((sum, k, j) => sum + data[k * size + axis] * weights[j], 0)
      const local: XYZ = [
        mix(mesh.positions, 3, 0),
        mix(mesh.positions, 3, 1),
        mix(mesh.positions, 3, 2),
      ]
      const world = place(draw, local)
      const u = mix(uv, 2, 0),
        v = mix(uv, 2, 1)
      const w = wear(...world)
      if (typeof w !== 'number' || ![u, v, w].every(Number.isFinite))
        throw Error('Invalid probe for ' + part)
      const rgba: [number, number, number, number] = [w, scratchAt(u, v), u, v]
      const screen = projectPoint(values, world)
      if (screen.w <= 0 || !screen.uv.every((p) => p >= 0 && p < 1))
        throw Error('Offscreen ' + part + '/' + id)
      const pixel: [number, number] = [
        Math.floor(screen.uv[0] * p2Size[0]),
        Math.floor(screen.uv[1] * p2Size[1]),
      ]
      const hit = visible(pixel)
      if (!hit || hit.draw !== draw || hit.triangle !== triangle)
        throw Error('Occluded ' + part + '/' + id + ' by ' + hit?.draw.part)
      return {
        seed,
        pose,
        revision: artifact.revision,
        part,
        id,
        face: top,
        triangle,
        instance: draw.id,
        vertices,
        corners,
        weights,
        local,
        world,
        texel: [i, row] as [number, number],
        pixel,
        centreDepth: hit.centreDepth,
        rgba,
      }
    })
  }).flat()
}
