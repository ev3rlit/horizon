// Offline build. No account access, source extraction, downloads or URLs
// from a world. The derived data stays in a git-ignored local directory.
import { readFile, writeFile, mkdir, mkdtemp, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { readScan, writeMap } from './source.mjs'
import { project } from './project.mjs'

const sources = JSON.parse(await readFile(new URL('sources.json', import.meta.url), 'utf8'))
const input = resolve(process.argv[2] ?? join(homedir(), 'Downloads'))
const output = 'assets/desert/local-scans'
await mkdir('artifacts', { recursive: true })
const stage = await mkdtemp('artifacts/scans-')
const manifest = { version: 1, layers: {}, shapes: [] }
const enc = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
function cliff(g) {
  // Keep the original scan UV seams and metres. Rebase exactly once
  // because this model is large enough for a 1 cm unit error to show.
  const welded = mergeVertices(g, 0.000001)
  const { position, normal, uv } = welded.attributes
  return {
    p: enc(position.array),
    n: enc(normal.array),
    uv: enc(uv.array),
    index: enc(new Uint32Array(welded.index.array)),
  }
}
for (const [name, s] of Object.entries(sources)) {
  const model = ['chip', 'flint', 'block', 'slab'].includes(name)
  const side = name === 'cliff' ? 2048 : 1024
  const data = await readScan(input, s, model && s.archive.includes('_mid') ? 2048 : side)
  const maps = model ? await project(data, side) : data
  const checks = {}
  for (const key of ['base', 'normal', 'properties'])
    checks[key] = await writeMap(join(stage, name + '-' + key + '.jpg'), maps[key], side)
  if (model) manifest.shapes.push(maps.lods)
  if (name === 'cliff') manifest.cliff = cliff(data.shape)
  manifest.layers[name] = {
    id: s.id,
    side,
    extent: data.extent,
    flipY: data.flipY,
    correlation: data.correlation,
    missing: maps.missing,
    checks,
  }
  console.log(
    s.id,
    s.name,
    side,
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
