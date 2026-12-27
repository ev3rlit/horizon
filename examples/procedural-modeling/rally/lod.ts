import { Quaternion, Vector3 } from 'three'
import {
  selectModelLevel,
  type ArtifactMesh,
  type ModelArtifact,
} from '../../../packages/engine/src/modeling/index.js'
import { withLevels } from '../../../packages/rendering/src/features/index.js'
import type { Camera } from '../../../packages/rendering/src/host/index.js'
import type { Car, State } from './parts.js'

// Only repeated relief is a candidate. The shell, arches, windows, moving contacts,
// lights, body decals and their shared borders keep all original wedges.
// Bead and track candidates broke interior contours during the 600-frame sweep.
// Keep them at full resolution. Use a conservative 4 mm group envelope for
// tread relief rather than basing hysteresis on one mesh's simplification error.
const detail = /^(Left|Right)(Front|Rear)Lug\d+s-?1$/
const envelope = 0.004
export function rallyLod(car: Car) {
  const source = car.artifact()
  const candidates = new Set(
    source.instances.filter((item) => detail.test(item.part)).map((i) => i.mesh),
  )
  const keep = source.instances.filter((item) => !detail.test(item.part))
  for (const { mesh } of keep) candidates.delete(mesh)
  let error = 0
  const reductions = []
  for (const mesh of candidates) {
    const coarse = withLevels(mesh, { levels: 1, ratio: 0.65 }).levels?.[0]
    if (!coarse || mesh.charts) continue
    const maxScale = Math.max(
      ...source.instances
        .filter((x) => x.mesh === mesh)
        .map(({ matrix: m }) => Math.max(...[0, 3, 6].map((k) => Math.hypot(m[k], m[k + 1], m[k + 2])))),
    )
    const worldError = coarse.error * maxScale
    if (!(worldError <= envelope)) continue
    error = Math.max(error, worldError)
    reductions.push({ mesh: mesh.id, indices: coarse.indices })
  }
  const selected = selectModelLevel(source, {
    omit: [],
    required: keep.map((i) => ({ part: i.part })),
    reductions,
  })
  if (!selected.ok) throw Error(selected.error.code)
  const { reduced } = selected.value
  // An index of a reduced triangle has no authority to select a detailed face.
  // The separate full artifact is retained for ray queries in this exact pose.
  const alternatives = new Map<ArtifactMesh, ArtifactMesh>()
  for (const mesh of source.meshes) {
    const indices = reduced.get(mesh.id)
    if (indices)
      alternatives.set(mesh, { ...mesh, indices, faces: [], faceRoles: undefined, charts: undefined })
  }
  let level: 0 | 1 = 0
  return {
    error,
    reduced,
    reset() {
      level = 0
    },
    update(state: State, camera: Camera) {
      const full = car.artifact(state)
      const forward = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...camera.rotation))
      // World-space bounding sphere of the wheel groups, including full travel.
      const nearest = -forward.dot(new Vector3(...camera.position)) - 2
      const focal = 540 / Math.tan(camera.fov / 2)
      const px = nearest > 0 ? (1.25 * focal * envelope) / nearest : Infinity
      level = alternatives.size && px < (level ? 1 : 0.7) ? 1 : 0
      const artifact: ModelArtifact = level
        ? {
            ...full,
            meshes: full.meshes.map((m) => alternatives.get(m) ?? m),
            instances: full.instances.map((i) => {
              const mesh = alternatives.get(i.mesh)
              return mesh ? { ...i, mesh } : i
            }),
          }
        : full
      return { full, artifact, level }
    },
  }
}
