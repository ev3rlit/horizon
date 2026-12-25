import * as T from 'three/webgpu'
import { dot, float, mix, smoothstep, texture, vec2 } from 'three/tsl'
import type { Geometry } from '../../packages/engine/src/compile'
import type { World } from '../../packages/engine/src/world'
import { rockMatrix } from './rocks'
import type { readCrags } from './crags'
import { channelGrid, type Channel, type Obstacle, type RiverInput, type bakeFlow } from './river-field'

type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>

export function obstacle(g: T.BufferGeometry, matrix: T.Matrix4, scan = false): Obstacle {
  return {
    position: g.attributes.position.array as Float32Array,
    index: g.index!.array as Uint16Array | Uint32Array,
    matrix: matrix.elements.slice(),
    scan,
  }
}
export function riverObstacles(
  g: Channel,
  rocks: Geometry['rocks'],
  library?: ReturnType<typeof readCrags>,
) {
  const result: Obstacle[] = []
  if (!library) return result
  const transform = new T.Object3D()
  for (const stone of rocks) {
    const [x, y, z] = stone.center
    const r = Math.hypot(...stone.scale) / 2
    if (2 * r < 0.5 * g.pitch || y - r > g.level || y + r < g.level - 1) continue
    const a = (x - g.x) * g.dx + (z - g.z) * g.dz,
      b = (z - g.z) * g.dx - (x - g.x) * g.dz
    if (Math.abs(a) > (g.width * g.pitch) / 2 + r || Math.abs(b) > (g.height * g.pitch) / 2 + r) continue
    result.push(obstacle(library.shapes[library.index(stone)], rockMatrix(transform, stone)))
  }
  return result
}

type Result = ReturnType<typeof bakeFlow>
export function riverFlow(world: World) {
  const channel = channelGrid(world)
  if (!channel || !world.render.passes?.riverFlow) return
  const { x, z, dx, dz, width, height, pitch } = channel
  const axis = vec2(dx, dz),
    right = vec2(-dz, dx)
  const map = new T.DataTexture(null, width, height, T.RGBAFormat)
  map.name = 'Everlight river · velocity and wake'
  map.magFilter = map.minFilter = T.LinearFilter
  let closed = false,
    worker: Worker | undefined,
    finish: (() => void) | undefined
  let stats: Result['stats'] | undefined
  return {
    channel,
    get stats() {
      return stats
    },
    prepare(terrain: Geometry['terrain'], obstacles: Obstacle[]) {
      if (closed) return
      const { positions, indices, branches } = terrain
      const input: RiverInput = { channel, ground: { positions, indices, branches }, obstacles }
      return new Promise<void>((resolve, reject) => {
        finish = resolve
        const job = (worker = new Worker(new URL('./river.worker.ts', import.meta.url), {
          type: 'module',
        }))
        const fail = (message: string) => {
          job.terminate()
          reject(Error(message))
        }
        job.onerror = (e) => {
          e.preventDefault()
          fail(e.message)
        }
        job.onmessageerror = () => fail('물길 버퍼 수신 실패')
        job.onmessage = ({ data }: MessageEvent<Result & { error?: string }>) => {
          job.terminate()
          if (closed) return
          if (data.error) {
            fail(data.error)
            return
          }
          stats = data.stats
          map.image.data = data.bytes
          map.needsUpdate = true
          resolve()
        }
        job.postMessage(input)
      })
    },
    // The authored heading points downstream, the existing texture basis
    // upstream. Fade back to uniform advection for cross-channel headings
    // or at the atlas boundary. A reversal swaps the two wake channels.
    sample(point: V2, along: V2, across: V2, speed: Scalar) {
      const local = point.sub(vec2(x, z))
      const uv = vec2(dot(local, axis), dot(local, right))
        .div(vec2(width * pitch, height * pitch))
        .add(0.5)
      const cell = texture(map, uv)
      const alignment = dot(axis, along).negate()
      const edge = uv.min(uv.oneMinus())
      const influence = smoothstep(0, 0.085, edge.x.min(edge.y)).mul(
        smoothstep(0.2, 0.8, alignment.abs()),
      )
      const downstream = alignment.greaterThanEqual(0)
      const velocity = cell.rg.mul(255).sub(128).div(42)
      const drift = axis.mul(velocity.x).add(right.mul(velocity.y)).mul(downstream.select(-1, 1))
      const localSpeed = vec2(dot(along, drift), dot(across, drift))
      const advection = mix(vec2(1, 0), localSpeed, influence).mul(speed)
      const wake = downstream.select(cell.b, cell.a).mul(influence).mul(speed.min(1))
      return { advection, wake, influence }
    },
    dispose() {
      closed = true
      worker?.terminate()
      finish?.()
      map.dispose()
    },
  }
}

// Two half-cycle-offset samplers let moving detail follow a nonuniform
// velocity field without stretching indefinitely or jumping at a reset.
// Each layer has zero weight and zero weight derivative at its wrap.
export function currentSlopes(
  noise: T.Texture,
  p: V2,
  advection: V2,
  speed: Scalar,
  time: Scalar,
  wake: Scalar,
) {
  const lookup = (uv: V2) => texture(noise, uv).gb.sub(0.5)
  const warp = lookup(p.mul(vec2(0.0091, 0.0056)))
  const offset = warp.x.mul(0.33).add(warp.y.mul(0.23))
  const period = float(0.82)
  const clock = time.div(period).add(offset)
  const phase = clock.fract(),
    other = clock.add(0.5).fract()
  const weight = smoothstep(0, 1, phase.min(phase.oneMinus()).mul(2))
  // Transport the mean current continuously, resetting only the departure
  // from that velocity. Uniform reaches keep their energy and never loop
  // every 0.82 s. A stopped current has identical samples in both layers.
  const base = vec2(speed, 0)
  const delta = advection.sub(base)
  const moving = p.add(base.mul(time)).add(warp.mul(0.17))
  function slopes(t: Scalar) {
    const q = moving.add(delta.mul(t.sub(0.5).mul(period)))
    const turn = vec2(q.x.mul(0.83).sub(q.y.mul(0.56)), q.x.mul(0.56).add(q.y.mul(0.83)))
    const swell = lookup(q.mul(vec2(0.014, 0.0083)))
    const waves = lookup(turn.mul(vec2(0.041, 0.016)).add(swell.mul(0.0024)))
    const chop = lookup(q.mul(vec2(0.094, 0.052)).add(waves.mul(0.0039)))
    const crests = lookup(turn.mul(vec2(0.21, 0.083)).add(chop.mul(0.0055)))
    return swell
      .mul(0.56)
      .add(waves.mul(0.68))
      .add(chop.mul(wake.mul(0.9).add(0.51)))
      .add(crests.mul(0.36))
  }
  const a = slopes(phase),
    b = slopes(other)
  const energy = mix(
    float(1),
    weight.pow2().add(weight.oneMinus().pow2()).sqrt(),
    smoothstep(0.02, 0.45, delta.length()),
  )
  return mix(b, a, weight).div(energy)
}
