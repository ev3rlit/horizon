import * as T from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  color,
  cross,
  dot,
  float,
  mix,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { plumeStride, windFrame } from '../engine/sand'
import type { World } from '../engine/world'

type Scalar = T.Node<'float'>
type V3 = T.Node<'vec3'>

// Cull the entire instanced draw outside the brush, including the far
// distance fade, the maximum particle flight and the longest quad axis.
export const plumeFadeEnd = 390

// One draw for all sources. Each quad is a section through an ellipsoid
// in scaled wind coordinates. Its long axis is always downwind in 3D,
// even when the observer looks directly along the crest.
export function plumeMesh(rows: Float32Array, material: T.Material) {
  if (!rows.length) return
  const plane = new T.PlaneGeometry(2, 2)
  const geometry = new T.InstancedBufferGeometry()
  geometry.index = plane.index
  geometry.setAttribute('position', plane.getAttribute('position'))
  geometry.setAttribute('uv', plane.getAttribute('uv'))
  const stream = new T.InstancedInterleavedBuffer(rows, plumeStride)
  geometry.setAttribute('sandSource', new T.InterleavedBufferAttribute(stream, 4, 0))
  geometry.setAttribute('sandFlight', new T.InterleavedBufferAttribute(stream, 4, 4))
  geometry.instanceCount = rows.length / plumeStride
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Sand over crests'
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  mesh.raycast = () => {}
  return mesh
}

export function plumeMaterial(
  world: World,
  noise: T.Texture,
  origin: V3,
  sun: V3,
  drift: Scalar,
  wind: Scalar,
  lift: Scalar,
  illumination: Scalar,
) {
  const source = attribute('sandSource', 'vec4')
  const flight = attribute('sandFlight', 'vec4')
  const d = windFrame(world.terrain.elevation!.dunes!.heading)
  const along = vec3(d.x, 0, d.z),
    across = vec3(-d.z, 0, d.x)
  const windSpace = (p: V3) => vec3(dot(p, along), p.y, dot(p, across))
  const toWorld = (p: V3) =>
    along
      .mul(p.x)
      .add(vec3(0, p.y, 0))
      .add(across.mul(p.z))
  // Age is an absolute function of playhead time. A particle recycles
  // only while fully transparent. Changing playback direction is reversible.
  const age = drift.abs().mul(0.62).div(flight.z).add(flight.w).fract()
  const travel = age.mul(flight.z)
  const arc = age.mul(Math.PI).sin()
  const drop = mix(flight.y, flight.x, wind.sign().mul(0.5).add(0.5))
  const gust = source.x.mul(0.61).add(source.z.mul(0.44)).add(drift.mul(0.37)).sin()
  const h = arc
    .mul(flight.w.mul(0.57).add(0.37))
    .add(0.09)
    .sub(drop.mul(age.mul(age)).mul(0.83))
  const anchor = source.xyz.sub(origin)
  const center = anchor.add(toWorld(vec3(travel.mul(wind.sign()), h, gust.mul(arc).mul(0.73))))
  const distance = center.sub(cameraPosition).length()
  const fade = smoothstep(2.4, 7.5, distance).mul(smoothstep(165, plumeFadeEnd, distance).oneMinus())
  const radius = vec3(age.mul(4.8).add(3.1), age.mul(0.91).add(0.42), age.mul(1.63).add(2.8))
  const eye = windSpace(cameraPosition.sub(center)).div(radius)
  const normal = normalize(eye.add(vec3(0, 0.00001, 0)))
  const axis = normal.y
    .abs()
    .greaterThan(0.995)
    .select(vec3(0, 0, 1), vec3(0, 1, 0))
  const right = normalize(cross(axis, normal)),
    top = cross(normal, right)
  const point = right.mul(positionGeometry.x).add(top.mul(positionGeometry.y))
  const m = new T.MeshBasicNodeMaterial()
  m.positionNode = center.add(toWorld(radius.mul(point)).mul(fade))
  m.transparent = true
  m.depthWrite = false
  m.side = T.DoubleSide
  m.forceSinglePass = true
  const v = uv().mul(2).sub(1)
  const density = dot(v, v).oneMinus().saturate()
  const p = positionWorld.add(origin)
  const q = windSpace(p)
  const flow = q.x.sub(drift.mul(0.74))
  const detail = texture(noise, vec2(flow.mul(0.046), q.z.mul(0.067).add(q.y.mul(0.18))))
  const strand = texture(
    noise,
    vec2(flow.mul(0.11).add(q.z.mul(0.24)), q.y.mul(0.83).add(detail.r.mul(0.4))),
  )
  const filament = smoothstep(0.33, 0.79, detail.r.mul(0.62).add(strand.r.mul(0.54)))
  const line = texture(
    noise,
    vec2(
      flow.mul(0.045),
      q.z.mul(0.19).add(q.y.mul(0.73)).add(detail.r.mul(0.53)).add(flow.mul(0.041).sin().mul(0.23)),
    ),
  )
  const vein = smoothstep(0.32, 0.71, line.r).mul(1.08).add(0.21)
  const optical = density
    .mul(density)
    .mul(filament)
    .mul(vein)
    .mul(source.w)
    .mul(smoothstep(0, 0.18, age))
    .mul(smoothstep(0.45, 1, age).oneMinus())
    .mul(fade)
    .mul(lift)
    .mul(0.158)
  const forward = pow(dot(normalize(positionWorld.sub(cameraPosition)), sun).saturate(), 6)
  const sky = color(world.environment.horizon)
  const scatter = color(world.environment.sun).rgb.mul(vec3(1, 0.63, 0.39))
  const light = sky.mul(0.17).add(scatter.mul(illumination).mul(forward.mul(1.74).add(0.71)))
  m.fragmentNode = vec4(light, float(1).sub(optical.negate().exp()))
  return m
}
