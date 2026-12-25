import type { ViewCamera } from '../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import {
  Fn,
  Loop,
  float,
  instanceIndex,
  normalize,
  renderGroup,
  screenUV,
  smoothstep,
  texture3D,
  textureStore,
  uint,
  uniform,
  uvec3,
  vec3,
  vec4,
} from 'three/tsl'
import type { Frame } from '../../packages/engine/src/time'

type Scalar = T.Node<'float'>
const width = 160,
  height = 80,
  depth = 64
export const mistLimit = 14600
const step = mistLimit / (depth - 1) ** 2

// The camera stays upright, so all horizontal rays lie on a single row.
// Concentrate rows there, especially for thin layers. The two views share
// this horizon. Fade back to uniform spacing when it leaves the screen.
// f(s) = s/(1+k|s|), inverse f(t) = t/(1-k|t|).
export function fogRows(forwardY: number, upY: number, radius: number) {
  const horizon = 0.5 * (1 + forwardY / Math.max(0.0001, upY))
  const center = Math.max(0, Math.min(1, horizon))
  const k = Math.min(180 / radius, 8) * Math.max(0, 1 - 2 * Math.abs(horizon - center))
  const map = (s: number) => s / (1 + k * Math.abs(s))
  const lower = map(-center)
  return [center, k, lower, map(1 - center) - lower] as const
}

// One GPU invocation per ray. Accumulate two optical distances (total and
// sunlit) up to each slice boundary. RG holds the main view, BA its mirror.
// One 6.25 MiB RGBA16F volume per stage, independent of output resolution.
export function valleyFog(
  gpu: T.WebGPURenderer,
  reflected: boolean,
  sample: (q: T.Node<'vec3'>) => T.Node<'vec4'>,
) {
  const field = new T.Storage3DTexture(width, height, depth)
  field.type = T.HalfFloatType
  field.name = 'Valley mist'
  const target = new T.StorageTexture3DNode(field)
  const start = uniform(new T.Vector3())
  const forward = uniform(new T.Vector3())
  const right = uniform(new T.Vector3())
  const up = uniform(new T.Vector3())
  const parallel = uniform(0)
  const warp = uniform(new T.Vector4())
  const mirror = uniform(0)
    .setGroup(renderGroup)
    .onRenderUpdate(({ camera }) => (camera?.name === 'reflection' ? 1 : 0))
  const program = Fn(() => {
    const x = instanceIndex.mod(uint(width)),
      y = instanceIndex.div(uint(width))
    const sx = float(x)
      .add(0.5)
      .mul(2 / width)
      .sub(1)
    const t = float(y).add(0.5).div(height).mul(warp.w).add(warp.z)
    const row = warp.x.add(t.div(warp.y.mul(t.abs()).oneMinus()))
    const sy = row.mul(2).oneMinus()
    const offset = right.mul(sx).add(up.mul(sy))
    const eye = start.add(offset.mul(parallel)).toVar()
    const ray = normalize(forward.add(offset.mul(parallel.oneMinus()))).toVar()
    const sum = vec4(0).toVar()
    textureStore(target, uvec3(x, y, 0), sum)
    // Quadratic radial spacing gives extra resolution next to the river.
    // Keep two deterministic midpoint samples per interval, no history.
    Loop({ start: 1, end: depth, type: 'uint' }, ({ i }) => {
      const z = float(i)
      const ds = z
        .mul(2)
        .sub(1)
        .mul(step * 0.5)
      const end = z.mul(z).mul(step)
      // Emit both taps inline. Nested TSL loops in r187 both name their
      // index "i", which can shadow a deferred expression for the slice.
      for (const tap of [1.5, 0.5]) {
        const d = end.sub(ds.mul(tap)).toVar()
        const weight = smoothstep(10200, mistLimit, d).oneMinus().mul(ds)
        sum.addAssign(sample(eye.add(ray.mul(d))).mul(weight))
      }
      textureStore(target, uvec3(x, y, i), sum)
    })
  })()
    .compute(width * height)
    .setName('Valley mist')
  let inputs: number[] | undefined
  return {
    integrate(distance: Scalar) {
      // The mirror camera reverses screen X. Apply that flip on lookup so
      // both integrals can share horizontal weather samples in the kernel.
      const water = mirror.greaterThan(0)
      const x = reflected ? water.select(screenUV.x.oneMinus(), screenUV.x) : screenUV.x
      const dy = screenUV.y.sub(warp.x)
      const y = dy.div(warp.y.mul(dy.abs()).add(1)).sub(warp.z).div(warp.w)
      // Interpolate by physical length inside a slice, including slice zero.
      const scaled = distance.min(mistLimit).div(step)
      const cell = scaled.sqrt().floor()
      const fraction = scaled.sub(cell.mul(cell)).div(cell.mul(2).add(1))
      const z = cell.add(fraction).add(0.5).div(depth)
      const sums = texture3D(field, vec3(x, y, z)).level(float(0))
      return reflected ? water.select(sums.zw, sums.xy) : sums.xy
    },
    update(frame: Frame, camera: ViewCamera, weather: readonly number[]) {
      const { mist, pose } = frame
      const e = camera.projectionMatrix.elements
      const next = [
        ...weather,
        ...camera.quaternion.toArray(),
        e[0],
        e[5],
        e[8],
        e[9],
        mist.height,
        mist.radius,
      ]
      if (inputs?.every((v, i) => v === next[i])) return
      start.value.fromArray(pose.eye)
      right.value
        .set(1, 0, 0)
        .applyQuaternion(camera.quaternion)
        .multiplyScalar(1 / e[0])
      up.value
        .set(0, 1, 0)
        .applyQuaternion(camera.quaternion)
        .multiplyScalar(1 / e[5])
      forward.value
        .set(0, 0, -1)
        .applyQuaternion(camera.quaternion)
        .addScaledVector(right.value, e[8])
        .addScaledVector(up.value, e[9])
      parallel.value = 'top' in camera ? 1 : 0
      if (parallel.value) warp.value.set(0, 0, 0, 1)
      else warp.value.set(...fogRows(forward.value.y, up.value.y, mist.radius))
      inputs = undefined
      gpu.compute(program)
      inputs = next
    },
    dispose() {
      program.dispose()
      field.dispose()
    },
  }
}
