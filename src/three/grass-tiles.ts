import { rootTable, type RootKernel } from './grass-growth'
import { turfShadowLayer } from './contact'
import { vegetationView, bladeLayer, type VegetationView } from './vegetation-view'
import { tileWindow } from './tile-window'
import { turfTiles } from './turf-tiles'
import * as T from 'three/webgpu'
import {
  fillGrassTile,
  floweringRoots,
  grassBands,
  grassBuffers,
  grassReach,
  type GrassSite,
} from '../engine/sward'
import type { Frame } from '../engine/time'
import type { World } from '../engine/world'
import { alpineHerbs, alpineStand, leafCurveDistance } from './alpine-herbs'
import { alpineTuft } from './foliage'
import type { grassMaterial } from './grass-material'

// Three crossed, slightly bowed clusters. The subsoil row stays buried
// even where the ground slopes away underneath the crown.
function clump(wide: boolean) {
  const pos: number[] = [],
    uv: number[] = [],
    index: number[] = []
  const fins = wide ? 2 : 3
  for (let i = 0; i < fins; i++) {
    const a = (Math.PI * i) / fins
    const start = pos.length / 3
    for (let j = 0; j <= 2; j++)
      for (const sign of [-1, 1]) {
        const d = sign * (1.8 + j * 0.14)
        pos.push(
          Math.cos(a) * d + j * j * 0.042,
          j === 0 ? -0.59 : j === 1 ? 0.58 : 1.46,
          Math.sin(a) * d,
        )
        uv.push((sign + 1) * 0.5, j === 0 ? 0 : j === 1 ? 0.45 : 1)
      }
    for (const i of [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]) index.push(i + start)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

type GrassMaterial = ReturnType<typeof grassMaterial>

// Cache terrain samples by tile. Submit visible roots as one contiguous
// batch per band, leaving its buffers untouched until the selection changes.
function ring(
  site: GrassSite,
  band: number,
  material: T.Material,
  root: T.Group,
  view: VegetationView,
  options: {
    kernel?: RootKernel
    plants: boolean
    curved?: T.Material
    stands: boolean
    shadow: boolean
    cache: boolean
  },
) {
  const { kernel, plants, stands, cache } = options
  const herbs = plants && band === 0
  const shadow = options.shadow && herbs
  const { size, columns, radius } = grassBands[band]
  const tiles = tileWindow(
    size,
    radius,
    () => ({
      data: grassBuffers(band),
      count: 0,
      low: 0,
      high: 0,
      x: 0,
      z: 0,
      numberInBloom: 0,
      flowers: -1,
      destination: -1,
      curves: false,
    }),
    (t, x, z) => {
      const { count, low, high } = fillGrassTile(site, band, x, z, t.data)
      t.x = x * size
      t.z = z * size
      t.count = count
      t.low = low
      t.high = high
      t.destination = -1
      t.flowers = -1
      t.numberInBloom = herbs ? floweringRoots(t.data, count) : 0
    },
    cache
      ? (t) => {
          t.destination = t.flowers = -1
        }
      : undefined,
  )
  type Cell = ReturnType<typeof tiles.gather>[number]
  function batch(curves: boolean) {
    // A square around the curve limit bounds every tile that can touch it.
    const side = curves ? 2 * Math.ceil(leafCurveDistance / size) + 1 : Math.sqrt(tiles.capacity)
    const capacity = (side * columns) ** 2
    const source = band
      ? stands
        ? alpineStand(band === 2)
        : clump(band === 2)
      : herbs
        ? alpineHerbs(false, curves)
        : alpineTuft(2)
    const g = new T.InstancedBufferGeometry()
    g.setIndex(source.index)
    for (const key in source.attributes) g.setAttribute(key, source.attributes[key])
    // r187 uploads DynamicDrawUsage attributes on *every* pass even when
    // their version has not changed. Explicit ranges are the change signal.
    function stream(name: string, n: number) {
      const a = new T.InstancedBufferAttribute(new Float32Array(capacity * n), n)
      g.setAttribute(name, a)
      return a
    }
    const storage = kernel ? new T.StorageInstancedBufferAttribute(capacity, 4) : undefined
    const stems = storage ?? stream('stemRoot', 4),
      traits = stream('stemTraits', 4),
      slope = stream('stemGrade', 2)
    if (storage) g.setAttribute('stemRoot', storage)
    const table = storage && kernel ? rootTable(kernel, g, storage, herbs) : undefined
    function draw(geometry: T.InstancedBufferGeometry, shader = material) {
      const obj = new T.Mesh(geometry, shader)
      obj.frustumCulled = false
      obj.layers.set(bladeLayer)
      obj.receiveShadow = true
      if (shadow) {
        obj.castShadow = true
        shader.shadowSide = T.DoubleSide
        obj.layers.enable(turfShadowLayer)
      }
      obj.raycast = () => {}
      root.add(obj)
      return obj
    }
    const mesh = draw(g, curves ? options.curved : material)
    function flowers() {
      const flower = alpineHerbs(true)
      const geometry = new T.InstancedBufferGeometry()
      geometry.setIndex(flower.index)
      for (const key in flower.attributes) geometry.setAttribute(key, flower.attributes[key])
      for (const key of Object.keys(g.attributes))
        if (key.startsWith('stem')) geometry.setAttribute(key, g.attributes[key])
      return draw(geometry)
    }
    const blossoms = herbs ? flowers() : undefined
    const visible: Cell[] = []
    return {
      visible,
      submit(frame: Frame) {
        let count = 0,
          first = Infinity,
          end = 0
        function append(tile: Cell, key: 'flowers' | 'destination', from: number, n: number) {
          if (!n) return
          if (tile[key] !== count) {
            const data = tile.data
            stems.array.set(data.roots.subarray(from * 4, (from + n) * 4), count * 4)
            traits.array.set(data.traits.subarray(from * 4, (from + n) * 4), count * 4)
            slope.array.set(data.slopes.subarray(from * 2, (from + n) * 2), count * 2)
            first = Math.min(first, count)
            end = count + n
            tile[key] = count
          }
          count += n
        }
        if (blossoms) for (const tile of visible) append(tile, 'flowers', 0, tile.numberInBloom)
        if (blossoms) {
          blossoms.geometry.instanceCount = count
          blossoms.visible = count > 0
        }
        for (const tile of visible)
          append(tile, 'destination', tile.numberInBloom, tile.count - tile.numberInBloom)
        if (end > first)
          for (const a of [stems, traits, slope]) {
            a.addUpdateRange(first * a.itemSize, (end - first) * a.itemSize)
            a.needsUpdate = true
          }
        table?.update(frame, count)
        g.instanceCount = count
        mesh.visible = count > 0
      },
      dispose() {
        visible.length = 0
        table?.dispose()
        blossoms?.geometry.dispose()
        g.dispose()
        source.dispose()
      },
    }
  }
  const full = batch(false)
  const close = herbs && options.curved ? batch(true) : null
  return {
    update(frame: Frame, outer: number, inner: number, cull: boolean) {
      const [x, , z] = frame.pose.eye
      // A trait scale of at most 2.09 times the authored height includes
      // horizontal spread, maximum grade, swept tips and the basal uplift.
      const pad =
        (band === 0 ? 7 : band === 1 ? 12 : 23) * frame.grassHeight + frame.turfDepth * 1.5 + 0.02
      full.visible.length = 0
      if (close) close.visible.length = 0
      for (const tile of tiles.gather(x, z, outer)) {
        const { x: bx, z: bz, low, high } = tile
        if (
          !tile.count ||
          (cull &&
            !view.visible(
              frame.pose.eye,
              bx,
              bz,
              size,
              low,
              high,
              inner - 0.001,
              outer + 0.001,
              pad,
              shadow ? 9 : 0,
            ))
        ) {
          tile.destination = tile.flowers = -1
          continue
        }
        // The tile can switch batches only after every root has morphed
        // back onto the original surface, including wind and slope.
        const y = frame.pose.eye[1]
        const highDetail =
          close &&
          Math.max(bx - x, x - bx - size, bz - z, z - bz - size, low - y, y - high) <=
            leafCurveDistance + 0.001
        const selected = highDetail ? close : full
        if (tile.curves !== !!highDetail) {
          tile.curves = !!highDetail
          tile.destination = tile.flowers = -1
        }
        selected.visible.push(tile)
      }
      full.submit(frame)
      close?.submit(frame)
    },
    dispose() {
      tiles.clear()
      close?.dispose()
      full.dispose()
    },
  }
}
export function grassTiles(
  world: World,
  site: GrassSite,
  material: GrassMaterial,
  coats?: Parameters<typeof turfTiles>[1],
) {
  const group = new T.Group()
  const passes = world.render.passes
  const cull = passes?.grassCulling !== false
  const cache = passes?.grassCache !== false
  const view = vegetationView(
    passes?.reflections === false || passes?.grassReflection === false ? undefined : world.water?.level,
  )
  const turf =
    coats && (coats.bed || coats.fibres) ? turfTiles(site, coats, group, view, cache) : undefined
  const options = {
    kernel: material.kernel,
    curved: material.curved,
    plants: !!material.turf,
    stands: material.stands,
    shadow: passes?.turfShadows !== false && passes?.shadows !== false,
    cache,
  }
  const rings = [
    passes?.grassBlades === false ? null : ring(site, 0, material.near, group, view, options),
    passes?.grassClumps === false ? null : ring(site, 1, material.mid, group, view, options),
    passes?.grassFringe === false ? null : ring(site, 2, material.fringe, group, view, options),
  ]
  return {
    group,
    update(frame: Frame, height: number, origin: T.Vector3, camera: T.PerspectiveCamera) {
      const [x, , z] = frame.pose.eye
      const radius = grassReach(frame.pose.fov, height, frame.grassHeight)
      material.reach.value.set(...radius)
      group.position.copy(origin).negate()
      group.visible = frame.cover > 0 && Math.max(Math.abs(x), Math.abs(z)) < 16200
      if (group.visible) {
        view.align(camera, origin)
        turf?.update(frame, cull)
        rings.forEach((r, i) =>
          r?.update(frame, radius[i], i === 0 ? 0 : i === 1 ? radius[0] * 0.34 : radius[1] * 0.43, cull),
        )
      }
    },
    dispose() {
      turf?.dispose()
      rings.forEach((r) => r?.dispose())
      group.clear()
    },
  }
}
