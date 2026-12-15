import * as T from 'three/webgpu'
import type { World } from '../engine/world'

type Shape = { positions: number[]; indices: number[] }
type Table = {
  version: number
  layers: Record<string, { id: string; side: number; extent: number[]; average?: number[] }>
  shapes: Shape[][]
}
export type Face = { p: string; n: string; uv: string; index: string }
type Desert = Table & { cliff: Face }
type North = Table & { faces: Record<'crag' | 'ledge', Face & { rim: string; edges: number }> }
export type Region = 'desert' | 'highlands'

// Only build-time files in these two local directories may supply a scan.
// Independent packs let a mountain checkout run without the sand library.
const manifests = import.meta.env
  ? import.meta.glob<Desert | North>('../../assets/{desert,highlands}/local-scans/pack.json', {
      eager: true,
      import: 'default',
    })
  : {}
const images = import.meta.env
  ? import.meta.glob<string>('../../assets/{desert,highlands}/local-scans/*.jpg', {
      eager: true,
      import: 'default',
      query: '?url',
    })
  : {}
const folder = (r: Region) => '../../assets/' + r + '/local-scans/'
const tiles = ['gravel', 'sand', 'clay', 'rock', 'fan'] as const
const stones = ['flint', 'chip', 'block', 'slab'] as const
const grounds = ['lava', 'scree', 'moss', 'shore', 'turf', 'snow'] as const
const blocks = ['shard', 'cinder', 'basalt', 'nordic'] as const
export type Tile =
  (typeof tiles)[number] | (typeof stones)[number] | (typeof grounds)[number] | (typeof blocks)[number]
const maps = ['base', 'normal', 'properties']
function validShape(lod: Shape) {
  const { positions, indices } = lod ?? {}
  return (
    Array.isArray(positions) &&
    positions.length >= 9 &&
    positions.length % 3 === 0 &&
    positions.every((v) => Number.isInteger(v) && Math.abs(v) <= 32767) &&
    Array.isArray(indices) &&
    indices.length > 0 &&
    indices.length % 3 === 0 &&
    indices.every((v) => Number.isInteger(v) && v >= 0 && v < positions.length / 3)
  )
}
function validCliff(face?: Face) {
  return (
    !!face &&
    [face.p, face.n, face.uv, face.index].every(
      (s) => typeof s === 'string' && s.length > 0 && s.length % 4 === 0,
    ) &&
    face.p.length === face.n.length
  )
}
export function validPack(
  data: Table | undefined,
  names: readonly string[],
  present: (name: string, map: string) => boolean,
) {
  return (
    data?.version === 1 &&
    Array.isArray(data.shapes) &&
    data.shapes.length === 4 &&
    data.shapes.every(
      (levels) => Array.isArray(levels) && levels.length === 5 && levels.every(validShape),
    ) &&
    names.every((name) => {
      const layer = data.layers?.[name]
      const mean = layer?.average
      return (
        layer?.side === (['cliff', 'crag', 'ledge'].includes(name) ? 2048 : 1024) &&
        layer.extent?.length === 3 &&
        layer.extent.every((v) => Number.isFinite(v) && v > 0) &&
        (!names.includes('ledge') ||
          (mean?.length === 3 && mean.every((v) => Number.isFinite(v) && v > 0))) &&
        maps.every((m) => present(name, m))
      )
    })
  )
}
function installed(r: Region, names: readonly string[]) {
  const local = manifests[folder(r) + 'pack.json']
  return validPack(local, names, (key, channel) => !!images[folder(r) + key + '-' + channel + '.jpg'])
    ? local
    : undefined
}
const sand = installed('desert', [...tiles, ...stones, 'cliff'])
const north = installed('highlands', [...grounds, ...blocks, 'ledge', 'crag'])
export const pack = sand && 'cliff' in sand && validCliff(sand.cliff) ? sand : undefined
export const highlands =
  north &&
  'faces' in north &&
  (['crag', 'ledge'] as const).every((k) => {
    const face = north.faces?.[k]
    return validCliff(face) && !!face.rim && face.rim.length === Math.ceil(face.p.length / 48) * 4
  })
    ? north
    : undefined
