import { compact } from './compact-alpine'
import { SurfaceMaterial } from './surface-buffer'
import * as T from 'three/webgpu'
import { patchMeasurements } from './turf-patches'
import {
  Break,
  If,
  Loop,
  attribute,
  color,
  dFdx,
  dFdy,
  dot,
  float,
  Fn,
  instanceIndex,
  mix,
  normalize,
  positionGeometry,
  pow,
  screenUV,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { turfGrid } from '../../packages/engine/src/turf'
import type { Frame } from '../../packages/engine/src/time'
import type { World } from '../../packages/engine/src/world'
import type { PigmentNodes } from './pigments'
import { surfaceMaps } from './surface-maps'
import { strata } from './strata'
import hummocks from '../../examples/studio/assets/alpine/hummocks.jpg?url'
import heath from '../../examples/studio/assets/alpine/heath.jpg?url'
import moss from '../../examples/studio/assets/alpine/moss.jpg?url'
import shoots from '../../examples/studio/assets/alpine/shoots.jpg?url'

type Scalar = T.Node<'float'>
type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>
const { near, far, fibres, layers } = turfGrid
type Input = {
  world: World
  noise: T.Texture
  p: V3
  ray: V3
  eye: V3
  sun: V3
  irradiance: Scalar
  visibility: Scalar
  palette: PigmentNodes
  cover: Scalar
  line: Scalar
  gust: (q: V2) => Scalar
}

// A layer of living material has its own profile above the mineral substrate.
// Roots, the lower skin, the sparse upper fronds and the distant integral all
// sample this profile. The plate contains measurements and no baked lighting.
export function turfMaterial({
  world,
  noise,
  p,
  ray,
  eye,
  sun,
  irradiance,
  visibility,
  palette,
  cover,
  line,
  gust,
}: Input) {
  const { maps, ready, dispose } = surfaceMaps(
    world.render.passes?.compactAlpine ? compact.turf : { hummocks, heath, moss, shoots },
  )
  const depth = uniform(0.143),
    moisture = uniform(0.49)
  const cfg = world.render.passes
  // Keep footprints in metres when the 2K habitat and 1K shoots are
  // prefiltered. Sample the same root spacing and slice through the same
  // canopy in the trace, shell and compute paths.
  const rootBias = cfg?.compactAlpine ? 2 : 0
  const shootsSize = cfg?.compactAlpine ? 512 : 1024
  const relief = cfg?.turfRelief !== false
  const trace = cfg?.turfTrace !== false
  const detail = trace && cfg?.turfFibres !== false && cfg?.turfShoots !== false
  const shore = world.water?.level ?? -50000
  const zenith = color(world.environment.zenith),
    horizon = color(world.environment.horizon),
    solar = color(world.environment.sun)
  // Exposed swathes dry out earlier. Keep patch boundaries fixed between
  // individual leaves and the integrated colour of the distant meadow.
  function curing(point: V3, area: Scalar, broad: Scalar) {
    const bank = world.water ? smoothstep(0.2, 4.5, point.y.sub(shore)).oneMinus().mul(0.094) : float(0)
    return area.mul(0.46).add(broad.mul(0.54)).add(moisture.sub(0.46).mul(-0.39)).sub(bank)
  }
  // Fixed LOD at roots, derivative-aware filtering in the fragment. A change
  // of camera FOV must never relocate a root or open a hole in a tile border.
  function coverField(point: V3, fit: Scalar, surface = false) {
    const read = (map: T.Texture, q: V2, mip = 0) => {
      const t = texture(map, q)
      return surface ? t.rgb : t.level(float(mip)).rgb
    }
    const x = point.xz.mul(vec2(1, -1))
    const area = read(noise, x.mul(0.00179)).r
    const broad = read(noise, x.mul(0.0116).add(area.mul(0.136))).r
    const turn = vec2(x.x.mul(0.77).add(x.y.mul(0.638)), x.y.mul(0.77).sub(x.x.mul(0.638)))
    const drift = vec2(
      read(noise, turn.mul(0.026).add(broad.mul(0.045))).r,
      read(noise, turn.yx.mul(0.017).add(area.mul(0.091))).r,
    ).sub(0.5)
    const q = x.div(8.1).add(drift.mul(0.032)).add(broad.mul(0.093))
    const q2 = turn.div(29).sub(drift.yx.mul(0.013)).add(area.mul(0.14))
    const sample = (at: V2, mip: number) =>
      cfg?.turfTiling === false
        ? { health: read(maps.heath, at, mip), grade: read(maps.hummocks, at, mip) }
        : patchMeasurements(noise, maps.heath, maps.hummocks, at, surface, mip)
    const { health: bank, grade: pad } = sample(q, 3 - rootBias)
    const { health: seam, grade: ridge } = sample(q2, 2 - rootBias)
    const depthMap = pad.b.mul(0.63).add(ridge.b.mul(0.37))
    const tuft = bank.r.mul(0.49).add(seam.r.mul(0.51))
    const precipitation = area.sub(0.5).mul(0.34).add(broad.sub(0.5).mul(0.47)).add(drift.r.mul(0.235))
    const vitality = fit
      .mul(0.84)
      .add(precipitation)
      .add(tuft.sub(0.5).mul(0.49))
      .add(bank.b.sub(0.5).mul(0.19))
      .add(depthMap.sub(0.5).mul(0.23))
    const stones =
      cfg?.grassSubstrate === false
        ? float(0)
        : smoothstep(
            0.48,
            0.76,
            seam.r.oneMinus().mul(0.76).add(bank.r.oneMinus().mul(0.24)).add(drift.y.mul(0.43)),
          )
    const bankLevel = point.y.sub(shore).add(precipitation.mul(0.41)).add(pad.b.sub(0.5).mul(0.23))
    const thaw = smoothstep(-512, -112, point.y.sub(line).add(precipitation.mul(305))).oneMinus()
    const active = cover
      .mul(smoothstep(0.21, 0.956, bankLevel))
      .mul(thaw)
      .mul(smoothstep(0.045, 0.24, fit))
    const home = vitality.mul(stones.mul(-0.69).add(1)).mul(active)
    const mass = smoothstep(0.077, 0.578, home)
    // A tussock favours damp seams between the rounder, wind-exposed
    // cushions. More moss does not necessarily mean more tall blades.
    const lush = seam.b.mul(0.38).add(bank.b.mul(0.29)).add(broad.mul(0.33)).add(drift.y.mul(0.31))
    const pasture = smoothstep(
      0.301,
      0.641,
      lush.add(moisture.sub(0.45).mul(0.14)).sub(pad.b.sub(0.5).mul(0.23)),
    )
    const stand = mass.mul(pasture.mul(0.89).add(0.072)).mul(smoothstep(0.17, 0.48, home))
    const h = pad.b.mul(0.65).add(ridge.b.mul(0.35)).add(bank.g.sub(0.5).mul(0.12))
    const body = h.mul(1.19).sub(0.028).max(0.09).mul(mass).mul(depth)
    const d = point.sub(eye).length()
    const swell = swellAt(d)
    const lift = body.mul(swell)
    return {
      distance: d,
      mass,
      stand,
      lift,
      body,
      bank,
      seam,
      pad,
      ridge,
      tuft,
      area,
      broad,
      drift,
      h,
      stones,
      swell,
      pasture,
    }
  }
  function swellAt(distance: Scalar) {
    return relief ? smoothstep(near, far, distance).oneMinus() : float(0)
  }
  // Everything produced here is independent of camera orientation, wind
  // and sunlight. Height taper and bending stay in the vertex shader.
  function growth(point: V3, fit: Scalar) {
    const f = coverField(point, fit)
    const scale = f.broad.mul(0.78).add(0.63).mul(f.pad.b.mul(0.33).add(0.881))
    const grass = vec4(scale, f.stand, f.pasture, f.body)
    const humid = f.bank.b.mul(0.51).add(f.seam.b.mul(0.33)).add(f.broad.mul(0.16))
    const rosette = smoothstep(0.45, 0.678, humid.add(f.drift.x.mul(0.34)).sub(f.stones.mul(0.19)))
    const buds = smoothstep(0.483, 0.66, humid.add(f.drift.y.mul(0.29)))
    const health = f.bank.b.mul(0.55).add(f.pasture.mul(0.27))
    return { grass, herb: vec4(f.mass, rosette, buds, health) }
  }
  // Follow the eye ray through the top few millimetres of the displaced
  // bed. Stop at the first canopy hit, interpolate the last two samples,
  // then inspect the same height field towards the sun. Only the outer
  // envelope owns depth. The geological surface remains a single draw.
  function traceBuds(uv: V2, n: V3, extent: Scalar) {
    const dx = dFdx(uv),
      dy = dFdy(uv)
    const slope = ray.xz.mul(vec2(1, -1)).mul(n.y).div(dot(n, ray).abs().max(0.183))
    const span = slope.mul(extent).mul(2)
    const anchor = uv.sub(span.mul(0.32))
    const lod = dx.length().min(dy.length()).max(span.length().mul(0.042)).mul(shootsSize).max(1).log2()
    const lookup = (q: V2) => texture(maps.shoots, q).level(lod).rgb
    const height = (x: V3) => x.b.mul(0.68).add(x.r.mul(0.32))
    const at = Fn(() => {
      // Different pixels stop on different leaves. Evaluate the derivative
      // before the first divergent break, once per pixel.
      const mip = lod.toVar()
      const travel = float(0).toVar()
      const before = float(1).toVar()
      const count = 24
      Loop(count, ({ i }) => {
        const d = float(i).add(1).div(count)
        const z = height(texture(maps.shoots, anchor.add(span.mul(d))).level(mip).rgb)
        const gap = d.oneMinus().sub(z)
        If(gap.lessThanEqual(0), () => {
          const intersection = gap.div(before.sub(gap).max(0.00001))
          travel.assign(d.add(intersection.div(count)))
          Break()
        })
        before.assign(gap)
      })
      return travel
    })()
    const top = at.oneMinus()
    const hit = anchor.add(span.mul(at))
    const delta = sun.xz.mul(vec2(1, -1)).mul(extent).mul(2).mul(n.y).div(dot(sun, n).max(0.25))
    const gap1 = height(lookup(hit.add(delta.mul(0.134)))).sub(top.add(0.134))
    const gap2 = height(lookup(hit.add(delta.mul(0.32)))).sub(top.add(0.32))
    const shade = smoothstep(-0.075, 0.24, gap1.max(gap2)).mul(-0.57).add(1)
    return {
      head: texture(maps.moss, hit).grad(dx, dy),
      buds: texture(maps.shoots, hit).grad(dx, dy),
      top,
      shade,
    }
  }
  // Projecting the short fibres only into the albedo loses most of their
  // response at a low sun angle. Keep slopes, tip occlusion, and a soft rim.
  function reflect(
    point: V3,
    fit: Scalar,
    normal: V3,
    occlusion: Scalar,
    fraction: Scalar,
    raised: boolean,
    shell: boolean,
    extent?: Scalar,
    uvOrigin?: V2,
  ) {
    const field = coverField(point, fit, true)
    const { mass, area, broad, bank, seam, pad, ridge, tuft, drift, h, pasture } = field
    const axis = uvOrigin ?? vec2(point.x, point.z.negate())
    const micro = axis.mul(2).add(drift.mul(0.083)).add(broad.mul(0.127))
    const traced = extent ? traceBuds(micro, normal, extent) : undefined
    const layer = traced?.top ?? fraction
    const head = traced?.head ?? texture(maps.moss, micro)
    const local = traced?.buds ?? texture(maps.shoots, micro)
    const lean = vec2(drift.x.add(0.136), drift.y.add(0.057))
    const sweep = shell ? layer.mul(layer).mul(gust(point.xz).mul(0.022).add(0.055)) : float(0)
    const buds = shell && !traced ? texture(maps.shoots, micro.add(lean.mul(sweep))) : local
    const north = vec2(
      ridge.r.mul(0.77).sub(ridge.g.mul(0.638)).sub(0.066),
      ridge.r.mul(0.638).add(ridge.g.mul(0.77)).sub(0.704),
    )
    const low = pad.rg
      .sub(0.5)
      .mul(raised ? 0.59 : 1.76)
      .add(north.mul(0.834))
    const fringe = head.rg.sub(0.5).mul(1.69)
    const t = low.add(fringe)
    const n = normalize(normal.add(vec3(t.x, 0, t.y.negate())))
    const lambert = dot(n, sun).saturate()
    const facing = dot(n, ray.negate()).saturate()
    const grazing = pow(facing.oneMinus(), 3)
    const centre = bank.g.mul(0.62).add(seam.g.mul(0.38))
    const pale = curing(point, area, broad)
      .add(drift.y.mul(0.29))
      .sub(bank.b.sub(0.5).mul(0.24))
      .add(seam.r.sub(0.5).mul(0.21))
    const dark = mix(color('#263513'), color('#334423'), moisture)
    const vigorous = mix(
      dark,
      palette.high,
      smoothstep(0.22, 0.78, tuft.mul(0.57).add(buds.g.mul(0.43))),
    )
    const senescent = mix(color('#866533'), color('#a2934d'), smoothstep(0.41, 0.86, centre))
    const straw = smoothstep(0.45, 0.75, pale.add(buds.g.sub(0.5).mul(-0.19))).mul(0.73)
    const dry = mix(vigorous, senescent, straw)
    const velvet = mix(
      dry,
      vec3(0.133, 0.142, 0.057),
      smoothstep(0.55, 0.923, h.add(drift.x.mul(0.28))).mul(0.26),
    )
    const colour = mix(velvet, vec3(0.156, 0.19, 0.087), smoothstep(0.66, 0.9, layer).mul(0.07))
    const root = local.b.mul(0.29).add(local.r.mul(0.31)).add(head.b.mul(0.4))
    const tone = centre
      .sub(0.497)
      .mul(1.12)
      .add(root.sub(0.475).mul(0.73))
      .add(h.sub(0.5).mul(0.54))
      .add(tuft.sub(0.5).mul(0.24))
      .add(0.926)
      .clamp(0.28, 1.65)
    const ambient = horizon.mul(normal.y.mul(0.176).add(0.45)).add(zenith.mul(0.582))
    const soft = solar
      .mul(irradiance)
      .mul(lambert.mul(1.69).add(0.177))
      .mul(traced?.shade ?? 1)
    const back = dot(ray, sun).saturate().pow(5)
    const sheen = grazing.mul(back.mul(0.39).add(0.094)).mul(irradiance.add(0.37))
    const glow = ambient.add(soft).add(horizon.mul(sheen))
    const skyAccess = occlusion.mul(0.77).add(0.23)
    const shade = layer
      .mul(traced ? 0.519 : 0.38)
      .add(traced ? 0.618 : 0.772)
      .mul(pasture.mul(-0.13).add(1))
    const light = colour.mul(tone.mul(tone)).mul(glow).mul(skyAccess).mul(shade)
    const chance = buds.b.mul(0.81).add(buds.g.mul(0.24)).add(bank.b.sub(0.5).mul(0.27))
    return { light, mass, field, chance }
  }
  // Rock caps receive the same fronds as the meadow. Restrict them to
  // surfaces that can hold humus. Mineral fissures show through below the
  // wet cushions, even on an otherwise horizontal surface.
  function caps(point: V3, n: V3, hold: Scalar) {
    const q = point.xz.mul(vec2(1, -1)).add(point.y.mul(vec2(0.037, -0.078)))
    const a = texture(maps.heath, q.mul(0.318))
    const b = texture(maps.hummocks, q.mul(0.318))
    const normal = n.mul(n)
    const weights = normal.div(dot(normal, vec3(1)).max(1e-5))
    const cap = strata(maps.moss, point.mul(2.17).add(a.rgb.mul(0.031)), weights)
    const buds = texture(maps.shoots, q.mul(2.17).add(a.rg.mul(0.031)))
    const green = a.r.mul(0.56).add(buds.g.mul(0.31)).add(b.b.mul(0.13))
    const presence = hold.add(green.sub(0.5).mul(0.47)).add(cap.value.sub(0.49).mul(0.58))
    const mass = smoothstep(0.898, 1.154, presence).mul(smoothstep(0.18, 0.686, n.y))
    const tone = a.g.mul(0.27).add(cap.value.mul(0.48)).add(buds.b.mul(0.25))
    const lichen = smoothstep(0.466, 0.832, b.b.add(buds.g.sub(0.5).mul(0.43)))
    const shade = mix(color('#2e3922'), palette.high.mul(0.583), smoothstep(0.23, 0.78, green))
    const cushion = mix(shade, color('#7c784a'), lichen.mul(0.39))
    const gradient = cap.gradient
      .mul(2.253)
      .add(vec3(b.r.sub(0.5), 0, b.g.oneMinus().sub(0.5)).mul(1.08))
    return { mass, cushion, tone, gradient }
  }
  function ground(soil: V3, n: V3, snow: Scalar, occlusion: Scalar) {
    const fit = attribute('grassHabitat', 'float')
    const { light, mass, field } = reflect(p, fit, n, occlusion, float(0.21), false, false)
    const contact = mass.mul(field.swell).mul(smoothstep(0, 0.023, depth))
    const amount = mass.mul(snow.oneMinus())
    const underside = soil.mul(mass.mul(-0.4).add(1))
    return mix(underside, light.mul(contact.mul(-0.22).add(1)), amount)
  }
  function mossTip(source: V3, base: ReturnType<typeof coverField>) {
    const uv = source.xz.mul(vec2(2, -2)).add(base.drift.mul(0.083)).add(base.broad.mul(0.127))
    const tip = texture(maps.shoots, uv).level(float(cfg?.compactAlpine ? 2.5 : 3.5))
    return tip.b.mul(0.68).add(tip.r.mul(0.32))
  }
  function litterBed(source: V3, fit: Scalar) {
    const f = coverField(source, fit)
    const inside = smoothstep(0.07, 0.56, f.mass)
    const close = smoothstep(turfGrid.shoots * 0.62, turfGrid.shoots, f.distance).oneMinus()
    const extension = depth.mul(f.h.mul(0.126).add(0.017)).mul(inside)
    const pile = extension.mul(trace ? 0.68 : 1)
    const tip = extension.mul(mossTip(source, f).mul(0.82).add(0.29)).add(0.007)
    const canopy = detail ? mix(pile, tip, close) : pile
    const lift = (relief ? f.lift : float(0)).add(cfg?.turfFibres === false ? 0 : canopy)
    return { lift, mass: f.mass, dry: curing(source, f.area, f.broad) }
  }
  function coats(occlusion: Scalar) {
    function layerMaterial(shell: boolean, fine = false) {
      const m = new SurfaceMaterial('turf', visibility, fine ? 1 : shell ? 2 : 3)
      const source = positionGeometry
      const fit = attribute('grassHabitat', 'float')
      const base = coverField(source, fit)
      const d = source.sub(eye).length()
      const lift = relief ? base.lift : float(0)
      const inside = smoothstep(0.07, 0.56, base.mass)
      const collapse = smoothstep(fibres * 0.56, fibres, d).oneMinus()
      const level = shell ? (trace ? float(1) : instanceIndex.toFloat().add(1).div(layers)) : float(0)
      const amount = shell ? level.mul(collapse) : float(0)
      const extension = amount.mul(depth).mul(base.h.mul(0.126).add(0.017)).mul(inside)
      const close = smoothstep(turfGrid.shoots * 0.62, turfGrid.shoots, d).oneMinus()
      const cap = mossTip(source, base)
      const crown = extension.mul(cap.mul(0.82).add(0.29)).add(close.mul(0.059).sub(0.052))
      const sink = detail && !fine ? close.mul(lift.mul(0.44).min(0.037)) : float(0)
      const raised = lift.sub(sink).add(fine ? crown : extension.mul(trace ? 0.68 : 1))
      const rim = (fine ? close : shell ? collapse : base.swell).mul(inside)
      const elevation = raised.sub(rim.oneMinus().mul(0.025))
      m.positionNode = source.add(vec3(0, elevation, 0))
      // Rebase before interpolation. One float ULP in alpine survey space
      // can otherwise exceed the size of an individual moss shoot.
      const relative = source.sub(eye.div(32).floor().mul(32))
      const nearby = varying(relative.add(vec3(0, elevation, 0)))
      const axis = nearby.xz.mul(vec2(1, -1))
      const face = normalize(dFdy(nearby).cross(dFdx(nearby)))
      // The raised triangles define the silhouette. Trace and light the
      // tiny shoots in the continuous tangent field of the terrain and
      // tuft, or grazing rays will shear their UV at every triangle edge.
      const terrain = varying(relative)
      const plane = normalize(dFdy(terrain).cross(dFdx(terrain)))
      const foundation = plane.mul(plane.y.sign())
      const grade = base.pad.rg.sub(0.5).mul(vec2(1.41, -1.41)).mul(base.swell).mul(inside)
      const tangent = normalize(foundation.add(varying(vec3(grade.x, 0, grade.y))))
      const normal = shell && trace ? tangent : face.mul(face.y.sign())
      const fraction = varying(level)
      const fade = varying(rim)
      const basePoint = varying(source)
      const { mass, light, chance } = reflect(
        basePoint,
        fit,
        normal,
        occlusion,
        fraction,
        true,
        shell,
        trace && shell ? varying(fine ? extension.mul(0.56) : extension) : undefined,
        axis,
      )
      const lightTip =
        shell && !trace
          ? smoothstep(fraction.mul(0.63).add(0.184), fraction.mul(0.61).add(0.39), chance)
          : float(1)
      const opacity = smoothstep(0.16, 0.83, mass).mul(fade).mul(lightTip)
      const vignette = smoothstep(0.26, 0.82, screenUV.sub(0.5).length()).mul(-0.31).add(1)
      const tint = light.mul(vignette)
      m.alphaToCoverage = true
      m.fragmentNode = Fn(() => {
        const result = vec4(tint, opacity).toVar()
        opacity.lessThan(0.031).discard()
        return result
      })()
      return m
    }
    const bed = relief ? layerMaterial(false) : undefined
    const pile = cfg?.turfFibres === false ? undefined : layerMaterial(true)
    const shoots = detail ? layerMaterial(true, true) : undefined
    return {
      bed,
      fibres: pile,
      shoots,
      trace,
      shadows: cfg?.shadows !== false && cfg?.turfShadows !== false,
      dispose() {
        bed?.dispose()
        pile?.dispose()
        shoots?.dispose()
      },
    }
  }
  return {
    ready,
    dispose,
    ground,
    moss: maps.moss,
    coats,
    coverField,
    litterBed,
    moisture,
    curing,
    caps,
    growth,
    swellAt,
    update(frame: Frame) {
      depth.value = frame.turfDepth
      moisture.value = frame.wetness
    },
  }
}
