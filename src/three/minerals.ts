import * as T from 'three/webgpu'
import {
  Fn,
  If,
  dFdx,
  dFdy,
  attribute,
  dot,
  float,
  int,
  mix,
  normalize,
  normalWorld,
  positionGeometry,
  referenceAttribute,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { atlas, bedrock, scanPlane } from './scan-material'
export { scanPlane } from './scan-material'
import type { Daylight } from './daylight'
import type { PigmentNodes } from './pigments'
import type { ScanLayers, Tile } from './scan-pack'

type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

export function stoneFinish(
  layers: ScanLayers,
  outdoor: Daylight,
  palette: PigmentNodes,
  noise: T.Texture,
  p: V3,
  sun: V3,
  light: Scalar,
  origin: V3,
  strata: boolean,
) {
  const varnish = uniform(0.5),
    climate = uniform(new T.Vector3(1000, 0, 0))
  function reflect() {
    const d = normalize(positionGeometry)
    const chart = d.xz.mul(0.48).div(d.y.add(1).mul(2).max(0.01).sqrt()).add(0.5)
    const slice = attribute('scan', 'float').add(layers.startStone)
    const record = atlas(layers, slice, chart)
    // No shear is admitted in the instance transforms. The reciprocal
    // squared length correctly handles non-uniform width/height/depth.
    const transform = referenceAttribute('instanceMatrix', 'mat4') as unknown as {
      element(i: number): T.Node<'vec4'>
    }
    const column = (i: number) => {
      const v = transform.element(i).xyz
      return varying(v.div(dot(v, v).max(1e-12)))
    }
    const axes = record.vector
    const scanned = normalize(
      column(0).mul(axes.x).add(column(1).mul(axes.y)).add(column(2).mul(axes.z)),
    )
    const weight = smoothstep(-0.11, 0.21, d.y).mul(0.26).add(0.73)
    const diameter = varying(transform.element(0).xyz.length())
    const pebble = smoothstep(0.14, 0.92, diameter).oneMinus()
    const grime = texture(noise, p.xz.mul(3.2).add(p.y.mul(0.6)))
    const macro = normalize(
      mix(normalWorld, scanned, layers.region === 'highlands' ? weight.mul(0.89) : weight),
    )
    const n = normalize(macro.add(vec3(grime.r, grime.b, grime.g).sub(0.5).mul(pebble.mul(0.21))))
    const patch = texture(noise, p.xz.mul(0.144)).r
    const grain = texture(noise, varying(transform.element(3).xz).add(origin.xz).mul(0.72)).level(
      float(0),
    )
    const shade = grain.b
    const exposure = smoothstep(
      0.045,
      0.36,
      positionGeometry.y.add(grime.g.sub(0.5).mul(pebble).mul(0.14)),
    )
    if (layers.region === 'highlands') {
      const ribs = bedrock(layers, p.mul(0.83), normalWorld)
      const coat = scanPlane(layers, layers.growth, vec2(p.x, p.z.negate()).mul(0.66))
      const uphill = smoothstep(
        0.27,
        0.856,
        macro.y.add(patch.sub(0.5).mul(0.46)).add(ribs.height.sub(0.51).mul(0.45)),
      )
      // The growth map is a horizontal projection. Avoid dragging it
      // down vertical walls merely because the micro-normal points up.
      const plants = uphill
        .mul(smoothstep(0.38, 0.76, normalWorld.y))
        .mul(
          smoothstep(
            0.446,
            0.716,
            patch.mul(0.23).add(coat.height.mul(0.21)).add(climate.y.mul(0.62)).add(shade.mul(0.19)),
          ),
        )
        .mul(climate.y.mul(1.72).saturate())
      const snow = smoothstep(
        -27,
        53,
        p.y
          .sub(climate.x)
          .sub(strata ? 32 : 0)
          .add(macro.y.sub(0.85).mul(206))
          .add(patch.sub(0.49).mul(81)),
      )
      // Equal-area charts have different mean reflectances. Preserve
      // fine variation while grading each stone to the local parent rock.
      const id = attribute('scan', 'float')
      const gain = mix(
        mix(float(0.95), float(0.73), id),
        mix(float(1.37), float(0.44), id.sub(2)),
        smoothstep(1, 2, id),
      )
      const albedo = record.color.mul(gain).mul(mix(vec3(1), ribs.tone, 0.58))
      const ink = dot(albedo, vec3(0.2126, 0.7152, 0.0722))
      const parent = strata
        ? mix(palette.rock, mix(palette.oxide, palette.tuff, patch), shade.mul(0.47).add(0.15))
        : palette.rock.rgb
      const stone = mix(albedo, parent.mul(ink.mul(10.7).add(0.36)), strata ? 0.78 : 0.48).mul(
        shade.mul(0.61).add(0.82),
      )
      const lichen = vec3(0.156, 0.176, 0.044)
        .mul(coat.height.mul(1.34).add(0.19))
        .mul(coat.value.mul(layers.growth === 'moss' ? 1.93 : 5.2).add(0.28))
      const damp = climate.z.mul(0.53).add(exposure.oneMinus().mul(0.39)).mul(snow.oneMinus())
      const pigment = mix(mix(stone, lichen, plants.mul(0.82)), vec3(0.65, 0.73, 0.79), snow)
        .mul(damp.mul(-0.28).add(1))
        .mul(exposure.mul(0.26).add(0.74))
      const grad = mix(ribs.gradient.mul(0.76), coat.gradient.mul(0.87), plants)
      const surface = normalize(n.add(grad.sub(n.mul(dot(n, grad)))))
      return outdoor.illuminate({
        albedo: pigment,
        normal: surface,
        geometric: normalWorld,
        film: damp.mul(0.36).add(0.29).mul(plants.mul(-0.82).add(1)),
        roughness: mix(record.roughness, coat.roughness, plants).mul(damp.mul(-0.22).add(1)).max(0.59),
        light,
        diffuse: dot(surface, sun).saturate(),
        skyView: float(1),
        ground: palette.rock.rgb,
        ao: record.ao
          .mul(exposure.mul(0.34).add(0.66))
          .mul(mix(ribs.ao, coat.ao, plants).mul(0.49).add(0.51)),
      })
    }
    const aeolian = exposure
      .oneMinus()
      .mul(0.51)
      .mul(smoothstep(0.26, 0.58, grime.r))
    const chroma = dot(record.color, vec3(0.2126, 0.7152, 0.0722))
    const oxide = mix(record.color, palette.rock.mul(chroma.mul(9.8)), varnish.mul(0.54).add(0.32))
    const chips = mix(palette.rock, palette.sand, smoothstep(0.24, 0.78, grain.g).mul(0.58)).mul(
      chroma.mul(7.2).add(0.27),
    )
    const paint = mix(oxide, chips, pebble.mul(0.62))
    const color = mix(paint, palette.sand.mul(0.48), aeolian.mul(n.y.saturate().mul(0.7).add(0.3)))
      .mul(exposure.mul(0.45).add(0.29))
      .mul(patch.mul(0.52).add(0.76))
      .mul(shade.mul(1.12).add(0.4))
    const ao = record.ao.mul(exposure.mul(0.79).add(0.21))
    return outdoor.illuminate({
      albedo: color,
      normal: n,
      geometric: normalWorld,
      roughness: record.roughness.mul(0.91).sub(varnish.mul(0.09)),
      diffuse: dot(n, sun).saturate(),
      light,
      skyView: float(1),
      ground: mix(palette.high, palette.sand, 0.47),
      ao,
    })
  }
  return { reflect, varnish, climate }
}

// Short, height-bounded parallax and micro-shadows use the scan's physical
// height in metres. Both fade out before the texture becomes undersampled.
export function sedimentScans(
  layers: ScanLayers,
  q: V2,
  ray: V3,
  sun: V3,
  near: Scalar,
  split: Scalar,
  cover: T.Node<'vec4'>,
) {
  const view = vec2(ray.x, ray.z.negate()).div(ray.y.abs().max(0.27))
  const source = vec2(q.x, q.y.negate())
  const grads: [V2, V2] = [dFdx(source), dFdy(source)]
  const light = vec2(sun.x, sun.z.negate()).div(sun.y.max(0.2))
  function bed(name: Tile, depth: number, mean: number) {
    const index = int(layers.layer(name))
    const loose = name === 'gravel' || name === 'fan'
    const weight = loose ? cover.y : name === 'clay' ? cover.w : cover.z
    const visible = near.greaterThan(0.001).and(weight.greaterThan(0.001))
    const height = (uv: V2) =>
      texture(layers.normal, vec2(uv.x, uv.y.negate()))
        .depth(index)
        .grad(...grads).b
    const scale = near.mul(depth / 2)
    const step = view.mul(scale).mul(0.59)
    // Interpolate between the last clear sample and the first occluding
    // layer. Constant footprint keeps oblique edges out of coarser mips.
    const mapped = !loose
      ? q
      : Fn(() => {
          const uv = q.toVar()
          const dir = step.toVar()
          const result = vec2(q).toVar()
          If(visible, () => {
            const at = (z: Scalar) => uv.sub(dir.mul(z.sub(mean)))
            // Find the highest intersection, then refine its bracket. A fixed
            // linear sweep alone leaves terrace-like replicas on the sharp rims
            // of the coarse gravel scan when looking almost along the ground.
            const low = float(0).toVar()
            const count = 8
            for (let i = 1; i < count; i++) {
              const level = float(i / count)
              low.assign(height(at(level)).greaterThanEqual(level).select(level, low))
            }
            const high = low.add(1 / count).toVar()
            for (let i = 0; i < 4; i++) {
              const mid = low.add(high).mul(0.5).toVar()
              const inside = height(at(mid)).greaterThanEqual(mid).toVar()
              low.assign(inside.select(mid, low))
              high.assign(inside.select(high, mid))
            }
            result.assign(at(low.add(high).mul(0.5)))
          })
          return result
        })()
    const details = scanPlane(layers, name, mapped, grads)
    const horizon = light.mul(scale)
    const shade = Fn(() => {
      const value = float(1).toVar()
      const uv = mapped.toVar()
      const h = details.height.toVar()
      const dx = grads[0].toVar(),
        dy = grads[1].toVar()
      If(visible, () => {
        const above = (t: number) => {
          const q = uv.add(horizon.mul(t))
          return texture(layers.normal, vec2(q.x, q.y.negate()))
            .depth(index)
            .grad(dx, dy)
            .b.sub(h)
            .sub(t)
        }
        value.assign(
          smoothstep(-0.018, 0.08, above(0.085).max(above(0.26)))
            .mul(near)
            .mul(loose ? -0.73 : -0.35)
            .add(1),
        )
      })
      return value
    })()
    const value = details.height.sub(mean).mul(0.51).add(0.467)
    return { ...details, value, shade }
  }
  const a = bed('gravel', 0.034, 0.704),
    b = bed('fan', 0.064, 0.62)
  const w = smoothstep(0.04, 0.91, split.add(b.height.sub(a.height).mul(0.57)))
    .mul(0.74)
    .add(0.13)
  const gravel = {
    color: mix(a.color.mul(vec3(0.88, 1.17, 1.43)), b.color.mul(vec3(0.88, 0.63, 0.54)), w),
    roughness: mix(a.roughness, b.roughness, w),
    ao: mix(a.ao, b.ao, w),
    gradient: mix(a.gradient, b.gradient, w),
    value: mix(a.value, b.value, w),
    shade: mix(a.shade, b.shade, w),
  }
  return { gravel, clay: bed('clay', 0.016, 0.48), sand: bed('sand', 0.016, 0.59) }
}

// Orthogonal projection of the 83 cm rock scan. Each tangent perturbation
// is carried back into world space before crossing a projection boundary.
export function granite(layers: ScanLayers, p: V3, n: V3, amount: Scalar) {
  const data = Fn(() => {
    const q = p.mul(1 / 0.83).toVar()
    const dx = dFdx(q).toVar(),
      dy = dFdy(q).toVar()
    const result = vec4(0, 0, 0, 0.41).toVar()
    If(amount.greaterThan(0.0001), () => {
      const weights = n.mul(n).mul(n.mul(n))
      const w = weights.div(dot(weights, vec3(1)).max(1e-5))
      const side = (v: V3) => vec2(v.z, v.y.negate())
      const face = (v: V3) => vec2(v.x, v.y.negate())
      const a = scanPlane(layers, 'rock', q.zy, [side(dx), side(dy)])
      const b = scanPlane(layers, 'rock', vec2(q.x, q.z.negate()), [dx.xz, dy.xz])
      const c = scanPlane(layers, 'rock', q.xy, [face(dx), face(dy)])
      const g = vec3(0, a.vector.y, a.vector.x)
        .mul(w.x)
        .add(b.gradient.mul(w.y))
        .add(vec3(c.vector.x, c.vector.y, 0).mul(w.z))
      result.assign(vec4(g.sub(n.mul(dot(n, g))), dot(w, vec3(a.value, b.value, c.value))))
    })
    return result
  })()
  return { gradient: data.xyz, value: data.w }
}
