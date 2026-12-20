import type * as T from 'three/webgpu'
import { dFdx, dFdy, dot, int, mix, smoothstep, texture, vec2, vec3 } from 'three/tsl'
import type { bankMaps } from './bank-maps'
import { patchTriangle } from './turf-patches'

type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>
type Maps = ReturnType<typeof bankMaps>
export type Mineral = {
  baseColor: V3
  gradient: V3
  height: Scalar
  roughness: Scalar
  ao: Scalar
}

// Cover a substrate from its hollows upward. m(1-m) gives exactly the
// specified endpoints even for a tall grain over an empty mask.
export function layer(base: Mineral, top: Mineral, coverage: Scalar): Mineral {
  const m = coverage.saturate()
  const h = top.height.sub(base.height)
  const weight = m.add(h.mul(m).mul(m.oneMinus()).mul(2.8)).saturate()
  return {
    baseColor: mix(base.baseColor, top.baseColor, weight),
    gradient: mix(base.gradient, top.gradient, weight),
    height: mix(base.height, top.height, weight),
    roughness: mix(base.roughness.pow2(), top.roughness.pow2(), weight).sqrt(),
    ao: mix(base.ao, top.ao, weight),
  }
}

// Metres per repeat, mean of the displacement scan and its contrast.
// Heights are relative within each scan, never metres of vertex displacement.
const scans = {
  stone: [0, 2, 0.666, 2.5],
  gravel: [1, 2, 0.619, 2.9],
  sand: [2, 1.87, 0.501, 11],
  lichen: [3, 3, 0.602, 1.5],
} as const

function mineral(maps: Maps, key: keyof typeof scans, point: V2, noise?: T.Texture): Mineral {
  const [slice, width, centre, contrast] = scans[key]
  const uv = point.div(width)
  const sample = (coord: V2, turn?: V2) => {
    const read = (map: T.DataArrayTexture) => {
      const node = texture(map, coord).depth(int(slice))
      return turn ? node.grad(dFdx(uv).mul(turn), dFdy(uv).mul(turn)) : node
    }
    const c = read(maps.color),
      r = read(maps.relief)
    const xy = r.rg.mul(2).sub(1)
    const slope = (turn ? xy.mul(turn) : xy).div(dot(xy, xy).oneMinus().max(0.28).sqrt())
    return { c, r, slope }
  }
  const readTile = () => {
    if (!noise) return sample(uv)
    const { a, b, c, weights } = patchTriangle(uv, noise)
    const A = sample(a.coord, a.turn),
      B = sample(b.coord, b.turn),
      C = sample(c.coord, c.turn)
    // Physical quantities use a partition of unity. Only the signed,
    // zero-centred slopes use the variance-preserving weights directly.
    const w = weights.div(dot(weights, vec3(1)))
    return {
      c: A.c.mul(w.x).add(B.c.mul(w.y)).add(C.c.mul(w.z)),
      r: A.r.mul(w.x).add(B.r.mul(w.y)).add(C.r.mul(w.z)),
      slope: A.slope.mul(weights.x).add(B.slope.mul(weights.y)).add(C.slope.mul(weights.z)),
    }
  }
  const { c, r, slope } = readTile()
  return {
    baseColor: c.rgb,
    gradient: vec3(slope.x, 0, slope.y.negate()),
    height: r.a.sub(centre).mul(contrast).add(0.5).saturate(),
    roughness: r.b,
    ao: c.a,
  }
}

