import {
  createVirtualGeometry,
  openGeometrySource,
  type GeometryPolicy,
  type VirtualMesh,
} from '@everlight/rendering/host'
import { rng, obj, rot } from '../kit'
import { loadImage } from '../scanned'
import { readPage } from './transport'
import type { Frame, Instance, Vec3, Surface, TextureData } from '../spec'

type Manifest = {
  meshes: VirtualMesh[]
  props: Pick<Instance, 'mesh' | 'surface'>[]
  surfaces: Surface[]
  textures: (Pick<TextureData, 'id' | 'encoding'> & { file: string })[]
}

export async function outcrop(signal: AbortSignal, path: GeometryPolicy['path'] = 'hybrid') {
  const response = await fetch(new URL('./pages/manifest.json', import.meta.url), { signal })
  if (!response.ok) throw Error('Rock manifest ' + response.status)
  const archive: Manifest = await response.json()
  const { meshes, props } = archive
  let damaged = false
  const missing = meshes[0].pages.find((p) => p.id === meshes[0].root)!.children[0]
  const [source, textures] = await Promise.all([
    openGeometrySource(
      meshes,
      async (page, signal) => {
        if (damaged && page.id === missing) throw Error('Controlled missing rock page')
        const name = page.id.replaceAll('/', '_')
        const r = await fetch(new URL(`./pages/${name}.bin`, import.meta.url), { signal })
        return readPage(r, page.bytes)
      },
      signal,
    ),
    Promise.all(
      archive.textures.map(({ id, encoding, file }) => {
        const name = file.replace(/\.jpg$/, '')
        return loadImage(new URL(`./${name}.jpg`, import.meta.url), id, encoding, signal)
      }),
    ),
  ])
  signal.throwIfAborted()
  const pages = meshes.flatMap((m) => m.pages)
  const bytes = pages.reduce((sum, p) => sum + p.bytes, 0)
  const stream = createVirtualGeometry(source, { bytes, concurrency: 4 })
  signal.addEventListener('abort', () => stream.dispose(), { once: true })
  const colors = new Map(
    pages.map((p) => [
      p.id,
      !p.children.length ? 'straw' : meshes.some((m) => m.root === p.id) ? 'copper' : 'gilt',
    ]),
  )
  const surfaces = archive.surfaces.map((s) => ({ ...s, baseColor: [0.47, 0.54, 0.62, 1] as const }))
  const decor: Instance[] = [obj('lower', 'box', 'salt', [0, -0.38, 9], [14, 0.71, 7])]
  const dice = rng(34)
  function place(which: number, position: Vec3, scale: Vec3, yaw: number, pitch = 0, roll = 0) {
    const prop = props[which < 0 ? 0 : 1 + (which % (props.length - 1))]
    decor.push(
      obj('scan' + decor.length, prop.mesh, prop.surface, position, scale, rot(yaw, pitch, roll)),
    )
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const z = 6 - i * 2.1
      const r = 1.7 + dice() * 1.32
      place(
        -1,
        [side * (5.7 + dice() * 1.6), -1.41, z],
        [r, 1.03 + 0.14 * i + 0.7 * dice(), r],
        side < 0 ? 1.57 : -1.57,
        0.02 * (dice() - 0.5),
        0.032,
      )
    }
    for (let i = 0; i < 15; i++) {
      const r = 1.1 + dice() * 3.1
      place(i, [side * (3.7 + dice() * 6), -0.65, 5.74 + dice() * 5], [r, r * 0.78, r], dice() * 6.283)
    }
    for (let i = 0; i < 45; i++) {
      const r = 0.05 + dice() ** 2 * 0.4
      const step = Math.floor(dice() * 16)
      place(
        i,
        [
          side * (1.08 + dice() * 0.78) + Math.sin(step * 0.31) * 0.36,
          step * 0.21 - 0.015,
          5.4 - step * 0.55,
        ],
        [r, r * 0.8, r],
        dice() * 6.283,
      )
    }
    for (let i = 0; i < 25; i++) {
      const r = 0.25 + dice() ** 2 * 1.5
      place(i, [side * (1.5 + dice() * 1.45), -0.16, 5 + dice() * 5], [r, r * 0.7, r], dice() * 6.283)
    }
    for (let i = 0; i < 6; i++) {
      const r = 7 + dice() * 4
      place(
        -1,
        [side * (12 + i * 5), -3, -19 - dice() * 8],
        [r, r * (side < 0 ? 0.78 : 0.39), r],
        dice() * 1.8 - 0.66,
        0.02,
        0.32 * dice() - 0.16,
      )
    }
  }
  let empty = false
  return (frame: Frame): Frame => {
    const detail = frame.detail!
    if (detail.damaged !== damaged || (detail.empty && !empty)) stream.clear()
    damaged = detail.damaged
    empty = detail.empty
    const full = detail.mode === 'full' && !empty
    const pixels = full ? 0 : empty || detail.mode === 'roots' ? Infinity : 5
    return {
      ...frame,
      geometry: {
        stream,
        policy: {
          path,
          pixels,
          bytes: full ? bytes : Math.min(bytes, 2.75 * 1024 ** 2),
          surfaces: detail.inspect ? colors : undefined,
        },
      },
      instances: [...frame.instances, ...decor],
      surfaces: [
        ...frame.surfaces.map((s) =>
          s.id === 'salt' ? { ...s, baseColor: [0.051, 0.054, 0.054, 1] as const } : s,
        ),
        ...surfaces,
      ],
      textures: [...(frame.textures ?? []), ...textures],
      meshes: [...(frame.meshes ?? []), ...source.roots],
    }
  }
}
