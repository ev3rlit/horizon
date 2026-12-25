import { pixelScale, type ViewCamera } from '../../../packages/scene/src/camera'
import { coastTextureMiB } from '../../../packages/engine/src/material-policy'
import * as T from 'three/webgpu'
import type { World } from '../../../packages/engine/src/world'
import type { Boulder } from '../../../packages/engine/src/rocks'
import { rockLayer, turfShadowLayer } from '../contact'
import { directBatch } from '../virtual/direct'
import type { Placement } from '../virtual/gpu'
import { pageFrusta } from '../virtual/frusta'
import { indexedScan } from '../virtual/indexed'
import { openDirectory } from '../virtual/stream'
import { proxyGeometry } from '../virtual/scan-shape'
import { rangeSource } from '../virtual/residency'
import type { BreakerMap } from './breakers'
import { mipBytes } from '../../../packages/engine/src/texture-budget'
import { scanMotion } from '../virtual/scan-residency'
import { scanBudget, type ScanDemand } from '../virtual/scan-budget'
import { asset, blocks, type Block, type CoastAtlas } from './atlas'

function placement(rock: Boulder, extent: number[]) {
  const { center, yaw, tilt, scale } = rock
  const size = Math.max(...extent)
  const normalized = new T.Vector3(...scale)
    .multiplyScalar(size)
    .divide(new T.Vector3().fromArray(extent))
  const rotation = new T.Quaternion().setFromEuler(new T.Euler(tilt, yaw, 0.47 * tilt, 'YXZ'))
  const matrix = new T.Matrix4().compose(new T.Vector3(...center), rotation, normalized)
  const bounds = new T.Box3(
    new T.Vector3(...extent).multiplyScalar(-0.5 / size),
    new T.Vector3(...extent).multiplyScalar(0.5 / size),
  ).applyMatrix4(matrix)
  const row: Placement = { matrix, variant: 0, diameter: matrix.getMaxScaleOnAxis() }
  return { row, bounds, width: Math.max(...scale) }
}

