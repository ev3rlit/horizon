import { pixelScale, type ViewCamera } from '../../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import type { TerrainMesh } from '../../../packages/engine/src/adaptive'
import type { VirtualOptions } from './runtime'
import type { TerrainInput, Region } from './terrain-plan'
import { pageFrusta } from './frusta'
import { terrainShadowLayer } from '../terrain-ranges'

type Settings = NonNullable<VirtualOptions['terrain']>

// Local, generated terrain never needs a disk fetch. The immutable ground
// is the source for on-demand attribute uploads, collision and stable shadows.
// A page ID owns at most one detailed GPU slot, shared by its two fine cuts.
export function terrainPool(
  source: T.BufferGeometry,
  pages: Region[],
  settings: Settings,
  mirror?: number,
) {
  const views = pageFrusta(mirror)
  const boxes = pages.map(({ bounds: b }) =>
    new T.Box3(new T.Vector3(...b.slice(0, 3)), new T.Vector3(...b.slice(3))).expandByScalar(0.1),
  )
  const slots = Math.min(pages.length, settings.pages)
  const map = new Int32Array(source.getAttribute('position').count).fill(-1)
  let stride = 0,
    maxCorners = 0,
    rootCorners = 0,
    sourceFaces = 0
  const roots: number[] = []
  const base = pages.map(({ ids, cuts }) => {
    stride = Math.max(stride, ids.length)
    maxCorners = Math.max(maxCorners, cuts[2].length)
    rootCorners += cuts[0].length
    sourceFaces += cuts[2].length / 3
    // Adjacent root patches share their complete set of boundary vertices.
    return Uint32Array.from(cuts[0], (local) => {
      const global = ids[local]
      if (map[global] < 0) map[global] = roots.push(global) - 1
      return map[global]
    })
  })
  const geometry = new T.BufferGeometry()
  const capacity = roots.length + slots * stride
  let vertexBytes = 0
  const channels = Object.entries(source.attributes).map(([name, attr]) => {
    if (!(attr instanceof T.BufferAttribute) || !(attr.array instanceof Float32Array))
      throw Error('Unsupported terrain channel ' + name)
    const data = new Float32Array(capacity * attr.itemSize)
    // Mark only installed slots dirty. Three r187 treats DynamicDrawUsage
    // as an unconditional upload on *each* pass, including the reflection.
    const buffer = new T.BufferAttribute(data, attr.itemSize)
    vertexBytes += 4 * attr.itemSize
    geometry.setAttribute(name, buffer)
    return { buffer, data, width: attr.itemSize, src: attr.array }
  })
  const corners = new Uint32Array(Math.min(3 * sourceFaces, rootCorners + slots * maxCorners))
  const element = new T.BufferAttribute(corners, 1)
  geometry.setIndex(element)
  geometry.setDrawRange(0, 0)
  const active = new Int32Array(slots).fill(-1)
  const address = new Int32Array(pages.length).fill(-1)
  const target = new Uint8Array(pages.length),
    previous = new Uint8Array(pages.length)
  const score = new Float32Array(pages.length)
  const wanted: number[] = []
  const stats = {
    pages: pages.length,
    outer: pages.filter((p) => p.outer).length,
    sourceFaces,
    rootFaces: rootCorners / 3,
    slots,
    resident: 0,
    evictions: 0,
    pending: 0,
    uploads: 0,
    rootVertices: roots.length,
    stride,
    bytes: capacity * vertexBytes + corners.byteLength,
    shadowBytes: source.getAttribute('position').array.byteLength + source.index!.array.byteLength,
    slotBytes: stride * vertexBytes,
    uploaded: 0,
    triangles: 0,
    visible: 0,
    reflected: 0,
    coarse: 0,
    middle: 0,
    fine: 0,
    pressure: 0,
    maxError: 0,
    worstRequested: 0,
    buildMs: 0,
  }
  function upload(ids: ArrayLike<number>, at: number) {
    for (const { buffer, data, width, src } of channels) {
      let k = at * width
      for (let i = 0; i < ids.length; i++) {
        const j = ids[i] * width
        for (let s = 0; s < width; s++) data[k++] = src[j + s]
      }
      buffer.addUpdateRange(at * width, ids.length * width)
      buffer.needsUpdate = true
    }
    stats.uploaded += ids.length * vertexBytes
  }
  upload(roots, 0)
  const rootCount = roots.length
  let cursor = 0
  function install(i: number) {
    // Clock replacement, always protecting the complete target set. This
    // cannot loop at capacity: the requesting page has no slot yet.
    while (active[cursor] >= 0 && target[active[cursor]] > 1) cursor = (cursor + 1) % slots
    const victim = active[cursor]
    if (victim >= 0) {
      address[victim] = -1
      stats.evictions++
    } else stats.resident++
    active[cursor] = i
    address[i] = cursor
    upload(pages[i].ids, rootCount + stride * cursor)
    cursor = (cursor + 1) % slots
    stats.uploads++
  }
  function refresh() {
    let changed = false
    for (let i = 0; i < target.length; i++) {
      if (target[i] !== previous[i]) {
        changed = true
        break
      }
    }
    if (!changed) return
    let end = 0
    stats.coarse = stats.middle = stats.fine = 0
    for (let i = 0; i < target.length; i++) {
      const level = target[i]
      if (!level) continue
      if (level === 1) {
        corners.set(base[i], end)
        end += base[i].length
        stats.coarse++
      } else {
        const start = rootCount + address[i] * stride
        const cut = pages[i].cuts[level - 1]
        for (let j = 0; j < cut.length; j++) corners[end++] = cut[j] + start
        if (level === 2) stats.middle++
        else stats.fine++
      }
    }
    previous.set(target)
    if (end) {
      element.clearUpdateRanges()
      element.addUpdateRange(0, end)
      element.needsUpdate = true
    }
    geometry.setDrawRange(0, end)
    stats.triangles = end / 3
  }
  const focal = new Float64Array(pages.length)
  return {
    geometry,
    stats,
    update(camera: ViewCamera, height: number, origin: T.Vector3, eager = false) {
      views.update(camera, origin)
      const scale = pixelScale(camera, height)
      const limit = settings.pixelError
      target.fill(0)
      wanted.length = 0
      stats.maxError = stats.visible = stats.reflected = stats.worstRequested = 0
      for (let i = 0; i < pages.length; i++) {
        const box = boxes[i]
        if (!views.intersects(box)) continue
        if (!views.primary(box)) stats.reflected++
        stats.visible++
        const px = 'top' in camera ? scale : scale / Math.max(0.01, box.distanceToPoint(views.eye))
        const error = pages[i].errors[0] * px
        const cuts = pages[i].cuts
        focal[i] = px
        target[i] = 1
        if ((!limit || error > limit) && cuts[0].length !== cuts[2].length) {
          wanted.push(i)
          score[i] = error
          stats.worstRequested = Math.max(error, stats.worstRequested)
        } else stats.maxError = Math.max(stats.maxError, error)
      }
      wanted.sort((a, b) => score[b] - score[a] || a - b)
      stats.pressure = Math.max(0, wanted.length - slots)
      for (let n = 0; n < Math.min(slots, wanted.length); n++) {
        const i = wanted[n],
          p = pages[i]
        target[i] =
          !limit || p.errors[1] * focal[i] > limit || p.cuts[1].length === p.cuts[2].length ? 3 : 2
      }
      let available = eager ? slots : settings.uploads
      stats.pending = 0
      for (const i of wanted) {
        if (target[i] === 1 || address[i] >= 0) continue
        if (available) {
          install(i)
          available--
        } else {
          target[i] = 1
          stats.pending++
        }
      }
      for (const i of wanted) {
        const rank = target[i]
        if (rank < 3) stats.maxError = Math.max(stats.maxError, pages[i].errors[rank - 1] * focal[i])
      }
      refresh()
    },
  }
}

