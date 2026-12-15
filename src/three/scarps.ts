import * as T from 'three/webgpu'
import {
  attribute,
  cross,
  dot,
  vec2,
  float,
  normalize,
  mix,
  normalWorld,
  smoothstep,
  texture,
  uv,
  vec3,
} from 'three/tsl'
import { surfaceAt } from '../engine/rocks'
import { scarpChart, scarpPoint, scarpSites, talusFan, type Scarp } from '../engine/scarps'
import { stoneTop, cliffTop } from '../engine/view-obstacles'
import type { World } from '../engine/world'
import type { Ground } from '../engine/adaptive'
import { boulderLayer, rangeLayer, rockLayer } from './contact'
import { pack, highlands, hasScans, scanUrl, type ScanLayers } from './scan-pack'
import { granite } from './minerals'
import { bedrock, linearPigment, scanPlane } from './scan-material'
import { refitRim } from './rock-rim'
import { surfaceMaps } from './terrain-maps'
import type { Daylight } from './daylight'
import type { PigmentNodes } from './pigments'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

function decode(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0)).buffer
}

type Exposure = NonNullable<World['terrain']['ledges']>['face']
function sourceChart(kind?: Exposure) {
  const face = kind === 'sandstone' ? undefined : kind
  const source = face ? highlands?.faces[face] : pack?.cliff
  if (!source) return
  const p = new Float32Array(decode(source.p))
  const vertices = face ? scarpChart(p) : p
  const rim = face ? new Uint8Array(decode(highlands!.faces[face].rim)) : undefined
  const indices = new Uint32Array(decode(source.index))
  return { source, vertices, indices, rim }
}
export function scanObstacles(world: World, terrain: Ground) {
  if (!hasScans(world) || !(world.terrain.ledges || world.terrain.elevation?.piedmont?.scarps?.length))
    return
  const sites = scarpSites(world, terrain)
  if (!sites.length) return
  const { vertices, indices, rim } = sourceChart(world.terrain.ledges?.face)!
  const caps = cliffTop(terrain, sites, vertices, indices, rim)
  const debris = stoneTop(talusFan(world, terrain, sites))
  return (x: number, z: number) => Math.max(caps(x, z), debris(x, z))
}

export function buildScarps(
  sites: Scarp[],
  terrain: Ground,
  material: T.Material,
  origin: T.Vector3,
  face?: Exposure,
) {
  if (!sites.length) return []
  const { source, vertices, indices, rim } = sourceChart(face)!
  const normals = new Float32Array(decode(source.n))
  const coords = new Float32Array(decode(source.uv))
  const bed = (x: number, z: number) => surfaceAt(terrain, x, z)
  // One drawable per exposure so culled ridges do not cost 21–32k faces
  // apiece in all three shadow maps. Keep UV seams from the FBX.
  return sites.map((s) => {
    const g = new T.BufferGeometry()
    const p = new Float32Array(vertices.length),
      n = new Float32Array(vertices.length)
    const clearance = new Float32Array(vertices.length / 3)
    const drop = rim ? new Float32Array(clearance.length) : undefined
    const normal = new T.Vector3()
    for (let i = 0; i < vertices.length; i += 3) {
      const point = scarpPoint(s, vertices[i], vertices[i + 1], vertices[i + 2], bed, rim?.[i / 3])
      p[i] = point.x
      p[i + 1] = point.y
      p[i + 2] = point.z
      clearance[i / 3] = (point.y - point.floor) / s.span
      if (drop) drop[i / 3] = point.drop
      const ny = normals[i + 1] / s.height
      const nx = normals[i] - ny * s.dip,
        nz = normals[i + 2] / s.depth
      normal
        .set(nx * s.nz + nz * s.nx, ny, -nx * s.nx + nz * s.nz)
        .normalize()
        .toArray(n, i)
    }
    g.setAttribute('position', new T.BufferAttribute(p, 3))
    g.setAttribute('uv', new T.BufferAttribute(coords, 2))
    g.setAttribute('clearance', new T.BufferAttribute(clearance, 1))
    g.setIndex(new T.BufferAttribute(indices, 1))
    if (drop) refitRim(g, n, drop)
    else g.setAttribute('normal', new T.BufferAttribute(n, 3))
    g.computeTangents()
    const mesh = new T.Mesh(g, material)
    mesh.position.copy(origin).negate()
    mesh.castShadow = mesh.receiveShadow = true
    mesh.layers.enable(rangeLayer)
    mesh.layers.enable(rockLayer)
    mesh.layers.enable(boulderLayer)
    return mesh
  })
}

