import * as T from 'three/webgpu'
import {
  Fn,
  attribute,
  cameraFar,
  cameraNear,
  cameraWorldMatrix,
  float,
  ivec2,
  mix,
  perspectiveDepthToViewZ,
  orthographicDepthToViewZ,
  positionLocal,
  positionView,
  positionWorld,
  screenCoordinate,
  smoothstep,
  textureLoad,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { hash } from '../../../packages/engine/src/field-noise'
import { riverLayer, type RiverSource } from '../river-optics'
import type { BreakerMap } from './breakers'
import type { Daylight, SeaInputs } from './light'

// Source positions come from the geometric sea-level section. A packet
// takes its impulse from the two dominant waves at *launch* time. Age is
// continuous and indexed by the shot clock, never by a render counter.
export function spindrift(input: SeaInputs, day: Daylight, map: BreakerMap, source: RiverSource) {
  const { world, time, chop } = input
  const level = world.water!.level
  const field = day.field
  const centers: number[] = [],
    parameters: number[] = []
  const seed = world.seed
  map.forEachImpact((x, z) => {
    const a = Math.round(x * 128),
      b = Math.round(z * 128)
    const open = Math.min(1, Math.hypot(x, z) * 0.021)
    if (hash(a, b, seed + 4) > 0.36 - 0.23 * open || z > 6 || z < -430) return
    for (let i = 0; i < 15; i++) {
      const range = hash(a, b, seed + 103 * i)
      centers.push(x, z, open, i < 2 ? 1 : 0)
      parameters.push(
        range,
        hash(a, b, seed + 103 * i + 5),
        hash(a, b, seed + 103 * i + 3),
        hash(a, b, seed + i + 7),
      )
    }
  })
  const g = new T.InstancedBufferGeometry()
  const quad = new T.PlaneGeometry()
  g.setIndex(quad.index)
  g.setAttribute('position', quad.attributes.position)
  g.setAttribute('uv', quad.attributes.uv)
  g.setAttribute('lip', new T.InstancedBufferAttribute(Float32Array.from(centers), 4))
  g.setAttribute('launch', new T.InstancedBufferAttribute(Float32Array.from(parameters), 4))
  g.instanceCount = centers.length / 4
  const edge = attribute('lip', 'vec4'),
    r = attribute('launch', 'vec4')
  const particle = new T.MeshBasicNodeMaterial()
  const speed = r.z.mul(0.47).add(0.64)
  const age = time.mul(speed).add(r.x).fract().div(speed)
  const frame = time.sub(age)
  const mist = edge.w
  const power = edge.z.mul(0.59).add(0.39)
  const s = edge.xy
  const pulse = s.y
    .mul(0.249)
    .sub(s.x.mul(0.035))
    .sub(frame.mul(1.566))
    .add(2.8)
    .sin()
    .add(s.y.mul(0.399).add(s.x.mul(0.085)).sub(frame.mul(2.0)).add(0.84).sin())
  const force = smoothstep(-0.72, 1.31, pulse).mul(0.82).add(0.19)
  particle.positionNode = Fn(() => {
    const velocity = power.mul(r.y.mul(4.8).add(3.8)).mul(force).mul(chop)
    const y = velocity.mul(age).sub(age.pow2().mul(4.905)).add(0.03)
    const shift = vec2(r.w.sub(0.5).mul(3.1), r.x.sub(0.72).mul(2.6)).mul(age.mul(power))
    const xz = s.add(shift).add(vec2(age.pow2().mul(-0.97), 0))
    const point = vec3(xz.x, y.add(level), xz.y)
    const size = mix(
      r.w.pow2().mul(0.086).add(0.019),
      r.z.mul(0.76).add(0.6).add(age.mul(1.69)),
      mist,
    ).mul(power)
    const stretch = velocity.sub(age.mul(9.81)).abs().mul(0.18).add(1.22)
    const span = positionLocal.xy.mul(vec2(0.84, stretch))
    const slant = positionLocal.y.mul(r.x.sub(0.48)).mul(0.97)
    const pad = cameraWorldMatrix.mul(vec4(span.add(vec2(slant, 0)).mul(size), 0, 0))
    return point.add(pad.xyz)
  })()
  particle.fragmentNode = Fn(() => {
    // GPU depth textures are multisampled, use a single co-located tap
    // for the soft fade where the spray reaches an opaque rock.
    const opaque = textureLoad(source.depth, ivec2(screenCoordinate), 0).r
    const viewZ = source.orthographic ? orthographicDepthToViewZ : perspectiveDepthToViewZ
    const behind = positionView.z.sub(viewZ(opaque, cameraNear, cameraFar))
    const visible = smoothstep(0, 0.41, behind).mul(smoothstep(0.02, 0.45, positionWorld.y.sub(level)))
    const t = uv().sub(0.5)
    const puff = field(
      t
        .mul(0.37)
        .add(r.xy)
        .sub(vec2(0, age.mul(0.16))),
    )
    const eddy = field(
      t
        .mul(0.147)
        .add(r.zw)
        .sub(vec2(age.mul(0.043), age.mul(0.11))),
    )
    const rim = t.add(eddy.rr.sub(0.5).mul(0.28)).add(puff.rr.sub(0.5).mul(0.19))
    const fringe = smoothstep(0.002, 0.184, rim.dot(rim)).oneMinus()
    const veil = smoothstep(0.51, 0.78, puff.r.mul(0.74).add(eddy.r.mul(0.44)))
    const droplets = smoothstep(0.13, 0.87, puff.g).mul(0.82).add(0.28)
    const amount = mix(float(0.58), veil.mul(0.119).mul(droplets), mist)
    const life = smoothstep(0.015, 0.096, age).mul(smoothstep(0.3, 0.9, age).oneMinus())
    const alpha = fringe.mul(amount).mul(visible).mul(force).mul(life)
    const brightness = day.lit ? day.warm.mul(0.48).add(vec3(0.78, 0.89, 0.97)) : vec3(0.39, 0.52, 0.64)
    return vec4(brightness, alpha)
  })()
  particle.transparent = true
  particle.depthWrite = false
  particle.depthTest = false
  const mesh = new T.Mesh(g, particle)
  mesh.name = 'Backlit sea spray'
  mesh.layers.set(riverLayer)
  mesh.renderOrder = 41
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  return {
    mesh,
    count: g.instanceCount,
    dispose() {
      mesh.removeFromParent()
      g.dispose()
      quad.dispose()
      particle.dispose()
    },
  }
}
