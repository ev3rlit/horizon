import * as T from 'three/webgpu'
import { attribute, Fn, mix, normalLocal, positionLocal, userData } from 'three/tsl'
import type { Boulder } from '../../../packages/engine/src/rocks'
import type { readCrags } from '../crags'
import { rockLayer, turfShadowLayer } from '../contact'
import { microDetail, type MicroLevel, type RockSurface } from './micro-mesh'
import type { VirtualOptions, Stone } from './runtime'

type Settings = NonNullable<VirtualOptions['micro']>
type Candidate = { rock: Stone; pixels: number; level: number; weight: number }
type Entry = { levels: MicroLevel[]; geometries: Map<number, T.BufferGeometry>; bytes: number }
type Draw = { level: number; mesh: MicroMesh; weight: number }

// r187 keys the generated morph shader by each target attribute's id.
// One pair of plain vertex streams lets every level and variant reuse
// the same program. The weight belongs to the mesh, not to the material.
export function microMaterial<M extends T.NodeMaterial>(material: M) {
  const weight = userData('microWeight', 'float') as unknown as T.Node<'float'>
  const position = mix(positionLocal, attribute('microPosition', 'vec3'), weight)
  material.positionNode = Fn(() => {
    normalLocal.assign(mix(normalLocal, attribute('microNormal', 'vec3'), weight))
    return position
  })()
  material.castShadowPositionNode = position
  return material
}

export class MicroMesh extends T.Mesh<T.BufferGeometry, T.Material> {
  private readonly endpoint = new T.Vector3()
  // Keep the CPU raycaster on the exact same interpolated surface.
  override getVertexPosition(index: number, target: T.Vector3) {
    const end = this.endpoint.fromBufferAttribute(this.geometry.attributes.microPosition, index)
    return target
      .fromBufferAttribute(this.geometry.attributes.position, index)
      .lerp(end, this.userData.microWeight)
  }
}

