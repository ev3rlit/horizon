import type { ViewCamera } from '../../packages/scene/src/camera'
import { cloudShadow } from './cloud-shadow'
import * as T from 'three/webgpu'
import {
  Break,
  Fn,
  If,
  Loop,
  color,
  exp,
  float,
  mix,
  pow,
  screenCoordinate,
  screenUV,
  uniform,
  normalize,
  dot,
  vec2,
  vec4,
  smoothstep,
  texture,
  texture3D,
  vec3,
} from 'three/tsl'
import { cloudCells } from './cloud-cells'
import { hash } from '../../packages/engine/src/terrain'
import { mistPath } from './mist'
import { mistLimit, valleyFog } from './valley-fog'
import { defaultCloudBase, mix as lerp, type Frame } from '../../packages/engine/src/time'
import type { World } from '../../packages/engine/src/world'

type V3 = T.Node<'vec3'>
type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>

// Interleave four stratified depths over a 2x2 block of the sky target.
// The higher-frequency term varies in both axes, the other in screen Y.
// Together with the half-texel reconstruction below this cancels the
// repeating depth pattern in locally smooth regions, without frame history.
function skyOffset() {
  const pixel = screenCoordinate.xy.floor()
  const parity = pixel.x.add(pixel.y).mod(2)
  return parity.mul(0.5).add(pixel.y.mod(2).mul(0.25)).add(0.125)
}

// One immutable 256 KiB CPU lookup. The world seed, coverage and wind arrive
// separately, so changing any of them never regenerates the 3D microstructure.
let tile: Uint8Array<ArrayBuffer> | undefined
const side = 64
export function cloudShape() {
  const density = new Float32Array(side ** 3)
  let gain = 0.54
  for (const n of [4, 8, 16, 32]) {
    const lattice = Float32Array.from({ length: n ** 3 }, (_, i) => hash(i, 117, 393 + n) - 0.5)
    const indices = Array.from({ length: side }, (_, i) => {
      const t = (i * n) / side
      const k = Math.floor(t),
        f = t - k
      return [k, (k + 1) % n, f * f * (3 - 2 * f)] as const
    })
    let j = 0
    for (let z = 0; z < side; z++) {
      const [u, v, w] = indices[z]
      for (let y = 0; y < side; y++) {
        const [a, b, c] = indices[y]
        const p = (u * n + a) * n,
          q = (u * n + b) * n,
          r = (v * n + a) * n,
          s = (v * n + b) * n
        for (let x = 0; x < side; x++) {
          const [i, k, h] = indices[x]
          const near = lerp(
            lerp(lattice[p + i], lattice[p + k], h),
            lerp(lattice[q + i], lattice[q + k], h),
            c,
          )
          const far = lerp(
            lerp(lattice[r + i], lattice[r + k], h),
            lerp(lattice[s + i], lattice[s + k], h),
            c,
          )
          density[j++] += gain * lerp(near, far, w)
        }
      }
    }
    gain *= 0.55
  }
  return Uint8Array.from(density, (d) => Math.round(255 * Math.max(0, Math.min(1, 0.5 + d * 1.25))))
}

let billows: Uint8Array<ArrayBuffer> | undefined
function cloudVolume(alpine: boolean) {
  const base = (tile ??= cloudShape())
  const data = alpine ? (billows ??= cloudCells(base, side)) : base
  const tex = new T.Data3DTexture(data, side, side, side)
  tex.format = alpine ? T.RGBAFormat : T.RedFormat
  tex.wrapS = tex.wrapT = tex.wrapR = T.RepeatWrapping
  tex.minFilter = tex.magFilter = T.LinearFilter
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  return tex
}

