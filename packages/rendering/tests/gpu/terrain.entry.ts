/** Draws ground in the browser and measures there how far the pictures are from the heights. */
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import type { Pixels } from '../../src/device/types'
import {
  editRaster,
  groundOf,
  hostField,
  sampleRaster,
  shadowHost,
  type FieldSampler,
  type Raster,
} from '../../src/features'
import {
  createRenderer,
  type Camera,
  type HostContext,
  type HostModule,
  type RenderScene,
  type RenderView,
} from '../../src/host'
import { lookAt } from '../../src/scene/math'
import { mountains, probeParts, probeSize, probeStep, terrainScene } from './terrain.kit'

export type Backend = 'webgpu' | 'webgl2'
type Vec3 = readonly [number, number, number]

const size = [480, 270] as const
const pixelLimit = 2
const fov = 0.9
const pixelAngle = (2 * Math.tan(fov / 2)) / size[1]
const cells = 1024
let known: Raster | null = null
const relief = () => (known ??= mountains(cells))
const at = (x: number, up: number, z: number, to: Vec3): Camera => {
  const eye: Vec3 = [x, sampleRaster(relief(), x, z) + up, z]
  return { position: eye, rotation: lookAt(eye, to), fov, near: 0.1 }
}
/** From close to the ground up to a view from an aircraft, and one from outside. */
const cameras = (): readonly Camera[] => [
  at(-900, 2, 1300, [600, 500, -800]),
  at(700, 90, -200, [-1800, 100, 900]),
  at(100, 900, 2500, [0, 0, 0]),
  at(-2400, 3200, -2400, [0, 0, 300]),
]

const open = async (backend: Backend, scene: RenderScene) => {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const device = await (backend === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({
    canvas,
    debug: true,
  })
  const renderer = createRenderer({ device, modules: scene.modules! })
  const view = await renderer.view({ id: 'ground', ...scene, size: scene.size ?? size, retain: true })
  let frame = 0
  return {
    view,
    async draw(camera: Camera, cut = true) {
      await view.update({ camera })
      view.render({ time: frame / 60, delta: 1 / 60, cut })
      frame++
      await device.idle()
    },
    close() {
      renderer.dispose()
      device.dispose()
    },
  }
}
const scene = (more: Partial<Parameters<typeof terrainScene>[0]> = {}) =>
  terrainScene({
    heights: relief(),
    camera: cameras()[0],
    shadows: false,
    size,
    cells,
    options: { pixelError: pixelLimit },
    ...more,
  })

/** Unit direction of a pixel, and its cosine to the axis of the camera. */
function rayOf({ rotation: [x, y, z, w] }: Camera, px: number, py: number) {
  const tall = Math.tan(fov / 2)
  const v = [
    (((px + 0.5) / size[0]) * 2 - 1) * tall * (size[0] / size[1]),
    (1 - ((py + 0.5) / size[1]) * 2) * tall,
    -1,
  ]
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]
  const d = [
    v[0] + w * t[0] + y * t[2] - z * t[1],
    v[1] + w * t[1] + z * t[0] - x * t[2],
    v[2] + w * t[2] + x * t[1] - y * t[0],
  ]
  const length = Math.hypot(...d)
  return { direction: d.map((value) => value / length) as unknown as Vec3, cosine: 1 / length }
}
/** Height of the triangles through the samples. */
function flatHeight({ columns, spacing, origin, data }: Raster, x: number, z: number): number {
  const [u, v] = [(x - origin[0]) / spacing, (z - origin[1]) / spacing]
  const [i, j] = [u, v].map((value) => Math.min(Math.max(Math.floor(value), 0), columns - 2))
  const [f, g] = [u - i, v - j]
  const h = (a: number, b: number) => data[(j + b) * columns + i + a]
  return f >= g
    ? h(0, 0) + f * (h(1, 0) - h(0, 0)) + g * (h(1, 1) - h(1, 0))
    : h(0, 0) + g * (h(0, 1) - h(0, 0)) + f * (h(1, 1) - h(0, 1))
}
/** Raises a hill of 41 x 41 samples. */
const hill = (raster: Raster, cx: number, cy: number, height = 60) =>
  editRaster(
    raster,
    { x: cx - 20, y: cy - 20, width: 41, height: 41 },
    (h, i, j) => h + height * Math.max(0, 1 - Math.hypot(i - cx, j - cy) / 20) ** 2,
  )
