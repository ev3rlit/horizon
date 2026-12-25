import type { ViewCamera } from '../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import { materialReference, mix, normalMap, texture, uniform } from 'three/tsl'
import {
  materialBudget,
  materialDemand,
  TextureBudget,
  type MaterialStreaming,
} from '../../packages/engine/src/texture-budget'
import { scanMotion, scanResidency } from './virtual/scan-residency'
import { imageOf, fitFields, payload, prepareMap, streamable } from './material-levels'
import { detailSource } from './material-sources'

type Slot = { material: T.Material; name: string }
type Drawable = T.Mesh | T.Line | T.Points | T.Sprite
type Surface = { objects: Set<Drawable>; maps: Map<T.Texture, Slot[]> }
type Level = ReturnType<typeof prepareMap>

// Three's standard-to-node adapter copies custom node inputs. Keep the existing
// lighting model, normal scale, channel selection, sRGB decoding and UV matrices.
function sampleSlot({ material, name }: Slot, sample: T.Node<'vec4'>) {
  const props = material as unknown as Record<string, unknown>
  if (!(material instanceof T.MeshStandardMaterial || material instanceof T.MeshStandardNodeMaterial))
    return
  const property = name === 'map' ? 'colorNode' : name.replace(/Map$/, 'Node')
  if (props[property] != null) return
  const previous = props[property]
  switch (name) {
    case 'map':
      props[property] = sample.mul(materialReference('color', 'color') as unknown as T.Node<'vec3'>)
      break
    case 'normalMap': {
      const node = normalMap(sample, materialReference('normalScale', 'vec2'))
      node.normalMapType = material.normalMapType
      props[property] = node
      break
    }
    case 'metalnessMap':
      props[property] = sample.b.mul(
        materialReference('metalness', 'float') as unknown as T.Node<'float'>,
      )
      break
    case 'roughnessMap':
      props[property] = sample.g.mul(
        materialReference('roughness', 'float') as unknown as T.Node<'float'>,
      )
      break
    case 'aoMap':
      props[property] = sample.r
        .sub(1)
        .mul(materialReference('aoMapIntensity', 'float') as unknown as T.Node<'float'>)
        .add(1)
      break
    default:
      return
  }
  material.needsUpdate = true
  return () => {
    if (previous === undefined) delete props[property]
    else props[property] = previous
    material.needsUpdate = true
  }
}

function makeSurface(surface: Surface, invalidate: () => void, side: number) {
  const weight = uniform(0)
  const levels: Level[] = []
  const restore: Array<() => void> = []
  const bindings = new Map<T.Texture, (high?: T.Texture) => void>()
  const switchers = new Map<Slot, (high?: T.Texture) => void>()
  for (const [map, slots] of surface.maps) {
    levels.push(prepareMap(map, side))
    const high = texture(map)
    high.mergeable = false
    const sample = mix(texture(map), high, weight)
    bindings.set(map, (value) => {
      high.value = value ?? map
    })
    for (const slot of slots) {
      const undo = sampleSlot(slot, sample)
      if (undo) restore.push(undo)
      else {
        const props = slot.material as unknown as Record<string, unknown>
        switchers.set(slot, (value) => {
          props[slot.name] = value ?? map
        })
        restore.push(() => {
          props[slot.name] = map
        })
      }
    }
  }
  const baseSize = Math.max(
    ...levels.map(({ map }) => Math.max(imageOf(map).width, imageOf(map).height)),
  )
  const stream = scanResidency<T.Texture[]>(
    (key, signal) => {
      const value: T.Texture[] = []
      if (key === 'base') return { value, ready: Promise.resolve(), dispose() {} }
      let retired = false
      const ready = Promise.all(
        levels.map(async (level, i) => {
          const high = await level.load(signal)
          if (retired) level.free(high)
          else value[i] = high
        }),
      )
      return {
        value,
        ready,
        dispose() {
          retired = true
          value.forEach((high, i) => levels[i].free(high))
        },
      }
    },
    (tier, get, fade) => {
      const active = tier === 'original' || fade?.to === 'original'
      const maps = active ? get('original') : []
      weight.value = tier === 'original' ? 1 - (fade?.weight ?? 0) : (fade?.weight ?? 0)
      let i = 0
      for (const [map, slots] of surface.maps) {
        const value = maps[i++]
        bindings.get(map)!(value)
        for (const slot of slots) switchers.get(slot)?.(weight.value >= 0.5 ? value : undefined)
      }
    },
    invalidate,
    true,
  )
  return {
    key: String(levels[0].map.id),
    objects: surface.objects,
    stream,
    weight,
    baseSize,
    bytes: levels.reduce((n, l) => n + l.bytes, 0),
    base: levels.reduce((n, l) => n + payload(l.map), 0),
    high: false,
    dispose() {
      stream.dispose()
      restore.forEach((f) => f())
      levels.forEach((l) => l.dispose())
    },
  }
}

