/** A single source for the live view, the CPU still and every shutter observation. */
import { scanSizes } from './native'
import { render } from '@everlight/rendering'
import * as fx from '@everlight/rendering/features'
import { sceneData, type RenderWorld, type Vec3 } from '@everlight/rendering/host'
import {
  surface,
  field as M,
  point,
  layer,
  color,
  materialSource,
  materialPrimitives,
  type Surface,
  type Field,
} from '@everlight/rendering/material'
import {
  freezeFrame,
  reframeFrame,
  bindHeight,
  physicalMaterial,
  rest,
  type UV,
} from '@everlight/rendering/offline'
import { desertCamera, desertWorld, rangeMetres } from './desert'
import { structureCamera, structureWorld } from './structure'
import type { Bindings } from '@everlight/rendering/lighting'
import type { FixedFrame } from '@everlight/rendering/offline'

export type ScanOptions = {
  time?: number
  frame?: number
  shutter?: number
  size?: UV
  detail?: boolean
  /** Camera-axis distance to focus, in metres. Omit for the reference pinhole. */
  focusM?: number
  travel?: number
  dx?: number
  dy?: number
  zoom?: number
  radius?: number
  weight?: number
  dust?: number
  sunSide?: number
  gain?: number
  density?: number
  seam?: number
  depthM?: number
  maxTriangles?: number
}
const F = fx.fields
const phase = F.fract(F.divide(F.time(), 12))
const power = F.input('survey.gain')
export function sweep(distance: fx.SpatialField | number, reachM: number) {
  if (!(reachM > 0 && Number.isFinite(reachM)))
    throw new RangeError('reachM must be a positive distance in metres')
  const fade = F.multiply(power, F.smooth(phase, 0, 0.026), F.smooth(phase, 1, 0.86))
  const gap = F.subtract(phase, F.divide(distance, reachM)),
    d = F.absolute(gap)
  return {
    front: F.multiply(fade, F.smooth(d, 0.0035, 0.00045)),
    passed: F.multiply(fade, F.smooth(gap, -0.002, 0.016)),
    halo: F.multiply(fade, F.exponential(F.multiply(-63, d))),
  }
}
function contours(level: fx.SpatialField, rate: number, passed: fx.SpatialField) {
  const u = F.multiply(level, rate, F.input('survey.density'))
  return F.multiply(passed, F.smooth(F.absolute(F.subtract(F.fract(F.add(u, 0.5)), 0.5)), 0.08, 0.02))
}
const ground = F.distance(0, 0)
export function shaftDistance(weight: number) {
  if (!(weight > 0 && Number.isFinite(weight))) throw new RangeError('Expected positive vertical weight')
  return F.length(F.join(F.distance(0, -60), F.multiply(F.subtract(F.altitude(), 72), weight)))
}
const paintSource = materialSource({ functions: materialPrimitives }).resolve({
  id: 'paint',
  body: {
    version: 1,
    compose: [
      { use: 'surface@1', options: { as: 'paint', color: [0.045, 0.038, 0.03], roughness: 0.8 } },
    ],
  },
  out: { ref: 'paint' },
})
if (!paintSource.ok) throw paintSource.error
const paint = paintSource.value.surface
const metal = surface.of({ color: [0.24, 0.21, 0.18], metallic: 1, roughness: 0.34 })
const ash = surface.of({ color: [0.051, 0.044, 0.039], roughness: 0.86 })
const amber: Vec3 = [1, 0.57, 0.238],
  ice: Vec3 = [0.66, 0.97, 1]
