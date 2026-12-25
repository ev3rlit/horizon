import { coastTextureMiB } from '../../../packages/engine/src/material-policy'
import { collectMaterialMaps } from '../material-sources'
import { coastDetail } from './scan-stream'
import * as T from 'three/webgpu'
import { surfaceMaps } from '../surface-maps'
import type { World, Vec3 } from '../../../packages/engine/src/world'

const prefix = '../../../assets/coast/generated/'
const files = import.meta.glob<string>('../../../assets/coast/generated/*.{jpg,avg}', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
})
const catalog = import.meta.glob<Record<string, { extent: Vec3; triangles?: number; side: number }>>(
  '../../../assets/coast/generated/catalog.json',
  {
    eager: true,
    import: 'default',
  },
)[prefix + 'catalog.json']

export const blocks = ['crag', 'ledge', 'basalt', 'shard', 'cinder'] as const
export type Block = (typeof blocks)[number]
export type Maps = { albedo: T.Texture; normal: T.Texture; arm: T.Texture }
export function asset(id: Block) {
  const raw = catalog?.[id]
  const url = files[prefix + id + '.avg']
  if (!raw || !url) return
  return { url, extent: raw.extent, faces: raw.triangles! }
}
export function coastAtlas(world: World, gpu?: T.WebGPURenderer) {
  const setting = world.render.coast
  const plain = setting?.surfaces === 'clay'
  const suffix = setting?.surfaces === 'low' ? '-low.jpg' : '.jpg'
  const streaming = coastTextureMiB(world.render) !== undefined && setting?.surfaces !== 'low' && !plain
  const details = new Map<Block, ReturnType<typeof coastDetail>>()
  const layers = new Map<string, Maps>()
  const jobs: ReturnType<typeof surfaceMaps>[] = []
  const names = ['shore', 'scree', 'lava', ...(setting?.outcrops === false ? [] : blocks)]
  if (!plain && catalog)
    for (const name of names) {
      const block = blocks.find((id) => id === name)
      const file = (key: string, suffix: string) => {
        const path = files[prefix + name + '-' + key + suffix]
        if (!path) throw Error('해안 스캔이 불완전합니다. npm run build:coast를 실행하세요. ' + name)
        return path
      }
      const ext = streaming && block ? '-low.jpg' : suffix
      const load = () =>
        surfaceMaps({
          albedo: file('albedo', ext),
          normal: file('normal', ext),
          arm: file('arm', ext),
        })
      const bundle = block && streaming ? collectMaterialMaps(undefined, load) : load()
      if (block && streaming) {
        for (const map of Object.values(bundle.maps)) map.userData.scanStream = true
        const urls = ['albedo', 'normal', 'arm'].map((k) => file(k, '.jpg'))
        details.set(block, coastDetail(block, urls, catalog[block].side, gpu))
      }
      bundle.maps.albedo.colorSpace = T.SRGBColorSpace
      if (block)
        for (const map of Object.values(bundle.maps)) {
          map.wrapS = map.wrapT = T.ClampToEdgeWrapping
        }
      if (streaming && block) {
        const loaded = bundle.ready
        bundle.ready = loaded.then(() => {
          for (const map of Object.values(bundle.maps)) {
            const image = map.image as HTMLImageElement
            if (image.width !== 256 || image.height !== 256)
              throw Error('Invalid coast base dimensions: ' + block)
          }
        })
      }
      jobs.push(bundle)
      layers.set(name, bundle.maps)
    }
  return {
    layers,
    details,
    plain,
    ready: Promise.all(jobs.map((job) => job.ready)),
    dispose() {
      details.forEach((d) => d.dispose())
      jobs.forEach((job) => job.dispose())
    },
  }
}
export type CoastAtlas = ReturnType<typeof coastAtlas>
