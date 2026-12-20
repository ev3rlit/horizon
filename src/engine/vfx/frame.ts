import { freeze } from '../declarations.js'
import { canonical } from '../interval.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import { animationTick } from '../animation/track.js'
import { emit, type Launch } from './emitter.js'
import type { Batch, LayerLayout } from './plan.js'
import type { Emission, Shape, Vector } from './schema.js'

export type Particle = Readonly<{ position: Vector; velocity: Vector }>
export type VisibleLayer = Readonly<{
  id: string
  shape: Shape
  color: string
  age: number
  radius: number
  opacity: number
  points: readonly Particle[]
}>
export type LayerSample = Pick<VisibleLayer, 'id' | 'age' | 'radius' | 'opacity'> &
  Readonly<{ count: number }>
export type VfxProfile = Readonly<{ time: number; layers: readonly LayerSample[] }>
export type VfxFrame = Readonly<{
  space: Emission['space']
  normal: Vector
  time: number
  layers: readonly VisibleLayer[]
}>
/** Positions and velocities use xyz triples per slot. An age of -1 means
 * inactive. Radius, opacity and age are shared by a layer's entire batch. */
export type VfxBuffer = Readonly<{
  ages: Float64Array
  radii: Float64Array
  opacities: Float64Array
  positions: Float64Array
  velocities: Float64Array
}>
export type VfxInstance = Readonly<{
  input: Emission
  normal: Vector
  read(time: number): Result<VfxFrame>
  readInto(target: VfxBuffer, time: number): Result<VfxBuffer>
}>
function allocate(capacity: number, count: number) {
  const packed = new Float64Array(Math.max(1, 6 * capacity + 3 * count))
  let offset = 0
  function column(length: number) {
    const start = offset
    offset += length
    return packed.subarray(start, offset)
  }
  const buffer = Object.freeze({
    positions: column(3 * capacity),
    velocities: column(3 * capacity),
    ages: column(count).fill(-1),
    radii: column(count),
    opacities: column(count),
  })
  return { buffer, packed }
}
function frameTick(time: number) {
  const tick = animationTick(time)
  if (tick === undefined) throw new EngineFault(issue('vfx.time', { kind: 'rejection', path: ['time'] }))
  return tick
}

function ageAt(b: Batch, tick: number) {
  return tick < b.start || tick >= b.end ? -1 : tick - b.start
}

/** Motion and launch inputs are independent of the authored envelopes.
 * Sampling them should not generate velocities or alter a simulation buffer. */
function profile(batches: Batch[], time: number) {
  const tick = frameTick(time)
  const layers: LayerSample[] = []
  for (const b of batches) {
    const elapsed = ageAt(b, tick)
    if (elapsed < 0) continue
    layers.push({
      id: b.id,
      count: b.count,
      age: elapsed / 1e6,
      radius: b.radius(elapsed),
      opacity: b.opacity(elapsed),
    })
  }
  return freeze({ time: canonical(tick / 1e6), layers })
}

function evaluate(batches: Batch[], launch: Launch, time: number, target: VfxBuffer) {
  const tick = frameTick(time)
  const {
    data: { position },
    initial,
  } = launch
  const { positions: p, velocities: v, ages, radii, opacities } = target
  for (let row = 0; row < batches.length; row++) {
    const b = batches[row]
    const first = 3 * b.offset,
      end = first + 3 * b.count
    const elapsed = ageAt(b, tick)
    if (elapsed < 0) {
      if (ages[row] >= 0) {
        ages[row] = -1
        radii[row] = opacities[row] = 0
        p.fill(0, first, end)
        v.fill(0, first, end)
      }
      continue
    }
    const t = elapsed / 1e6
    ages[row] = t
    radii[row] = b.radius(elapsed)
    opacities[row] = b.opacity(elapsed)
    const dv = (b.motion?.acceleration ?? 0) * t
    for (let i = first; i < end; i += 3) {
      const vx = initial[i],
        vy = initial[i + 1],
        vz = initial[i + 2]
      v[i] = canonical(vx)
      v[i + 1] = canonical(vy + dv)
      v[i + 2] = canonical(vz)
      p[i] = canonical(position[0] + vx * t)
      p[i + 1] = canonical(position[1] + (vy + 0.5 * dv) * t)
      p[i + 2] = canonical(position[2] + vz * t)
      if (
        !Number.isFinite(p[i]) ||
        !Number.isFinite(p[i + 1]) ||
        !Number.isFinite(p[i + 2]) ||
        !Number.isFinite(v[i + 1])
      )
        throw new EngineFault(
          issue('math.nonFinite', {
            kind: 'rejection',
            path: [...b.source, 'motion'],
            context: { layer: b.id, index: (i - first) / 3, time },
          }),
        )
    }
  }
  return canonical(tick / 1e6)
}
function triple(data: Float64Array, i: number): Vector {
  return [data[i], data[i + 1], data[i + 2]]
}
function materialize(layout: LayerLayout[], launch: Launch, time: number, buffer: VfxBuffer): VfxFrame {
  const layers: VisibleLayer[] = []
  for (const [i, { id, shape, color, offset, count }] of layout.entries()) {
    const age = buffer.ages[i]
    if (age < 0) continue
    const points: Particle[] = []
    for (let j = 3 * offset; j < 3 * (offset + count); j += 3)
      points.push({ position: triple(buffer.positions, j), velocity: triple(buffer.velocities, j) })
    layers.push({ id, shape, color, age, radius: buffer.radii[i], opacity: buffer.opacities[i], points })
  }
  return freeze({ time, space: launch.data.space, normal: launch.normal, layers })
}

export function sampler(batches: Batch[], layers: LayerLayout[], capacity: number) {
  const scratch = allocate(capacity, layers.length)
  const outputs = new WeakMap<VfxBuffer, Float64Array>()
  function createBuffer() {
    const { buffer, packed } = allocate(capacity, layers.length)
    outputs.set(buffer, packed)
    return buffer
  }
  function instance(input: Emission): VfxInstance {
    const launch = emit(input, batches, capacity)
    function read(time: number) {
      return attempt(
        () => {
          const at = evaluate(batches, launch, time, scratch.buffer)
          return materialize(layers, launch, at, scratch.buffer)
        },
        'runtime',
        'vfx.frame',
      )
    }
    function readInto(target: VfxBuffer, time: number) {
      return attempt(
        () => {
          const output = outputs.get(target)
          if (!output?.length)
            throw new EngineFault(issue('vfx.buffer', { kind: 'rejection', path: ['buffer'] }))
          evaluate(batches, launch, time, scratch.buffer)
          output.set(scratch.packed)
          return target
        },
        'runtime',
        'vfx.frame',
      )
    }
    return freeze({ input: launch.data, normal: launch.normal, read, readInto })
  }
  const spawn = (input: Emission) => attempt(() => instance(input), 'runtime', 'vfx.spawn')
  const sample = (time: number) => attempt(() => profile(batches, time), 'runtime', 'vfx.profile')
  return { spawn, createBuffer, sample }
}
