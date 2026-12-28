import { cameraValues, projectPoint } from '../../scene/camera'
import { same } from '../../ir/data'
import { fail } from '../../ir/fault'
import type { Bounds } from '../space/hierarchy'
import type { Eye, Request } from './types'

/** CPU proof for pre-resident occluders. Zero is a hole in reversed depth. A mask
 * entry of 1 certifies full coverage. Partial and invalid samples cannot cull. */
export function farDepthProof(request: Request, eye: Eye, depth: Float32Array, complete: Uint8Array) {
  const [width, height] = eye.size
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    depth.length !== width * height ||
    depth.length !== complete.length
  )
    fail('farCoverage', ['depth'], 'Provide depth and coverage at native size.')
  const identity = structuredClone({
    seq: request.seq,
    publication: request.publication,
    deviceGeneration: request.deviceGeneration,
    eye,
  })
  const { values } = cameraValues(eye.camera, {
    render: eye.size,
    output: eye.size,
    frame: 0,
    time: request.time,
    delta: request.delta,
    previous: null,
    jitter: false,
  })
  const levels: { width: number; height: number; values: Float32Array }[] = []
  let base = new Float32Array(depth.length)
  for (let i = 0; i < depth.length; i++)
    if (complete[i] === 1 && depth[i] > 0 && depth[i] <= 1) base[i] = depth[i]
  let w = width,
    h = height
  while (true) {
    levels.push({ width: w, height: h, values: base })
    if (w === 1 && h === 1) break
    const cols = Math.ceil(w / 2),
      rows = Math.ceil(h / 2)
    const next = new Float32Array(cols * rows)
    for (let y = 0; y < h; y += 2)
      for (let x = 0; x < w; x += 2) {
        const x1 = Math.min(w - 1, x + 1),
          y1 = Math.min(h - 1, y + 1)
        next[(y >> 1) * cols + (x >> 1)] = Math.min(
          base[y * w + x],
          base[y * w + x1],
          base[y1 * w + x],
          base[y1 * w + x1],
        )
      }
    base = next
    w = cols
    h = rows
  }
  function hidden({ center, radius }: Bounds) {
    if (!Number.isFinite(radius) || radius < 0 || !center.every(Number.isFinite)) return false
    let left = width,
      top = height,
      right = -1,
      bottom = -1,
      nearest = 0
    for (let n = 0; n < 8; n++) {
      const r = radius + 0.001
      const {
        uv,
        depth: z,
        w,
      } = projectPoint(values, [
        center[0] + (n & 1 ? r : -r),
        center[1] + (n & 2 ? r : -r),
        center[2] + (n & 4 ? r : -r),
      ])
      if (w <= 0 || !Number.isFinite(z) || z <= 0 || z >= 0.99999) return false
      nearest = Math.max(nearest, z)
      // The depth buffer may have sub-pixel jitter either side of the unjittered box.
      left = Math.min(left, Math.floor(uv[0] * width - 1))
      top = Math.min(top, Math.floor(uv[1] * height - 1))
      right = Math.max(right, Math.floor(uv[0] * width + 1))
      bottom = Math.max(bottom, Math.floor(uv[1] * height + 1))
    }
    if (left < 0 || top < 0 || right >= width || bottom >= height) return false
    let level = 0
    while (right - left > 1 || bottom - top > 1) {
      level++
      left >>= 1
      right >>= 1
      top >>= 1
      bottom >>= 1
    }
    const { width: stride, values: a } = levels[level]
    const farthest = Math.min(
      a[top * stride + left],
      a[top * stride + right],
      a[bottom * stride + left],
      a[bottom * stride + right],
    )
    return nearest * 1.00001 + 1e-7 < farthest
  }
  return (r: Request, e: Eye) => ({
    occluded: same(identity, {
      seq: r.seq,
      publication: r.publication,
      deviceGeneration: r.deviceGeneration,
      eye: e,
    })
      ? hidden
      : () => false,
  })
}
