// Offline build. No account access, source extraction, downloads or URLs
// from a world. The derived data stays in a git-ignored local directory.
import { readFile, writeFile, mkdir, mkdtemp, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { readScan, writeMap } from './source.mjs'
import { project } from './project.mjs'
import { cutWeights, reflectance } from './rim.mjs'

const north = process.argv[2] === '--highlands'
const sources = JSON.parse(
  await readFile(new URL(north ? 'highlands.json' : 'sources.json', import.meta.url), 'utf8'),
)
const input = resolve(process.argv[north ? 3 : 2] ?? join(homedir(), 'Downloads'))
const output = north ? 'assets/highlands/local-scans' : 'assets/desert/local-scans'
await mkdir('artifacts', { recursive: true })
const stage = await mkdtemp('artifacts/scans-')
const manifest = { version: 1, layers: {}, shapes: [] }
if (north) manifest.faces = {}
const enc = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
function cliff(g, cut = false) {
  // Keep the original scan UV seams and metres. Rebase exactly once
  // because this model is large enough for a 1 cm unit error to show.
  const welded = mergeVertices(g, 0.000001)
  const { position, normal, uv } = welded.attributes
  return {
    p: enc(position.array),
    n: enc(normal.array),
    uv: enc(uv.array),
    index: enc(new Uint32Array(welded.index.array)),
    ...(cut ? cutWeights(welded) : {}),
  }
}
// Geometry indices must always match array texture slices, even if the
// source manifest is reordered by an editor.
const models = north ? ['shard', 'cinder', 'basalt', 'nordic'] : ['flint', 'chip', 'block', 'slab']
for (const [name, s] of Object.entries(sources)) {
  const model = models.includes(name)
  const face = north && ['ledge', 'crag'].includes(name)
  const side = face || name === 'cliff' ? 2048 : 1024
  // The two exposed cliffs retain their original 4K colour. A 2K
  // normal and packed masks save 128 MiB with mipmaps per loaded face.
  const baseSide = face ? 4096 : side
  const data = await readScan(
    input,
    s,
    model && s.archive.includes('_mid') ? 2048 : side,
    face ? baseSide : undefined,
  )
  const maps = model ? await project(data, side) : data
  const checks = {}
  for (const key of ['base', 'normal', 'properties'])
    checks[key] = await writeMap(
      join(stage, name + '-' + key + '.jpg'),
      maps[key],
      key === 'base' ? baseSide : side,
    )
  if (model) manifest.shapes[models.indexOf(name)] = maps.lods
  if (name === 'cliff') manifest.cliff = cliff(data.shape)
  if (face) manifest.faces[name] = cliff(data.shape, true)
  manifest.layers[name] = {
    id: s.id,
    side,
    baseSide: face ? baseSide : undefined,
    extent: data.extent,
    flipY: data.flipY,
    correlation: data.correlation,
    missing: maps.missing,
    average: north ? reflectance(maps.base) : undefined,
    checks,
  }
  console.log(
    s.id,
    s.name,
    face ? [baseSide, side, side] : side,
    data.flipY ? '−Y' : '+Y',
    data.correlation,
    maps.lods?.map((l) => l.indices.length / 3) ?? '',
    maps.missing ?? '',
  )
}
await writeFile(join(stage, 'pack.json'), JSON.stringify(manifest))
await mkdir(output, { recursive: true })
// Keep the previous install intact on any source or conversion failure.
for (const name of Object.keys(sources))
  for (const key of ['base', 'normal', 'properties']) {
    const file = name + '-' + key + '.jpg'
    await rename(join(stage, file), join(output, file))
  }
await rename(join(stage, 'pack.json'), join(output, 'pack.json'))
console.log('퀵셀 현장 자료', Object.keys(sources).length, output)
