import { pixelScale } from '../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import type { Boulder } from '../../packages/engine/src/rocks'
import type { Vec3 } from '../../packages/engine/src/world'
import type { readCrags } from './crags'
import { partition } from './partition'
import { rockMatrix } from './rocks'

// Largest measured 95th-percentile distance across the 15 scans, relative
// to the finest tier's unit cube. See examples/studio/tests/crag-error.mjs. This is a
// sampled surface error, not a worst-case silhouette guarantee.
export const cragErrors = [0.055, 0.0203, 0.0083, 0] as const

export function cragTier(pixelsPerUnit: number, tolerance: number) {
  for (let tier = 0; tier < cragErrors.length - 1; tier++)
    if (cragErrors[tier] * pixelsPerUnit <= tolerance) return tier
  return cragErrors.length - 1
}

// Select the same scan for the eye and its reflection. Use the near side
// of the enclosing sphere and the focal length in raster pixels. The radial
// estimate stays constant as the viewer turns or seeks to the same pose.
export function projectedCrags(
  stones: Boulder[],
  library: ReturnType<typeof readCrags>,
  material: T.Material,
  limit: number,
) {
  const variants = Array.from({ length: library.variants }, (): Boulder[] => [])
  for (const rock of stones) variants[library.index(rock) % library.variants].push(rock)
  const transform = new T.Object3D()
  const batches = variants.flatMap((rocks, variant) =>
    partition(rocks, limit).map((rows) => {
      const meshes = cragErrors.map((_, tier) => {
        const shape = library.shapes[tier * library.variants + variant]
        const mesh = new T.InstancedMesh(shape, material, rows.length)
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
        mesh.userData.generators = []
        mesh.receiveShadow = true
        mesh.visible = false
        mesh.count = 0
        return mesh
      })
      const members = rows.map((rock) => ({
        center: rock.center,
        diameter: Math.max(...rock.scale),
        radius: 0.5 * Math.hypot(...rock.scale),
        source: rock.id.split('/')[0],
        matrix: rockMatrix(transform, rock).clone(),
        tier: -1,
      }))
      return { meshes, members }
    }),
  )
  const lastOrigin = new T.Vector3(NaN, NaN, NaN)
  const previous = new T.Vector3()
  let lastScale = 0
  return {
    meshes: batches.flatMap((b) => b.meshes),
    update(eye: Vec3, lens: number | T.OrthographicCamera, height: number, tolerance: number, origin: T.Vector3) {
      const orthographic = typeof lens !== 'number'
      const scale = orthographic
        ? pixelScale(lens, height) / tolerance
        : height / (2 * Math.tan((lens * Math.PI) / 360) * tolerance)
      const [x, y, z] = eye
      const moved = !lastOrigin.equals(origin)
      if (!moved && lastScale === scale && previous.x === x && previous.y === y && previous.z === z)
        return
      lastScale = scale
      lastOrigin.copy(origin)
      previous.set(x, y, z)
      for (const { meshes, members } of batches) {
        let dirty = moved
        for (const rock of members) {
          const [a, b, c] = rock.center
          const near = orthographic ? 1 : Math.sqrt((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) - rock.radius
          const tier = cragTier((scale * rock.diameter) / Math.max(near, 0.001), 1)
          if (tier !== rock.tier) {
            dirty = true
            rock.tier = tier
          }
        }
        if (!dirty) continue
        for (const mesh of meshes) mesh.count = 0
        for (const { center, matrix, tier, source } of members) {
          // Translation is always rebuilt in double precision from the
          // authored position. Never apply successive float32 shifts.
          matrix.setPosition(center[0] - origin.x, center[1] - origin.y, center[2] - origin.z)
          const mesh = meshes[tier]
          mesh.setMatrixAt(mesh.count, matrix)
          mesh.userData.generators[mesh.count++] = source
        }
        for (const mesh of meshes) {
          mesh.userData.generators.length = mesh.count
          mesh.visible = mesh.count > 0
          mesh.boundingSphere = mesh.boundingBox = null
          if (mesh.visible) mesh.instanceMatrix.needsUpdate = true
        }
      }
    },
  }
}