const loss = M.smooth(M.fbm({ at: point.object({ shared: true }), size: 0.17, seed: 31 }), 0.55, 0.8)
const wear = M.clamp(M.add(loss, M.multiply(0.7, M.smooth(rest.edgeDistance(), 0.012, 0))))
export function erode(base: Surface, mask: Field, depthM = 0.004) {
  if (!Number.isFinite(depthM) || depthM < 0) throw new RangeError('depthM')
  const exposed = surface.layers(base, layer(metal, mask))
  const dusty = surface.layers(
    exposed,
    layer(ash, M.multiply(M.input('weather.dust'), M.clamp(M.add(0.5, M.multiply(M.facing(), 0.5))))),
  )
  return surface.displace(dusty, M.invert(mask), {
    gain: 0,
    amplitudeM: depthM / 2,
    datumM: -depthM / 2,
  })
}
const read = (name: string) => M.slot('survey.' + name)
const lit = (base: Surface, rgb: Vec3, value: Field | number) =>
  surface.with(base, { emissive: color.scale(rgb, value) })
const scanned = (base: Surface, rgb: Vec3) =>
  lit(
    base,
    rgb,
    M.add(M.multiply(480, read('front')), M.multiply(35, read('halo')), M.multiply(90, read('lines'))),
  )
function grate(u: number, v: number, hole: number) {
  const uv = point.uv(),
    cutoff = -Math.cos(2 * Math.PI * hole)
  const bar = (axis: 'x' | 'y', n: number) =>
    M.smooth(M.sine(M.add(M.multiply(M.coordinate(axis, uv), n), 0.25)), cutoff - 0.01, cutoff + 0.01)
  return surface.with(scanned(metal, ice), { alpha: M.maximum(bar('x', u), bar('y', v)) })
}
function ruler(key: string, height: number) {
  const uv = point.uv(),
    x = M.absolute(M.subtract(M.coordinate('x', uv), 0.5)),
    y = M.multiply(M.invert(M.coordinate('y', uv)), height)
  const stem = M.smooth(x, 0.009, 0.005)
  const tick = M.multiply(
    M.smooth(x, 0.2, 0.18),
    M.smooth(M.sine(M.add(M.multiply(y, 4.75), 0.25)), 0.965, 0.99),
  )
  const alpha = M.multiply(M.maximum(stem, tick), M.smooth(read(key), 0, 0.05))
  return lit(surface.with(paint, { alpha }), amber, M.multiply(340, read(key)))
}
const base = render.compose(
  sceneData({ textureSize: 4 }),
  fx.frame(),
  fx.environmentSlots(),
  fx.surfaces(),
  fx.geometry(),
  fx.lightingSlots(),
  fx.surfaceShading(),
  fx.deferredLighting(),
  fx.skySlots(),
  fx.atmosphere(),
  fx.skyComposite(),
  fx.bilinearResolve(),
)
const display = render.compose(
  fx.bloom({ intensity: 0.105, spread: 0.81, levels: 6, steady: false }),
  render.extend(fx.toneMapping({ dither: false }), fx.toneCurve.agx()),
  fx.present(),
)
let tower: RenderWorld | undefined, basin: RenderWorld | undefined
function structure({ weight = 0.66, sunSide = 1, depthM = 0.004 }: ScanOptions) {
  const shaft = shaftDistance(weight),
    wave = sweep(shaft, 108)
  const wall = scanned(surface.of({ color: [0.08, 0.09, 0.1], roughness: 0.78 }), ice)
  const gain = M.input('survey.gain')
  const dial = lit(
    surface.with(paint, { alpha: M.clamp(M.multiply(1000, gain)) }),
    ice,
    M.add(M.multiply(190, gain), M.multiply(230, read('passed'))),
  )
  return {
    source: (tower ??= structureWorld(true)),
    proxy: 'atmosphere',
    signals: { ...wave, lines: contours(shaft, 0.256, wave.passed) },
    sun: {
      id: 'sun',
      kind: 'directional' as const,
      direction: [0.039 * sunSide, -1, 0.155] as Vec3,
      color: [0.92, 0.975, 1] as Vec3,
      illuminance: 9000,
      angularRadius: 0.048,
    },
    sky: { horizon: [360, 410, 460] as Vec3, zenith: [1100, 1250, 1410] as Vec3 },
    heights: [bindHeight('steel', { bounds: [-depthM, 0], widthM: 0.0005, maxEdgeM: 0.2 })],
    finishes: {
      basalt: wall,
      pier: wall,
      recess: wall,
      steel: scanned(surface.with(erode(paint, wear, depthM), { roughness: 0.65 }), ice),
      sill: scanned(metal, ice),
      deck: grate(1560, 34, 0.331),
      railMesh: grate(2510, 10, 0.449),
      sodium: lit(metal, amber, 1800),
      filament: lit(metal, amber, 5500),
      aperture: paint,
      scale: dial,
      minor: dial,
      beam: dial,
      relay: dial,
    },
  }
}
function desert({ radius = rangeMetres, sunSide = 1, seam = 6500, depthM = 0.004 }: ScanOptions) {
  // V8 versions differ in the last bits of transcendental functions. Both
  // hosts construct the same actual mesh and rock transforms before freezing.
  const source = (basin ??= desertWorld(true, Math.fround))
  const wave = sweep(ground, radius)
  const marks = source.instances.filter((i) => i.mesh === 'scale')
  const arrival = Object.fromEntries(
    marks.map(({ surface, position: [x, , z] }) => [surface, sweep(Math.hypot(x, z), radius).passed]),
  )
  const rulers = Object.fromEntries(
    marks.map((m) => [
      m.surface,
      ruler(m.surface, typeof m.scale === 'number' ? m.scale : (m.scale?.[1] ?? 1)),
    ]),
  )
  return {
    source,
    proxy: 'sky',
    signals: {
      ...wave,
      ...arrival,
      lines: contours(F.altitude(), 10.5, F.multiply(wave.passed, F.smooth(ground, 13, 27))),
    },
    sun: {
      id: 'sun',
      kind: 'directional' as const,
      direction: [-0.76 * sunSide, -0.24, 0.65] as Vec3,
      color: [1, 0.78, 0.52] as Vec3,
      illuminance: 22000,
      angularRadius: 0.038,
    },
    sky: { horizon: [1850, 1350, 900] as Vec3, zenith: [1160, 1020, 915] as Vec3 },
    heights: [bindHeight('obsidian', { bounds: [-depthM, 0], widthM: 0.0005, maxEdgeM: 0.25 })],
    finishes: {
      dunes: scanned(ash, amber),
      stone: scanned(paint, amber),
      obsidian: erode(paint, wear, depthM),
      seam: lit(metal, amber, seam),
      ...rulers,
    },
  }
}
function observation(shot: 0 | 1, options: ScanOptions) {
  const {
    detail = false,
    frame,
    time = frame === undefined ? 7.68 : frame / 24,
    travel = frame === undefined ? 0 : Math.sin((Math.PI * time) / 12),
    dx = 0,
    dy = 0,
    zoom = 1,
  } = options
  const size: UV = options.size ?? scanSizes[!shot ? 0 : detail ? 2 : 1]
  const camera = [structureCamera, desertCamera][shot](size[0] / size[1], dx, dy, zoom, travel, detail)
  return { size, camera: { ...camera, aperture: 2, iso: 120, shutter: 1 / 32 }, time, frame }
}

