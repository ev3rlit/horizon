import { pixelScale, type ViewCamera } from '../../../packages/scene/src/camera'
import { mipBytes } from '../../../packages/engine/src/texture-budget'
import { scanBudget, type ScanDemand } from './scan-budget'
import * as T from 'three/webgpu'
import cliff from '../../../examples/studio/assets/virtual/coastal_cliff_04.avg?url&no-inline'
import ledge from '../../../examples/studio/assets/virtual/coast_land_rocks_02.avg?url&no-inline'
import cliffColor from '../../../examples/studio/assets/virtual/coastal_cliff_04-color.jpg?url'
import cliffNormal from '../../../examples/studio/assets/virtual/coastal_cliff_04-normal.jpg?url'
import cliffArm from '../../../examples/studio/assets/virtual/coastal_cliff_04-arm.jpg?url'
import ledgeColor from '../../../examples/studio/assets/virtual/coast_land_rocks_02-color.jpg?url'
import ledgeNormal from '../../../examples/studio/assets/virtual/coast_land_rocks_02-normal.jpg?url'
import ledgeArm from '../../../examples/studio/assets/virtual/coast_land_rocks_02-arm.jpg?url'
import type { ScanMaps } from '../alpine'
import type { Ground } from '../../../packages/engine/src/adaptive'
import { rockLayer, turfShadowLayer } from '../contact'
import { scanDistance, scanMotion, scanTier } from './scan-residency'
import { adaptiveScanMaps, multiscaleMaps } from './scan-material'
import { surfaceMaps } from '../surface-maps'
import { obstacle } from '../river-flow'
import { directBatch } from './direct'
import { indexedScan } from './indexed'
import { pageFrusta } from './frusta'
import { burialTest, proxyGeometry, scanTransform } from './scan-shape'
import { checkPayload } from './packed'
import { rangeSource } from './residency'
import { openDirectory } from './stream'
import type { VirtualOptions } from './runtime'
import type { Placement } from './gpu'

const assets = {
  coastal_cliff_04: { url: cliff, color: cliffColor, normal: cliffNormal, arm: cliffArm },
  coast_land_rocks_02: { url: ledge, color: ledgeColor, normal: ledgeNormal, arm: ledgeArm },
}
type Motion = ReturnType<ReturnType<typeof scanMotion>>
type Asset = keyof typeof assets
type Scans = NonNullable<VirtualOptions['scans']>
type Transform = NonNullable<Scans[Asset]>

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
  ground: Ground,
  settings: VirtualOptions,
  scene: T.Scene,
  gpu: T.WebGPURenderer | undefined,
  stone: (maps: ScanMaps) => T.NodeMaterial,
  invalidate: () => void,
  planes: T.Plane[] | undefined,
) {
  let requested: ReturnType<typeof scanTier> = 'off'
  const { url, ...sources } = assets[name]
  const controller = new AbortController()
  const predictive = settings.scans?.multiscale === 'predictive'
  const auto =
    predictive || settings.scans?.multiscale === 'auto'
      ? adaptiveScanMaps(name, sources, invalidate, predictive, gpu)
      : undefined
  const images = auto
    ? undefined
    : settings.scans?.multiscale
      ? multiscaleMaps(name, controller.signal)
      : surfaceMaps(sources)
  if (images) images.maps.color.colorSpace = T.SRGBColorSpace
  const material = stone(auto?.maps ?? images!.maps)
  const stream = auto?.residency
  let distance: ReturnType<typeof scanDistance> | undefined
  material.side = T.DoubleSide
  const fallback = gpu ? undefined : settings.scans?.fallbackLevel
  const indexed = gpu ? settings.scans?.indexed : fallback !== undefined
  const direct =
    gpu && !indexed
      ? directBatch(
          gpu,
          url,
          1,
          { ...settings, pages: settings.scans!.pages },
          material,
          invalidate,
          planes,
        )
      : undefined
  const proxyMaterial = direct || indexed ? new T.MeshBasicMaterial({ side: T.DoubleSide }) : material
  let proxy: T.Mesh | undefined,
    fixed: T.Mesh | undefined,
    fixedBytes = 0,
    buried = 0,
    faces = 0
  const instances: Placement[] = []
  const bounds = new T.Box3()
  const center = new T.Vector3()
  const geometry = direct
    ? direct.ready.then((layout) => ({ layout, roots: direct.roots() }))
    : pinned(url, controller.signal)
  const ready = Promise.all([geometry, images?.ready]).then(async ([{ layout, roots }]) => {
    controller.signal.throwIfAborted()
    const whole = indexed
      ? await indexedScan(layout, rangeSource(url), controller.signal, fallback)
      : undefined
    controller.signal.throwIfAborted()
    const shape = proxyGeometry(layout, roots)
    const { matrix, diameter, center: anchor } = scanTransform(layout, transform, ground, shape)
    // A streamed terrain cut can lie below the survey. Only use this
    // proof when the same static triangles cover the terrain on screen.
    if (direct && planes && !settings.terrain) {
      buried = direct.exclude(burialTest(matrix, ground))
    }
    faces = layout.variants[0].faces
    if (stream) distance = scanDistance(shape, matrix)
    center.copy(anchor)
    instances.push({ variant: 0, matrix, diameter })
    // Use the whole source domain. The proxy can omit fine silhouette peaks.
    bounds.min.setScalar(-0.5)
    bounds.max.setScalar(0.5)
    bounds.applyMatrix4(matrix)
    proxy = new T.Mesh(shape, proxyMaterial)
    proxy.name = name + ' · fixed root'
    matrix.decompose(proxy.position, proxy.quaternion, proxy.scale)
    proxy.castShadow = true
    proxy.receiveShadow = !direct && !whole
    proxy.layers.set(rockLayer)
    proxy.layers.enable(turfShadowLayer)
    if (whole) {
      fixedBytes = whole.bytes
      fixed = new T.Mesh(whole.geometry, material)
      fixed.name = name + ' · indexed leaves'
      matrix.decompose(fixed.position, fixed.quaternion, fixed.scale)
      fixed.receiveShadow = true
      fixed.raycast = () => {}
      scene.add(fixed)
    } else if (direct) scene.add(direct.group)
    else proxy.layers.enable(0)
    scene.add(proxy)
  })
  return {
    ready,
    section: () => obstacle(proxy!.geometry, instances[0].matrix, true),
    get stats() {
      const status = direct?.stats
      const texture = stream?.stats
      return {
        name,
        faces,
        buried,
        triangles: status?.triangles ?? ((fixed ?? proxy)?.geometry.index?.count ?? 0) / 3,
        clusters: status?.clusters ?? 0,
        resident: status?.resident ?? 0,
        texture,
        pending: (status?.pending ?? 0) + Number(!!texture?.pending),
        missing: status?.missing ?? 0,
        failed: (status?.failed ?? 0) + Number(!!texture?.failed),
        bytes: status?.bytes ?? fixedBytes,
        uploaded: status?.uploaded ?? fixedBytes,
        allocated: status?.allocated ?? fixedBytes,
        evictions: status?.evictions ?? 0,
        moves: status?.moves ?? 0,
      }
    },
    update(
      views: ReturnType<typeof pageFrusta>,
      origin: T.Vector3,
      lens: number,
      now: number,
      still: boolean,
      motion?: Motion,
    ): ScanDemand | undefined {
      if (!proxy) return
      proxy.position.copy(center).sub(origin)
      fixed?.position.copy(proxy.position)
      const visible = views.intersects(bounds)
      direct?.update(visible ? instances : [], views.eye, origin, lens, views.orthographic)
      if (stream && distance) {
        const meters = visible ? distance(views.eye) : Infinity
        const tier = visible && !(direct && settings.debug) ? scanTier(meters, requested) : 'off'
        let forecast
        if (motion && tier !== 'off' && !still) {
          const soon = scanTier(distance(motion.soon), tier)
          forecast = { soon, ahead: soon !== tier ? soon : scanTier(distance(motion.ahead), tier) }
        }
        requested = tier
        if (settings.textureBudgetMiB !== undefined)
          return {
            key: name,
            stream,
            priority: 1 / (0.1 + meters),
            bytes: mipBytes(4096) + mipBytes(2048) + mipBytes(1024),
            tier,
            forecast,
            fallback: 'multiscale',
          }
        stream.update(tier, forecast, now, still)
      }
    },
    idle: () => Promise.all([direct?.idle(), stream?.idle()]),
    dispose() {
      controller.abort()
      direct?.dispose()
      fixed?.removeFromParent()
      fixed?.geometry.dispose()
      if (indexed) material.dispose()
      proxy?.removeFromParent()
      proxy?.geometry.dispose()
      proxyMaterial.dispose()
      images?.dispose()
      auto?.dispose()
    },
  }
}

