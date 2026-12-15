import type { SkyChart } from './sky-light'
import type { SandInspection } from './sand-surface'
import { waterGrid } from './water-grid'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { texture } from 'three/tsl'
import { cameraNear, clipping, originAxis, rasterSize } from '../engine/policy'
import * as T from 'three/webgpu'
import type { Renderer, Stage } from '../engine/runtime'
import type { Frame } from '../engine/time'
import type { World } from '../engine/world'
import type { Geometry } from '../engine/compile'
import { reversedWaterProjection } from './oblique'
import { contactMap, rockLayer, rangeLayer } from './contact'
import { geometry } from './geometry'
import { scanObstacles } from './scarps'
import { hasScans } from './scan-pack'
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

// Only the dedicated still renderer opts into this attachment. The
// interactive material graph and WebGL path use no path-tracing resources.
export interface TraceAttachment {
  map: T.DataTexture
  bind: (
    gpu: T.WebGPURenderer,
    scene: T.Scene,
    camera: T.PerspectiveCamera,
    chart?: () => SkyChart | undefined,
  ) => void
}

export class ThreeRenderer implements Renderer {
  viewObstacles(world: World, data: Geometry) {
    return scanObstacles(world, data.terrain)
  }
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
  // Studio-only false colour. Both PNG export paths restore the inspection view.
  sandInspection: SandInspection = false
  private readonly drainSoftwareQueue?: () => void
  private submitMs = 0
  readonly device
  readonly timer
  private constructor(
    private gpu: T.WebGPURenderer,
    forceWebGL: boolean,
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
    console.info('Astra GPU', this.device)
  }
  static async create(canvas: HTMLCanvasElement, forceWebGL = false, reversedDepthBuffer = true) {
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
    return new ThreeRenderer(gpu, forceWebGL)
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
    const [x, y] = rasterSize(
      this.width,
      this.height,
      this.scale,
      Math.min(8192, this.device.maxTexture),
    )
    this.gpu.setSize(x, y, false)
  }
  async capture(stage: Stage, frame: Frame, restore: Frame, size?: { width: number; height: number }) {
    this.requireDevice()
    const { width, height, scale, sandInspection } = this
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
        this.resize(size.width, size.height)
        this.referenceCapture = true
      }
      this.sandInspection = false
      stage.draw(frame)
      // The invocation copies the current bitmap synchronously, before the
      // canvas is resized back. PNG compression can finish asynchronously.
      pending = new Promise((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('PNG 인코딩 실패'))),
          'image/png',
        ),
      )
    } finally {
      if (size) {
        this.referenceCapture = false
        this.scale = scale
        this.resize(width, height)
      }
      this.sandInspection = sandInspection
      if (!this.lost.aborted && (sandInspection || size || frame !== restore)) stage.draw(restore)
    }
    const bytes = new Uint8Array(await (await pending).arrayBuffer())
    this.requireDevice()
    return bytes
  }
  prepare(world: World, data: Geometry, trace?: TraceAttachment): Stage {
    this.requireDevice()
    const scanned = hasScans(world)
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(
        50,
        1,
        cameraNear(world, this.device.reversedDepth, scanned),
        clipping.far,
      )
    const origin = new T.Vector3(),
      eye = new T.Vector3(),
      targetPoint = new T.Vector3(),
      cell = new T.Vector3()
    const light = new T.DirectionalLight()
    scene.add(light, light.target)
    light.castShadow = world.render.passes?.shadows !== false
    light.shadow.mapSize.set(2048, 2048)
    Object.assign(light.shadow.camera, {
      left: -4200,
      right: 4200,
      top: 4200,
      bottom: -4200,
      near: 10,
      far: 32000,
    })
    light.shadow.camera.updateProjectionMatrix()
    light.shadow.bias = -0.00015
    light.shadow.normalBias = 3
    const mineralField =
      !!world.terrain.elevation?.piedmont || (!!(world.rocks?.length || world.terrain.ledges) && scanned)
    if (mineralField) {
      camera.layers.enable(rockLayer)
      // A layer-0-only shadow camera inherits the view mask. Use an
      // explicit range layer so the moving stone window stays out of it.
      light.shadow.camera.layers.enable(rangeLayer)
    }
    if (world.terrain.elevation?.piedmont || (scanned && !world.terrain.elevation?.dunes?.transport)) {
      // A 4.1 m range texel covers the full bilinear kernel at grazing
      // incidence. A wider PCF kernel prints a grid on lit snow fields.
      light.shadow.normalBias = 5.6
      if (world.terrain.elevation?.piedmont) light.shadow.bias = -0.000059
      light.shadow.radius = 0.48
    }
    light.shadow.autoUpdate = false
    const noise = new T.DataTexture(data.noise, 512, 512)
    noise.wrapS = noise.wrapT = T.RepeatWrapping
    noise.magFilter = T.LinearFilter
    noise.minFilter = T.LinearMipmapLinearFilter
    noise.generateMipmaps = true
    noise.needsUpdate = true
    let identity = sceneKey(world, scanned)
    const materialIdentity = materialKey(world, scanned)
    const factory = this.candidate ?? this.lastGood
    this.candidate = undefined
    const contact =
      (world.rocks?.length || mineralField) &&
      light.castShadow &&
      world.render.passes?.contactShadows !== false
        ? contactMap(world.terrain.elevation?.piedmont || scanned ? 'gravel' : 'rocks')
        : undefined
    if (contact) scene.add(contact.light, contact.light.target)
    // Static rock batches and exposed scarps cast shadows well past the
    // gravel patch. Moving centimetre-scale stones never invalidate this map.
    const blocks =
      contact &&
      ((world.terrain.elevation?.piedmont &&
        (world.rocks?.length || world.terrain.elevation.piedmont.scarps?.length)) ||
        (world.terrain.ledges && scanned))
        ? contactMap('boulders')
        : undefined
    if (blocks) scene.add(blocks.light, blocks.light.target)
    // A terrain-safe offset on the 416 m cascade is larger than a clast.
    // Isolate closed rock backs so the 128 m pass can use a millimetre bias.
    const apron = contact && scanned && (blocks || world.rocks?.length) ? contactMap('apron') : undefined
    if (apron) scene.add(apron.light, apron.light.target)
    let materials: ReturnType<typeof factory>
    let parts: ReturnType<typeof geometry>
    try {
      materials = factory(world, noise, light, contact?.light, blocks?.light, trace?.map, apron?.light)
      trace?.bind(this.gpu, scene, camera, materials.chart)
      materials.setContacts?.(data)
      const drain = this.drainSoftwareQueue
      const beforeTerrain: T.Mesh['onBeforeRender'] | undefined = drain
        ? (_renderer, _scene, view) => {
            if (this.referenceCapture && view === camera) drain()
          }
        : undefined
      parts = geometry(scene, world, materials, origin, beforeTerrain)
      parts.install(data).commit()
    } catch (e) {
      light.dispose()
      contact?.light.dispose()
      blocks?.light.dispose()
      apron?.light.dispose()
      noise.dispose()
      throw e
    }
    const dome = new T.Mesh(new T.SphereGeometry(43000, 48, 32), materials.dome())
    dome.renderOrder = 10
    scene.add(dome)
    let water: T.Mesh | undefined
    const terrainWater = !!world.terrain.elevation
    if (world.water) {
      const surface = terrainWater
        ? waterGrid(data.terrain, world.water.level)
        : new T.PlaneGeometry(32000, 32000)
      water = new T.Mesh(surface, materials.water())
      water.visible = !!surface.getAttribute('position').count
      water.position.y = world.water.level
      water.rotation.x = -Math.PI / 2
      scene.add(water)
      if (materials.mirror) {
        water.add(materials.mirror.target)
        if (this.gpu.reversedDepthBuffer) {
          const reflector = materials.mirror.reflector
          const project = reversedWaterProjection(camera, world.water.level)
          scene.onBeforeRender = (_renderer, _scene, view) => {
            if (view === reflector.getVirtualCamera(camera)) project(view, origin.y)
          }
        }
      }
    }
    // Render the scene once per submission. Both bloom and the final composite
    // must sample the same image even when several draws share one RAF.
    const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType, samples: this.gpu.samples })
    const size = new T.Vector2()
    const hdr = texture(target.texture)
    const glow = bloom(hdr, 0.2, 0.5, 0.96)
    glow.updateBeforeType = 'render'
    const pipeline = new T.RenderPipeline(this.gpu, hdr.add(glow))
    const direction = new T.Vector3()
    let inspecting = false
    let ready = materials.ready
    if (import.meta.hot && this.lastGood !== factory) {
      ready = Promise.resolve(ready).then(() => checkPrograms(this.gpu, scene, camera))
    }
    return {
      ready,
      // A shader HMR replaces the factory, even for an identical world.
      canReuse: (next) => !this.candidate && identity === sceneKey(next, hasScans(next)),
      pick: (x, y) => parts.pick(camera, x, y),
      edit: (next, updated) => {
        if (this.candidate || materialIdentity !== materialKey(next, hasScans(next))) return
        const edit = parts.install(updated, next)
        const contactChange =
          data.rocks !== updated.rocks ||
          data.plants !== updated.plants ||
          data.terrain.sandBed !== updated.terrain.sandBed
        if (contactChange) materials.setContacts?.(updated)
        const oldSurface =
          water && next.water && terrainWater && data.terrain !== updated.terrain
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
          if (blocks) blocks.light.shadow.needsUpdate = true
          if (apron) apron.light.shadow.needsUpdate = true
        }
        if (data.noise !== updated.noise) replaceNoise(updated)
        invalidate()
        return {
          commit() {
            oldSurface?.dispose()
            edit.commit()
            data = updated
            identity = sceneKey(next, hasScans(next))
          },
          rollback() {
            if (oldSurface && water) {
              water.geometry.dispose()
              water.geometry = oldSurface
              water.visible = !!water.geometry.getAttribute('position').count
            }
            edit.rollback()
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
        if (render.resolution !== this.scale) {
          this.scale = render.resolution
          this.resize(this.width, this.height)
        }
        camera.aspect = this.width / this.height
        camera.fov = pose.fov
        camera.updateProjectionMatrix()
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
        parts.blowingSand(
          !this.sandInspection && !!frame.transport?.saltation && Math.abs(frame.environment.wind) > 3,
          eye,
        )
        if (mineralField) {
          const hidden =
            this.sandInspection === 'materials' ||
            this.sandInspection === 'sediment' ||
            this.sandInspection === 'relief'
          const focal = this.gpu.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360))
          const stonesChanged = parts.minerals(eye, hidden, focal)
          if (contact && (stonesChanged || inspecting !== hidden))
            contact.light.shadow.needsUpdate = true
          if (inspecting !== hidden) {
            light.shadow.needsUpdate = true
            if (blocks) blocks.light.shadow.needsUpdate = true
            if (apron) apron.light.shadow.needsUpdate = true
          }
          inspecting = hidden
        }
        parts.vegetation(camera, this.gpu.domElement.height)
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
        blocks?.align(eye, direction, changed || moved, origin)
        apron?.align(eye, direction, changed || moved, origin)
        materials.update(frame, origin, this.sandInspection)
        materials.relight?.(this.gpu, frame)
        this.gpu.toneMappingExposure = render.exposure
        if (render.bloom > 0) {
          this.gpu.getDrawingBufferSize(size)
          target.setSize(size.x, size.y)
          const previous = this.gpu.getRenderTarget()
          this.gpu.setRenderTarget(target)
          try {
            this.gpu.render(scene, camera)
          } finally {
            this.gpu.setRenderTarget(previous)
          }
          glow.strength.value = render.bloom
          pipeline.render()
        } else this.gpu.render(scene, camera)
        this.lastGood = factory
        this.submitMs = performance.now() - start
      },
      dispose() {
        pipeline.dispose()
        glow.dispose()
        target.dispose()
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
        blocks?.light.dispose()
        apron?.light.dispose()
        noise.dispose()
        scene.clear()
      },
    }
  }
  dispose() {
    this.timer.dispose()
    return this.gpu.dispose()
  }
}
