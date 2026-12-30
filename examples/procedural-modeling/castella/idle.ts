import { curve, type Curve } from 'everlight-engine/curves'
import { time } from 'everlight-engine/time'
import { axisRotation, rotate, type Mesh, type Vec3 } from '@everlight/rendering/host'
import type { Exhibit } from '../studio'
import { bindEyelids } from './eyelids'
import { earFlex } from './temples'

// Each gesture has its own cadence. Keys are seconds and a signed fraction of travel.
const gesture = (...keys: [number, number][]) => curve.hermite(keys.map(([x, y]) => ({ x, y })))
const close = gesture([0, 0], [0.095, 1], [0.16, 1], [0.334, 0])
const listen = gesture([0, 0], [0.29, 0.46], [0.61, 0.35], [0.73, -0.84], [0.95, 0.16], [1.31, 0])
const flick = gesture([0, 0], [0.115, -1], [0.316, 0.36], [0.57, 0])
const swish = gesture([0, 0], [0.26, 0.32], [0.78, -1], [1.39, 0.45], [1.93, -0.15], [2.49, 0])
const beat = (t: number, period: number, clip: Curve, ...starts: number[]) =>
  starts.reduce((value, start) => value + curve.sample(clip, time.loop(t - start, period)), 0)

export function idleAt(t: number) {
  const tail = (delay: number) =>
    beat(t - delay, 9.7, swish, 1.62) - 0.75 * beat(t - delay, 9.7, swish, 6.24)
  return {
    blink: beat(t, 11.72, close, 1.12, 4.51, 4.945, 8.83),
    left: beat(t, 8.36, listen, 0.28) + beat(t, 8.36, flick, 5.82),
    right: beat(t, 9.18, flick, 0.89, 7.57) + beat(t, 9.18, listen, 3.86),
    base: tail(0),
    middle: tail(0.12),
    tip: tail(0.25),
  }
}

type Pose = ReturnType<typeof idleAt>
type Joint = {
  pivot: Vec3
  weight: (x: number, y: number) => number
  angle: (p: Pose) => number
  axis: Vec3
}
const ramp = (fraction: number) => Math.max(0, Math.min(1, fraction))
// Apply distal rotations first. The brush and the shaft use the same joints
// and weights at their overlap, including on the low-density preview mesh.
const tail: Joint[] = [
  {
    pivot: [0.096, 0.55, 0.581],
    weight: (_, y) => ramp((0.61 - y) / 0.13),
    angle: (p) => p.tip * 0.49,
    axis: [-0.26, 0, 1],
  },
  {
    pivot: [0.041, 0.74, 0.55],
    weight: (_, y) => ramp((0.83 - y) / 0.18),
    angle: (p) => p.middle * 0.38,
    axis: [-0.1, 0, 1],
  },
  {
    pivot: [0, 0.932, 0.478],
    weight: (_, y) => ramp((0.932 - y) / 0.095),
    angle: (p) => p.base * 0.41,
    axis: [-0.1, 0, 1],
  },
]
function ears(neckLength: number): Joint[] {
  return [-1, 1].flatMap((side) => {
    const pivot: Vec3 = [side * 0.168, 1.748 + (neckLength - 565) / 1000, -0.532]
    const weight = (x: number) => ramp((side * x - 0.14) / 0.066)
    const signal = (p: Pose) => side * (side < 0 ? p.left : p.right)
    return [
      { pivot, weight, angle: (p) => 0.53 * signal(p), axis: [0, 0, 1] },
      { pivot, weight, angle: (p) => 0.42 * signal(p), axis: [0, 1, 0] },
    ] as Joint[]
  })
}

function bindJoints(mesh: Mesh, joints: Joint[]) {
  const bindings = joints.map(({ pivot, weight, angle, axis }) => {
    const influence = Float32Array.from(
      { length: mesh.positions.length / 3 },
      (_, i) => weight(mesh.positions[3 * i], mesh.positions[3 * i + 1]) * earFlex(mesh, i),
    )
    return { pivot, influence, angle, axis }
  })
  return (pose: Pose) => {
    if (!bindings.some((j) => j.angle(pose) !== 0)) return mesh
    const positions = mesh.positions.slice(),
      normals = mesh.normals.slice(),
      tangents = mesh.tangents?.slice()
    for (const { pivot, influence, angle, axis } of bindings) {
      const rad = angle(pose)
      if (!rad) continue
      const q = axisRotation(axis, rad)
      const x = rotate(q, [1, 0, 0]),
        y = rotate(q, [0, 1, 0]),
        z = rotate(q, [0, 0, 1])
      const transform = (v: Float32Array, i: number, w: number, origin?: Vec3) => {
        const a = v[i] - (origin?.[0] ?? 0),
          b = v[i + 1] - (origin?.[1] ?? 0),
          c = v[i + 2] - (origin?.[2] ?? 0)
        v[i] += w * (a * x[0] + b * y[0] + c * z[0] - a)
        v[i + 1] += w * (a * x[1] + b * y[1] + c * z[1] - b)
        v[i + 2] += w * (a * x[2] + b * y[2] + c * z[2] - c)
      }
      for (let i = 0; i < influence.length; i++) {
        const w = influence[i]
        if (!w) continue
        transform(positions, 3 * i, w, pivot)
        transform(normals, 3 * i, w)
        if (tangents) transform(tangents, 4 * i, w)
      }
    }
    return { ...mesh, positions, normals, tangents, upload: 'immediate' as const }
  }
}

// Bind once per accepted geometry. Only the render view owns the posed meshes.
export function castellaMotion(meshes: readonly Mesh[], { dimensions }: Exhibit) {
  const animated = new Map<number, (pose: Pose) => Mesh>()
  meshes.forEach((mesh, i) => {
    if (mesh.id === 'ears_velvet' || mesh.id === 'ears_velvet_fringe')
      animated.set(i, bindJoints(mesh, ears(dimensions.neckLength)))
    else if (mesh.id === 'tail_honey' || mesh.id === 'tail_tuft') animated.set(i, bindJoints(mesh, tail))
    else {
      const lids = bindEyelids(mesh, dimensions.neckLength, dimensions.eyeSize)
      if (lids) animated.set(i, (pose) => lids(pose.blink))
    }
  })
  if (!animated.size) return
  return (seconds: number) => {
    const pose = idleAt(seconds)
    let next: Mesh[] | undefined
    for (const [i, apply] of animated) {
      const mesh = apply(pose)
      if (mesh !== meshes[i]) (next ??= meshes.slice())[i] = mesh
    }
    return next ?? meshes
  }
}