function cliffMaps(face?: Exclude<Exposure, 'sandstone'>) {
  const region = face ? 'highlands' : 'desert'
  const charts = surfaceMaps({
    base: scanUrl(face ?? 'cliff', 'base', region),
    normal: scanUrl(face ?? 'cliff', 'normal', region),
    properties: scanUrl(face ?? 'cliff', 'properties', region),
  })
  function sample() {
    const { base, normal, properties } = charts.maps
    const xy = uv()
    const pigment = linearPigment(texture(base, xy).rgb)
    const vector = texture(normal, xy).rgb.mul(2).sub(1)
    const masks = texture(properties, xy)
    const t = attribute('tangent', 'vec4')
    const along = normalize(t.xyz.sub(normalWorld.mul(dot(t.xyz, normalWorld))))
    const across = cross(normalWorld, along).mul(t.w)
    const scanned = normalize(
      along.mul(vector.x).add(across.mul(vector.y)).add(normalWorld.mul(vector.z)),
    )
    return { pigment, masks, scanned }
  }
  return { sample, ready: charts.ready, dispose: charts.dispose }
}
export function scarpFinish(
  layers: ScanLayers,
  outdoor: Daylight,
  palette: PigmentNodes,
  noise: T.Texture,
  p: V3,
  sun: V3,
  light: Scalar,
  distance: Scalar,
) {
  const charts = cliffMaps()
  function reflect() {
    const { pigment, masks, scanned } = charts.sample()
    const close = smoothstep(3, 36, distance).oneMinus()
    const rock = granite(layers, p, normalWorld, close)
    const n = normalize(scanned.add(rock.gradient.mul(close).mul(0.62)))
    const exposure = smoothstep(0.003, 0.054, attribute('clearance', 'float'))
    const stain = texture(noise, p.xz.add(p.y.mul(0.43)).mul(0.028)).r
    const tone = dot(pigment, vec3(0.2126, 0.7152, 0.0722))
    const oxide = mix(palette.rock, palette.high, stain.mul(0.41))
    const mineral = mix(pigment, oxide.mul(tone.mul(7.1)), 0.61).mul(
      rock.value.sub(0.41).mul(1.18).mul(close).add(1),
    )
    const albedo = mix(mineral, palette.high.mul(0.83), exposure.oneMinus().mul(0.43))
    return outdoor.illuminate({
      albedo,
      normal: n,
      geometric: normalWorld,
      roughness: masks.g,
      diffuse: dot(n, sun).saturate(),
      light,
      skyView: exposure.mul(0.27).add(0.73),
      ground: mix(palette.high, palette.sand, 0.44),
      ao: masks.r.mul(exposure.mul(0.46).add(0.54)),
    })
  }
  return { reflect, ready: charts.ready, dispose: charts.dispose }
}