export function scanRegion(world: World): Region | undefined {
  const t = world.terrain
  if (t.profile === 'mesa' || t.elevation?.dunes?.transport) return 'desert'
  if (
    t.profile === 'alpine' ||
    (t.profile === 'tundra' && (t.elevation?.biome !== 'sandstone' || t.ledges))
  )
    return 'highlands'
}
export const availableScans = (world: World) => {
  const region = scanRegion(world)
  return region === 'desert' ? pack : region === 'highlands' ? highlands : undefined
}
export const hasScans = (world: World) => !!availableScans(world) && world.render.passes?.scans !== false
export function scanShape(id: number, tier: number, source: Table) {
  const data = source.shapes[id][tier]
  const g = new T.BufferGeometry()
  const p = Float32Array.from(data.positions, (v) => v / 32767)
  g.setAttribute('position', new T.BufferAttribute(p, 3))
  g.setAttribute('scan', new T.BufferAttribute(new Float32Array(p.length / 3).fill(id), 1))
  g.setIndex(data.indices)
  g.computeVertexNormals()
  return g
}
export function scanUrl(name: string, channel: string, region: Region = 'desert') {
  const file = images[folder(region) + name + '-' + channel + '.jpg']
  if (!file) throw Error('퀵셀 변환 파일을 확인하세요. ' + name + ' ' + channel)
  return file
}

export function surfaceNames(world: World): Tile[] {
  const t = world.terrain
  if (scanRegion(world) === 'desert')
    return t.profile === 'mesa' ? ['rock', 'sand', 'gravel', 'clay'] : [...tiles]
  const coast = !!t.elevation?.dunes
  const grass = t.elevation?.biome === 'grassland'
  return ['lava', coast ? 'shore' : 'scree', grass ? 'turf' : 'moss', 'snow']
}

// All 2D surfaces and stone charts share two sampler bindings. Each slice
// has independent repeat and mip filtering. R,G,B carry sRGB colour or
// linear normals. Alpha carries ambient visibility or roughness. For
// tileable materials the normal Z is reconstructed, leaving B for height.
export function scanLayers(world: World, rocks: boolean) {
  const region = scanRegion(world)!
  const data = availableScans(world)!
  const names = surfaceNames(world)
  const startStone = names.length
  if (rocks) names.push(...(region === 'desert' ? stones : blocks))
  const side = 1024
  const count = names.length
  const n = side * side * 4
  const album = new Uint8Array(count * n),
    vectors = new Uint8Array(count * n)
  const make = (data: Uint8Array<ArrayBuffer>) => {
    const map = new T.DataArrayTexture(data, side, side, count)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.generateMipmaps = true
    map.anisotropy = data === album ? 2 : 1
    return map
  }
  const albedo = make(album),
    normal = make(vectors)
  async function load() {
    const temp = new OffscreenCanvas(side, side)
    const ctx = temp.getContext('2d', { willReadFrequently: true })!
    const pixels = async (name: string, channel: string) => {
      const img = new Image()
      img.src = scanUrl(name, channel, region)
      await img.decode()
      if (img.naturalWidth !== side || img.naturalHeight !== side)
        throw Error('잘못된 스캔 크기 · ' + name)
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, side, side).data
    }
    for (let id = 0; id < count; id++) {
      const key = names[id]
      const [base, vector, material] = await Promise.all(maps.map((c) => pixels(key, c)))
      const start = id * n
      album.set(base, start)
      vectors.set(vector, start)
      for (let j = 0; j < n; j += 4) {
        album[start + j + 3] = material[j]
        vectors[start + j + 3] = material[j + 1]
        if (id < startStone) vectors[start + j + 2] = material[j + 2]
      }
    }
    albedo.needsUpdate = normal.needsUpdate = true
  }
  return {
    albedo,
    normal,
    region,
    startStone,
    ground: names[1],
    growth: names[2],
    ready: load(),
    info: (name: Tile) => data.layers[name],
    layer(name: Tile) {
      const id = names.indexOf(name)
      if (id < 0) throw Error('지표에 없는 스캔 · ' + name)
      return id
    },
    dispose() {
      albedo.dispose()
      normal.dispose()
    },
  }
}
export type ScanLayers = ReturnType<typeof scanLayers>
