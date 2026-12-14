import * as T from 'three/webgpu'
import type { World } from '../engine/world'

type Shape = { positions: number[]; indices: number[] }
type Pack = {
  version: number
  layers: Record<string, { id: string; side: number; extent: number[] }>
  shapes: Shape[][]
  cliff: { p: string; n: string; uv: string; index: string }
}

// Local opt-in build inputs only. World JSON cannot select a disk path,
// supply a URL or make the runtime contact a marketplace. The checkout
// also works without the licensed inputs, including the headless SDK.
const packages = import.meta.env
  ? import.meta.glob<Pack>('../../assets/desert/local-scans/pack.json', {
      eager: true,
      import: 'default',
    })
  : {}
const images = import.meta.env
  ? import.meta.glob<string>('../../assets/desert/local-scans/*.jpg', {
      eager: true,
      import: 'default',
      query: '?url',
    })
  : {}
const local = Object.values(packages)[0]
const tiles = ['gravel', 'sand', 'clay', 'rock', 'fan', 'flint', 'chip', 'block', 'slab'] as const
// A partial copy of a pack must not disable the built-in materials.
const complete =
  local?.version === 1 &&
  !!local.cliff &&
  local.shapes.length === 4 &&
  [...tiles, 'cliff'].every(
    (name) =>
      local.layers[name] &&
      ['base', 'normal', 'properties'].every(
        (key) => images['../../assets/desert/local-scans/' + name + '-' + key + '.jpg'],
      ),
  )
export const pack = complete ? local : undefined
export const hasScans = (world: World) =>
  !!pack && !!world.terrain.elevation?.dunes?.transport && world.render.passes?.scans !== false
export function scanShape(id: number, tier: number) {
  const source = pack!.shapes[id][tier]
  const g = new T.BufferGeometry()
  const p = Float32Array.from(source.positions, (v) => v / 32767)
  g.setAttribute('position', new T.BufferAttribute(p, 3))
  g.setAttribute('scan', new T.BufferAttribute(new Float32Array(p.length / 3).fill(id), 1))
  g.setIndex(source.indices)
  g.computeVertexNormals()
  return g
}

const names = tiles
export type Tile = (typeof names)[number]
export function scanUrl(name: string, channel: string) {
  const path = '../../assets/desert/local-scans/' + name + '-' + channel + '.jpg'
  const file = images[path]
  if (!file) throw Error('퀵셀 변환 파일을 확인하세요. ' + name + ' ' + channel)
  return file
}

// All 2D surfaces and stone charts share two sampler bindings. Each slice
// has independent repeat and mip filtering. R,G,B carry sRGB colour or
// linear normals. Alpha carries ambient visibility or roughness. For
// tileable materials the normal Z is reconstructed, leaving B for height.
export function scanLayers(rocks: boolean) {
  const side = 1024
  const count = rocks ? names.length : 5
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
  // Keep the decoded intermediates bounded when editing two large worlds.
  async function load() {
    const temp = new OffscreenCanvas(side, side)
    const ctx = temp.getContext('2d', { willReadFrequently: true })!
    const pixels = async (name: string, channel: string) => {
      const img = new Image()
      img.src = scanUrl(name, channel)
      await img.decode()
      if (img.naturalWidth !== side || img.naturalHeight !== side)
        throw Error('잘못된 스캔 크기 · ' + name)
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, side, side).data
    }
    for (let id = 0; id < count; id++) {
      const key = names[id]
      const [base, vector, material] = await Promise.all(
        ['base', 'normal', 'properties'].map((c) => pixels(key, c)),
      )
      const start = id * n
      album.set(base, start)
      vectors.set(vector, start)
      for (let j = 0; j < n; j += 4) {
        album[start + j + 3] = material[j]
        vectors[start + j + 3] = material[j + 1]
        if (id < 5) vectors[start + j + 2] = material[j + 2]
      }
    }
    albedo.needsUpdate = normal.needsUpdate = true
  }
  return {
    albedo,
    normal,
    ready: load(),
    layer: (name: Tile) => names.indexOf(name),
    dispose() {
      albedo.dispose()
      normal.dispose()
    },
  }
}
export type ScanLayers = ReturnType<typeof scanLayers>
