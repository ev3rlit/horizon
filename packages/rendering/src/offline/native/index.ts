/** Optional native lowering for the file host. @module */
import { rotate, normalizeQuaternion } from '../../engine'
import { fail } from '../../ir/fault'
import type { Document } from '../../ir/types'
import { exposureOf } from '../../scene/camera'
import { keyOf, dataOf, linkFrame, type FixedFrame } from '../frame'
import { displaceWorld } from '../geometry'
import { cuts, factors } from '../geometry/displace'
import { readPolicy } from '../policy'
import { deliver, type OutputOptions, type RenderWorld } from '../index'
import { runFilm, type FilmCenter } from '../film'
import { inspectCut } from '../geometry/identity'
import { layers, filmArithmetic } from '../film/checkpoint'
import { directional, lightIntervals } from '../transport/lights'
import type { LightGroups } from '../types'
import { sequenceBase } from '../transport/camera'
import { compile, type Compiler, type Instance } from './compile'
import { lower } from './emit'

type Program = ReturnType<typeof compile>
type Resident = {
  cut: ReturnType<typeof inspectCut>
  handle: Instance
  program: Program
  id: string
  users: number
}
type Source = ReturnType<typeof lower>
export type NativeOptions = Compiler & { workers?: number }
export type NativeReport = Readonly<{
  cut: ReturnType<typeof inspectCut>
  compiler: string
  build: string
  triangles: number
  vertexAndIndexBytes: number
  bvhBytes: number
  emitterBytes: number
  emitters: number
  workers: number
  cachedGeometry: boolean
}>
export type NativeView = OutputOptions & {
  /** Observe completed prefixes without receiving mutable accumulation buffers. */
  onPrefix?: (count: number, read: (linearPixel: number) => Float64Array) => void
}

