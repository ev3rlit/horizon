// Native CPU control for the four cases selected before fitting. Use the same
// sample grid, extent, original seed and old/new function definitions as the 128 run.
import { build } from 'esbuild'
import { join, resolve } from 'node:path'
import { writeFileSync, readFileSync, mkdirSync, existsSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
import { hash, read, lines } from './reference.mjs'
import assert from 'node:assert/strict'

const [base, variant, ...subjects] = process.argv.slice(2)
assert.ok(['before', 'after'].includes(variant))
const root = resolve(base)
const dir = variant === 'before' ? join(root, 'baseline/work') : process.cwd()
const folder = join(root, 'native', variant)
mkdirSync(folder, { recursive: true })
const program = join(folder, 'bake.cjs')
await build({
  stdin: {
    contents: `
 import {createMaterialGraph,bakeMaterial} from '@everlight/rendering/material'
 import {catalogHost,openCatalogEntry} from './examples/rendering/materials/catalog'
 export function prepare(id){
  const source=openCatalogEntry(id)
  const state=createMaterialGraph({...catalogHost,source}).read()
  if(!state.valid) throw Error(JSON.stringify(state.issues))
  return {source,bake:shape=>bakeMaterial(state.plan.surface,shape)}
 }`,
    resolveDir: dir,
  },
  tsconfig: join(dir, 'tsconfig.json'),
  bundle: true,
  platform: 'node',
  mainFields: ['module', 'main'],
  format: 'cjs',
  outfile: program,
})
const { prepare } = createRequire(import.meta.url)(program)
const stages = new Map(lines('after.jsonl').map((r) => [r.id, r.stage]))
for (const id of subjects) {
  assert.ok(stages.has(id))
  const name = variant === 'before' ? 'A' : stages.get(id)
  const { width, height, extentM } = read(join(root, 'native/basis', id + '.json'))
  const old = read(join(root, name, id + '.json'))
  const { bake, source } = prepare(id)
  const key = hash(JSON.stringify(source))
  assert.equal(key, old.key, id)
  const file = join(folder, id)
  if (existsSync(file + '.json')) {
    const meta = read(file + '.json')
    assert.deepEqual([meta.key, meta.width, meta.height], [key, width, height])
    assert.equal(hash(readFileSync(file + '.bin')), meta.sha256)
    continue
  }
  const tile = bake({ width, height, extentM })
  const data = Buffer.concat(tile.planes.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)))
  assert.equal(data.length, width * height * 64)
  const meta = { id, key, extentM, width, height, sha256: hash(data) }
  writeFileSync(file + '.bin.part', data)
  renameSync(file + '.bin.part', file + '.bin')
  writeFileSync(file + '.json', JSON.stringify(meta) + '\n')
  console.log(variant, id, width, height)
}
