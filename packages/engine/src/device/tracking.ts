import { adapter, type AdapterOptions } from './adapter.js'
import { catalog } from './builtins.js'
import { type Result, err, issue, ok } from '../result.js'

export interface Pose {
  readonly position: readonly [number, number, number]
  readonly rotation: readonly [number, number, number, number]
}
type Coordinates = { readonly x: number; readonly y: number; readonly z: number }
/** A structural subset of the result of XRFrame.getPose. */
export interface SpatialPose {
  readonly transform: {
    readonly position: Coordinates
    readonly orientation: Coordinates & { readonly w: number }
  }
}

/** Pair positions and orientations from one reference space. Demand a new epoch after loss. */
export function tracking(options: Omit<AdapterOptions, 'catalog'>) {
  let origin: string | undefined, stream: ReturnType<typeof adapter> | undefined
  let epoch = options.sourceEpoch,
    closed = false,
    last = -1
  function lose(atUs: number) {
    stream?.close(atUs)
    stream = undefined
  }
  function pose(atUs: number, reference: string, value: Pose | null): Result<number> {
    if (closed) return err(issue('input.generation'))
    if (!Number.isSafeInteger(atUs) || atUs < 0 || atUs < last) return err(issue('input.order'))
    last = atUs
    if (reference !== origin || !value) lose(atUs)
    origin = reference
    if (value === null) return ok(0)
    stream ??= adapter({ ...options, catalog, sourceEpoch: epoch++ })
    const result = stream.submit('xr.Pose', value, atUs)
    if (!result.ok) {
      lose(atUs)
      return result
    }
    stream.submit('xr.Position', value.position, atUs)
    stream.submit('xr.Rotation', value.rotation, atUs)
    return ok(3)
  }
  return Object.freeze({
    pose,
    frame(atUs: number, reference: string, sample: SpatialPose | null) {
      if (!sample) return pose(atUs, reference, null)
      const { position: p, orientation: q } = sample.transform
      return pose(atUs, reference, { position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] })
    },
    close(atUs: number) {
      closed = true
      lose(atUs)
    },
  })
}
