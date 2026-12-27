import {
  boxMesh,
  sphereMesh,
  cylinderMesh,
  latheMesh,
  displacedSphereMesh,
  axisRotation,
  multiplyQuaternions,
} from '@everlight/rendering/host'
import type { Vec3, Quaternion, Instance, Surface, Mesh } from './spec'
export function rng(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export function mat(id: string, hex: string, roughness = 0.7, metallic = 0, emissive?: Vec3): Surface {
  const c = parseInt(hex.replace(/^#/, ''), 16)
  const lin = (n: number) => {
    const v = (n & 255) / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  return {
    id,
    program: emissive ? 'glow' : 'standard',
    baseColor: [lin(c >> 16), lin(c >> 8), lin(c), 1],
    roughness,
    metallic,
    ...(emissive ? { emissive } : {}),
  }
}
export function obj(
  id: string,
  mesh: string,
  surface: string,
  position: Vec3,
  scale: Vec3 | number = 1,
  rotation?: Quaternion,
): Instance {
  return { id, mesh, surface, position, scale, ...(rotation ? { rotation } : {}) }
}
export const rot = (yaw = 0, pitch = 0, roll = 0) =>
  multiplyQuaternions(
    axisRotation([0, 1, 0], yaw),
    multiplyQuaternions(axisRotation([1, 0, 0], pitch), axisRotation([0, 0, 1], roll)),
  )
export function beam(id: string, surface: string, a: Vec3, b: Vec3, width: number) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2]
  const l = Math.hypot(x, y, z)
  return obj(
    id,
    'box',
    surface,
    [a[0] + x / 2, a[1] + y / 2, a[2] + z / 2],
    [width, width, Math.max(1e-5, l)],
    rot(Math.atan2(x, z), -Math.atan2(y, Math.hypot(x, z))),
  )
}
let primitives: Mesh[]
export function shapes() {
  return (primitives ??= [
    boxMesh('box'),
    sphereMesh('sphere', { segments: 40 }),
    cylinderMesh('cylinder'),
    latheMesh('cone', {
      points: [
        [0, -0.5],
        [0.5, -0.5],
        [0, 0.5],
      ],
      segments: 12,
    }),
    displacedSphereMesh('rock', { seed: 31, detail: 3, amplitude: 0.27, cuts: { count: 5 } }),
  ])
}