export function bankSurface(
  maps: Maps,
  noise: T.Texture,
  heading: number,
  p: V3,
  n: V3,
  height: Scalar,
  runoff: Scalar,
  shelter: Scalar,
  wet: Scalar,
  contact: Scalar,
  amounts: T.Node<'vec4'>,
  detail: Scalar,
) {
  const angle = (heading * Math.PI) / 180
  const across = vec2(Math.cos(angle), Math.sin(angle))
  const along = vec2(Math.sin(angle), -Math.cos(angle))
  const uv = p.xz
  // noiseTile.r = six-octave fBm, gb = independent seeded value fields.
  // Bend the sediment bands in the river frame, not the texture normals.
  const macro = texture(noise, uv.mul(0.006))
  const bend = texture(noise, uv.mul(0.052)).r.sub(0.5)
  const course = vec2(dot(uv, along).mul(0.026), dot(uv, across).add(bend.mul(0.69)).mul(0.142))
  const bars = texture(noise, course).r
  const grain = texture(noise, uv.mul(0.51).add(bend.mul(0.14)))
  const ridge = bars.mul(2).sub(1).abs().oneMinus().pow2()
  const deposit = bars.sub(0.5).mul(1.22).add(macro.r.sub(0.5).mul(0.65)).add(grain.r.sub(0.5).mul(0.58))
  const cells = texture(noise, uv.mul(0.23).add(grain.gb.sub(0.5).mul(0.003)).add(bend.mul(0.034))).a
  const seams = smoothstep(0.025, 0.19, cells).oneMinus()
  const flat = smoothstep(0.64, 0.96, n.y)
  const shore = smoothstep(0.18, 1.58, height.add(deposit.mul(0.55))).oneMinus()
  const sediment = smoothstep(
    -0.21,
    0.22,
    deposit
      .add(cells.sub(0.3).mul(0.24))
      .add(shore.mul(0.25))
      .add(flat.mul(0.36))
      .sub(0.38)
      .add(contact.mul(0.32)),
  )
  const sandMask = smoothstep(
    0.03,
    0.38,
    deposit.add(ridge.mul(0.085)).add(seams.mul(0.089)).add(runoff.mul(0.13)),
  ).mul(flat)
  const moisture = wet.mul(0.42).add(runoff.mul(0.26)).add(shelter.mul(0.1)).add(shore.mul(0.14))
  const lichenMask = smoothstep(
    0.53,
    0.83,
    macro.r.add(bend.mul(0.54)).add(moisture.mul(0.42)).add(contact.mul(0.34)),
  ).mul(smoothstep(0.36, 1.19, height))
  const rock = mineral(maps, 'stone', uv, noise)
  const gravel = mineral(maps, 'gravel', uv, noise)
  const sand = mineral(maps, 'sand', uv, noise)
  const lichen = mineral(maps, 'lichen', uv)
  // Cool the warm source rock and dampen the yellow lichen for this valley.
  const bed = { ...rock, baseColor: rock.baseColor.mul(vec3(0.72, 0.89, 1.29)).mul(amounts.x) }
  const grit = { ...gravel, baseColor: gravel.baseColor.mul(vec3(1.26, 1.18, 1.09)) }
  const silt = { ...sand, baseColor: sand.baseColor.mul(vec3(1.37, 1.28, 1.28)) }
  const crust = { ...lichen, baseColor: lichen.baseColor.mul(vec3(0.5, 0.55, 0.54)) }
  const mixBed = layer(bed, grit, sediment.mul(amounts.y))
  const soil = layer(layer(mixBed, silt, sandMask.mul(amounts.z)), crust, lichenMask.mul(amounts.w))
  const toe = smoothstep(
    0.018,
    0.36,
    height.add(soil.height.sub(0.5).mul(0.18)).add(bend.mul(0.25)).add(deposit.mul(0.23)),
  ).oneMinus()
  const damp = moisture.add(toe.mul(0.62)).add(seams.mul(0.034)).saturate()
  // Reuse the same array reads in the transition to the regional shader.
  // Its convention is half slope and sqrt of relative luminance, mean 0.466.
  function regional(tile: Mineral, mean: number) {
    const luminance = dot(tile.baseColor, vec3(0.2126, 0.7152, 0.0722))
    return { gradient: tile.gradient.mul(0.5), value: luminance.div(mean).sqrt().mul(0.466) }
  }
  return {
    ...soil,
    pebbles: regional(gravel, 0.08),
    moss: regional(lichen, 0.158),
    baseColor: soil.baseColor.mul(macro.r.sub(0.5).mul(0.75).add(1)).mul(damp.mul(-0.54).add(1)),
    gradient: soil.gradient.mul(0.86).add(sand.gradient.mul(0.25).mul(detail)),
    ao: soil.ao.mul(seams.mul(-0.087).add(1)),
    damp,
  }
}
