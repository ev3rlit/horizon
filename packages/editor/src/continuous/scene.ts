import * as T from 'three/webgpu'
import { centers, type Block, type Wing } from './geometry'
import { createAtrium } from './atrium'
import { surfaceIndex, type SurfaceAnchor, type SurfaceCamera } from './surfaces'
import { surfaceProjection } from './spatialInk'
import type { Pose } from './tour'
import { environment } from './environment'
import { openStructure } from './structure'
import { closest, presentation, type Frame, type Target } from './workspace'

export type DisplayInput = {
  pose?: Pose
  branch: string
  revision: number
  tick: number
  wing: Wing
  yaw: number
  overview?: boolean
  east: number
  west: number
  common?: number
  tree: number
  material: string
  light: number
  cart?: { x: number; y: number; z: number }
  centerX?: number
  finish?: 0.25 | 0.75
}
export type Pick = { frame: Frame; choices: Target[]; anchor?: SurfaceAnchor }
export type SurfaceProjection = ReturnType<typeof surfaceProjection>

export function cameraFor(input: PickFields) {
  const side = input.overview ? 10 : 4
  const camera = new T.OrthographicCamera(-side, side, (side * 9) / 16, (-side * 9) / 16, 0.1, 80)
  const x = input.centerX ?? (input.overview ? -4 : centers[input.wing])
  const y = input.overview ? 1 : 1.75
  const a = (input.yaw * Math.PI) / 180
  camera.position.set(
    x + 20 * Math.sin(a),
    y + (input.overview ? 12 : Math.abs(Math.sin(a)) * 7),
    20 * Math.cos(a),
  )
  camera.lookAt(x, y, 0)
  camera.updateMatrixWorld()
  return camera
}
type PickFields = { wing: Wing; yaw: number; overview?: boolean; centerX?: number }

/** Derive the ray from pixel centre on the physical surface, irrespective of CSS scaling. */
export function rayAt(camera: T.Camera, x: number, y: number, w: number, h: number) {
  const ray = new T.Raycaster()
  ray.setFromCamera(
    new T.Vector2((2 * (Math.floor(x) + 0.5)) / w - 1, 1 - (2 * (Math.floor(y) + 0.5)) / h),
    camera,
  )
  return ray
}
export function targetOf(hit: T.Intersection<T.Object3D>, revision: number) {
  const block: Block | undefined = hit.object.userData.block
  if (!block || !hit.face || hit.faceIndex == null) return
  const source = hit.object.userData.call
  const local = hit.object.worldToLocal(hit.point.clone())
  const normal = hit.face.normal
  const axis = normal.x ? 'X' : normal.y ? 'Y' : 'Z'
  return {
    birth: block.wing === 'east' ? 'e1' : 'w1',
    wing: block.wing,
    part: block.part,
    surface: (normal.x + normal.y + normal.z < 0 ? '-' : '+') + axis,
    triangle: hit.faceIndex,
    instance: block.id,
    asset: source?.definition ?? 'facility/frame@' + revision,
    call: source ? 'facility.frame' : 'doorBlocks',
    arg: block.wing,
    sourceArg: source?.argument ?? block.wing,
    local: local.multiply(new T.Vector3(...block.size)).toArray(),
  }
}

