/** Hardware calibration. Read rendered masks independently of the camera's CPU projector. */
import { createWebGL2Device } from '../../packages/rendering/src/device/webgl2'
import { createWebGPUDevice } from '../../packages/rendering/src/device/webgpu'
import { boxMesh, createRenderer, sceneHost, type RenderWorld } from '../../packages/rendering/src/host'
import {
  clearDocument,
  meterHost,
  otherWorld,
} from '../../packages/rendering/tests/gpu/foundation.scene'
import { photograph as lensDocument, rowWorld } from '../../packages/rendering/tests/gpu/camera.world'
import { depthOfField } from '../../packages/rendering/src/features'
import type { Renderer } from '../../packages/rendering/src/host'
import {
  perspective,
  orthographic,
  toRenderCamera,
  frameHeight,
  blurDiameter,
  focusDistance,
  physicalLens,
  lookAt,
  solve,
  blend,
  type Pose,
  type Vec3,
} from '../../packages/engine/src/camera/index.js'
import type { Result } from '../../packages/engine/src/cinematic/result.js'

function value<T>(result: Result<T>): T {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}

function check(condition: boolean, reason: string) {
  if (!condition) throw Error(reason)
}

const base: Pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1], lens: perspective(2 * Math.atan(0.5)) }
const target: Vec3 = [0, 0, -8]
const rows = 1080
const right: Vec3 = [2, 1, 3],
  left: Vec3 = [-2, 1, 3],
  subject: Vec3 = [0, 1, 0]
const at = (eye: Vec3): Pose => ({ ...base, position: eye, rotation: value(lookAt(eye, subject)) })

