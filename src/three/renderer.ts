import { applyProjection, createCamera } from '../../packages/scene/src/camera'
import { compileProjection, perspective } from '../../packages/engine/src/projection'
import { sceneMaterials } from './material-streaming'
import { collectMaterialMaps } from './material-sources'
import { materialWorld } from '../../packages/engine/src/material-policy'
import { clusterRaster } from './virtual/raster'
import { debugViews, supportedView, type DebugView } from './debug-pipeline'
import { bladeLayer } from './vegetation-view'
import { waterGrid } from './water-grid'
import { riverLayer, riverSource } from './river-optics'
import { framePipeline } from './frame-pipeline'
import { previewRaster, previewTargetBytes, validatePreviewBudget } from './frame-budget'
import { surfaceAt } from '../../packages/engine/src/rocks'
import { clipping, groundNear, originAxis } from '../../packages/engine/src/policy'
import * as T from 'three/webgpu'
import type { Renderer, Stage } from '../../packages/engine/src/runtime'
import type { Frame } from '../../packages/engine/src/time'
import type { World } from '../../packages/engine/src/world'
import type { Geometry } from '../../packages/engine/src/compile'
import { reversedWaterProjection } from './oblique'
import { terrainShadowLayer } from './terrain-ranges'
import { contactMap, rockLayer } from './contact'
import { geometry } from './geometry'
import { shading } from './shading'
import { checkPrograms } from './validation'
import { diagnostics, finishSoftwareBatch, GpuTimer, submissionDone } from './diagnostics'
import { sceneKey, materialKey } from './scene-key'

let latest = shading
export const shaderUpdates = new EventTarget()
if (import.meta.hot)
  import.meta.hot.accept('./shading', (next) => {
    if (next) {
      latest = next.shading
      shaderUpdates.dispatchEvent(new Event('update'))
    }
  })

export interface RendererOptions {
  forceWebGL?: boolean
  reversedDepthBuffer?: boolean
  /** Estimated preview target capacity for one stage, in bytes. Explicit reference captures retain their size. */
  previewTargetBudgetBytes?: number
}