/** Vertical errors of all pixels in pixels, NaN in the sky. With `curve` they are counted from the
 * curve through the samples everywhere, so that errors of two frames can be subtracted. */
function errorsOf(depth: Pixels, camera: Camera, raster: Raster, curve = false): Float32Array {
  const errors = new Float32Array(depth.width * depth.height)
  const [ex, ey, ez] = camera.position
  for (let k = 0; k < errors.length; k++) {
    const d = depth.data[k * depth.channels]
    if (d === 0) {
      errors[k] = NaN
      continue
    }
    const { direction, cosine } = rayOf(camera, k % depth.width, Math.floor(k / depth.width))
    const t = camera.near / d / cosine
    const [x, y, z] = [ex + direction[0] * t, ey + direction[1] * t, ez + direction[2] * t]
    // Near the camera the ground is a curve through the samples, and far away triangles.
    const gaps = [y - sampleRaster(raster, x, z, { filter: 'cubic' }), y - flatHeight(raster, x, z)]
    // What the depth buffer cannot tell does not count.
    const blur = 2e-3 + t * 3e-7
    const gap = gaps[curve || Math.abs(gaps[0]) < Math.abs(gaps[1]) ? 0 : 1]
    errors[k] = (Math.sign(gap) * Math.max(Math.abs(gap) - blur, 0)) / (t * pixelAngle)
  }
  return errors
}
/** Pixels that show something behind the first hit of a ray cast, though no outline is near. */
function countCracks(depth: Pixels, camera: Camera, raster: Raster) {
  const ground = groundOf(raster)
  const { width, height, data, channels } = depth
  const wanted = new Float32Array(width * height)
  for (let k = 0; k < wanted.length; k++) {
    const { direction } = rayOf(camera, k % width, Math.floor(k / width))
    wanted[k] = ground.raycast(camera.position, direction, 1e5)?.distance ?? Infinity
  }
  let [cracks, ground_pixels, holes] = [0, 0, 0]
  const reach = pixelLimit + 1
  for (let k = 0; k < wanted.length; k++) {
    const [x, y] = [k % width, Math.floor(k / width)]
    const d = data[k * channels]
    const { cosine } = rayOf(camera, x, y)
    const seen = d === 0 ? Infinity : camera.near / d / cosine
    if (d > 0) ground_pixels++
    let farthest = 0
    for (let j = Math.max(0, y - reach); j <= Math.min(height - 1, y + reach); j++)
      for (let i = Math.max(0, x - reach); i <= Math.min(width - 1, x + reach); i++)
        farthest = Math.max(farthest, wanted[j * width + i])
    if (seen > farthest * 1.03 + 0.5) {
      cracks++
      if (d === 0) holes++
    }
  }
  return { cracks, holes, ground: ground_pixels }
}
const spread = (errors: Float32Array) => {
  const all = Array.from(
    errors.filter((value) => !Number.isNaN(value)),
    Math.abs,
  ).sort((a, b) => a - b)
  const at = (share: number) => all[Math.min(all.length - 1, Math.floor(all.length * share))]
  return { count: all.length, median: at(0.5), p99: at(0.99), worst: all.at(-1)! }
}
/** The largest difference in the first channels. */
const most = (a: Pixels, b: Pixels, channels = a.channels) =>
  Float32Array.from(a.data).reduce(
    (worst, value, i) =>
      i % a.channels < channels ? Math.max(worst, Math.abs(value - b.data[i])) : worst,
    0,
  )