export function surveyScans(
  settings: VirtualOptions,
  ground: Ground,
  scene: T.Scene,
  gpu: T.WebGPURenderer | undefined,
  waterLevel: number | undefined,
  stone: (maps: ScanMaps) => T.NodeMaterial,
  invalidate: () => void,
  tileSize = 1024,
) {
  const views = pageFrusta(waterLevel)
  const motion = settings.scans?.multiscale === 'predictive' ? scanMotion() : undefined
  const planes = settings.scans?.culling && settings.scans.pixelError !== 0 ? views.planes : undefined
  const sites = (Object.keys(assets) as Asset[]).flatMap((name) => {
    const placement = settings.scans?.[name]
    return placement
      ? [outcrop(name, placement, ground, settings, scene, gpu, stone, invalidate, planes)]
      : []
  })
  // Reserve the baseline even when it is temporarily unbound. A high
  // resolution set must always be able to blend back without borrowing.
  const baseline =
    4 * mipBytes(tileSize) +
    sites.length * (mipBytes(512) + mipBytes(1024) + mipBytes(2048, 2048, 1) + 24)
  const budget =
    settings.textureBudgetMiB !== undefined
      ? scanBudget(settings.textureBudgetMiB, baseline, invalidate)
      : undefined
  return {
    get budget() {
      return budget?.stats
    },
    ready: Promise.all(sites.map((s) => s.ready)),
    sections: () => sites.map((s) => s.section()),
    idle: () => Promise.all(sites.map((s) => s.idle())),
    get stats() {
      return sites.map((s) => s.stats)
    },
    update(
      camera: ViewCamera,
      height: number,
      origin: T.Vector3,
      error: number,
      still = false,
    ) {
      views.update(camera, origin)
      // A zero scan tolerance requests all leaves, independent of the
      // ordinary rocks' quality. The stream still honours the slot budget.
      const tolerance = settings.scans?.pixelError ?? error
      const lens =
        tolerance === 0 ? 0 : pixelScale(camera, height) / tolerance
      const now = performance.now()
      const forecast = motion?.(views.eye, now)
      const requests: ScanDemand[] = []
      for (const site of sites) {
        const row = site.update(views, origin, lens, now, still, forecast)
        if (row) requests.push(row)
      }
      budget?.update(requests, now, still)
    },
    dispose() {
      for (const site of sites) site.dispose()
    },
  }
}
