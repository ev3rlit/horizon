import { fail } from '../../ir/fault'
import { rotate } from '../../scene/math'
import type { ViewCamera } from '../../scene/types'
import { nativeSize } from '../native'

export interface ReconstructionInput {
  width: number
  height: number
  /** Missing or zero disables the corresponding pass in a linked plan. */
  frames?: number
  iterations?: number
  prevCamera?: ViewCamera
  stationary?: boolean
  reactive?: Uint8Array
  cut?: boolean
  nativeResolve?: boolean
}

export type FrameState = Required<
  Pick<
    ReconstructionInput,
    'width' | 'height' | 'frames' | 'iterations' | 'stationary' | 'nativeResolve'
  >
>

export function frameState(input: ReconstructionInput): FrameState {
  const { width, height, frames = 0, iterations = 0, stationary = false, nativeResolve = false } = input
  nativeSize(width, height)
  for (const [name, value, max] of [
    ['frames', frames, 32],
    ['iterations', iterations, 5],
  ] as const) {
    if (!Number.isInteger(value) || value < 0 || value > max)
      fail('trace.policy', ['output', name], 'Invalid reconstruction budget', { value, max })
  }
  if (input.reactive && input.reactive.length !== width * height)
    fail('trace.guide', ['output', 'reactive'], 'Incomplete reactive mask')
  if (nativeResolve && !frames)
    fail('trace.policy', ['output', 'nativeResolve'], 'Native resolve needs temporal reconstruction')
  return { width, height, frames, iterations, stationary, nativeResolve }
}

// The previous observation is borrowed only for an uninterrupted view. A cut
// can still reuse its allocation without making its contents visible.
export function parameters(input: ReconstructionInput, state: FrameState, prior?: FrameState) {
  const { width, height, frames, iterations, stationary, nativeResolve } = state
  const valid =
    !input.cut &&
    frames > 1 &&
    !!prior &&
    prior.width === width &&
    prior.height === height &&
    prior.frames === frames &&
    prior.nativeResolve === nativeResolve &&
    (!!input.prevCamera || stationary)
  const average = stationary && iterations > 0 && frames > 0
  const resolved = valid && average && prior?.stationary && prior.iterations === iterations
  const data = new Float32Array(28)
  data.set([
    width,
    height,
    frames,
    Number(valid),
    Number(stationary),
    Number(nativeResolve),
    Number(!!input.reactive),
    Number(average),
    Number(!!resolved),
    0,
    0,
    0,
  ])
  const camera = input.prevCamera
  if (camera && valid && !stationary) {
    const ortho = camera.projection === 'orthographic'
    const scale = height / (ortho ? camera.height : 2 * Math.tan(camera.fov / 2))
    data.set(
      [
        ...camera.position,
        camera.near,
        ...rotate(camera.rotation, [1, 0, 0]),
        scale,
        ...rotate(camera.rotation, [0, 1, 0]),
        Number(ortho),
        ...rotate(camera.rotation, [0, 0, -1]),
        ortho ? camera.far : 0,
      ],
      12,
    )
    if (!data.every(Number.isFinite) || !(scale > 0))
      fail('trace.guide', ['output', 'prevCamera'], 'Invalid reprojection camera')
  }
  return data
}

/** Each lease owns a distinct output. Scratch can be shared because commands
 * using a pool are ordered on one queue. A failed submission can discard its
 * unpublished lease without touching any previously published frame. */
export function leases<T>(allocate: () => T, release: () => void) {
  const free: T[] = []
  let count = 0
  return () => {
    const slot = free.pop() ?? allocate()
    count++
    let disposed = false
    return {
      slot,
      dispose() {
        if (disposed) return
        disposed = true
        free.push(slot)
        if (--count === 0) {
          free.length = 0
          release()
        }
      },
    }
  }
}
