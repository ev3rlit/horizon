import * as T from 'three/webgpu'
import cliff from '../../../assets/virtual/coastal_cliff_04.avg?url&no-inline'
import ledge from '../../../assets/virtual/coast_land_rocks_02.avg?url&no-inline'
import cliffColor from '../../../assets/virtual/coastal_cliff_04-color.jpg?url'
import cliffNormal from '../../../assets/virtual/coastal_cliff_04-normal.jpg?url'
import cliffArm from '../../../assets/virtual/coastal_cliff_04-arm.jpg?url'
import ledgeColor from '../../../assets/virtual/coast_land_rocks_02-color.jpg?url'
import ledgeNormal from '../../../assets/virtual/coast_land_rocks_02-normal.jpg?url'
import ledgeArm from '../../../assets/virtual/coast_land_rocks_02-arm.jpg?url'
import type { ScanMaps } from '../alpine'
import { rockLayer, turfShadowLayer } from '../contact'
import { surfaceMaps } from '../surface-maps'
import { directBatch } from './direct'
import { pageFrusta } from './frusta'
import { checkPayload, type Layout } from './packed'
import { rangeSource } from './residency'
import { openDirectory } from './stream'
import type { VirtualOptions } from './runtime'
import type { Placement } from './gpu'

const assets = {
  coastal_cliff_04: { url: cliff, color: cliffColor, normal: cliffNormal, arm: cliffArm },
  coast_land_rocks_02: { url: ledge, color: ledgeColor, normal: ledgeNormal, arm: ledgeArm },
}
type Asset = keyof typeof assets
type Scans = NonNullable<VirtualOptions['scans']>
type Transform = NonNullable<Scans[Asset]>