export class ThreeRenderer implements Renderer {
  private loss = new AbortController()
  get lost() {
    return this.loss.signal
  }
  private requireDevice() {
    // WebGL may already be lost while its DOM event is still queued.
    if (
      !this.lost.aborted &&
      this.backend === 'WebGL 2' &&
      (this.gpu.getContext() as WebGL2RenderingContext).isContextLost()
    )
      this.deviceLost()
    this.lost.throwIfAborted()
  }
  private deviceLost() {
    this.loss.abort(
      new Error(
        '그래픽 장치 연결이 끊겼습니다. 편집 중이면 마지막 정상 월드를 저장하고 앱을 다시 시작하세요.',
      ),
    )
  }
  private lastGood = shading
  private candidate?: typeof shading
  stageShaders() {
    this.candidate = latest
  }
  cancelShaders() {
    this.candidate = undefined
  }
  private width = 1
  private height = 1
  private scale = 1
  private referenceCapture = false
  private refraction = false
  private exporting = false
  private view: DebugView = 'color'
  private level = 0
  get debugView() {
    return this.view
  }
  get debugLevel() {
    return this.level
  }
  setDebugView(view: DebugView, level = 0) {
    if (!Object.hasOwn(debugViews, view) || !Number.isSafeInteger(level) || level < 0)
      throw new RangeError('진단 화면 또는 깊이 단계가 잘못되었습니다.')
    const supported =
      view === 'color' ? ({ view, level: 0 } as const) : supportedView(view, level, this.device)
    this.view = supported.view
    this.level = supported.level
  }
  private readonly drainSoftwareQueue?: () => void
  private submitMs = 0
  private activePipeline?: ReturnType<typeof framePipeline>
  private readonly stages = new WeakMap<Stage, ReturnType<typeof geometry>>()
  private activeGeometry?: ReturnType<typeof geometry>
  private activeMaterials?: ReturnType<typeof sceneMaterials>
  private readonly materialStages = new WeakMap<Stage, NonNullable<ReturnType<typeof sceneMaterials>>>()
  get materialStats(){return this.activeMaterials?.stats}
  private activeRaster?: ReturnType<typeof clusterRaster>
  readonly geometryUpdates = new EventTarget()
  prepareStill() {
    const group = this.activeGeometry?.virtualGroup
    if (group && this.view === 'color' && !this.activeGeometry?.pages?.stats.pending)
      return this.activeRaster?.prepareStill(group)
  }
  get treeCount() {
    return this.activeGeometry?.treeCount ?? 0
  }
  get coastStats(){return this.activeGeometry?.coast?.stats}
  get virtualGeometry() {
    const parts = this.activeGeometry
    if (!parts) return
    const current = parts.direct?.stats
      ? { ...parts.virtualStats, ...parts.direct.stats }
      : parts.pages
        ? { ...parts.pages.stats, ...parts.virtualStats, ...this.activeRaster?.stats }
        : undefined
    if (!current) return
    const scans = parts.scans?.stats ?? []
    for (const site of scans) {
      current.failed += site.failed
      current.pending += site.pending
      current.missing += site.missing
    }
    const terrain = parts.terrainPages?.stats
    if (terrain) current.pending += terrain.pending
    const micro = parts.micro?.stats
    if (micro) current.pending += micro.pending
    const textureBudget=parts.scans?.budget
    current.pending+=textureBudget?.waiting??0
    return { ...current, scans, textureBudget, terrain: terrain ? { ...terrain } : undefined, micro }
  }
  get riverFlow() {
    return this.activeGeometry?.flowStats
  }
  get frameGraph() {
    return this.activePipeline?.inspect()
  }
  readonly device
  readonly timer
  private constructor(
    private gpu: T.WebGPURenderer,
    forceWebGL: boolean,
    private readonly previewTargetBudgetBytes?: number,
  ) {
    const notify = gpu.onDeviceLost.bind(gpu)
    gpu.onDeviceLost = (info) => {
      this.deviceLost()
      notify(info)
    }
    this.device = diagnostics(gpu, forceWebGL)
    if (this.backend === 'WebGL 2' && this.device.software) {
      this.drainSoftwareQueue = () => {
        finishSoftwareBatch(gpu.getContext() as WebGL2RenderingContext)
        this.requireDevice()
      }
    }
    this.timer = new GpuTimer(gpu, this.device.timestamp, this.lost)
    console.info('Everlight GPU', this.device)
  }
  static async create(
    canvas: HTMLCanvasElement,
    options: boolean | RendererOptions = false,
    reversed = true,
  ) {
    const {
      forceWebGL = false,
      reversedDepthBuffer = true,
      previewTargetBudgetBytes,
    } = typeof options === 'boolean' ? { forceWebGL: options, reversedDepthBuffer: reversed } : options
    validatePreviewBudget(previewTargetBudgetBytes, 4, true)
    const gpu = new T.WebGPURenderer({ canvas, forceWebGL, antialias: true, reversedDepthBuffer })
    try {
      await gpu.init()
    } catch (cause) {
      throw new Error(
        '사용 가능한 그래픽 장치가 없습니다. WebGPU 또는 WebGL 2와 드라이버를 확인하세요. GPU가 없는 개발 환경은 --software 옵션으로 시험할 수 있습니다.',
        { cause },
      )
    }
    // A frame may be submitted more than once per RAF (seek, readback,
    // first draw). Count one complete submission including all subpasses.
    gpu.info.autoReset = false
    gpu.toneMapping = T.ACESFilmicToneMapping
    gpu.shadowMap.enabled = true
    gpu.shadowMap.type = T.PCFShadowMap
    return new ThreeRenderer(gpu, forceWebGL, previewTargetBudgetBytes)
  }
  get backend() {
    return this.gpu.coordinateSystem === T.WebGPUCoordinateSystem ? 'WebGPU' : 'WebGL 2'
  }
  submitted() {
    return submissionDone(this.gpu)
  }
  get memory() {
    return { ...this.gpu.info.memory }
  }
  get targetBudget() {
    const { width, height } = this.gpu.domElement
    return {
      limit: this.previewTargetBudgetBytes,
      ...previewTargetBytes(width, height, this.device.samples, this.refraction),
    }
  }
  get stats() {
    const { render, memory } = this.gpu.info
    return {
      submitMs: this.submitMs,
      calls: render.drawCalls,
      triangles: render.triangles,
      textures: memory.textures,
      geometries: memory.geometries,
    }
  }
  resize(w: number, h: number) {
    if (this.lost.aborted) return
    this.width = Math.max(1, w)
    this.height = Math.max(1, h)
    const [x, y] = previewRaster(
      this.width,
      this.height,
      this.scale,
      Math.min(8192, this.device.maxTexture),
      this.device.samples,
      this.referenceCapture ? undefined : this.previewTargetBudgetBytes,
      this.refraction,
    )
    this.gpu.setSize(x, y, false)
  }
  async capture(stage: Stage, frame: Frame, restore: Frame, size?: { width: number; height: number }) {
    this.requireDevice()
    const parts = this.stages.get(stage)
    const streams = this.materialStages.get(stage)
    const full = parts?.pages ? await parts.pages.snapshot() : undefined
    this.requireDevice()
    const { width, height, scale } = this
    if (size && Math.max(size.width, size.height) > this.device.maxTexture)
      throw new Error('목표 해상도가 장치 한도를 넘습니다.')
    // A just-selected viewpoint may still be rendering. Keep its work
    // separate from the draw for the PNG, even at preview resolution.
    this.drainSoftwareQueue?.()
    const canvas = this.gpu.domElement as HTMLCanvasElement
    let pending: Promise<Blob>
    try {
      if (size) {
        this.scale = 1
        this.referenceCapture = true
        this.resize(size.width, size.height)
      }
      if (parts) parts.full = full
      this.exporting = true
      stage.draw(frame)
      if (parts && (parts.direct || parts.scans || parts.micro || parts.coast || streams?.stats.pending)) {
        // A completed micro mesh can return a lower-priority stone to
        // the DAG. Submit its new demand and drain that feedback before
        // encoding the still. Streaming previews never wait on this loop.
        while (
          streams?.stats.pending ||
          parts.coast?.stats.pending ||
          parts.micro?.stats.pending ||
          parts.direct?.stats?.pending ||
          parts.scans?.budget?.waiting ||
          parts.scans?.stats.some((site) => site.pending)
        ) {
          await Promise.all([streams?.idle(),parts.coast?.idle(),parts.direct?.idle(), parts.scans?.idle(), parts.micro?.idle()])
          this.requireDevice()
          stage.draw(frame)
        }
        // Encode a clean submission with the settled caster set. The
        // short-range vegetation shadow can still change on the final
        // page installation draw, even with identical triangle counts.
        stage.draw(frame)
      }
      // The invocation copies the current bitmap synchronously, before the
      // canvas is resized back. PNG compression can finish asynchronously.
      pending = new Promise((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('PNG 인코딩 실패'))),
          'image/png',
        ),
      )
    } finally {
      if (parts) parts.full = undefined
      this.exporting = false
      if (size) {
        this.referenceCapture = false
        this.scale = scale
        this.resize(width, height)
      }
      if (!this.lost.aborted && (full || size || frame !== restore || this.view !== 'color'))
        stage.draw(restore)
    }
    const bytes = new Uint8Array(await (await pending).arrayBuffer())
    this.requireDevice()
    return bytes
  }
  prepare(world: World, data: Geometry): Stage {
    this.requireDevice()
    const effective = materialWorld(world)
    const fields = new Set<T.Texture>()
    let streams: ReturnType<typeof sceneMaterials>
    const scene = new T.Scene(),
      camera = createCamera(compileProjection(world.projection ?? perspective(50), 1))
    let lastAspect = 1,
      lastNear: number = clipping.near,
      lastFov = 50
    const origin = new T.Vector3(),
      eye = new T.Vector3(),
      targetPoint = new T.Vector3(),
      cell = new T.Vector3()
    camera.name = 'landscape'
    const light = new T.DirectionalLight()
    light.shadow.camera.name = 'mountain-shadow'
    if (world.terrain.elevation?.alpine) camera.layers.enable(bladeLayer)
    scene.add(light, light.target)
    light.castShadow = world.render.passes?.shadows !== false
    // Cover the opposite side of a surveyed valley. Doubling both the
    // span and resolution preserves the original shadow texel footprint.
    const mountain = !!world.terrain.elevation?.alpine
    const coast=world.terrain.profile==='coast'
    const halfSpan = coast?845:mountain ? 8400 : 4200
    light.shadow.mapSize.setScalar(coast||mountain ? 4096 : 2048)
    Object.assign(light.shadow.camera, {
      left: -halfSpan,
      right: halfSpan,
      top: halfSpan,
      bottom: -halfSpan,
      near: 10,
      far: 32000,
    })
    light.shadow.camera.updateProjectionMatrix()
    light.shadow.bias = coast ? -.000012 : mountain ? -0.000085 : -0.00015
    // Project the coast receiver beyond the PCF footprint at shallow
    // angles. Contact detail uses its own tighter metre-scale maps.
    light.shadow.normalBias = coast ? .54 : 3
    light.shadow.autoUpdate = false
    if (world.render.passes?.terrainCulling === true || world.render.virtualGeometry?.terrain)
      light.shadow.camera.layers.enable(terrainShadowLayer)
    if (world.render.rockPixelError !== undefined) {
      if (world.render.passes?.terrainCulling !== true) light.shadow.camera.layers.enable(bladeLayer)
      light.shadow.camera.layers.enable(rockLayer)
    }
    const noise = new T.DataTexture(data.noise, 512, 512)
    noise.wrapS = noise.wrapT = T.RepeatWrapping
    noise.magFilter = T.LinearFilter
    noise.minFilter = T.LinearMipmapLinearFilter
    noise.generateMipmaps = true
    noise.needsUpdate = true
    let drawingTerrain = data.terrain
    let identity = sceneKey(world)
    const materialIdentity = materialKey(world)
    const factory = this.candidate ?? this.lastGood
    this.candidate = undefined
    const contact =
      (coast||world.rocks?.length) && light.castShadow && world.render.passes?.contactShadows !== false
        ? contactMap()
        : undefined
    if (contact) scene.add(contact.light, contact.light.target)
    const passes = world.render.passes
    // A dry variant or a bed without the shore layer has no river pass.
    const river =
      passes?.waterRefraction && world.water?.shoreDepth !== undefined
        ? riverSource(this.gpu, 'top' in camera)
        : undefined
    const casters = passes?.grassBlades !== false || passes?.turfRelief !== false
    const gravelShadows = passes?.gravelRelief && passes.layeredMaterials && world.water
    const tuft =
      light.castShadow &&
      ((coast&&passes?.contactShadows!==false) || gravelShadows ||
        (world.terrain.elevation?.alpine?.turfDepth !== undefined &&
          casters &&
          passes?.turfShadows !== false))
        ? contactMap(true)
        : undefined
    if (tuft) scene.add(tuft.light, tuft.light.target)
    let materials: ReturnType<typeof factory>
    let parts: ReturnType<typeof geometry>
    try {
      materials = collectMaterialMaps(fields, () => factory(
        effective,
        noise,
        light,
        contact?.light,
        tuft?.light,
        this.device.compute ? this.gpu : undefined,
        river,
      ))
      materials.setContacts?.(data)
      const drain = this.drainSoftwareQueue
      const beforeTerrain: T.Mesh['onBeforeRender'] | undefined = drain
        ? (_renderer, _scene, view) => {
            if (this.referenceCapture && view === camera) drain()
          }
        : undefined
      parts = collectMaterialMaps(fields, () => geometry(
        scene,
        effective,
        materials,
        origin,
        data,
        beforeTerrain,
        () => {
          if (this.activeGeometry === parts) this.geometryUpdates.dispatchEvent(new Event('update'))
        },
        this.device.compute ? this.gpu : undefined,
      ))
      parts.install(data).commit()
    } catch (e) {
      river?.target.dispose()
      light.dispose()
      contact?.light.dispose()
      tuft?.light.dispose()
      noise.dispose()
      throw e
    }
    const dome = new T.Mesh(new T.SphereGeometry(43000, 48, 32), materials.dome())
    dome.renderOrder = 10
    scene.add(dome)
    let water: T.Mesh | undefined
    const surveyed = coast || !!world.terrain.elevation
    if (world.water) {
      const surface = surveyed
        ? waterGrid(data.terrain, world.water.level+(coast?1.55:0))
        : new T.PlaneGeometry(32000, 32000)
      water = new T.Mesh(surface, materials.water())
      if (river) water.layers.set(riverLayer)
      water.visible = !!surface.getAttribute('position').count
      water.position.y = world.water.level
      water.rotation.x = -Math.PI / 2
      scene.add(water)
      if (materials.mirror) {
        water.add(materials.mirror.target)
        const reflected = materials.mirror.reflector.getVirtualCamera(camera)
        reflected.name = 'reflection'
        if (world.render.passes?.grassReflection === false) reflected.layers.disable(bladeLayer)
        if (this.gpu.reversedDepthBuffer) {
          const reflector = materials.mirror.reflector
          const project = reversedWaterProjection(camera, world.water.level)
          scene.onBeforeRender = (_renderer, _scene, view) => {
            if (view === reflector.getVirtualCamera(camera)) project(view, origin.y)
          }
        }
      }
    }
    const pipeline = framePipeline(
      this.gpu,
      scene,
      camera,
      mountain || coast,
      origin,
      this.device,
      (frame) => {
        parts.visibility(camera, this.gpu.domElement.height, frame, this.exporting)
        if (parts.micro?.shadowDirty) {
          light.shadow.needsUpdate = true
          if (contact) contact.light.shadow.needsUpdate = true
        }
      },
      river,
      coast,
      passes?.contactShadows!==false,
    )
    const direction = new T.Vector3()
    const raster = clusterRaster(this.gpu, camera, world.render.virtualGeometry)
    let ready = Promise.all([
      materials.ready,
      parts.coast?.ready,
      parts.pages?.ready,
      parts.direct?.ready,
      parts.scans?.ready,
      parts.terrainPages?.ready,
      parts.prepareFlow(data),
      raster.ready,
    ]).then(() => {
      const scanLimit = parts.coast?.stats.textureBudget?.limit ?? parts.scans?.budget?.limit ?? 0
      streams = sceneMaterials(scene,world.render.materialStreaming,fields,scanLimit/2**20,()=>{
        if(this.activeGeometry===parts)this.geometryUpdates.dispatchEvent(new Event('update'))
      })
      if(streams)this.materialStages.set(stage,streams)
    })
    if (import.meta.hot && this.lastGood !== factory) {
      ready = Promise.resolve(ready).then(() => checkPrograms(this.gpu, scene, camera))
    }
    const stage: Stage = {
      ready,
      // A shader HMR replaces the factory, even for an identical world.
      canReuse: (next) => !this.candidate && identity === sceneKey(next),
      pick: (x, y) => parts.pick(camera, x, y),
      edit: (next, updated) => {
        if (this.candidate || materialIdentity !== materialKey(next)) return
        // A rebuilt page tree must be ready before an edit can replace
        // the active terrain. Use the transactional asynchronous stage.
        if (coast && (data.terrain!==updated.terrain || data.rocks!==updated.rocks))return
        if ((parts.terrainPages || parts.scans || materials.flow) && data.terrain !== updated.terrain)
          return
        if (materials.flow && data.rocks !== updated.rocks) return
        const edit = parts.install(updated)
        drawingTerrain = updated.terrain
        const contactChange =
          data.rocks !== updated.rocks ||
          data.plants !== updated.plants ||
          ((world.render.passes?.layeredMaterials || world.water?.windFetch) &&
            data.terrain !== updated.terrain)
        if (contactChange) materials.setContacts?.(updated)
        const oldSurface =
          water && next.water && surveyed && data.terrain !== updated.terrain
            ? water.geometry
            : undefined
        if (oldSurface && water && next.water) {
          water.geometry = waterGrid(updated.terrain, next.water.level)
          water.visible = !!water.geometry.getAttribute('position').count
        }
        function replaceNoise(value: Geometry) {
          noise.image.data = value.noise
          noise.needsUpdate = true
        }
        const invalidate = () => {
          light.shadow.needsUpdate = true
          if (contact) contact.light.shadow.needsUpdate = true
        }
        if (data.noise !== updated.noise) replaceNoise(updated)
        invalidate()
        return {
          commit() {
            oldSurface?.dispose()
            edit.commit()
            data = updated
            identity = sceneKey(next)
          },
          rollback() {
            if (oldSurface && water) {
              water.geometry.dispose()
              water.geometry = oldSurface
              water.visible = !!water.geometry.getAttribute('position').count
            }
            edit.rollback()
            drawingTerrain = data.terrain
            if (contactChange) materials.setContacts?.(data)
            if (data.noise !== updated.noise) replaceNoise(data)
            invalidate()
          },
        }
      },
      draw: (frame) => {
        this.lost.throwIfAborted()
        this.gpu.info.reset()
        const start = performance.now()
        const { pose, render } = frame
        if (render.resolution !== this.scale || this.refraction !== !!river) {
          this.refraction = !!river
          this.scale = render.resolution
          this.resize(this.width, this.height)
        }
        const aspect = this.width / this.height
        const fov = world.projection?.kind === 'perspective' ? world.projection.fov : pose.fov
        const [x, y, z] = pose.eye
        let near: number = clipping.near
        if ('fov' in camera && surveyed && Math.max(Math.abs(x), Math.abs(z)) <= 16000) {
          const floor = Math.max(surfaceAt(drawingTerrain, x, z), world.water?.level ?? -Infinity)
          near = groundNear(y - floor, fov, aspect)
          if (coast) near = Math.min(near, Math.max(0.015, (y - floor) * 0.125))
          if (mountain) {
            // Low photographic positions may be just above a raised
            // cushion. Leave room for blades that lean towards the lens.
            const top = frame.turfDepth * 1.28 + frame.grassHeight * 1.36
            near = Math.min(near, Math.max(0.034, (y - floor - top) * 0.184))
            // A 34 mm clip can cut a curled blade twice, leaving a
            // detached tip in extreme close-ups. Keep conventional depth
            // precision over the mountain range on fallback devices.
            if (world.render.passes?.grassColonies && this.gpu.reversedDepthBuffer) {
              const gap = y - floor - frame.turfDepth * 1.44
              near = Math.min(near, Math.max(0.006, gap * 0.32))
            }
          }
        }
        if (lastAspect !== aspect || lastNear !== near || ('fov' in camera && lastFov !== fov)) {
          const lens = world.projection ?? perspective(fov)
          applyProjection(camera, compileProjection(lens, aspect, { near, far: clipping.far }))
          lastAspect = aspect
          lastNear = near
          lastFov = fov
        }
        eye.set(...pose.eye)
        cell.set(originAxis(eye.x), originAxis(eye.y), originAxis(eye.z))
        const moved = !cell.equals(origin)
        if (moved) {
          origin.copy(cell)
          parts.rebase()
          if (water && world.water)
            water.position.set(-origin.x, world.water.level - origin.y, -origin.z)
        }
        camera.position.copy(eye).sub(origin)
        camera.lookAt(targetPoint.set(...pose.target).sub(origin))
        materials.update(frame, origin, camera)
        streams?.update(camera,this.gpu.domElement.height,performance.now(),this.exporting,origin)
        dome.position.copy(camera.position)
        const changed =
          direction.x !== frame.sun[0] || direction.y !== frame.sun[1] || direction.z !== frame.sun[2]
        if (changed || moved) {
          direction.set(...frame.sun)
          light.target.position.copy(origin).negate()
          light.position.copy(direction).multiplyScalar(15000).sub(origin)
          light.shadow.needsUpdate = true
        }
        contact?.align(eye, direction, changed || moved, origin)
        tuft?.align(eye, direction, true, origin)
        this.gpu.toneMappingExposure = render.exposure
        const view = this.exporting ? 'color' : this.view
        raster.draw(view === 'color' && !this.exporting, (pull) => {
          parts.pull = pull
          pipeline.draw(frame, view, this.level)
        })
        this.activeMaterials = streams
        this.activeGeometry = parts
        this.activeRaster = raster
        this.activePipeline = pipeline
        this.lastGood = factory
        this.submitMs = performance.now() - start
      },
      dispose: () => {
        if (this.activePipeline === pipeline) this.activePipeline = undefined
        if (this.activeGeometry === parts) {
          this.activeMaterials = undefined
          this.activeGeometry = undefined
          this.activeRaster = undefined
        }
        this.materialStages.delete(stage)
        streams?.dispose()
        this.stages.delete(stage)
        raster.dispose()
        pipeline.dispose()
        parts.dispose()
        const geometries = new Set<T.BufferGeometry>()
        scene.traverse((obj) => {
          if (obj instanceof T.Mesh) {
            geometries.add(obj.geometry)
            obj.material.dispose()
            if (obj instanceof T.InstancedMesh) obj.dispose()
          }
        })
        geometries.forEach((g) => g.dispose())
        materials.dispose()
        light.dispose()
        contact?.light.dispose()
        tuft?.light.dispose()
        noise.dispose()
        scene.clear()
      },
    }
    this.stages.set(stage, parts)
    return stage
  }
  dispose() {
    return this.gpu.dispose()
  }
}
