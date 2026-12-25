import { pixelScale, type ViewCamera } from '../../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import type { Batch as DirectBatch } from './direct'
import type { World } from '../../../packages/engine/src/world'
import type { Boulder } from '../../../packages/engine/src/rocks'
import type { readCrags } from '../crags'
import { rockMatrix } from '../rocks'
import { cragTier } from '../crag-lod'
import manifest from '../../../examples/studio/assets/alpine/crags.vg.json'
import url from '../../../examples/studio/assets/alpine/crags.vg.bin?url&no-inline'
import { type Archive, type Cluster, validateArchive } from './archive'
import { PageCache, rangeSource, type ReadRange } from './residency'
import { selectCut, buildCut, predictEye } from './selection'
import type { MicroRocks } from './micro'

export type VirtualOptions = NonNullable<World['render']['virtualGeometry']>
type Library = ReturnType<typeof readCrags>
export function openPages(options: VirtualOptions, source: Uint8Array, invalidate: () => void) {
  const archive = manifest as Archive
  const owners = validateArchive(archive, source)
  const read: ReadRange =
    location.protocol === 'file:'
      ? async (offset, size, signal) => {
          const { packed } = await import('./embedded')
          signal.throwIfAborted()
          return packed.subarray(offset, offset + size)
        }
      : rangeSource(url, archive.bytes)
  return new PageCache(archive, owners, read, options.pages, options.reads, invalidate)
}