// The same immutable observation can also be displayed with parameterised light values.
// Keep the original film program and keys intact for the reference executor.
const bindings = new WeakMap<FixedFrame, Bindings>()
const seamMaterial = physicalMaterial('seam', lit(metal, amber, M.input('survey.seam')), {
  doubleSided: true,
})
export function rasterBindings(frame: FixedFrame): Bindings {
  const values = bindings.get(frame)
  if (!values) return {}
  const phase = (frame.time / 12) % 1
  const strength = Number(values.inputs?.['survey.gain'] ?? 1)
  const desert = !!values.materials
  const sweep = Array.from({ length: 8 }, (_, i) => {
    const angle = (i * Math.PI) / 4
    const radius = (desert ? rangeMetres : 108) * phase
    return {
      kind: 'point' as const,
      id: 'scan.' + i,
      position: [
        Math.cos(angle) * radius,
        desert ? 1.1 : 72,
        Math.sin(angle) * radius + (desert ? 0 : -60),
      ] as Vec3,
      color: desert ? amber : ice,
      range: desert ? 6 : 14,
      candela: strength * (desert ? 44 : 520) * Math.min(1, phase * 38, (1 - phase) * 7),
    }
  })
  return {
    ...values,
    lights: [...values.lights!, ...sweep],
    captureLights: values.lights!.map((light) => light.id),
  }
}
/** Hold only one frozen world per player. Sampling a new camera must not copy the terrain. */
export function scanPlayback() {
  let cached: { inputs: Record<string, unknown>; frozen: ReturnType<typeof scanFrame> } | undefined
  return (shot: 0 | 1, options: ScanOptions) => {
    const { frame, time, travel, dx, dy, zoom, shutter, size, ...world } = options
    const inputs = { ...world, shot, width: size?.[0], height: size?.[1] }
    if (
      frame !== undefined &&
      cached &&
      Object.keys(cached.inputs).length === Object.keys(inputs).length &&
      Object.entries(inputs).every(
        ([key, value]) => Object.hasOwn(cached!.inputs, key) && Object.is(cached!.inputs[key], value),
      )
    ) {
      const view = observation(shot, options)
      const moved = reframeFrame(cached.frozen, { camera: view.camera, time: view.time, frame, shutter })
      bindings.set(moved, bindings.get(cached.frozen)!)
      return moved
    }
    const frozen = scanFrame(shot, options)
    cached = { inputs, frozen }
    return frozen
  }
}

