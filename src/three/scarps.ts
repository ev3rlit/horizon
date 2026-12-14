import * as T from 'three/webgpu'
import {
  attribute,
  cross,
  dot,
  normalize,
  mix,
  normalWorld,
  smoothstep,
  texture,
  uv,
  vec3,
} from 'three/tsl'
import { surfaceAt } from '../engine/rocks'
import { scarpPoint, scarpSites, talusFan, type Scarp } from '../engine/scarps'
import { stoneTop, cliffTop } from '../engine/view-obstacles'
import type { World } from '../engine/world'
import type { Ground } from '../engine/adaptive'
import { boulderLayer, rangeLayer, rockLayer } from './contact'
import { pack, hasScans, scanUrl, type ScanLayers } from './scan-pack'
import { linearPigment, granite } from './minerals'
import { surfaceMaps } from './terrain-maps'
import type { Daylight } from './daylight'
import type { PigmentNodes } from './pigments'

type V3 = T.Node<'vec3'>
type Scalar = T.Node<'float'>

function decode(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0)).buffer
}

export function scanObstacles(world: World, terrain: Ground) {
  if (!pack || !hasScans(world) || !world.terrain.elevation?.piedmont?.scarps?.length) return
  const sites = scarpSites(world, terrain)
  if (!sites.length) return
  const caps = cliffTop(
    terrain,
    sites,
    new Float32Array(decode(pack.cliff.p)),
    new Uint32Array(decode(pack.cliff.index)),
  )
  const debris = stoneTop(talusFan(world, terrain, sites))
  return (x: number, z: number) => Math.max(caps(x, z), debris(x, z))
}

export function buildScarps(sites: Scarp[], terrain: Ground, material: T.Material, origin: T.Vector3) {
  if (!pack || !sites.length) return []
  const source = pack.cliff
  const vertices = new Float32Array(decode(source.p))
  const normals = new Float32Array(decode(source.n))
  const coords = new Float32Array(decode(source.uv))
  const indices = new Uint32Array(decode(source.index))
  const bed = (x: number, z: number) => surfaceAt(terrain, x, z)
  // One drawable per exposure so culled ridges do not cost 21k faces
  // apiece in all three shadow maps. Keep UV seams from the FBX.
  return sites.map((s) => {
    const g = new T.BufferGeometry()
    const p = new Float32Array(vertices.length),
      n = new Float32Array(vertices.length)
    const clearance = new Float32Array(vertices.length / 3)
    const normal = new T.Vector3()
    for (let i = 0; i < vertices.length; i += 3) {
      const point = scarpPoint(s, vertices[i], vertices[i + 1], vertices[i + 2], bed)
      p[i] = point.x
      p[i + 1] = point.y
      p[i + 2] = point.z
      clearance[i / 3] = (point.y - point.floor) / s.span
      const ny = normals[i + 1] / s.height
      const nx = normals[i] - ny * s.dip,
        nz = normals[i + 2] / s.depth
      normal
        .set(nx * s.nz + nz * s.nx, ny, -nx * s.nx + nz * s.nz)
        .normalize()
        .toArray(n, i)
    }
    g.setAttribute('position', new T.BufferAttribute(p, 3))
    g.setAttribute('normal', new T.BufferAttribute(n, 3))
    g.setAttribute('uv', new T.BufferAttribute(coords, 2))
    g.setAttribute('clearance', new T.BufferAttribute(clearance, 1))
    g.setIndex(new T.BufferAttribute(indices, 1))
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
  const charts = surfaceMaps({
    base: scanUrl('cliff', 'base'),
    normal: scanUrl('cliff', 'normal'),
    properties: scanUrl('cliff', 'properties'),
  })
  function reflect() {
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