function upload(
  world: RenderWorld,
  source: Source,
  link: ReturnType<typeof linkFrame>,
  program: Program,
) {
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const ids = new Map<string, number>()
  const surfaces = new Map(source.bindings.map((b, i) => [b.s.id, i]))
  const empty = new Float32Array()
  const ranks = new Map(
    world.instances
      .map((i) => i.id)
      .sort()
      .map((id, i) => [id, i]),
  )
  const buffer = [] as (Float32Array | Uint32Array | Float64Array)[][]
  const rows: number[] = []
  for (const instance of world.instances) {
    const m = meshes.get(instance.mesh)!
    if (!ids.has(m.id)) {
      const cut = cuts.get(m)
      const borders = Float64Array.from(cut?.borders.flatMap((e) => [...e.a, ...e.d, e.d2]) ?? [])
      ids.set(m.id, buffer.length)
      buffer.push([
        m.positions,
        m.normals,
        m.uvs ?? empty,
        cut?.positions ?? empty,
        m.indices instanceof Uint32Array ? m.indices : Uint32Array.from(m.indices),
        borders,
      ])
    }
    const mat = surfaces.get(instance.surface)!
    const { s, both, masked, texel } = source.bindings[mat]
    const rotation = normalizeQuaternion(instance.rotation ?? [0, 0, 0, 1])
    rows.push(
      ids.get(m.id)!,
      mat,
      ranks.get(instance.id)!,
      ...instance.position,
      ...rotation,
      ...factors(instance),
      +(instance.castShadow !== false),
      +both,
      +link.emits(s),
      +masked,
      s.alphaCutoff ?? 0.5,
      texel,
    )
  }
  return program.binary.prepare(buffer, Float64Array.from(rows))
}
function lightData(world: RenderWorld) {
  const sources = [...world.lights]
    .filter((light) => {
      if (light.kind !== 'directional') return true
      if (
        !Number.isFinite(light.illuminance) ||
        light.illuminance < 0 ||
        light.color.some((x) => !Number.isFinite(x) || x < 0) ||
        !(Math.hypot(...light.direction) > 0)
      )
        return fail(
          'light.value',
          ['lights', light.id],
          'Expected non-negative finite intensity and a valid axis.',
        )
      return light.illuminance > 0 && light.color.some((x) => x > 0)
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const lights = sources.flatMap((light) => {
    if (light.kind !== 'directional')
      return fail('op.unsupported', ['lights', light.id], 'Unsupported native light', {
        needs: 'light.' + light.kind,
      })
    const { axis, radiance, cosine, pdf } = directional(light)
    return [...axis, ...radiance, cosine, pdf]
  })

  return lights
}
function plan(
  frame: FixedFrame,
  source: Source,
  seed: number,
  maxBounces: number,
  emitters: number,
  lights: number[],
  groups?: LightGroups,
) {
  const {
    scene: { camera: c, world },
    options,
  } = dataOf(frame)
  const [w, h] = frame.size
  const { lens, sky } = options
  const ortho = c.projection === 'orthographic'
  const span = ortho ? c.height : 2 * Math.tan(c.fov / 2)
  const { s, l, e, skyP, lightP, emitterP } = lightIntervals(
    !!sky && [...sky.horizon, ...sky.zenith].some((v) => v > 0),
    lights.length / 8,
    emitters,
    groups,
  )
  return Float64Array.of(
    w,
    h,
    sequenceBase({ ...options, seed }),
    maxBounces,
    +!!options.diffuse,
    +ortho,
    ...c.position,
    ...rotate(c.rotation, [0, 0, -1]),
    ...rotate(c.rotation, [1, 0, 0]),
    ...rotate(c.rotation, [0, 1, 0]),
    span / h,
    c.near,
    ortho ? c.far : 0,
    lens?.focusM ?? 1,
    lens ? lens.sensorHeightM / (span * 2 * c.aperture!) : 0,
    ...(sky?.horizon ?? [0, 0, 0]),
    ...(sky?.zenith ?? [0, 0, 0]),
    lights.length / 8,
    ...lights,
    s,
    l,
    e,
    skyP,
    lightP,
    emitterP,
    ...source.env.map((k) => world.environment[k] as number),
  )
}

/** Create an explicit Node-only CPU backend. Reuse it across camera and shutter observations.
 * The compiler accepts only registered field and material operations. Call close after use. */
export function nativeExecutor(config: NativeOptions = {}) {
  const workers = config.workers ?? 8
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 64)
    fail('device.workers', ['native', 'workers'], 'Choose 1–64 CPU workers')
  let current: Resident | undefined,
    closed = false
  const programs = new Map<string, Program>()
  const check = (released = false) => {
    if (closed || released)
      fail('job.cancelled', ['native'], 'The native executor or view has been released')
  }
  const retire = (s: Resident) => {
    if (s.users === 0 && current !== s) s.program.binary.close(s.handle)
  }
  function prepare(frame: FixedFrame, policy: Document) {
    check()
    const { spp, seed, maxBounces, groups } = readPolicy(policy)
    const { scene, options } = dataOf(frame)
    const link = linkFrame(frame)
    const source = lower(scene.document, scene.world, options)
    const lights = lightData(scene.world)
    const codeKey = keyOf('native.program', source.code)
    const program = programs.get(codeKey) ?? compile(source.code, config)
    programs.set(codeKey, program)
    const { binary } = program
    const id = keyOf('native.geometry', {
      source: frame.sourceKey,
      codeKey,
      limit: options.maxTriangles,
      inputs: [...link.heightInputs].sort().map((id) => [id, scene.world.environment[id]]),
      views: options.heights?.some((h) => h.curvatureBound)
        ? 'window' in link.refinement
          ? link.refinement.window
          : link.geometry.views
        : undefined,
    })
    const cached = current?.id === id
    let prepared = current
    if (!prepared || !cached) {
      const world = displaceWorld(scene.world, link.geometry)
      const cut = inspectCut(world)
      const handle = upload(world, source, link, program)
      prepared = { cut, handle, id, program, users: 0 }
    }
    const resident = prepared
    const { handle } = resident
    const [triangles, vertexAndIndexBytes, bvhBytes, emitterBytes, emitters] = binary.inspect(handle)
    let args: Float64Array
    try {
      args = plan(frame, source, seed, maxBounces, emitters, lights, groups)
    } catch (error) {
      if (!cached) retire(resident)
      throw error
    }
    const old = current
    current = resident
    if (old && old !== resident) retire(old)
    const report: NativeReport = {
      cut: resident.cut,
      triangles,
      vertexAndIndexBytes,
      bvhBytes,
      emitterBytes,
      emitters,
      workers,
      compiler: program.version,
      build: program.fingerprint,
      cachedGeometry: cached,
    }
    const key = keyOf('accumulation', {
      view: frame.viewKey,
      implementation: 'native.surface.mis.f64@1',
      surface: resident.cut.signature,
      film: filmArithmetic,
      runtime: [process.version, process.versions.v8, process.arch, process.platform],
      ...link.refinement,
      build: program.fingerprint,
      triangles,
      maxBounces,
      groups,
      seed,
    })
    const [width, height] = frame.size
    resident.users++
    let released = false,
      busy = false
    const assertOpen = () => check(released)
    async function centers(target: FilmCenter, active: () => void) {
      for (let y = 0; y < height; y += 64) {
        active()
        binary.centers(
          handle,
          args,
          Uint32Array.of(workers, y, Math.min(height, y + 64)),
          target.depth,
          target.normal,
          target.instance,
        )
        if (y + 64 < height) await new Promise<void>((resolve) => setImmediate(resolve))
      }
      active()
    }
    async function center() {
      assertOpen()
      const n = width * height
      const target = {
        depth: new Float64Array(n),
        normal: new Float64Array(3 * n),
        instance: new Int32Array(n),
      }
      await centers(target, assertOpen)
      return target
    }
    function read(pixels: Uint32Array, from: number, end: number) {
      assertOpen()
      if (
        !Number.isSafeInteger(from) ||
        from < 0 ||
        !Number.isSafeInteger(end) ||
        end <= from ||
        end > spp ||
        end - from > 65536 ||
        pixels.length * (end - from) > 2 ** 23 ||
        pixels.some((i) => i >= width * height)
      )
        fail('film.range', ['read'], 'Expected a bounded pixel/sample window')
      const values = new Float64Array(pixels.length * (end - from) * 9)
      const [rays, shadow, paths] = binary.read(
        handle,
        args,
        pixels,
        Uint32Array.of(workers, from, end),
        values,
      )
      if (!values.every(Number.isFinite)) fail('film.invalid', ['read'], 'Nonfinite sample')
      return { values, rays, shadow, paths }
    }
    async function accumulate(view: NativeView = {}) {
      assertOpen()
      if (busy) fail('job.busy', ['native'], 'Use separate prepared views for concurrent work')
      busy = true
      try {
        let rays = 0,
          visibility = 0,
          paths = 0
        const film = await runFilm(
          {
            ...view,
            width,
            height,
            key,
            spp,
            shutter: options.shutter,
            authorize: () => !released && !closed && view.authorize?.() !== false,
          },
          {
            batchSize: workers * 2,
            centers,
            trace(tiles, start, end, sums) {
              const [a, b, c] = binary.trace(
                handle,
                args,
                Uint32Array.of(workers, start, end, ...tiles.map((t) => t.id)),
                [...layers.map((k) => sums[k]), sums.correction, sums.mean, sums.variance, sums.counts],
              )
              rays += a
              visibility += b
              paths += c
            },
            prefix(n, sums) {
              if (!view.onPrefix) return
              let readable = true
              try {
                view.onPrefix(n, (i) => {
                  if (!readable || !Number.isSafeInteger(i) || i < 0 || i >= width * height)
                    fail('film.range', ['prefix'], 'Read the prefix only inside the observer')
                  const result = new Float64Array(9)
                  for (let k = 0; k < 9; k++)
                    result[k] =
                      (sums[layers[Math.floor(k / 3)]][3 * i + (k % 3)] + sums.correction[12 * i + k]) /
                      n
                  return result
                })
              } finally {
                readable = false
              }
            },
          },
        )
        if (paths !== film.paths) fail('film.count', ['native'], 'Batch path count mismatch')
        return {
          kind: 'path' as const,
          sourceKey: frame.sourceKey,
          viewKey: frame.viewKey,
          film,
          triangles,
          report: { ...report, rays, visibility, paths, centerRays: width * height },
        }
      } finally {
        busy = false
      }
    }
    async function render(view: NativeView = {}) {
      const result = await accumulate(view)
      return {
        ...result,
        ...deliver(result.film, view.exposure ?? exposureOf(scene.camera), view.display),
      }
    }
    function release() {
      if (released) return
      released = true
      resident.users--
      retire(resident)
    }
    return { report, key, center, read, accumulate, render, release }
  }
  async function output(frame: FixedFrame, policy: Document, view: NativeView = {}) {
    if (view.signal?.aborted || view.authorize?.() === false)
      fail('job.cancelled', ['native'], 'Render cancelled')
    const p = prepare(frame, policy)
    try {
      return await p.render(view)
    } finally {
      p.release()
    }
  }
  function close() {
    if (closed) return
    closed = true
    const previous = current
    current = undefined
    if (previous) retire(previous)
    programs.clear()
  }
  return { prepare, output, close }
}