export function scanFrame(shot: 0 | 1, options: ScanOptions = {}) {
  const { size, camera, time, frame } = observation(shot, options)
  const { source, proxy, signals, finishes, heights, sky, sun } = [structure, desert][shot](options)
  const fields = Object.entries(signals).map(([name, value]) =>
    fx.declareField('survey.' + name, value, {
      slot: true,
      space: 'world',
      range: [0, 1.5],
      unit: '1',
      version: 1,
    }),
  )
  const materials = Object.entries(finishes).map(([id, coat]) =>
    physicalMaterial(id, coat, { doubleSided: true }),
  )
  const id = 'survey.' + source.id
  const scene = {
    size,
    camera,
    document: render.define(id, base, fields, materials, display),
    world: {
      ...source,
      id,
      revision: source.revision + 1,
      instances: source.instances.filter((i) => i.surface !== proxy),
      surfaces: materials.map((m) => ({
        id: m.id,
        program: m.id,
        ...(m.sets.includes('masked') && { alphaCutoff: 0.5 }),
      })),
      lights: [sun],
      environment: {
        'survey.gain': options.gain ?? 1,
        'survey.density': options.density ?? 1,
        'weather.dust': options.dust ?? 0.18,
      },
    },
  }
  const frozen = freezeFrame(scene, {
    time,
    frame,
    shutter: options.shutter,
    ...(options.focusM !== undefined && { lens: { sensorHeightM: 0.024, focusM: options.focusM } }),
    heights,
    sky,
    maxTriangles: options.maxTriangles,
  })
  const seam = options.seam ?? 6500
  const line = Array.from({ length: 8 }, (_, i) => {
    const y = 5.5 + 2.25 * i
    const q = Math.abs(y - 14.39) / (y > 14.39 ? 8.52 : 10.45)
    return {
      kind: 'point' as const,
      id: 'seam.' + i,
      position: [0, y, 2.34 - 2.08 * q] as Vec3,
      color: amber,
      range: 3,
      candela: 0.035 * seam,
    }
  })
  bindings.set(
    frozen,
    shot === 1
      ? {
          materials: [seamMaterial],
          inputs: { 'survey.seam': seam },
          immediate: ['survey.seam'],
          lights: [sun, ...line],
        }
      : { inputs: { 'survey.gain': options.gain ?? 1 }, lights: [sun] },
  )
  return frozen
}