export function volcanicFinish(
  face: Exclude<Exposure, 'sandstone'>,
  layers: ScanLayers,
  outdoor: Daylight,
  palette: PigmentNodes,
  noise: T.Texture,
  p: V3,
  sun: V3,
  light: Scalar,
  distance: Scalar,
  climate: V3,
  banded: boolean,
) {
  const charts = cliffMaps(face)
  // Preserve source variation on each island of the original UV map.
  // Regional colour, fine fractures and growth cross the seams in metres.
  const average = highlands!.layers[face].average!
  const mean = 0.2126 * average[0] + 0.7152 * average[1] + 0.0722 * average[2]
  function reflect() {
    const { pigment, masks, scanned } = charts.sample()
    const exposed = smoothstep(0.001, 0.065, attribute('clearance', 'float'))
    const close = smoothstep(7, 64, distance).oneMinus()
    const patch = texture(noise, p.xz.mul(0.085).add(p.y.mul(0.034)))
    const rock = bedrock(layers, p.mul(0.5), normalWorld)
    const plants = scanPlane(layers, layers.growth, vec2(p.x, p.z.negate()).mul(0.75))
    const strain = attribute('strain', 'float')
    const relief = normalize(mix(scanned, normalWorld, strain))
    const slope = normalWorld.y.mul(0.64).add(relief.y.mul(0.36))
    const ledge = smoothstep(0.41, 0.89, slope.add(patch.r.sub(0.5).mul(0.56)))
    const cover = ledge.mul(
      smoothstep(
        0.39,
        0.84,
        climate.y.mul(0.81).add(patch.r.mul(0.31)).add(plants.height.sub(0.49).mul(0.39)),
      ),
    )
    const cap = smoothstep(
      -27,
      53,
      p.y
        .sub(climate.x)
        .sub(banded ? 32 : 0)
        .add(slope.sub(0.84).mul(218))
        .add(patch.g.sub(0.5).mul(91)),
    )
    const damp = climate.z.mul(0.77).add(exposed.oneMinus().mul(0.23))
    const dust = banded ? mix(palette.oxide, palette.tuff, patch.g) : palette.rock.rgb
    const mineral = mix(palette.rock, dust, patch.r.mul(0.51).add(0.14))
    // Continue the local lava across stretched cuts in world metres.
    const tint = mix(pigment.div(mean), vec3(1), strain)
    const tone = dot(tint, vec3(0.2126, 0.7152, 0.0722))
    const stone = mix(mineral.mul(tone), tint.mul(0.09), banded ? 0.27 : 0.48)
      .mul(mix(vec3(1), rock.tone, mix(close.mul(0.49), float(0.97), strain)))
      .mul(patch.g.mul(0.45).add(0.93))
    const moss = vec3(0.156, 0.177, 0.046)
      .mul(plants.value.mul(layers.growth === 'moss' ? 1.86 : 5.32).add(0.19))
      .mul(plants.height.mul(1.09).add(0.41))
    const color = mix(
      mix(stone, moss, cover.mul(0.91)).mul(damp.mul(-0.29).add(1)),
      vec3(0.65, 0.73, 0.79),
      cap,
    )
    const geometry = normalWorld
    const detail = mix(rock.gradient, plants.gradient, cover)
    const n = normalize(
      relief.add(
        detail
          .sub(geometry.mul(dot(detail, geometry)))
          .mul(close)
          .mul(0.74),
      ),
    )
    return outdoor.illuminate({
      albedo: color,
      normal: n,
      geometric: geometry,
      film: damp.mul(0.48).add(0.31).mul(cover.mul(-0.73).add(1)),
      roughness: mix(mix(masks.g, rock.roughness, strain), plants.roughness, cover)
        .mul(damp.mul(-0.27).add(1))
        .max(0.49),
      diffuse: dot(n, sun).saturate(),
      light,
      skyView: exposed.mul(0.25).add(0.75),
      ground: mix(palette.rock, moss, climate.y.mul(0.47)),
      ao: mix(masks.r, rock.ao, strain)
        .mul(exposed.mul(0.43).add(0.57))
        .mul(mix(float(1), rock.ao, close.mul(0.46).mul(strain.oneMinus()))),
    })
  }
  return { reflect, ready: charts.ready, dispose: charts.dispose }
}