/** Check P2-A sizes and P2-B visibility through the public renderer on the requested backend. */
export async function calibrate(api: 'webgpu' | 'webgl2') {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const device = await (api === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({
    canvas,
    debug: true,
  })
  const renderer = createRenderer({ device, modules: [sceneHost(), meterHost] })
  try {
    check(device.capabilities.backend === api, 'Unexpected graphics backend')
    const world: RenderWorld = {
      ...otherWorld(),
      id: 'targets',
      meshes: [boxMesh('pole', [0.5, 2, 0.5])],
      instances: [
        { id: 'near', mesh: 'pole', surface: 'red', position: [-1, 0, -8.25] },
        { id: 'far', mesh: 'pole', surface: 'blue', position: [1, 0, -16.25] },
      ],
    }
    const view = await renderer.view({
      id: 'calibration',
      world,
      camera: toRenderCamera(base),
      document: clearDocument,
      size: [rows, rows],
      retain: true,
      jitter: false,
    })
    let frame = 0
    async function photograph(pose: Pose, scene: RenderWorld = world) {
      await view.update({ world: scene, camera: toRenderCamera(pose) })
      view.render({ time: frame++ / 24, delta: 1 / 24 })
      const { data, width, height, channels } = await view.capture('scene.depth')
      check(width === rows && height === rows, 'Unexpected depth image size')
      return (x: number, y: number) => data[(y * width + x) * channels]
    }
    const dolly = value(frameHeight(base, target, 2, 540, rows, 'dolly'))
    const zoom = value(frameHeight(base, target, 2, 540, rows, 'lens'))
    const combo = value(frameHeight(dolly, target, 2, 270, rows, 'lens'))
    const expected = [
      [270, 135],
      [540, 180],
      [540, 270],
      [270, 90],
      [270, 270],
    ]
    const masks: number[][] = []
    for (const [i, camera] of [base, dolly, zoom, combo, { ...base, lens: orthographic(8) }].entries()) {
      const depth = await photograph(camera)
      const pair = expected[i].map((pixels, j) => {
        const x = Math.floor(rows / 2 + ((j === 0 ? -1 : 1) * pixels) / 2)
        let occupied = 0
        for (let y = 0; y < rows; y++) if (depth(x, y) > 0) occupied++
        check(
          Math.abs(occupied - pixels) <= 1,
          `${api} P2-A frame ${i}, target ${j}: ${occupied} expected ${pixels}`,
        )
        const z = (j === 0 ? 8 : 16) + camera.position[2]
        const near = camera.lens.nearM,
          far = camera.lens.farM
        const expectedDepth = camera.lens.kind === 'orthographic' ? (far - z) / (far - near) : near / z
        check(
          Math.abs(depth(x, rows / 2) - expectedDepth) < 1e-5,
          `${api} depth ${depth(x, rows / 2)} expected ${expectedDepth}`,
        )
        return occupied
      })
      masks.push(pair)
    }
    const wall: RenderWorld = {
      ...world,
      id: 'wall',
      meshes: [boxMesh('panel', [0.2, 3, 2]), boxMesh('target', 0.5)],
      instances: [
        { id: 'wall', mesh: 'panel', surface: 'blue', position: [0, 1.5, 3] },
        { id: 'subject', mesh: 'target', surface: 'red', position: subject },
      ],
    }
    const options = { aspect: 1, clearanceM: 0.2, fallback: false }
    const space = { boxes: [{ min: [-0.1, 0, 2], max: [0.1, 3, 4] } as const] }
    const centreDepth: number[] = []
    for (const eye of [left, right]) {
      const camera = value(solve(at(eye), subject, space, options))
      const depth = await photograph(camera.display, wall)
      const z = depth(rows / 2, rows / 2)
      check(z > 0.026 && z < 0.035, `${api} P2-B centre depth ${z}`)
      centreDepth.push(z)
    }
    const midway = solve(value(blend(at(left), at(right), 0.5)), subject, space, options)
    const swept = solve(at(right), subject, space, { ...options, previous: at(left) })
    for (const rejected of [midway, swept])
      check(!rejected.ok && rejected.error.code === 'cine.occluded', 'Unsafe camera accepted')
    const shake = value(
      solve(
        base,
        target,
        { boxes: [{ min: [0.42, -1, -1], max: [3, 1, 1] }] },
        { ...options, shake: [0.15, 0, 0] },
      ),
    )
    check(shake.shakeScale === 0.5 && shake.base.position[0] === 0, 'Shake changed base aim')
    const moved = await photograph(shake.display)
    let start = 0
    while (start < rows && moved(start, rows / 2) === 0) start++
    // Front left corner of the pole, independent of the CPU projection helper.
    check(
      Math.abs(start - (rows / 2 - (rows * (1.25 + 0.075)) / 8)) <= 1,
      `${api} shake displacement ${start}`,
    )
    view.dispose()
    const origins = await checkOrigins(renderer)
    const focus = await checkFocus(renderer)
    return {
      api,
      masks,
      centreDepth,
      shakeScale: shake.shakeScale,
      shakeLeftEdge: start,
      origins,
      focus,
    }
  } finally {
    renderer.dispose()
    device.dispose()
    canvas.remove()
  }
}
// No dedicated object-ID channel is exposed by the foundation pass. A distinct
// unlit primary colour in gbuffer.albedo identifies each target before shading.
async function checkOrigins(renderer: Renderer) {
  const width = 256
  const names = ['live', 'lead', 'west']
  const tags = names.map((id, i) => ({
    id,
    program: 'plain',
    baseColor: [Number(i === 0), Number(i === 1), Number(i === 2), 1] as const,
  }))
  const body = boxMesh('target', 2)
  const scene = (live: number, revision: number): RenderWorld => ({
    ...otherWorld(),
    id: 'origin',
    revision,
    meshes: [body],
    surfaces: tags,
    instances: [live, 46 * 0.5, -640].map((x, i) => ({
      id: names[i],
      mesh: body.id,
      surface: names[i],
      position: [x, 0, -9] as const,
    })),
  })
  const moving = await renderer.view({
    id: 'origin',
    world: scene(-0.25, 1),
    camera: toRenderCamera(base),
    document: clearDocument,
    size: [width, width],
    retain: true,
    jitter: false,
  })
  const evidence = []
  try {
    const route = [
      [-0.25, 0],
      [0, 0],
      [1023.75, 0],
      [1024, 0],
      [23, 1],
      [-640, 2],
      [1024, 0],
    ]
    for (const [frame, [x, slot]] of route.entries()) {
      const world = scene(slot === 0 ? x : 1024, frame + 2)
      await moving.update({ world, camera: toRenderCamera({ ...base, position: [x, 0, 0] }) })
      moving.render({ time: frame / 24, delta: 1 / 24, cut: frame === 0 || frame >= 4 })
      const depth = await moving.capture('scene.depth')
      const ids = await moving.capture('gbuffer.albedo')
      let sumX = 0,
        sumY = 0,
        count = 0
      const bins = [0, 0, 0]
      for (let y = 0; y < width; y++)
        for (let x = 0; x < width; x++) {
          const pixel = y * width + x
          if (depth.data[pixel * depth.channels] === 0) continue
          count++
          sumX += x + 0.5
          sumY += y + 0.5
          for (let i = 0; i < 3; i++) if (ids.data[pixel * ids.channels + i] > 0.5) bins[i]++
        }
      const centre = [sumX / count, sumY / count]
      const point = world.instances[slot].position
      const expected = width / 2 + (width * (point[0] - x)) / 8
      const id = names[bins.indexOf(count)]
      check(
        count === 64 * 64 &&
          Math.abs(centre[0] - expected) < 0.5 &&
          Math.abs(centre[1] - width / 2) < 0.5,
        `P3-B target mask at ${x} m: ${count} pixels at ${centre}`,
      )
      check(id === names[slot] && bins.reduce((a, b) => a + b) === count, `P3-B target ${x} m: ${bins}`)
      evidence.push({ x, cell: Math.floor(x / 1024), id, centre, count })
    }
    return { encoding: 'gbuffer.albedo RGB = live,lead,west', samples: evidence }
  } finally {
    moving.dispose()
  }
}

// Equal-width projected bars remove apparent size as an explanation for the
// contrast change. Each plane has a uniform front depth, including at bar seams.
async function checkFocus(renderer: Renderer) {
  const w = 384,
    h = 216,
    aperture = 2.8,
    sensor = 24,
    focal = 85
  const planes = [2, 6]
  const lens = value(physicalLens(sensor, focal))
  const camera = { ...toRenderCamera({ ...base, lens }), aperture, shutter: 1 / 2000, iso: 100 }
  const scene: RenderWorld = {
    ...rowWorld(undefined, 16000),
    id: 'focus-charts',
    instances: planes.flatMap((z, plane) => {
      const mpp = (z * sensor) / (focal * h)
      return Array.from({ length: 32 }, (_, i) => ({
        id: `chart${plane}bar${i}`,
        mesh: 'box',
        surface: i % 2 ? 'dark' : 'lamp1',
        position: [(((plane ? 1 : -1) * w) / 4 + (i - 15.5) * 4) * mpp, 0, -z - 0.005] as const,
        scale: [4 * mpp, 128 * mpp, 0.01] as const,
      }))
    }),
  }
  const view = await renderer.view({
    id: 'focus',
    world: scene,
    camera,
    document: lensDocument(depthOfField()),
    size: [w, h],
    retain: true,
    jitter: false,
  })
  const samples = []
  try {
    for (const [frame, t] of [0, 0.5, 1].entries()) {
      const focus = value(focusDistance(2, 6, t))
      await view.update({ camera: { ...camera, focus } })
      view.render({ time: frame / 24, delta: 1 / 24, cut: frame === 0 })
      const radii = await view.capture('depthOfField.radius')
      const image = await view.capture('scene.resolved')
      const targets = planes.map((z, i) => {
        const cx = i ? (w * 3) / 4 : w / 4
        const radius = h * radii.data[((h / 2) * w + cx) * radii.channels + 1]
        const predicted =
          (Math.sign(z - focus) * h * value(blurDiameter(focal, aperture, focus, z))) / (2 * sensor)
        check(
          Math.abs(radius - predicted) < 0.05,
          `P1 focus ${focus} m, chart ${z} m: ${radius} px expected ${predicted}`,
        )
        let squared = 0
        for (let y = h / 2 - 8; y < h / 2 + 8; y++)
          for (let x = cx - 40; x < cx + 40; x++) {
            const p = (y * w + x) * image.channels + 1
            squared += (image.data[p] - image.data[p - image.channels]) ** 2
          }
        return { z, radius, sharpness: Math.sqrt(squared / (16 * 80)) }
      })
      samples.push({ focus, targets })
    }
    for (const i of [0, 1]) {
      const sharp = samples[2 * i].targets[i].sharpness
      const soft = samples[2 - 2 * i].targets[i].sharpness
      check(
        sharp > 1.5 * soft && sharp > 0,
        `P1 chart ${i}: focused gradient ${sharp}, defocused ${soft}`,
      )
    }
    return samples
  } finally {
    view.dispose()
  }
}