function surfaces(scene: T.Scene, fields: Set<T.Texture>) {
  const objects = new Map<T.Material, Set<Drawable>>()
  scene.traverse((obj) => {
    if (!(
      obj instanceof T.Mesh ||
      obj instanceof T.Points ||
      obj instanceof T.Line ||
      obj instanceof T.Sprite
    ))
      return
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      if (!objects.has(mat)) objects.set(mat, new Set())
      objects.get(mat)!.add(obj)
    }
  })
  // Include custom shader uniforms and TSL texture nodes that are reachable
  // at preparation time. Dynamic render targets and simulation buffers are
  // owned by their render passes, not by material streaming.
  const visited = new Set<T.Node>()
  const inspect = (node: T.Node) => {
    if (visited.has(node)) return
    visited.add(node)
    if ('isTextureNode' in node && 'value' in node && node.value instanceof T.Texture) {
      const map = node.value
      if (streamable(map) && !imageOf(map).data && !map.userData.scanStream) fields.add(map)
    }
    for (const child of node.getChildren()) inspect(child)
  }
  for (const mat of objects.keys()) {
    if (mat.userData.materialStreaming === false) continue
    for (const value of Object.values(mat)) if (value instanceof T.Node) inspect(value)
    if (mat instanceof T.ShaderMaterial)
      for (const slot of Object.values(mat.uniforms)) {
        if (slot.value instanceof T.Texture && streamable(slot.value)) fields.add(slot.value)
      }
  }
  const slots = new Map<T.Texture, Slot[]>()
  const fixed = new Set<T.Texture>()
  for (const mat of objects.keys()) {
    for (const [name, map] of Object.entries(mat)) {
      if (!(map instanceof T.Texture) || !streamable(map) || fields.has(map)) continue
      if (mat.userData.materialStreaming === false) {
        fixed.add(map)
        continue
      }
      if (!detailSource(map) && Math.max(imageOf(map).width, imageOf(map).height) <= 128) {
        fields.add(map)
        continue
      }
      if (!slots.has(map)) slots.set(map, [])
      slots.get(map)!.push({ material: mat, name })
    }
  }
  // Treat all channels with the same owners as one atomic request. A shared
  // ORM map used in three slots or by multiple meshes is charged just once.
  const groups = new Map<string, Surface>()
  for (const [map, uses] of slots) {
    if (fixed.has(map)) continue
    const owners = new Set(uses.map((s) => s.material))
    const id = [...owners]
      .map((m) => m.id)
      .sort()
      .join(',')
    if (!groups.has(id)) groups.set(id, { objects: new Set(), maps: new Map() })
    const group = groups.get(id)!
    for (const mat of owners) for (const o of objects.get(mat)!) group.objects.add(o)
    group.maps.set(map, uses)
  }
  return { groups, materials: objects.size }
}