export type Stone = {
  input: Boulder
  matrix: T.Matrix4
  center: T.Vector3
  diameter: number
  radius: number
  variant: number
  source: string
}
type Batch = { mesh: T.InstancedMesh; items: Stone[]; owned: boolean; last: number }
export function virtualCrags(
  stones: Boulder[],
  library: Library,
  pages: PageCache | undefined,
  waterLevel?: number,
  direct?: DirectBatch,
  micro?: MicroRocks,
) {
  const group = new T.Group()
  const transform = new T.Object3D()
  const objects = stones.map((rock) => ({
    input: rock,
    matrix: rockMatrix(transform, rock).clone(),
    center: new T.Vector3(...rock.center),
    diameter: Math.max(...rock.scale),
    radius: 0.5 * Math.hypot(...rock.scale),
    variant: library.index(rock) % library.variants,
    source: rock.id.split('/')[0],
  }))
  const batches = new Map<string, Batch>()
  const detailed: Stone[] = []
  const eye = new T.Vector3(),
    sphere = new T.Sphere(),
    clip = new T.Matrix4(),
    offset = new T.Matrix4()
  const view = new T.Frustum(),
    reflection = new T.Frustum()
  const previous = new T.Vector3(NaN, NaN, NaN),
    predicted = new T.Vector3()
  const ahead = new T.Frustum(),
    forecast = new T.Matrix4()
  const mirror =
    waterLevel === undefined
      ? null
      : new T.Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * waterLevel, 0)
  const stats = { rocks: 0, detailed: 0, clusters: 0, triangles: 0, batches: 0 }
  let serial = 0
  function drop(batch: Batch) {
    group.remove(batch.mesh)
    batch.mesh.dispose()
    if (batch.owned) batch.mesh.geometry.dispose()
  }
  return {
    group,
    stats,
    update(
      camera: ViewCamera,
      height: number,
      tolerance: number,
      origin: T.Vector3,
      material: T.Material,
      full?: Map<number, Cluster[]>,
    ) {
      camera.updateMatrixWorld()
      const orthographic = 'top' in camera
      const scale = pixelScale(camera, height) / tolerance
      eye.copy(camera.position).add(origin)
      clip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(offset.makeTranslation(-origin.x, -origin.y, -origin.z))
      view.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
      const moving = !full && predictEye(eye, previous, predicted)
      if (moving) {
        forecast
          .copy(clip)
          .multiply(
            offset.makeTranslation(eye.x - predicted.x, eye.y - predicted.y, eye.z - predicted.z),
          )
        ahead.setFromProjectionMatrix(forecast, camera.coordinateSystem, camera.reversedDepth)
      }
      if (mirror)
        reflection.setFromProjectionMatrix(
          clip.multiply(mirror),
          camera.coordinateSystem,
          camera.reversedDepth,
        )
      serial++
      stats.rocks = stats.detailed = stats.clusters = stats.triangles = stats.batches = 0
      pages?.begin(full)
      micro?.update(objects, eye, origin, scale * tolerance, view, mirror ? reflection : undefined, orthographic)
      detailed.length = 0
      for (const batch of batches.values()) batch.items.length = 0
      for (const rock of objects) {
        if (micro?.has(rock.input)) {
          stats.rocks++
          continue
        }
        sphere.center.copy(rock.center)
        sphere.radius = rock.radius
        if (pages && moving && ahead.intersectsSphere(sphere)) {
          const px =
            (scale * rock.diameter) / (orthographic ? 1 : Math.max(0.001, rock.center.distanceTo(predicted) - rock.radius))
          if (cragTier(px, 1) >= 2)
            selectCut(
              pages,
              pages.archive.variants[rock.variant],
              rock.matrix,
              predicted,
              rock.diameter,
              scale,
              true,
              orthographic,
            )
        }
        if (!view.intersectsSphere(sphere) && (!mirror || !reflection.intersectsSphere(sphere))) continue
        const px = (scale * rock.diameter) / (orthographic ? 1 : Math.max(0.001, rock.center.distanceTo(eye) - rock.radius))
        let tier = cragTier(px, 1)
        if (direct && tier >= 2) {
          if (detailed.length < direct.capacity) {
            detailed.push(rock)
            stats.rocks++
            stats.detailed++
            continue
          }
          // A pathological crowd still has a complete authored fallback.
          tier = 2
        }
        const variant = rock.variant
        // Very small silhouettes use the authored 96/470-triangle proxies.
        // The finest scan supplies the vertex dictionary of all finer cuts.
        const cut =
          tier < 2 || !pages
            ? undefined
            : selectCut(pages, pages.archive.variants[variant], rock.matrix, eye, rock.diameter, scale, false, orthographic)
        const key = variant + '/' + (cut ? 'c' + cut.key : 'p' + tier)
        let batch = batches.get(key)
        if (!batch) {
          const g = cut
            ? buildCut(library.shapes[3 * library.variants + variant], cut.active)
            : library.shapes[tier * library.variants + variant]
          const mesh = new T.InstancedMesh(g, material, 1)
          mesh.receiveShadow = true
          batch = { mesh, items: [], owned: !!cut, last: serial }
          group.add(mesh)
          batches.set(key, batch)
        }
        batch.items.push(rock)
        stats.rocks++
        if (cut) {
          stats.detailed++
          stats.clusters += cut.active.size
        }
      }
      pages?.end()
      direct?.update(detailed, eye, origin, scale, orthographic)
      for (const [key, batch] of batches) {
        const { items } = batch
        let mesh = batch.mesh
        if (!items.length) {
          mesh.visible = false
          // Reclaim old assembled cuts as well as their instancing buffers.
          if (batch.owned || serial - batch.last > 12) {
            drop(batch)
            batches.delete(key)
          }
          continue
        }
        if (items.length > mesh.instanceMatrix.count) {
          group.remove(mesh)
          mesh.dispose()
          mesh = batch.mesh = new T.InstancedMesh(
            mesh.geometry,
            material,
            2 ** Math.ceil(Math.log2(items.length)),
          )
          mesh.receiveShadow = true
          group.add(mesh)
        }
        mesh.material = material
        mesh.visible = true
        mesh.count = items.length
        const ids: string[] = (mesh.userData.generators ??= [])
        ids.length = items.length
        for (let i = 0; i < items.length; i++) {
          const rock = items[i]
          transform.matrix.copy(rock.matrix).setPosition(sphere.center.copy(rock.center).sub(origin))
          mesh.setMatrixAt(i, transform.matrix)
          ids[i] = rock.source
        }
        mesh.boundingBox = mesh.boundingSphere = null
        mesh.instanceMatrix.needsUpdate = true
        stats.batches++
        stats.triangles += (mesh.count * mesh.geometry.index!.count) / 3
        batch.last = serial
      }
    },
    dispose() {
      for (const batch of batches.values()) drop(batch)
      batches.clear()
    },
  }
}