export async function openView(
  canvas: HTMLCanvasElement,
  host: string,
  view: string,
  branch: string,
  forceWebGL: boolean,
) {
  const renderer = new T.WebGPURenderer({ canvas, forceWebGL, antialias: true })
  const frames = presentation(host, branch, view, 1)
  const model = openStructure()
  const scene = new T.Scene()
  let interior: ReturnType<typeof createAtrium> | undefined
  const surfaces = surfaceIndex()
  const passage = surfaceIndex()
  const set = environment(scene, passage.register)
  const { cart, tree, lamp } = set
  let active = false,
    invalidated = false,
    closed = false
  let raf = 0,
    camera: T.Camera | undefined,
    serial = 0
  const disable = () => {
    active = false
    frames.invalidate()
    canvas.dataset.ready = 'false'
  }
  const lost = () => {
    invalidated = true
    disable()
  }
  const stop = () => {
    if (closed) return
    closed = true
    model.close()
    disable()
    cancelAnimationFrame(raf)
    canvas.removeEventListener('webglcontextlost', lost)
    surfaces.clear()
    passage.clear()
    interior?.dispose()
    set.dispose()
    renderer.dispose()
  }
  try {
    await renderer.init()
    renderer.setSize(canvas.width, canvas.height, false)
    canvas.dataset.backend = 'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL 2'
    canvas.addEventListener('webglcontextlost', lost)
    renderer.onDeviceLost = lost
  } catch (e) {
    stop()
    throw e
  }
  return {
    close: stop,
    accepts: (frame: Frame, revision: number) =>
      active && frames.accepts(frame, revision) && canvas.isConnected && !document.hidden,
    async draw(
      input: DisplayInput,
      notify: (frame: Frame) => void,
      project?: (view: SurfaceProjection) => void,
    ) {
      if (closed || invalidated) return
      const job = ++serial
      const confirm = frames.stage()
      active = false
      canvas.dataset.ready = 'false'
      let lens: SurfaceCamera
      if (input.pose) {
        const atrium = (interior ??= createAtrium(surfaces.register))
        lens = atrium.camera(input.pose)
        renderer.shadowMap.enabled = true
        renderer.render(atrium.scene, lens)
        canvas.dataset.scene = 'atrium'
        canvas.dataset.pose = JSON.stringify(input.pose)
      } else {
        const evaluation = model.resolve(input)
        const blocks = evaluation instanceof Promise ? await evaluation : evaluation
        if (!blocks || closed || invalidated || job !== serial) return
        const { calls } = model.read()
        for (const block of blocks) {
          set.project(
            block,
            calls.find((output) => output.dependency.id === block.wing)?.dependency,
            input.material,
            input.finish,
          )
        }
        cart.visible = !!input.cart
        if (input.cart) cart.position.set(input.cart.x, input.cart.y, input.cart.z)
        tree.position.set(input.tree, 0, -4)
        lamp.intensity = input.light / 240
        lens = cameraFor(input)
        renderer.shadowMap.enabled = false
        renderer.render(scene, lens)
        canvas.dataset.scene = 'passage'
        delete canvas.dataset.pose
      }
      camera = lens
      // Project overlays with each rendered pose, including during a drag. New
      // gestures still wait for the corresponding presentation receipt.
      project?.(surfaceProjection(input.pose ? surfaces : passage, lens))
      const { width, height } = canvas
      const data = {
        revision: input.revision,
        tick: input.tick,
        size: [width, height] as const,
        camera: lens.matrixWorld.toArray(),
        projection: lens.projectionMatrix.toArray(),
        pose: input.pose && Object.freeze({ ...input.pose }),
        passage: input.pose ? undefined : { wing: input.wing, yaw: input.yaw },
        material: input.material,
      }
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame((stamp) => {
          if (closed || invalidated || !canvas.isConnected || document.hidden || !canvas.clientWidth)
            return
          const frame = confirm({ ...data, frame: stamp })
          if (!frame) return
          active = true
          canvas.dataset.revision = String(frame.revision)
          canvas.dataset.serial = String(frame.serial)
          canvas.dataset.tick = String(frame.tick)
          canvas.dataset.owner = String(frame.owner)
          canvas.dataset.view = frame.view
          canvas.dataset.device = String(frame.device)
          canvas.dataset.presented = String(frame.frame)
          canvas.dataset.ready = 'true'
          notify(frame)
        })
      })
    },
    pick(x: number, y: number, revision: number, object = true): Pick | undefined {
      const frame = frames.current
      if (
        !active ||
        !frame ||
        !camera ||
        !frames.accepts(frame, revision) ||
        !canvas.isConnected ||
        document.hidden ||
        x < 0 ||
        y < 0 ||
        x >= 1 ||
        y >= 1
      )
        return
      if (!object) return { frame, choices: [] }
      const [width, height] = frame.size
      const ray = rayAt(camera, x * width, y * height, width, height)
      if (frame.pose && camera instanceof T.PerspectiveCamera) {
        const cosine = camera.getWorldDirection(new T.Vector3()).dot(ray.ray.direction)
        ray.near = camera.near / cosine
        ray.far = camera.far / cosine
        return { frame, choices: [], anchor: surfaces.pick(ray) }
      }
      const hits = ray
        .intersectObjects(scene.children, true)
        .filter((hit) => hit.object.parent !== cart || cart.visible)
      return {
        frame,
        choices: closest(hits.map((h) => ({ distance: h.distance, target: targetOf(h, revision) }))),
      }
    },
  }
}