export function sceneMaterials(
  scene: T.Scene,
  settings?: MaterialStreaming,
  fields = new Set<T.Texture>(),
  scanMiB = 0,
  invalidate = () => {},
) {
  const budget = materialBudget(settings, scanMiB)
  if (!budget) return
  const { groups, materials } = surfaces(scene, fields)
  const dynamic = [...groups.values()]
  const maps = dynamic.flatMap((group) => [...group.maps.keys()])
  // Fit the fallback pyramid before publishing any bindings. Even a very
  // small pool can serve a large scene without permanently overcommitting.
  let side = 128
  while (
    maps.reduce(
      (sum, map) =>
        sum + payload(map, Math.min(imageOf(map).width, side), Math.min(imageOf(map).height, side)),
      0,
    ) >
      budget.available / 2 &&
    side > 1
  )
    side >>= 1
  const rows = dynamic.map((s) => makeSurface(s, invalidate, side))
  const base = rows.reduce((n, r) => n + r.base, 0)
  let fixed: ReturnType<typeof fitFields>
  try {
    fixed = fitFields(fields, budget.available - base)
  } catch (error) {
    rows.forEach((r) => r.dispose())
    throw error
  }
  // Compiled graphs hold material-specific bindings. Install one key per
  // material, even if different groups supply its colour and normal.
  const keys = new Map<T.Material, T.Material['customProgramCacheKey']>()
  for (const group of dynamic)
    for (const uses of group.maps.values())
      for (const { material } of uses) {
        if (keys.has(material)) continue
        const previous = material.customProgramCacheKey
        keys.set(material, previous)
        material.customProgramCacheKey = () => previous.call(material) + '-stream-' + material.id
      }
  const pool = new TextureBudget(budget.available, base + fixed.bytes)
  const predict = scanMotion()
  const view = new T.Frustum(),
    clip = new T.Matrix4(),
    bounds = new T.Sphere()
  const offset = new T.Vector3(),
    eye = new T.Vector3(),
    step = new T.Vector3()
  let waiting = 0,
    denied = 0,
    closed = false
  function update(
    camera: ViewCamera,
    height: number,
    now = performance.now(),
    still = false,
    origin = offset,
  ) {
    if (closed || !rows.length) return
    camera.updateMatrixWorld()
    view.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
      camera.reversedDepth,
    )
    eye.setFromMatrixPosition(camera.matrixWorld).add(origin)
    const forecast = still ? undefined : predict(eye, now)
    const lens = height * camera.projectionMatrix.elements[5]
    const requests = rows.map((row) => {
      let visible = 0,
        ahead = 0,
        soon = 0
      for (const obj of row.objects) {
        if (!obj.layers.test(camera.layers)) continue
        let parent: T.Object3D | null = obj
        while (parent?.visible) parent = parent.parent
        if (parent) continue
        obj.updateWorldMatrix(true, false)
        if (obj instanceof T.InstancedMesh) {
          if (!obj.boundingSphere) obj.computeBoundingSphere()
          bounds.copy(obj.boundingSphere!)
        } else {
          if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere()
          bounds.copy(obj.geometry.boundingSphere!)
        }
        bounds.applyMatrix4(obj.matrixWorld)
        const projected = (p: T.Vector3) => {
          if ('top' in camera) return lens * bounds.radius
          const d = step.subVectors(p, origin).distanceTo(bounds.center)
          return (lens * bounds.radius) / Math.max(0.001, d - bounds.radius * 0.5)
        }
        if (view.intersectsSphere(bounds)) visible = Math.max(visible, projected(eye))
        if (forecast) {
          const intersects = (p: T.Vector3) => {
            step.subVectors(eye, p)
            bounds.center.add(step)
            const hit = view.intersectsSphere(bounds)
            bounds.center.sub(step)
            return hit
          }
          if (intersects(forecast.ahead)) ahead = Math.max(ahead, projected(forecast.ahead))
          if (intersects(forecast.soon)) soon = Math.max(soon, projected(forecast.soon))
        }
      }
      const demand = (x: number) => materialDemand(x, row.baseSize, row.high)
      const current = demand(visible)
      row.high = !!current
      return {
        key: row.key,
        bytes: row.bytes,
        // A failed set must not starve lower priorities. Keep the failed
        // target until it leaves the footprint to avoid immediate retries.
        visible: row.stream.failed ? 0 : current,
        predicted: row.stream.failed ? 0 : demand(ahead),
        soon: demand(soon),
      }
    })
    const plan = pool.plan(requests)
    waiting = plan.waiting
    denied = plan.denied
    rows.forEach((row, i) => {
      const r = requests[i],
        allow = plan.admitted.has(row.key)
      const hint =
        allow && r.predicted
          ? { ahead: 'original' as const, soon: r.soon ? ('original' as const) : ('far' as const) }
          : undefined
      if (!row.stream.failed || !row.high)
        row.stream.update(allow && r.visible ? 'original' : 'far', hint, now, still)
      if (!allow && !row.stream.hasOriginal) pool.release(row.key)
    })
    if (waiting)
      queueMicrotask(() => {
        if (!closed) invalidate()
      })
  }
  return {
    update,
    get stats() {
      let pending = waiting,
        failed = 0,
        high = 0,
        blending = 0
      for (const row of rows) {
        const s = row.stream.stats
        if (s.pending) pending++
        if (s.failed) failed++
        if (s.blending) blending++
        if (row.weight.value === 1) high++
      }
      return {
        ...pool.stats,
        materials,
        groups: rows.length,
        fields: fixed.count,
        reduced: fixed.reduced,
        waiting,
        denied,
        pending,
        failed,
        high,
        blending,
      }
    },
    get states() {
      return rows.map((row) => ({
        key: row.key,
        demand: row.high,
        ...row.stream.stats,
        highWeight: row.weight.value,
      }))
    },
    idle: () => Promise.all(rows.map((r) => r.stream.idle())),
    dispose() {
      closed = true
      for (const row of rows) {
        row.dispose()
        pool.release(row.key)
      }
      for (const [mat, previous] of keys) mat.customProgramCacheKey = previous
      fixed.dispose()
    },
  }
}
