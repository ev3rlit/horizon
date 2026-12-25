import * as T from 'three/webgpu'
import {
  attribute,
  color,
  dot,
  float,
  mix,
  positionGeometry,
  smoothstep,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { hash } from '../../packages/engine/src/terrain'
import { leafCurveDistance } from './alpine-herbs'
import { SurfaceMaterial } from './surface-buffer'
import type { turfMaterial } from './turf-material'

// Dried blades pinned to the moss. A short straw broken at a node and
// three longer arched ribbons share a root. Geometry is in metres.
export function fallenBlades() {
  const xyz: number[] = [],
    coord: number[] = [],
    faces: number[] = []
  for (let i = 0; i < 4; i++) {
    const rnd = (k: number) => hash(i, k, 341)
    const length = [0.167, 0.101, 0.224, 0.143][i]
    const x = Math.cos(i * 2.4),
      z = Math.sin(i * 2.4)
    const width = 0.0018 + 0.0014 * rnd(1)
    const kink = 0.34 + 0.32 * rnd(2)
    const offset = 0.043 + 0.103 * rnd(3)
    const curve = 0.012 + 0.032 * rnd(4)
    const phase = rnd(5) * Math.PI
    for (let j = 0; j <= 8; j++) {
      const t = j / 8
      const r = offset + t * length
      const lateral =
        curve * (Math.sin(t * 3.4 + phase) - Math.sin(phase)) +
        Math.max(t - kink, 0) * (i === 1 ? -0.085 : 0.067)
      const roll = Math.sin(t * 5 + phase) * 0.94
      const arch = Math.sin(t * Math.PI) * (0.007 + 0.009 * rnd(6)) + Math.max(0, t - 0.7) ** 2 * 0.074
      const w = width * (1 - 0.34 * t) * (i === 1 ? 1 : 1 - 0.94 * t ** 4)
      const start = xyz.length / 3
      for (const side of [-1, 1]) {
        const across = lateral + w * side * Math.cos(roll)
        xyz.push(x * r - z * across, arch + side * w * Math.sin(roll) - 0.004, z * r + x * across)
        coord.push(side, t, i)
      }
      if (j) faces.push(start - 2, start - 1, start, start, start - 1, start + 1)
    }
  }
  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  const coords = new T.InterleavedBuffer(new Float32Array(coord), 3)
  geometry.setAttribute('uv', new T.InterleavedBufferAttribute(coords, 2, 0))
  geometry.setAttribute('bladeIndex', new T.InterleavedBufferAttribute(coords, 1, 2))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>
export function litterMaterial(
  turf: ReturnType<typeof turfMaterial>,
  eye: V3,
  height: Scalar,
  sun: V3,
  light: V3,
  sky: V3,
  irradiance: Scalar,
  visibility: Scalar,
) {
  const m = new SurfaceMaterial('grass', visibility, 1)
  m.side = T.DoubleSide
  const root = attribute('stemRoot', 'vec4'),
    traits = attribute('stemTraits', 'vec4'),
    family = attribute('stemGrade', 'vec4')
  const index = attribute('bladeIndex', 'float')
  const seed = traits.w.add(index.mul(0.397)).add(traits.z.mul(3.1)).fract()
  const turn = traits.z.mul(5.4).add(index.mul(traits.w)).add(family.w.mul(8.7))
  const c = turn.cos(),
    s = turn.sin()
  const loc = positionGeometry
  const near = smoothstep(1.85, leafCurveDistance, root.xyz.sub(eye).length()).oneMinus()
  const radius = height.mul(5.26).clamp(0.4, 1.22).mul(traits.w.mul(0.45).add(0.63))
  const offset = vec2(loc.x.mul(c).sub(loc.z.mul(s)), loc.x.mul(s).add(loc.z.mul(c))).mul(radius)
  // Trace the same displaced surface used by the moss rather than tilting
  // the whole blade on a single plane. Only root grade is extrapolated.
  const position = root.xyz.add(vec3(offset.x, dot(family.xy, offset), offset.y))
  const bed = turf.litterBed(position, root.w)
  const available = smoothstep(0.16, 0.54, bed.mass).mul(near)
  const decay = family.w.mul(0.27).add(seed.mul(0.64)).add(bed.dry.mul(0.29))
  const visible = available.mul(smoothstep(0.24, 0.48, decay))
  const y = bed.lift.add(loc.y.mul(radius)).sub(visible.oneMinus().mul(0.048))
  // Collapse below the bed before leaving the curved batch. Even on a
  // cliff no remaining fragment may flash when a tile changes detail.
  m.positionNode = mix(root.xyz, position.add(vec3(0, y, 0)), smoothstep(0, 0.16, near))
  // No wind displacement. Older material darkens where the moss is wet.
  const fibre = uv().x.mul(11).sin().mul(0.07).add(uv().x.mul(0.12)).add(1)
  const straw = mix(color('#694129'), color('#d4ae72'), varying(decay).mul(0.69).add(uv().y.mul(0.15)))
  const terrain = vec3(family.x.negate(), 1, family.y.negate()).normalize()
  const diffuse = dot(terrain, sun).saturate().mul(0.91).add(0.23)
  const energy = sky.mul(0.83).add(light.mul(irradiance).mul(diffuse))
  m.fragmentNode = vec4(straw.mul(fibre).mul(energy).mul(varying(visible)), float(1))
  return m
}
