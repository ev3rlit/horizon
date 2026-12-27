// TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx examples/rendering/demos/outcrop/build.ts
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { gzipSync } from 'node:zlib'
import { bytePlanes } from './transport'
import { loadGltf } from '@everlight/rendering/host'
import { buildVirtualMesh } from '@everlight/rendering/geometry-build'

const directory = new URL('./pages/', import.meta.url)
await mkdir(directory, { recursive: true })

async function pack(prefix: string) {
  const source = await readFile(new URL(prefix + '.gltf', import.meta.url))
  // Retain the loader's actual image bindings and encoding. The original JPEGs
  // stay independent of geometry and are decoded once by the browser.
  const files = new Map<Uint8Array, string>()
  const parts = await loadGltf(source, {
    prefix,
    load: async (uri) => {
      const file = basename(uri)
      const data = await readFile(new URL(file, import.meta.url))
      files.set(data, file)
      return data
    },
    decode: async (data) => {
      const pixels = new Uint8Array(4)
      files.set(pixels, files.get(data)!)
      return { width: 1, height: 1, pixels }
    },
  })
  const meshes = []
  for (const source of parts.meshes) {
    // Two spatial splits keep the number of draw groups small on WebGL 2.
    const { mesh, payloads } = await buildVirtualMesh(source, {
      leafTriangles: Math.ceil(source.indices.length / 12),
    })
    meshes.push(mesh)
    for (const [id, data] of payloads)
      await writeFile(
        new URL(id.replaceAll('/', '_') + '.bin', directory),
        gzipSync(bytePlanes(data), { level: 9 }),
      )
  }
  return {
    meshes,
    props: parts.instances.map(({ mesh, surface }) => ({ mesh, surface })),
    surfaces: parts.surfaces,
    textures: parts.textures.map(({ id, encoding, pixels }) => ({
      id,
      encoding,
      file: files.get(pixels)!,
    })),
  }
}

const scans = await Promise.all(['rock_face_02', 'rock_moss_set_02'].map(pack))
const manifest = {
  meshes: scans.flatMap((s) => s.meshes),
  props: scans.flatMap((s) => s.props),
  surfaces: scans.flatMap((s) => s.surfaces),
  textures: scans.flatMap((s) => s.textures),
}
await writeFile(new URL('manifest.json', directory), JSON.stringify(manifest, null, 2) + '\n')
