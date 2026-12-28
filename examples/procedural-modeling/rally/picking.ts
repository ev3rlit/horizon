import { Box3, Quaternion, Ray, Vector3 } from 'three'
import type { ArtifactMesh, ModelArtifact } from '../../../packages/engine/src/modeling'
import type { Camera } from '../../../packages/rendering/src/host'
import { matrix } from './parts'

// A hit always uses the full mesh, camera and pose from the last submitted frame.
const bounds = new WeakMap<ArtifactMesh, Box3>()
export function pickTriangle(
  artifact: ModelArtifact,
  cam: Camera,
  aspect: number,
  x: number,
  y: number,
  through = false,
) {
  const tangent = Math.tan(cam.fov / 2)
  const direction = new Vector3((2 * x - 1) * tangent * aspect, (1 - 2 * y) * tangent, -1)
    .normalize()
    .applyQuaternion(new Quaternion(...cam.rotation))
  const world = new Ray(new Vector3(...cam.position), direction)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    point = new Vector3()
  let selected: { part: string; instance: string; triangle: number } | undefined,
    closest = Infinity
  for (const draw of artifact.instances) {
    if (through && ['glass', 'lens', 'dialGlass'].includes(draw.material ?? '')) continue
    const mesh = draw.mesh,
      m = matrix(draw.matrix)
    const local = world.clone().applyMatrix4(m.clone().invert())
    let box = bounds.get(mesh)
    if (!box) {
      box = new Box3().setFromArray(mesh.positions)
      bounds.set(mesh, box)
    }
    if (!local.intersectsBox(box)) continue
    const { indices, positions } = mesh
    for (let i = 0; i < indices.length; i += 3) {
      if (
        !local.intersectTriangle(
          a.fromArray(positions, indices[i] * 3),
          b.fromArray(positions, indices[i + 1] * 3),
          c.fromArray(positions, indices[i + 2] * 3),
          false,
          point,
        )
      )
        continue
      const d = point.applyMatrix4(m).distanceTo(world.origin)
      if (d >= cam.near && d < closest) {
        closest = d
        selected = { part: draw.part, instance: draw.id, triangle: i / 3 }
      }
    }
  }
  return selected
}

export function pickPart(...args: Parameters<typeof pickTriangle>) {
  return pickTriangle(...args)?.part
}