const tests = {
  /** Compares the depth of every view with the heights. */
  async shapes(backend: Backend) {
    const { view, draw, close } = await open(backend, scene())
    const results = []
    for (const camera of cameras()) {
      await draw(camera)
      const depth = await view.capture('scene.depth')
      results.push({
        ...spread(errorsOf(depth, camera, relief())),
        ...countCracks(depth, camera, relief()),
        patches: view.inspect().metrics['render.terrain.patches'],
        drawn: view.inspect().metrics['render.terrain.drawn.seen'],
        pixelError: view.inspect().metrics['render.terrain.pixelError'],
      })
    }
    close()
    return results
  },
  /** Moves the eye that chooses the levels in small steps, while the picture stays where it is. So
   * whatever changes in a pixel is the level of detail. */
  async slides(backend: Backend) {
    const camera = cameras()[1]
    let eye = camera
    const elsewhere = (context: HostContext): HostContext =>
      Object.create(context, { camera: { get: () => eye } }) as HostContext
    const given = scene({ options: { pixelError: 12 } })
    const modules = given.modules!.map((item): HostModule =>
      item.id !== 'terrain'
        ? item
        : {
            ...item,
            inputs: Object.fromEntries(
              Object.entries(item.inputs!).map(([id, get]) => [id, (from) => get(elsewhere(from))]),
            ),
            operations: {
              ...item.operations,
              'terrain.select': (from) => item.operations!['terrain.select'](elsewhere(from)),
            },
          },
    )
    const { view, draw, close } = await open(backend, { ...given, modules })
    let before: { errors: Float32Array; depth: Pixels } | null = null
    let [jumps, total, levels] = [0, 0, 0]
    let patches = ''
    for (let i = 0; i < 90; i++) {
      eye = {
        ...camera,
        position: camera.position.map((value, k) => value + [-0.6, 0.04, 0.3][k] * i) as unknown as Vec3,
      }
      await draw(camera, i === 0)
      const depth = await view.capture('scene.depth')
      const errors = errorsOf(depth, camera, relief(), true)
      const count = String(view.inspect().metrics['render.terrain.patches'])
      if (before) {
        const old = before
        errors.forEach((value, k) => {
          // An outline that moves uncovers something else, which is no change of shape.
          const ratio = depth.data[k * depth.channels] / old.depth.data[k * depth.channels]
          if (!(ratio > 0.99 && ratio < 1.01)) return
          const gap = Math.abs(value - old.errors[k])
          if (gap > 0.1) jumps++
          total += gap
        })
        if (count !== patches) levels++
      }
      patches = count
      before = { errors, depth }
    }
    close()
    return { jumps, moved: total / before!.errors.length, levels }
  },
  /** Raises a hill bit by bit, and at once in a fresh view. */
  async edits(backend: Backend) {
    const camera = cameras()[1]
    let now = relief()
    const part = await open(backend, scene({ heights: () => now }))
    await part.draw(camera)
    const first = await part.view.capture('gbuffer.normal')
    now = hill(now, 540, 500)
    await part.draw(camera, false)
    const uploaded = part.view.inspect().metrics['render.field.uploaded']
    now = hill(now, 470, 520)
    now = hill(now, 480, 505)
    await part.draw(camera, false)
    const names = ['scene.depth', 'gbuffer.normal'] as const
    const partly = await Promise.all(names.map((name) => part.view.capture(name)))
    const partMips = await Promise.all(
      [0, 1, 2, 3, 4, 5].map((mip) => part.view.capture('terrain.slopes', { mip })),
    )
    part.close()
    const whole = await open(backend, scene({ heights: { ...now, lineage: {}, edits: [], version: 0 } }))
    await whole.draw(camera)
    const wholly = await Promise.all(names.map((name) => whole.view.capture(name)))
    const out = {
      uploaded,
      changed: most(first, partly[1], 2),
      mips: await Promise.all(
        partMips.map(async (own, mip) => most(own, await whole.view.capture('terrain.slopes', { mip }))),
      ),
      // The third channel is roughness, which materials widen by screen derivatives. Those are not
      // the same in equal frames on every GPU.
      gaps: names.map((_, i) => most(partly[i], wholly[i], 2)),
      error: spread(errorsOf(partly[0], camera, now)),
    }
    whole.close()
    return out
  },
  /** Compares the slots of the ground with what the host says about them. */
  async slots(backend: Backend) {
    let samplers: Record<string, FieldSampler | null> = {}
    const listener: HostModule = {
      id: 'probe',
      inputs: {
        'probe.on': (context) => {
          samplers = Object.fromEntries(
            ['terrain.height', 'terrain.normal'].map((id) => [id, hostField(context, id)]),
          )
          return 1
        },
      },
    }
    const given = scene({ parts: probeParts })
    const { view, draw, close } = await open(backend, {
      ...given,
      modules: [...given.modules!, listener],
    })
    const camera = cameras()[0]
    await draw(camera)
    const [heights, normals] = [await view.capture('probe.height'), await view.capture('probe.normal')]
    const gaps = { height: 0, normal: 0, detail: 0 }
    const plain = groundOf(relief())
    for (let k = 0; k < probeSize ** 2; k++) {
      const x = camera.position[0] + ((k % probeSize) - probeSize / 2) * probeStep
      const z = camera.position[2] + (Math.floor(k / probeSize) - probeSize / 2) * probeStep
      const height = samplers['terrain.height']!.at(x, 0, z) as number
      const normal = samplers['terrain.normal']!.at(x, 0, z) as readonly number[]
      gaps.height = Math.max(
        gaps.height,
        Math.abs(heights.data[k * heights.channels] + camera.position[1] - height),
      )
      normal.forEach((value, c) => {
        gaps.normal = Math.max(gaps.normal, Math.abs(normals.data[k * normals.channels + c] - value))
      })
      gaps.detail = Math.max(gaps.detail, Math.abs(height - plain.height(x, z)))
    }
    close()
    return gaps
  },
  /** Compares the shadow of the sun with rays towards it. */
  async shadows(backend: Backend) {
    const sun: Vec3 = [-0.6, -0.4, -0.35]
    const { view, draw, close } = await open(backend, scene({ shadows: true, sun }))
    const camera = cameras()[2]
    await draw(camera)
    const [depth, mask] = [await view.capture('scene.depth'), await view.capture('lighting.shadow')]
    close()
    const ground = groundOf(relief())
    const size_ = Math.hypot(...sun)
    const towards = sun.map((value) => -value / size_) as unknown as Vec3
    const [lit, dark] = [
      { count: 0, wrong: 0 },
      { count: 0, wrong: 0 },
    ]
    for (let y = 2; y < size[1]; y += 3)
      for (let x = 2; x < size[0]; x += 3) {
        const k = y * size[0] + x
        const d = depth.data[k * depth.channels]
        if (d === 0) continue
        const { direction, cosine } = rayOf(camera, x, y)
        const t = camera.near / d / cosine
        const p = camera.position.map((value, i) => value + direction[i] * t) as unknown as Vec3
        const [px, pz] = [p[0], p[2]]
        const facing = ground.normal(px, pz).reduce((sum, value, i) => sum + value * towards[i], 0)
        if (facing < 0.1) continue
        // Rays from above and below the ground agree, except next to the edge of a shadow.
        const rays = [2, 12].map((up) =>
          ground.raycast([px, ground.height(px, pz) + up, pz], towards, 2e4) ? 0 : 1,
        )
        if (rays[0] !== rays[1]) continue
        const group = rays[0] ? lit : dark
        group.count++
        if (Math.abs(mask.data[k * mask.channels] - rays[0]) > 0.5) group.wrong++
      }
    return { lit, dark }
  },
  /** Raises a hill after the maps of the sun were drawn, and counts pixels with another shadow than
   * in a view that never saw the ground without it. */
  async casters(backend: Backend) {
    const camera = cameras()[2]
    const high = hill(relief(), 500, 560, 500)
    const shadowOf = async (raised: boolean, told: boolean) => {
      let now = raised ? high : relief()
      const given = scene({ shadows: true, sun: [-0.6, -0.4, -0.35], heights: () => now })
      const modules = given.modules!.map((item) => (item.id === 'shadow' && !told ? shadowHost() : item))
      const { view, draw, close } = await open(backend, { ...given, modules })
      for (let i = 0; i < 20; i++) {
        if (i === 10) now = high
        await draw(camera, i === 0)
      }
      const mask = await view.capture('lighting.shadow')
      close()
      return mask
    }
    const wanted = await shadowOf(true, true)
    const wrong = async (told: boolean) => {
      const mask = await shadowOf(false, told)
      let count = 0
      for (let k = 0; k < wanted.data.length; k += wanted.channels)
        if (Math.abs(mask.data[k] - wanted.data[k]) > 0.1) count++
      return count
    }
    return { told: await wrong(true), untold: await wrong(false) }
  },
}
export type TerrainTests = typeof tests
Object.assign(globalThis, { tests })
export type { RenderView }