export function virtualTerrain(
  land: T.Mesh,
  terrain: TerrainMesh,
  settings: Settings,
  water: number | undefined,
  reflect: boolean,
  invalidate: () => void,
) {
  const start = performance.now()
  const worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' })
  let pool: ReturnType<typeof terrainPool> | undefined
  let closed = false
  let finish: () => void
  let shadowMaterial: T.MeshBasicMaterial | undefined
  const ready = new Promise<void>((resolve, reject) => {
    finish = resolve
    worker.onmessage = ({ data }: { data: { pages: Region[]; error?: string } }) => {
      worker.terminate()
      if (closed) return
      if (data.error) {
        reject(Error(data.error))
        return
      }
      try {
        const source = land.geometry
        pool = terrainPool(source, data.pages, settings, reflect ? water : undefined)
        pool.stats.buildMs = performance.now() - start
        const view = new T.Mesh(pool.geometry, land.material)
        view.name = 'Everlight terrain · resident pages'
        view.receiveShadow = true
        view.frustumCulled = false
        view.onBeforeRender = land.onBeforeRender
        view.raycast = () => {}
        // Keep an exact position-only caster independent of the viewing
        // frustum and streaming progress. It also supplies stable picking.
        const caster = new T.BufferGeometry()
        caster.setAttribute('position', source.getAttribute('position'))
        caster.setIndex(source.index)
        shadowMaterial = new T.MeshBasicMaterial({ side: T.DoubleSide })
        shadowMaterial.shadowSide = T.DoubleSide
        const shadow = new T.Mesh(caster, shadowMaterial)
        shadow.layers.set(terrainShadowLayer)
        shadow.name = 'Everlight terrain · fixed caster'
        shadow.castShadow = true
        land.layers.disableAll()
        land.castShadow = false
        land.add(view, shadow)
        resolve()
      } catch (e) {
        reject(e)
      }
    }
    worker.onerror = (e) => {
      worker.terminate()
      e.preventDefault()
      reject(Error(e.message))
    }
    worker.onmessageerror = () => {
      worker.terminate()
      reject(Error('지형 페이지 수신 실패'))
    }
    const { positions, indices } = terrain.surround ?? terrain
    worker.postMessage({
      positions,
      indices,
      branches: terrain.branches,
      centerCount: terrain.indices.length,
      water,
    } satisfies TerrainInput)
  })
  return {
    ready,
    get stats() {
      return pool?.stats
    },
    update(camera: ViewCamera, height: number, origin: T.Vector3, eager: boolean) {
      if (!pool) return
      pool.update(camera, height, origin, eager)
      if (pool.stats.pending)
        queueMicrotask(() => {
          if (!closed) invalidate()
        })
    },
    dispose() {
      closed = true
      worker.terminate()
      finish()
      shadowMaterial?.dispose()
    },
  }
}