export function highlandWeather(
  world: World,
  noise: T.Texture,
  eye: V3,
  p: V3,
  ray: V3,
  distance: Scalar,
  sun: V3,
  mu: Scalar,
  wind: V2,
  clouds: Scalar,
  haze: Scalar,
  origin: V3,
  gpu?: T.WebGPURenderer,
) {
  const alpine = !!world.terrain.elevation?.alpine
  const mountainClouds = alpine && world.render.passes?.cloudDetail === true
  const volume = cloudVolume(alpine)
  const layerSetting = uniform(new T.Vector3())
  const solar = color(world.environment.sun),
    sky = color(world.environment.zenith),
    horizon = color(world.environment.horizon)
  // Evaluate density, light, mirror and main rays in one translated
  // coordinate system. Moving the deck never moves the valley mist.
  const bandBase = defaultCloudBase,
    bandTop = bandBase + (alpine ? 1180 : 840)
  const lift = uniform(0)
  const offset = vec3(0, lift, 0)
  const cloudEye = eye.sub(offset)
  const extinction = alpine ? 0.0076 : 0.0063
  const shape = (uv: V3) => texture3D(volume, uv).level(float(0)).r
  const drift = vec3(wind.x, 0, wind.y)
  const weather = (xz: V2, lod: Scalar = float(0)) => {
    const front = xz.add(wind)
    const uv = alpine
      ? vec2(front.x.add(front.y.mul(0.28)), front.y.sub(front.x.mul(0.29)).mul(1.44)).mul(0.000048)
      : front.mul(0.000093)
    return texture(noise, uv)
      .level(lod)
      .r.mul(0.76)
      .add(texture(noise, uv.mul(3.43)).level(lod.add(0.9)).r.mul(0.24))
  }
  const populated = smoothstep(0, 0.12, clouds)
  const threshold = alpine ? float(0.893).sub(clouds.mul(0.49)) : float(0.92).sub(clouds.mul(0.51))
  function cloudBank(q: V3, step: Scalar) {
    // Streaks at the top travel faster than the compact liquid base. Carve
    // the silhouette with the fine field only while it is still resolved.
    const h = q.y.sub(bandBase).div(bandTop - bandBase)
    const s = q.add(drift.mul(h.mul(0.22).add(0.85)))
    const uv = vec3(s.x.add(s.z.mul(0.37)).add(s.y.mul(0.63)), s.y, s.z.sub(s.x.mul(0.17))).mul(
      vec3(0.000136, 0.000245, 0.00017),
    )
    const broad = texture3D(volume, uv).level(float(0))
    const fineUv = uv.zxy.mul(4.67).add(broad.rgb.mul(0.228))
    const fine = texture3D(volume, fineUv).level(float(0))
    const curl = smoothstep(67, 347, step).oneMinus()
    const lod = step.mul(0.019).max(1).log2()
    const humidity = weather(q.xz, lod)
    const tower = humidity.mul(0.86).add(broad.g.mul(0.39)).sub(0.12).clamp(0.15, 0.95)
    const floor = h.add(broad.r.sub(0.5).mul(0.24))
    const profile = smoothstep(-0.025, 0.124, floor).mul(
      smoothstep(tower.mul(0.53), tower.add(0.134), h).oneMinus(),
    )
    const lobes = broad.g.mul(0.53).add(broad.b.mul(0.29)).add(broad.a.mul(0.18))
    const erosion = fine.g.mul(0.37).add(fine.b.mul(0.22)).add(fine.a.mul(0.11)).add(fine.r.mul(0.3))
    const shape = humidity
      .sub(0.5)
      .mul(1.53)
      .add(broad.r.sub(0.5).mul(0.49))
      .add(lobes.sub(0.48).mul(0.32))
      .add(
        erosion
          .sub(0.51)
          .mul(curl)
          .mul(mountainClouds ? 0.395 : 0.55),
      )
    const fringe = mountainClouds
      ? texture3D(volume, fineUv.zxy.mul(4.49).add(fine.brg.mul(0.37)))
          .level(float(0))
          .r.sub(0.52)
          .mul(0.217)
          .mul(curl)
      : float(0)
    const edge = shape.add(0.51).sub(profile.oneMinus().mul(0.47)).add(fringe)
    const rho = smoothstep(
      threshold.sub(mountainClouds ? 0.039 : 0.057),
      threshold.add(mountainClouds ? 0.083 : 0.119),
      edge,
    )
    return rho.mul(profile).mul(populated)
  }
  function densityAt(q: V3, step: Scalar) {
    if (alpine) return cloudBank(q, step)
    const advected = q.add(drift)
    const uv = vec3(advected.x.add(q.y.mul(0.59)), q.y, advected.z.sub(advected.x.mul(0.33))).mul(
      vec3(0.000247, 0.000398, 0.000308),
    )
    const h = q.y.sub(bandBase).div(bandTop - bandBase)
    const small = shape(uv.zxy.mul(3.82).add(vec3(0.73, 0.09, 0.71)))
      .sub(0.5)
      .mul(smoothstep(62, 269, step).oneMinus())
    const puff = shape(uv.add(small.mul(0.094)))
      .sub(0.5)
      .add(small.mul(0.63))
    // The world-space distance between taps sets the detail we can resolve.
    const lod = step.mul(0.027).max(1).log2()
    const d = weather(q.xz, lod).sub(0.49).mul(1.39).add(0.49).add(puff.mul(0.67))
    const profile = smoothstep(0, 0.18, h).mul(smoothstep(0.41, 1, h).oneMinus())
    return smoothstep(threshold.sub(0.097), threshold.add(0.123), d.sub(profile.oneMinus().mul(0.27)))
      .mul(profile)
      .mul(populated)
  }
  const projected =
    alpine && (world.render.passes?.cloudOcclusion || mountainClouds)
      ? cloudShadow(
          gpu,
          world.terrain.elevation?.focus ?? [0, 0],
          bandBase,
          bandTop,
          sun,
          extinction,
          cloudBank,
        )
      : undefined
  function sunlight(point: V3) {
    const q = point.sub(offset)
    if (projected && world.render.passes?.cloudOcclusion)
      return exp(projected.depth(q).negate()).mul(0.93).add(0.07)
    const t = float(alpine ? 1250 : 1350)
      .sub(q.y)
      .div(sun.y.max(0.12))
    const d = weather(q.xz.add(sun.xz.mul(t)))
      .sub(0.49)
      .mul(1.39)
      .add(0.49)
    const coverage = smoothstep(threshold.sub(0.07), threshold.add(0.105), d)
    return float(1).sub(
      coverage
        .mul(populated)
        .mul(0.88)
        .mul(smoothstep(900, 2050, q.y).oneMinus()),
    )
  }
  const phase = (mu: Scalar) => pow(mu, 8).mul(0.41).add(pow(mu, 54).mul(1.83))
  const twilight = (forward: Scalar) => horizon.mul(0.83).add(solar.mul(forward.mul(0.7)))
  const forward = phase(mu)
  const horizonLight = twilight(forward)
  function valleyDensity(q: V3, h: Scalar, regional = weather(q.xz.mul(0.71))) {
    const windSpace = q.add(drift.mul(0.56))
    const mass = shape(windSpace.mul(vec3(0.00022, 0.00074, 0.00022)))
    const fine = shape(windSpace.zxy.mul(vec3(0.00081, 0.00078, 0.00154)))
    const humidity = regional.mul(0.37).add(mass.mul(0.475)).add(fine.mul(0.155))
    if (mountainClouds) {
      // Broken stratus. Leave open air between saturated pockets and shear
      // their tops with the prevailing wind. The same world-space function
      // supplies the froxel integral and the direct WebGL mirror rays.
      const lobe = texture3D(volume, windSpace.mul(vec3(0.000075, 0.00041, 0.000094))).level(float(0))
      const edge = mass
        .sub(0.5)
        .mul(1.16)
        .add(lobe.r.sub(0.5).mul(1.8))
        .add(fine.sub(0.5).mul(0.56))
        .clamp(-0.56, 0.56)
      const deck = h.sub(edge).abs()
      const core = humidity.add(lobe.r.sub(0.5).mul(0.58)).add(lobe.g.sub(0.5).mul(0.13))
      const liquid = smoothstep(0.508, 0.622, core.sub(deck.mul(0.162)))
      return liquid
        .mul(1.82)
        .add(0.016)
        .mul(smoothstep(0.21, 0.9, deck).oneMinus())
    }
    const bias = regional.sub(0.5).mul(0.96).add(mass.sub(0.5).mul(0.55)).clamp(-0.48, 0.48)
    const profile = smoothstep(0.065, 1, h.sub(bias).abs()).oneMinus()
    return smoothstep(0.348, 0.724, humidity).mul(0.91).add(0.09).mul(profile)
  }
  const passes = world.render.passes
  const cache = passes?.weatherCache !== false
  const level = passes?.reflections === false ? undefined : world.water?.level
  let weatherInputs: number[] = []
  function fogDensity(q: V3) {
    // A point and its reflection share humidity from the horizontal front.
    // Avoid even those lookups when both points are outside the bank.
    const mirrored = vec3(q.x, float(2 * (level ?? 0)).sub(q.y), q.z)
    const height = (p: V3) => p.y.sub(layerSetting.x).div(layerSetting.y)
    const main = height(q).abs().lessThan(1.48)
    const water = height(mirrored).abs().lessThan(1.48)
    const value = vec4(0).toVar()
    If(level === undefined ? main : main.or(water), () => {
      const regional = weather(q.xz.mul(0.71)).toVar()
      function at(point: V3) {
        const rho = valleyDensity(point, height(point), regional)
        return vec2(rho, rho.mul(sunlight(point)))
      }
      if (level === undefined) value.xy.assign(at(q))
      else {
        If(main, () => {
          value.xy.assign(at(q))
        })
        If(water, () => {
          value.zw.assign(at(mirrored))
        })
      }
    })
    return value
  }
  const fog =
    gpu && alpine && cache && passes?.atmosphere !== false && passes?.mistCulling !== false
      ? valleyFog(gpu, level !== undefined, fogDensity)
      : undefined
  // Long views through a glacial trough magnify banding from four taps at
  // fixed fractions of vertical mass. Anchor the integration to the eye and
  // let the cloud base rise and fall in the prevailing wind instead.
  function valleyMist(base: V3, length: Scalar, end: V3) {
    if (fog) {
      const sum = fog.integrate(length)
      const light = sum.y.div(sum.x.max(0.0001))
      const tau = sum.x.mul(layerSetting.z).mul(0.00058)
      const glow = mix(sky.mul(0.53).add(horizon.mul(0.45)), horizonLight.mul(1.13), light)
      return mix(glow, base, exp(tau.negate()))
    }
    return Fn(() => {
      const result = base.toVar()
      const centre = layerSetting.x,
        half = layerSetting.y
      const low = centre.sub(half.mul(1.48)),
        high = centre.add(half.mul(1.48))
      const valid = eye.y
        .max(end.y)
        .greaterThan(low)
        .and(eye.y.min(end.y).lessThan(high))
        .and(layerSetting.z.greaterThan(0))
      If(world.render.passes?.mistCulling === false ? float(1).greaterThan(0) : valid, () => {
        const sum = float(0).toVar(),
          lit = float(0).toVar()
        const span = length.min(mistLimit)
        const count = 18
        Loop(count, ({ i }) => {
          const u = float(i).add(0.5).div(count)
          const q = eye.add(ray.mul(span.mul(u)))
          const h = q.y.sub(centre).div(half)
          If(h.abs().lessThan(1.48), () => {
            const rho = valleyDensity(q, h)
            const weight = rho.mul(smoothstep(10200, mistLimit, u.mul(span)).oneMinus())
            sum.addAssign(weight)
            lit.addAssign(weight.mul(sunlight(q)))
          })
        })
        const light = lit.div(sum.max(0.0001))
        const tau = sum
          .mul(span)
          .mul(layerSetting.z)
          .mul(0.00058 / count)
        const glow = mix(sky.mul(0.53).add(horizon.mul(0.45)), horizonLight.mul(1.13), light)
        result.assign(mix(glow, result, exp(tau.negate())))
      })
      return result
    })()
  }
  function lowMist(base: V3, length: Scalar, end: V3) {
    if (alpine) return valleyMist(base, length, end)
    const startY = eye.y.sub(layerSetting.x).div(layerSetting.y)
    const endY = end.y.sub(layerSetting.x).div(layerSetting.y)
    const path = mistPath(startY, endY)
    const mass = path.weight.mul(length)
    function transmit(incident: V3, sum: Scalar, sunlightRatio: Scalar) {
      const tau = mass.mul(sum).mul(layerSetting.z).mul(0.00025)
      const cloud = mix(sky.mul(0.62).add(horizon.mul(0.34)), horizonLight.mul(1.29), sunlightRatio)
      return mix(cloud, incident, exp(tau.negate()))
    }
    function scatter(incident: V3) {
      // As the distance between taps grows, fade the small clumps toward a
      // shared mean. The horizontal envelope should not shimmer on the horizon.
      const coarse = smoothstep(1100, 4800, mass)
      let sum: Scalar = float(0),
        lit: Scalar = float(0)
      for (const t of [0.125, 0.375, 0.625, 0.875]) {
        const q = mix(eye, end, path.sample(t))
        const uv = q.add(drift.mul(0.39)).mul(vec3(0.000234, 0.00125, 0.000234))
        const humidity = shape(uv)
          .mul(0.65)
          .add(shape(uv.zxy.mul(3.87)).mul(0.2))
          .add(weather(q.xz.mul(0.59)).mul(0.15))
        const density = mix(smoothstep(0.401, 0.699, humidity), float(0.314), coarse)
        sum = sum.add(density)
        lit = lit.add(density.mul(sunlight(q)))
      }
      const sunlightRatio = mix(lit.div(sum.max(0.001)), float(0.48), coarse)
      return transmit(incident, sum, sunlightRatio)
    }

    // The integrated triangular density is exactly zero for a ray wholly
    // outside the layer. Keep surface derivatives and cloud marching outside
    // this branch. All four humidity taps use explicit texture levels.
    if (world.render.passes?.mistCulling === false) return scatter(base)
    return Fn(() => {
      const pixel = base.toVar()
      If(mass.greaterThan(0).and(layerSetting.z.greaterThan(0)), () => {
        // At the coarse endpoint all four densities and the light ratio
        // have converged exactly. No texture samples remain necessary.
        If(mass.greaterThanEqual(4800), () => {
          pixel.assign(transmit(pixel, float(0.314 * 4), float(0.48)))
        }).Else(() => {
          pixel.assign(scatter(pixel))
        })
      })
      return pixel
    })()
  }
  // Restrict front-to-back integration to the segment actually traversed by
  // this ray, even for the mirrored camera and views from above the clouds.
  const integrate = (eye: V3, ray: V3, limit: Scalar, skyPass: boolean) =>
    Fn(() => {
      const forward = phase(dot(ray, sun).saturate())
      const horizonLight = twilight(forward)
      const dy = ray.y.greaterThanEqual(0).select(ray.y.max(0.0001), ray.y.min(-0.0001))
      const bottom = float(bandBase).sub(eye.y).div(dy),
        top = float(bandTop).sub(eye.y).div(dy)
      const start = bottom.min(top).max(0)
      const end = bottom.max(top).min(limit).min(24000)
      const radiance = vec3(0).toVar(),
        through = float(1).toVar()
      const segment = end.sub(start)
      // Near the cloud base, pin samples to the entry instead of stretching
      // them with the exit distance. Adjacent grazing rays can exit several
      // km apart. A uniform march would slide big steps through the nearest
      // sunlit puff. The last interval alone should follow a moving surface.
      // A low bank cuts many long, nearly horizontal terrain rays.
      // Anchor the intervals to concentric shells around the eye. Aligning
      // them with the moving cloud entry paints stripes across the cliff.
      const shells = mountainClouds
      const maxSteps = shells ? 121 : skyPass ? 40 : 32
      const linear = skyPass
        ? segment.div(maxSteps)
        : segment.div(10).min(108).max(segment.div(maxSteps))
      // Transition over half a mean free path in full-density cloud.
      const local = smoothstep(bandBase - 0.5 / extinction, bandBase, eye.y).toVar()
      // The 40-sample spacing defines the cloud texture's bandwidth.
      // Keep that footprint unchanged while refining long slant paths
      // under a dense deck. Ease back to the original sampling near or
      // inside a cloud, where the exponential distribution dominates.
      const adaptiveSky = skyPass && !shells
      const stride = adaptiveSky
        ? mix(
            linear,
            linear.min(92).max(segment.div(72)),
            smoothstep(0.23, 0.85, clouds).mul(local.oneMinus()),
          )
        : linear
      const scale = shells ? 4080 : 140
      // First interval ~24.4 m at 32 taps. All 32 span 24 km.
      const rate = Math.log1p(24000 / scale) / maxSteps
      const first = shells ? start.div(scale).add(1).log().div(rate).floor() : float(0)
      const growth = Math.expm1(rate)
      const shift = adaptiveSky ? skyOffset() : float(0.5)
      If(end.greaterThan(start).and(clouds.greaterThan(0)), () => {
        Loop(adaptiveSky ? 72 : maxSteps, ({ i }) => {
          const radius = exp(first.add(float(i)).mul(rate))
            .mul(scale)
            .toVar()
          const begin = shells
            ? radius.sub(scale).max(start)
            : start.add(mix(stride.mul(float(i)), radius.sub(scale), local))
          If(begin.greaterThanEqual(end), () => {
            Break()
          })
          const ds = shells
            ? radius
                .mul(1 + growth)
                .sub(scale)
                .sub(begin)
            : mix(stride, radius.mul(growth), local)
          const clipped = end.sub(begin).min(ds).max(0)
          const step = clipped
          const d = begin.add(step.mul(shift))
          const q = eye.add(ray.mul(d))
          // The footprint controls noise LOD, not optical thickness.
          // A quarter interval retained cloud edges against the fine
          // reference while keeping thin horizontal bands in check.
          const band = adaptiveSky ? mix(linear, radius.mul(growth), local) : ds
          const footprint = mountainClouds
            ? radius.mul(growth * 0.65)
            : band.mul(local.mul(-0.75).add(1))
          const rho = densityAt(q, footprint).toVar()
          If(rho.greaterThan(0.002), () => {
            const height = q.y.sub(bandBase).div(bandTop - bandBase)
            const block =
              mountainClouds && projected
                ? projected
                    .depth(q)
                    .mul(0.221)
                    .add(densityAt(q.add(sun.mul(69)), footprint).mul(0.16))
                    .min(1.35)
                : alpine
                  ? densityAt(q.add(sun.mul(72)), footprint)
                      .mul(0.27)
                      .add(densityAt(q.add(sun.mul(198)), footprint).mul(0.34))
                      .add(densityAt(q.add(sun.mul(540)), footprint).mul(0.39))
                  : densityAt(q.add(sun.mul(165)), footprint)
                      .mul(0.57)
                      .add(densityAt(q.add(sun.mul(465)), footprint).mul(0.43))
            const lit = exp(block.mul(alpine ? -5.63 : -5.1).sub(rho.mul(alpine ? 0.43 : 0.61)))
            const ambient = sky
              .mul(height.mul(0.65).add(0.18))
              .add(horizon.mul(height.mul(0.137).add(0.019)))
            const direct = alpine
              ? solar
                  .mul(lit.mul(1.625).add(exp(block.mul(-1.96)).mul(0.28)))
                  .mul(forward.mul(1.57).add(0.97))
              : solar.mul(lit).mul(forward.mul(1.6).add(0.93))
            const light = mix(horizonLight, ambient.add(direct), exp(d.mul(-0.000042)))
            const tr = exp(rho.mul(step).mul(-extinction)).toVar()
            radiance.addAssign(through.mul(tr.oneMinus()).mul(light))
            through.mulAssign(tr)
          })
          If(through.lessThan(0.009), () => {
            Break()
          })
        })
      })
      return vec4(radiance, through)
    })()
  // March an unclipped sky in a smaller linear HDR target. The scene depth
  // test still resolves every mountain silhouette at the final raster size.
  // Use the actual view per render. Reflection and capture are separate views.
  const focus = uniform(new T.Vector3()),
    axis = uniform(new T.Vector3())
  const u = uniform(new T.Vector3()),
    v = uniform(new T.Vector3())
  const texel = uniform(new T.Vector2())
  const beam = normalize(axis.add(u.mul(screenUV.x.mul(2).sub(1))).add(v.mul(screenUV.y.mul(-2).add(1))))
  const volumePass = integrate(focus.add(origin).sub(offset), beam, float(24000), true)
  class SkyBuffer extends T.RTTNode {
    private raster = new T.Vector2()
    // A transparent shore requests the mirror after the main sky draw has
    // been encoded. On WebGPU the nested mirror pass can finish before the
    // main pass is submitted. Keep their HDR results in distinct textures.
    // Each stage owns one camera and at most one persistent mirror camera.
    private readonly targets = new Map<T.Camera, { target: T.RenderTarget; inputs?: number[] }>()

    override updateBefore(frame: T.NodeFrame) {
      const view = frame.camera!
      let entry = this.targets.get(view)
      if (!entry) {
        const target = this.targets.size ? this.renderTarget!.clone() : this.renderTarget!
        target.texture.name = view.name === 'reflection' ? 'reflection-sky' : 'sky'
        entry = { target }
        this.targets.set(view, entry)
      }
      const { target } = entry
      this.renderTarget = target
      const projection = view.projectionMatrix.elements
      focus.value.setFromMatrixPosition(view.matrixWorld)
      u.value.setFromMatrixColumn(view.matrixWorld, 0).multiplyScalar(1 / projection[0])
      v.value.setFromMatrixColumn(view.matrixWorld, 1).multiplyScalar(1 / projection[5])
      axis.value
        .setFromMatrixColumn(view.matrixWorld, 2)
        .negate()
        .addScaledVector(u.value, projection[8])
        .addScaledVector(v.value, projection[9])
      // A reflection has its own raster. Matching the sky to the parent
      // target avoids running a second full sky march for a half-size mirror.
      const parent =
        alpine && world.render.passes?.mirrorSkyFit !== false ? frame.renderer!.getRenderTarget() : null
      const full = parent
        ? this.raster.set(parent.width, parent.height)
        : frame.renderer!.getDrawingBufferSize(this.raster)
      const ratio = alpine ? (mountainClouds ? 0.72 : 0.51) : 0.34
      const width = Math.max(1, Math.ceil(full.x * ratio))
      const height = Math.max(1, Math.ceil(full.y * ratio))
      if (width !== target.width || height !== target.height) this.setSize(width, height)
      texel.value.set(1 / width, 1 / height)
      if (!cache) return super.updateBefore(frame)
      // Always rebind the target and texel size above, even on a hit after
      // a nested mirror draw. Compare only inputs to the HDR cloud integral.
      const next = [
        ...weatherInputs,
        ...focus.value.toArray(),
        ...axis.value.toArray(),
        ...u.value.toArray(),
        ...v.value.toArray(),
        width,
        height,
      ]
      if (!this.textureNeedsUpdate && entry.inputs?.every((v, i) => v === next[i])) return
      entry.inputs = undefined
      super.updateBefore(frame)
      entry.inputs = next
    }

    override dispose() {
      // RTTNode owns the currently selected target and its quad material.
      for (const { target } of this.targets.values()) if (target !== this.renderTarget) target.dispose()
      this.targets.clear()
      super.dispose()
    }
  }
  const buffer = new SkyBuffer(volumePass, 1, 1, { depthBuffer: false })
  buffer.updateBeforeType = 'render'
  buffer.uvNode = screenUV
  function dome() {
    const elevation = ray.y.max(0)
    const amber = solar
      .mul(0.37)
      .mul(exp(elevation.mul(-12)))
      .mul(smoothstep(0.09, 0.34, sun.y).oneMinus())
    const gradient = mix(
      horizon.mul(0.68),
      sky,
      exp(elevation.mul(mountainClouds ? -8.6 : -5.9)).oneMinus(),
    ).add(amber)
    const disk = pow(mu, 720)
      .mul(4)
      .add(smoothstep(0.99994, 0.99997, mu).mul(18))
    // A separable [1 2 1]/4 filter from four bilinear samples. The sky
    // does not contain geometry. Keep the sun and terrain at full resolution.
    const du = texel.mul(vec2(0.5, 0.5)),
      dv = texel.mul(vec2(-0.5, 0.5))
    const blurred = buffer
      .sample(screenUV.add(du))
      .add(buffer.sample(screenUV.sub(du)))
      .add(buffer.sample(screenUV.add(dv)))
      .add(buffer.sample(screenUV.sub(dv)))
      .mul(0.25)
    const clear = gradient.add(solar.mul(forward.add(disk)))
    let daylight = clear
    if (alpine) {
      // High, wind-sheared veil visible through breaks in the lower layer.
      const high = eye.xz
        .add(wind.mul(1.37))
        .add(ray.xz.mul(float(8140).sub(eye.y).max(180).div(elevation.add(0.054))))
      const veilUv = vec2(high.x.add(high.y.mul(0.87)), high.y.sub(high.x.mul(0.61)).mul(2.39)).mul(
        0.000026,
      )
      const warp = texture(noise, veilUv.mul(0.45)).r
      const brush = texture(noise, veilUv.add(warp.mul(0.24)))
        .r.mul(0.55)
        .add(texture(noise, veilUv.mul(2.41).add(warp.mul(0.6))).r.mul(0.31))
        .add(texture(noise, veilUv.mul(5.97).add(warp.mul(0.81))).r.mul(0.14))
      const veil = smoothstep(0.37, 0.74, brush)
        .mul(mountainClouds ? 0.021 : 0.146)
        .mul(populated)
        .mul(smoothstep(0.012, 0.13, elevation))
      daylight = mix(clear, horizon.mul(1.79).add(solar.mul(forward)), veil)
    }
    const billows = mountainClouds ? mix(blurred, buffer.sample(screenUV), 0.83) : blurred
    const cumulus = billows.rgb.add(daylight.mul(billows.a))
    const altitude = float(bandBase + 128)
      .sub(cloudEye.y)
      .max(50)
    const q = eye.xz.add(ray.xz.mul(altitude.div(elevation.add(0.016)))).add(wind)
    const uv = q.mul(0.00036)
    const warp = texture(noise, uv.mul(0.5)).rr.sub(0.5).mul(0.063)
    const curl = texture(noise, uv.add(warp))
      .r.mul(0.49)
      .add(texture(noise, uv.mul(3.47).add(warp)).r.mul(0.32))
      .add(texture(noise, uv.mul(10.41)).r.mul(0.19))
    const broken = clouds
      .mul(smoothstep(0.07, 0.32, elevation))
      .mul(smoothstep(450, 900, cloudEye.y).oneMinus())
    const skyColor = cumulus.mul(
      float(1).add(curl.sub(0.5).mul(broken).mul(blurred.a.oneMinus()).mul(1.23)),
    )
    return world.render.passes?.atmosphere === false
      ? skyColor
      : lowMist(skyColor, float(24000), eye.add(ray.mul(24000)))
  }
  function atmosphere(base: V3) {
    const k = -0.0037
    const low = exp(eye.y.max(0).mul(k))
      .add(
        exp(
          eye.y
            .add(p.y)
            .max(0)
            .mul(k / 2),
        ).mul(4),
      )
      .add(exp(p.y.max(0).mul(k)))
      .div(6)
    const wetAir = exp(p.y.max(0).mul(-0.018))
      .mul(smoothstep(2700, 14500, distance))
      .mul(0.00037)
    const optical = distance.mul(haze).mul(low.mul(0.000122).add(0.000061).add(wetAir))
    const air = sky
      .mul(0.54)
      .add(horizon.mul(0.26))
      .add(solar.mul(forward.mul(0.4)))
    const far = mix(air, base, exp(optical.negate()))
    const layer = integrate(cloudEye, ray, distance, false)
    return lowMist(layer.rgb.add(far.mul(layer.a)), distance, p)
  }
  return {
    dome,
    atmosphere,
    sunlight,
    update(frame: Frame, camera: ViewCamera) {
      const {
        mist: { height, radius, density },
        cloudBase,
      } = frame
      lift.value = cloudBase - bandBase
      projected?.update([...frame.sun, frame.drift, frame.environment.clouds, noise.version])
      layerSetting.value.set(height, radius, density)
      if (cache) {
        // The absolute eye accounts for origin rebases. The noise texture
        // may have been edited in place without replacing the stage.
        weatherInputs = [
          ...frame.pose.eye,
          ...frame.sun,
          frame.drift,
          frame.environment.clouds,
          cloudBase,
          noise.version,
        ]
        if (density > 0) fog?.update(frame, camera, weatherInputs)
      }
    },
    dispose: () => {
      projected?.dispose()
      fog?.dispose()
      volume.dispose()
      buffer.dispose()
    },
  }
}