// One refinement DAG per distinct scan. A given compressed page can be
// used by many instances, with independent screen error cuts per instance.
// Indexed rendering is kept both as a fixed reference and as a GL2 path.
function batch(
  name: Block,
  rocks: Boulder[],
  material: T.NodeMaterial,
  world: World,
  scene: T.Scene,
  parent: T.Group,
  gpu: T.WebGPURenderer | undefined,
  invalidate: () => void,
  planes: T.Plane[],
  detail: ReturnType<CoastAtlas['details']['get']>,
) {
  const scan = asset(name),
    options = world.render.virtualGeometry,
    policy = world.render.coast
  const controller = new AbortController()
  const { signal } = controller
  const mode = policy?.geometry ?? 'stream'
  const items = rocks.map((rock) => placement(rock, scan?.extent ?? [1, 1, 1]))
  const direct =
    scan && gpu && options && mode !== 'fixed'
      ? directBatch(
          gpu,
          scan.url,
          items.length,
          options,
          material,
          invalidate,
          mode === 'full' ? undefined : planes,
        )
      : undefined
  let fixed: T.InstancedMesh | undefined,
    shadow: T.InstancedMesh | undefined,
    fixedBytes = 0
  const active: Placement[] = []
  const proxyMat = new T.MeshBasicMaterial({ side: T.DoubleSide })
  function casters(g: T.BufferGeometry) {
    const mesh = new T.InstancedMesh(g, proxyMat, items.length)
    mesh.name = name + ' · shadow proxy'
    mesh.layers.set(rockLayer)
    mesh.layers.enable(turfShadowLayer)
    mesh.castShadow = true
    for (const [i, item] of items.entries()) mesh.setMatrixAt(i, item.row.matrix)
    parent.add(mesh)
    return mesh
  }
  function drawFixed(g: T.BufferGeometry) {
    const mesh = new T.InstancedMesh(g, material, items.length)
    mesh.name = name + ' · indexed'
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.raycast = () => {}
    parent.add(mesh)
    return mesh
  }
  async function prepare() {
    if (!scan) {
      const g = new T.IcosahedronGeometry(0.5, 2)
      shadow = casters(g)
      fixed = drawFixed(g)
    } else if (direct) {
      const layout = await direct.ready
      signal.throwIfAborted()
      shadow = casters(proxyGeometry(layout, direct.roots()))
      scene.add(direct.group)
    } else {
      const read = rangeSource(scan.url)
      const layout = await openDirectory(read, signal)
      const rank = mode === 'fixed' ? Infinity : name === 'crag' || name === 'ledge' ? 2 : 1
      const [cut, root] = await Promise.all([
        indexedScan(layout, read, signal, rank),
        indexedScan(layout, read, signal, 0),
      ])
      signal.throwIfAborted()
      shadow = casters(root.geometry)
      fixedBytes = cut.bytes
      fixed = drawFixed(cut.geometry)
    }
  }
  return {
    ready: prepare(),
    beach(map: BreakerMap, level: number) {
      if (!shadow) return
      for (const { bounds, row, width } of items)
        if (width > 0.94 && bounds.min.y <= level && bounds.max.y >= level)
          map.include(shadow.geometry, row.matrix)
    },
    update(
      views: ReturnType<typeof pageFrusta>,
      origin: T.Vector3,
      focal: number,
      error: number,
      motion: ReturnType<ReturnType<typeof scanMotion>>,
    ) {
      let visible = 0,
        ahead = 0,
        soon = 0
      active.length = 0
      for (const { bounds, row, width } of items) {
        if (!views.intersects(bounds)) continue
        if (width * focal < 2.75 * (views.orthographic ? 1 : bounds.distanceToPoint(views.eye))) continue
        if (detail && !options?.debug) {
          const pixels = width * focal * (views.primary(bounds) ? 1 : 0.5)
          const footprint = (eye: T.Vector3) =>
            views.orthographic ? pixels : pixels / Math.max(width * 0.25, bounds.distanceToPoint(eye))
          visible = Math.max(visible, footprint(views.eye))
          if (motion) {
            ahead = Math.max(ahead, footprint(motion.ahead))
            soon = Math.max(soon, footprint(motion.soon))
          }
        }
        if (fixed) fixed.setMatrixAt(active.length, row.matrix)
        active.push(row)
      }
      if (fixed) {
        fixed.count = active.length
        fixed.visible = !!fixed.count
        fixed.instanceMatrix.needsUpdate = true
      }
      direct?.update(active, views.eye, origin, mode === 'full' ? 0 : focal / error, views.orthographic)
      return detail?.request(visible, ahead, soon, invalidate)
    },
    get stats() {
      const status = direct?.stats
      const texture = detail?.stats
      const perFixed = fixed
        ? (fixed.geometry.index?.count ?? fixed.geometry.attributes.position.count) / 3
        : 0
      return {
        name,
        mode: direct ? mode : scan ? 'indexed' : 'proxy',
        instances: items.length,
        visible: active.length,
        source: (scan?.faces ?? perFixed) * items.length,
        faces: (scan?.faces ?? perFixed) * active.length,
        triangles: status?.triangles ?? perFixed * active.length,
        clusters: status?.clusters ?? 0,
        resident: status?.resident ?? 0,
        uploaded: status?.uploaded ?? fixedBytes,
        bytes: status?.bytes ?? fixedBytes,
        texture,
        pending: (status?.pending ?? 0) + Number(!!texture?.pending),
        failed: (status?.failed ?? 0) + Number(!!texture?.failed),
        missing: status?.missing ?? 0,
        evictions: status?.evictions ?? 0,
      }
    },
    idle: () => Promise.all([direct?.idle(), detail?.stream.idle()]),
    dispose() {
      controller.abort()
      direct?.dispose()
      if (!direct) material.dispose()
      if (fixed?.geometry !== shadow?.geometry) fixed?.geometry.dispose()
      fixed?.dispose()
      shadow?.geometry.dispose()
      shadow?.dispose()
      proxyMat.dispose()
    },
  }
}

export function outcrops(
  world: World,
  rocks: Boulder[],
  scene: T.Scene,
  group: T.Group,
  surface: (name: Block) => T.NodeMaterial,
  details: CoastAtlas['details'],
  gpu: T.WebGPURenderer | undefined,
  invalidate: () => void,
) {
  const views = pageFrusta(world.render.passes?.reflections === false ? undefined : world.water?.level)
  const budget = details.size
    ? scanBudget(
        coastTextureMiB(world.render)!,
        details.size * 3 * (mipBytes(256) + 4),
        invalidate,
      )
    : undefined
  const predict = budget && scanMotion()
  const batches = blocks.flatMap((name) => {
    const rows = rocks.filter((rock) => rock.id === name)
    return rows.length
      ? [
          batch(
            name,
            rows,
            surface(name),
            world,
            scene,
            group,
            gpu,
            invalidate,
            views.planes,
            details.get(name),
          ),
        ]
      : []
  })
  return {
    ready: Promise.all(batches.map((b) => b.ready)),
    beach: (map: BreakerMap) => batches.forEach((b) => b.beach(map, world.water!.level)),
    update(
      camera: ViewCamera,
      height: number,
      origin: T.Vector3,
      error: number,
      still: boolean,
    ) {
      views.update(camera, origin)
      const focal = pixelScale(camera, height)
      const now = performance.now()
      const motion = !still ? predict?.(views.eye, now) : undefined
      const requests: ScanDemand[] = []
      for (const b of batches) {
        const row = b.update(views, origin, focal, error, motion)
        if (row) requests.push(row)
      }
      budget?.update(requests, now, still)
    },
    get budget() {
      return budget?.stats
    },
    get stats() {
      return batches.map((b) => b.stats)
    },
    idle: () => Promise.all(batches.map((b) => b.idle())),
    dispose: () => batches.forEach((b) => b.dispose()),
  }
}
