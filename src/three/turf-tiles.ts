import { turfShadowLayer } from './contact'
import { bladeLayer, type VegetationView } from './vegetation-view'
import { tileWindow } from './tile-window'
import * as T from 'three/webgpu'
import { fillTurfTile, turfGrid, turfBuffers, turfIndices } from '../../packages/engine/src/turf'
import type { GrassSite } from '../../packages/engine/src/sward'
import type { Frame } from '../../packages/engine/src/time'

type Coats = {
  bed?: T.Material
  fibres?: T.Material
  shoots?: T.Material
  trace: boolean
  shadows: boolean
}
// The soft surface never modifies the geodetic mesh, camera collision
// surface, or river bed. The underside sinks through the immutable triangles
// before the patch can leave the working set. No camera-relative UVs.
export function turfTiles(
  site: GrassSite,
  coats: Coats,
  group: T.Group,
  view: VegetationView,
  cache = true,
) {
  const regular = grid(site, coats, group, view, cache, false)
  const shoots = coats.shoots
    ? grid(site, { fibres: coats.shoots, trace: true, shadows: false }, group, view, cache, true)
    : null
  return {
    update(frame: Frame, cull: boolean) {
      const inReach = regular.update(frame, cull)
      if (shoots) {
        if (inReach || !cull) shoots.update(frame, cull)
        else shoots.hide()
      }
    },
    dispose() {
      regular.dispose()
      shoots?.dispose()
    },
  }
}
function grid(
  site: GrassSite,
  coats: Coats,
  group: T.Group,
  view: VegetationView,
  cache: boolean,
  fine: boolean,
) {
  const { far, layers } = turfGrid
  const span = fine ? turfGrid.fineSpan : turfGrid.span
  const fibres = fine ? turfGrid.shoots : turfGrid.fibres
  const tiles = tileWindow(
    span,
    coats.bed ? far : fibres,
    () => ({ data: turfBuffers(), x: 0, z: 0, low: 0, high: 0, valid: false, destination: -1 }),
    (t, x, z) => {
      const { lo, hi, populated } = fillTurfTile(site, x, z, t.data, span)
      t.x = x * span
      t.z = z * span
      t.low = lo
      t.high = hi
      t.valid = populated
      t.destination = -1
    },
    cache
      ? (t) => {
          t.destination = -1
        }
      : undefined,
  )
  const count = (turfGrid.steps + 1) ** 2
  const positions = new T.BufferAttribute(new Float32Array(count * tiles.capacity * 3), 3)
  const fit = new T.BufferAttribute(new Float32Array(count * tiles.capacity), 1)
  const base = turfIndices()
  const address = new Uint32Array(base.length * tiles.capacity)
  for (let t = 0; t < tiles.capacity; t++)
    for (let i = 0; i < base.length; i++) address[t * base.length + i] = t * count + base[i]
  const index = new T.BufferAttribute(address, 1)
  function batch(material: T.Material | undefined, repeats: number) {
    if (!material) return
    const g = new T.InstancedBufferGeometry()
    g.instanceCount = repeats
    g.setAttribute('position', positions)
    g.setAttribute('grassHabitat', fit)
    g.setIndex(index)
    const mesh = new T.Mesh(g, material)
    mesh.frustumCulled = false
    mesh.receiveShadow = true
    mesh.raycast = () => {}
    mesh.layers.set(bladeLayer)
    group.add(mesh)
    return mesh
  }
  const bed = batch(coats.bed, 1),
    pile = batch(coats.fibres, coats.trace ? 1 : layers)
  if (bed && coats.shadows) {
    bed.castShadow = true
    coats.bed!.shadowSide = T.DoubleSide
    bed.layers.enable(turfShadowLayer)
  }
  type Cell = ReturnType<typeof tiles.gather>[number]
  const inner: Cell[] = [],
    outer: Cell[] = []
  return {
    hide() {
      if (pile) pile.visible = false
    },
    update(frame: Frame, cull: boolean) {
      const [x, y, z] = frame.pose.eye
      let inReach = false
      inner.length = outer.length = 0
      if (frame.turfDepth > 0)
        for (const tile of tiles.gather(x, z)) {
          const { x: bx, z: bz, low, high } = tile
          if (!tile.valid || low > frame.snowLine + 8) {
            tile.destination = -1
            continue
          }
          const visible = (r: number) =>
            !cull ||
            view.visible(
              frame.pose.eye,
              bx,
              bz,
              span,
              low,
              high,
              0,
              r + 0.13,
              0.64,
              coats.shadows ? 9 : 0,
            )
          // The 4 m cells bound the close-up working set. At walking
          // height avoid pulling half-metre samples over a distant valley.
          if (coats.shoots && !inReach) {
            const dx = Math.max(bx - x, 0, x - bx - span),
              dz = Math.max(bz - z, 0, z - bz - span)
            const dy = Math.max(low - y, 0, y - high)
            inReach = dx * dx + dy * dy + dz * dz < (turfGrid.shoots + 0.22) ** 2
          }
          if (pile && visible(fibres)) inner.push(tile)
          else if (bed && visible(far)) outer.push(tile)
          else tile.destination = -1
        }
      let first = Infinity,
        end = 0,
        written = 0
      // The frond draw reuses the inner prefix of the base geometry.
      for (const items of [inner, outer])
        for (const t of items) {
          if (t.destination !== written) {
            positions.array.set(t.data.positions, written * 3)
            fit.array.set(t.data.habitat, written)
            first = Math.min(first, written)
            end = written + count
            t.destination = written
          }
          written += count
        }
      if (end > first)
        for (const attribute of [positions, fit]) {
          attribute.addUpdateRange(first * attribute.itemSize, (end - first) * attribute.itemSize)
          attribute.needsUpdate = true
        }
      if (bed) {
        bed.visible = written > 0
        bed.geometry.setDrawRange(0, (inner.length + outer.length) * base.length)
      }
      if (pile) {
        pile.visible = inner.length > 0
        pile.geometry.setDrawRange(0, inner.length * base.length)
      }
      return inReach
    },
    dispose() {
      tiles.clear()
      inner.length = outer.length = 0
      bed?.geometry.dispose()
      pile?.geometry.dispose()
    },
  }
}