// Only decode the permanently resident proxy. Shared corners use the same
// quantization domain as vertex pulling, including the two sides of UV seams.
function proxyGeometry(layout: Layout, roots: Uint32Array[]) {
  const xyz: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    faces: number[] = []
  const n = new T.Vector3()
  for (const [i, page] of roots.entries()) {
    const head = layout.pages[layout.roots[i]].children.length + 1
    const offset = xyz.length / 3
    for (let j = head; j < page[0]; j++) {
      const f = page[j]
      faces.push(offset + (f & 1023), offset + ((f >>> 10) & 1023), offset + (f >>> 20))
    }
    for (let j = page[0]; j < page.length; j += 4) {
      xyz.push(
        (page[j] & 65535) / 65535 - 0.5,
        (page[j] >>> 16) / 65535 - 0.5,
        page[j + 1] / 65535 - 0.5,
      )
      const x = ((page[j + 2] & 65535) / 65535) * 2 - 1,
        y = ((page[j + 2] >>> 16) / 65535) * 2 - 1
      const z = 1 - Math.abs(x) - Math.abs(y),
        t = Math.max(0, -z)
      n.set(x + (x >= 0 ? -t : t), y + (y >= 0 ? -t : t), z).normalize()
      normals.push(n.x, n.y, n.z)
      uv.push((page[j + 3] & 65535) / 65535, (page[j + 3] >>> 16) / 65535)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(faces)
  return g
}
async function pinned(url: string, signal: AbortSignal) {
  const read = rangeSource(url)
  const layout = await openDirectory(read, signal)
  const pages = layout.roots.map((i) => layout.pages[i])
  const offset = pages[0].offset
  const data = await read(
    offset,
    pages.reduce((n, p) => n + p.size, 0),
    signal,
  )
  return {
    layout,
    roots: pages.map((p) =>
      checkPayload(p, data.subarray(p.offset - offset, p.offset - offset + p.size)),
    ),
  }
}

function outcrop(
  name: Asset,
  transform: Transform,
  settings: VirtualOptions,
  scene: T.Scene,
  gpu: T.WebGPURenderer | undefined,
  stone: (maps: ScanMaps) => T.NodeMaterial,
  invalidate: () => void,
) {
  const { url, ...sources } = assets[name]
  const images = surfaceMaps(sources)
  images.maps.color.colorSpace = T.SRGBColorSpace
  const material = stone(images.maps)
  material.side = T.DoubleSide
  const controller = new AbortController()
  const direct = gpu
    ? directBatch(gpu, url, 1, { ...settings, pages: settings.scans!.pages }, material, invalidate)
    : undefined
  const proxyMaterial = direct ? new T.MeshBasicMaterial({ side: T.DoubleSide }) : material
  let proxy: T.Mesh | undefined,
    faces = 0
  const instances: Placement[] = []
  const bounds = new T.Box3()
  const center = new T.Vector3()
  const geometry = direct
    ? direct.ready.then((layout) => ({ layout, roots: direct.roots() }))
    : pinned(url, controller.signal)
  const ready = Promise.all([geometry, images.ready]).then(([{ layout, roots }]) => {
    controller.signal.throwIfAborted()
    const { position, yaw, scale } = transform
    const [x, y, z, extent] = layout.variants[0].domain
    faces = layout.variants[0].faces
    const rotation = new T.Quaternion().setFromAxisAngle(
      new T.Vector3(0, 1, 0),
      T.MathUtils.degToRad(yaw),
    )
    const diameter = extent * scale
    center
      .set(x, y, z)
      .multiplyScalar(scale)
      .applyQuaternion(rotation)
      .add(new T.Vector3(...position))
    const matrix = new T.Matrix4().compose(center, rotation, new T.Vector3().setScalar(diameter))
    instances.push({ variant: 0, matrix, diameter })
    // Use the whole source domain. The proxy can omit fine silhouette peaks.
    bounds.min.setScalar(-0.5)
    bounds.max.setScalar(0.5)
    bounds.applyMatrix4(matrix)
    proxy = new T.Mesh(proxyGeometry(layout, roots), proxyMaterial)
    proxy.name = name + ' · fixed root'
    matrix.decompose(proxy.position, proxy.quaternion, proxy.scale)
    proxy.castShadow = true
    proxy.receiveShadow = !direct
    proxy.layers.set(rockLayer)
    proxy.layers.enable(turfShadowLayer)
    if (!direct) proxy.layers.enable(0)
    else scene.add(direct.group)
    scene.add(proxy)
  })
  return {
    ready,
    get stats() {
      const status = direct?.stats
      return {
        name,
        faces,
        triangles: status?.triangles ?? (proxy?.geometry.index?.count ?? 0) / 3,
        clusters: status?.clusters ?? 0,
        resident: status?.resident ?? 0,
        pending: status?.pending ?? 0,
        missing: status?.missing ?? 0,
        failed: status?.failed ?? 0,
        bytes: status?.bytes ?? 0,
        uploaded: status?.uploaded ?? 0,
        allocated: status?.allocated ?? 0,
        evictions: status?.evictions ?? 0,
      }
    },
    update(views: ReturnType<typeof pageFrusta>, origin: T.Vector3, lens: number) {
      if (!proxy) return
      proxy.position.copy(center).sub(origin)
      direct?.update(views.intersects(bounds) ? instances : [], views.eye, origin, lens)
    },
    idle: () => direct?.idle(),
    dispose() {
      controller.abort()
      direct?.dispose()
      proxy?.removeFromParent()
      proxy?.geometry.dispose()
      proxyMaterial.dispose()
      images.dispose()
    },
  }
}

export function surveyScans(
  settings: VirtualOptions,
  scene: T.Scene,
  gpu: T.WebGPURenderer | undefined,
  waterLevel: number | undefined,
  stone: (maps: ScanMaps) => T.NodeMaterial,
  invalidate: () => void,
) {
  const sites = (Object.keys(assets) as Asset[]).flatMap((name) => {
    const placement = settings.scans?.[name]
    return placement ? [outcrop(name, placement, settings, scene, gpu, stone, invalidate)] : []
  })
  const views = pageFrusta(waterLevel)
  return {
    ready: Promise.all(sites.map((s) => s.ready)),
    idle: () => Promise.all(sites.map((s) => s.idle())),
    get stats() {
      return sites.map((s) => s.stats)
    },
    update(camera: T.PerspectiveCamera, height: number, origin: T.Vector3, error: number) {
      views.update(camera, origin)
      const lens = height / (2 * Math.tan((camera.fov * Math.PI) / 360) * error)
      for (const site of sites) site.update(views, origin, lens)
    },
    dispose() {
      for (const site of sites) site.dispose()
    },
  }
}