export function microGeometry(level: MicroLevel) {
  const geometry = new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(level.index, 1))
  geometry.setAttribute('position', new T.BufferAttribute(level.position, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(level.normal, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(level.uv, 2))
  const end = new T.BufferAttribute(level.target, 3)
  geometry.setAttribute('microPosition', end)
  geometry.setAttribute('microNormal', new T.BufferAttribute(level.targetNormal, 3))
  // The convex hull of both endpoints covers every interpolation weight.
  geometry.computeBoundingBox()
  geometry.boundingBox!.union(new T.Box3().setFromBufferAttribute(end))
  geometry.boundingSphere = geometry.boundingBox!.getBoundingSphere(new T.Sphere())
  return geometry
}

export function microRocks(
  library: ReturnType<typeof readCrags>,
  settings: Settings,
  material: T.Material,
  invalidate: () => void,
) {
  const group = new T.Group()
  group.name = 'Everlight · adaptive rock displacement'
  const cache = new Map<number, Entry>(),
    desired = new Set<number>()
  let active = new Map<Boulder, Draw>()
  let worker: Worker | undefined,
    job: number | undefined,
    closed = false
  let pending: Promise<void> | undefined, finish: (() => void) | undefined, failure: Error | undefined
  const stats = {
    rocks: 0,
    triangles: 0,
    source: 0,
    limit: settings.triangles,
    levels: [0, 0, 0],
    pending: 0,
    cached: 0,
    bytes: 0,
    evictions: 0,
    transitions: 0,
    budgetLimited: 0,
  }
  function disposeEntry(entry: Entry) {
    for (const g of entry.geometries.values()) g.dispose()
    stats.bytes -= entry.bytes
  }
  function release(mesh: T.Mesh) {
    mesh.removeFromParent()
    // Three caches per-object bindings separately from geometry. Retain
    // the shared geometry until LRU eviction but drop this draw's uniforms.
    mesh.dispose()
  }
  function trim() {
    for (const [variant, entry] of cache) {
      if (cache.size <= settings.rocks + 1) break
      if (!desired.has(variant)) {
        cache.delete(variant)
        disposeEntry(entry)
        stats.evictions++
      }
    }
    stats.cached = cache.size
  }
  function stop() {
    stats.pending = 0
    job = undefined
    finish?.()
    pending = finish = undefined
  }
  function fail(message: string) {
    failure = new Error(message)
    worker?.terminate()
    stop()
    invalidate()
  }
  // At most one build in flight. New camera demands replace the queue.
  // A late result may warm the cache, never change this frame's draw list.
  function pump() {
    if (closed || failure || job !== undefined) return
    const variant = Array.from(desired).find((i) => !cache.has(i))
    if (variant === undefined) {
      stop()
      return
    }
    job = variant
    stats.pending = 1
    pending ??= new Promise<void>((resolve) => {
      finish = resolve
    })
    if (!worker) {
      worker = new Worker(new URL('./micro.worker.ts', import.meta.url), { type: 'module' })
      worker.onerror = (e) => {
        e.preventDefault()
        fail(e.message)
      }
      worker.onmessageerror = () => fail('미세 지형 버퍼 수신 실패')
      worker.onmessage = ({ data }: { data: { levels: MicroLevel[]; error?: string } }) => {
        if (closed) return
        if (data.error) {
          fail(data.error)
          return
        }
        const bytes = data.levels.reduce(
          (sum, l) => sum + Object.values(l).reduce((n, v) => n + v.byteLength, 0),
          0,
        )
        cache.set(job!, { levels: data.levels, geometries: new Map(), bytes })
        stats.bytes += bytes
        job = undefined
        trim()
        pump()
        invalidate()
      }
    }
    const source = library.shapes[library.variants * 3 + variant]
    const base: RockSurface = {
      position: source.attributes.position.array as Float32Array,
      normal: source.attributes.normal.array as Float32Array,
      uv: source.attributes.uv.array as Float32Array,
      index: source.index!.array as Uint16Array,
    }
    worker.postMessage({ base, variant, amplitude: settings.amplitude })
  }
  const sphere = new T.Sphere(),
    p = new T.Vector3()
  const candidates: Candidate[] = []
  let changed = false,
    shadow = false
  return {
    group,
    get stats() {
      return { ...stats, levels: [...stats.levels] }
    },
    get membersChanged() {
      return changed
    },
    get shadowDirty() {
      return shadow
    },
    has: (b: Boulder) => active.has(b),
    async idle() {
      if (pending) await pending
      if (failure) throw failure
    },
    update(
      objects: Stone[],
      eye: T.Vector3,
      origin: T.Vector3,
      focal: number,
      view: T.Frustum,
      reflected?: T.Frustum,
      orthographic = false,
    ) {
      if (failure) throw failure
      if (closed) return
      changed = shadow = false
      candidates.length = 0
      desired.clear()
      stats.triangles = stats.source = stats.budgetLimited = 0
      stats.levels.fill(0)
      for (const rock of objects) {
        const range = rock.center.distanceTo(eye)
        const pixels = (focal * rock.diameter) / (orthographic ? 1 : Math.max(range - rock.radius, 0.1 * rock.diameter))
        if (pixels < settings.pixelError * 20) continue
        sphere.center.copy(rock.center)
        sphere.radius = rock.radius + settings.amplitude * rock.diameter
        if (!view.intersectsSphere(sphere) && !reflected?.intersectsSphere(sphere)) continue
        const { level, weight } = microDetail(pixels, settings.pixelError, active.get(rock.input)?.level)
        if (level) candidates.push({ rock, pixels, level, weight })
      }
      candidates.sort((a, b) => b.pixels - a.pixels)
      candidates.length = Math.min(candidates.length, settings.rocks)
      const next = new Map<Boulder, Draw>()
      for (const candidate of candidates) {
        let { level, weight } = candidate
        const { rock } = candidate
        desired.add(rock.variant)
        const entry = cache.get(rock.variant)
        if (!entry) continue
        cache.delete(rock.variant)
        cache.set(rock.variant, entry)
        const available = settings.triangles - stats.triangles
        while (level && entry.levels[level - 1].index.length > available * 3) {
          level--
          weight = 1
        }
        if (level !== candidate.level) stats.budgetLimited++
        if (!level) continue
        let geometry = entry.geometries.get(level)
        if (!geometry) {
          geometry = microGeometry(entry.levels[level - 1])
          entry.geometries.set(level, geometry)
        }
        const prior = active.get(rock.input)
        let mesh = prior?.mesh
        if (!mesh || prior?.level !== level) {
          if (mesh) {
            release(mesh)
            stats.transitions++
          } else changed = true
          mesh = new MicroMesh(geometry, material)
          mesh.name = 'Everlight micropolygon · ' + rock.input.id
          mesh.userData.generator = rock.source
          mesh.matrixAutoUpdate = false
          mesh.layers.enable(rockLayer)
          mesh.layers.enable(turfShadowLayer)
          mesh.castShadow = mesh.receiveShadow = true
          group.add(mesh)
          shadow = true
        }
        if (weight !== prior?.weight) shadow = true
        mesh.userData.microWeight = weight
        mesh.matrix.copy(rock.matrix).setPosition(p.copy(rock.center).sub(origin))
        mesh.matrixWorldNeedsUpdate = true
        next.set(rock.input, { level, weight, mesh })
        stats.levels[level - 1]++
        stats.triangles += geometry.index!.count / 3
        stats.source += library.shapes[library.variants * 3 + rock.variant].index!.count / 3
      }
      for (const [rock, { mesh }] of active)
        if (!next.has(rock)) {
          release(mesh)
          changed = shadow = true
        }
      active = next
      stats.rocks = next.size
      trim()
      pump()
    },
    dispose() {
      closed = true
      worker?.terminate()
      stop()
      for (const { mesh } of active.values()) release(mesh)
      for (const entry of cache.values()) disposeEntry(entry)
      cache.clear()
      desired.clear()
      candidates.length = 0
      stats.cached = stats.rocks = stats.triangles = stats.source = 0
      stats.levels.fill(0)
      active.clear()
      group.clear()
      group.removeFromParent()
    },
  }
}
export type MicroRocks = ReturnType<typeof microRocks>
