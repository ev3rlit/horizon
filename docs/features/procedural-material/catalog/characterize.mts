/** Development evidence only. Lower distances are better. No missing measurement earns credit. */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  materialReferences,
  bakeMaterial,
  materialSource,
  materialPrimitives,
  type MaterialReference,
} from '@everlight/rendering/material'
import {
  catalogEntries,
  type CatalogEntry,
} from '../../../../examples/rendering/materials/catalog/entries'
import { target, distance, fixed, grid, colorProbe } from './color-probe.mts'
import { phDefinitions } from '../../../../examples/rendering/materials/catalog/art'

const ledger = readFileSync(new URL('measurements.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
const byId = Map.groupBy(ledger, (s) => s.id)
const manifest = new Map(readFileSync(new URL('improvement/source.jsonl',import.meta.url),'utf8')
  .trim().split('\n').map(line=>{const row=JSON.parse(line);return [row.id,row] as const}))
const entries = catalogEntries.filter((e) => e.family.startsWith('F'))
const sources = entries.map((e): MaterialReference => {
  const maps = byId.get(e.id)!
  const ref=manifest.get(e.id)!
  assert.equal(ref.revision,maps[0].revision)
  assert.deepEqual(ref.extentM,e.extentM)
  const height=ref.physical?ref.binding.height:null
  const channels:Record<string,string>={
    color:ref.colorKey, roughness:'Rough', metallic:ref.pins.Metal?'Metal':'blend',
    ...(!ref.negative&&{normal:ref.pins.normalPng?'normalPng':'nor_gl'}),
    ...(ref.ao&&{occlusion:'AO'}),...(height&&{height:'heightPng'}),
    ...(ref.binding.mask&&{alpha:'Mask'})
  }
  const dict=(f:(key:string,file:string)=>string|number)=>Object.fromEntries(Object.entries(channels).map(([key,file])=>[key,f(key,file)]))
  return {
    assetId: e.id,
    origin: e.id,
    family: e.family,
    split: 'development',
    sourceURL: 'https://polyhaven.com/a/' + e.id,
    license: 'CC0',
    credit: Object.keys(maps[0].authors).join(', '),
    sourceRevision: maps[0].revision,
    fileDigests: Object.fromEntries(Object.entries(ref.pins).map(([key,value])=>[key,(value as string[])[0]])),
    extentM: e.extentM ? [...e.extentM] : null,
    crop: [0, 0, ...maps[0].size] as [number, number, number, number],
    rotation: 0,
    basis: 'image XY, top row first',
    channels,
    channelUnits: dict(key=>key==='color'?'linear RGB':key==='height'?'m':key==='normal'?'unit vector':'ratio'),
    encodings: dict((key,file)=>key==='color'?'sRGB':key==='height'?height.encoding+' PNG '+ref.pngDepth:key==='normal'?'OpenGL tangent':file==='blend'?'Principled BSDF scalar':'linear gray'),
    // File identity is checked. That does not establish the accuracy of the original scan.
    confidence: dict(()=>0),
    heightDatum: height?'normalized '+height.zero:null,
    heightScale: height?.scaleM??null,
    missing: {
      ...(!height&&{heightDatum:'no active scaled displacement',heightScale:'unverified metre scale'}),
      ...(ref.negative&&{normal:'negative Z in lossless reference'}),
      ...(!ref.ao&&{occlusion:'no AO binding'}),
      confidence: 'no independent metrology',
    },
  }
})
const provenance = materialReferences(
  sources,
  entries.map((e) => e.family),
)
assert.equal(provenance.references.length, 878)
assert.equal(provenance.missing.length, 94)
assert.throws(() =>
  materialReferences([...sources, { ...sources[0], assetId: 'other-crop', split: 'validation' }], []),
)
const family = Map.groupBy(entries, (e) => e.family)
function read(e: CatalogEntry, controls: Record<string, number> = {}) {
  const definitions = phDefinitions(e)
  const library = materialSource({ functions: materialPrimitives, definitions })
  const plan = library.resolve({
    id: 'dev',
    body: { version: 1, compose: [{ use: e.use, options: { as: 'material', seed: 7, ...controls } }] },
    out: { ref: 'material', port: 'value' },
  })
  if (!plan.ok) throw new Error(e.id + ' ' + JSON.stringify(plan.error))
  const tile = bakeMaterial(plan.value.surface, { width: grid, height: grid, extentM: e.extentM! })
  return colorProbe(tile)
}
function difference(a: ReturnType<typeof read>, b: ReturnType<typeof read>) {
  return (
    a.tile.planes.reduce(
      (total, plane, i) => total + plane.reduce((s, x, j) => s + Math.abs(x - b.tile.planes[i][j]), 0),
      0,
    ) /
    (grid * grid * 16)
  )
}
for (const [index,item] of entries.entries()) {
  const { id, extentM, compareId } = item
  if (
    process.argv[2] === '--part' ? index%Number(process.argv[4])!==Number(process.argv[3]):process.argv[2] === '--only'
      ? !process.argv.slice(3).includes(id)
      : process.argv[2] && id < process.argv[2]
  )
    continue
  if (!extentM) {
    console.log(JSON.stringify({ id, blocked: 'extentM' }))
    continue
  }
  const others = family.get(item.family)!.filter((x) => x.id !== id && x.extentM)
  const closest = others.sort(
    (a, b) => distance(target(item), target(a)) - distance(target(item), target(b)),
  )[0]
  const peer = entries.find((e) => e.id === compareId && e.extentM)
  const baseline = { ...item, pitchM: null, direction: null, contrast: 0.05 }
  const a = read(
    {
      ...baseline,
      palette: [
        [0.12, 0.12, 0.12],
        [0.28, 0.28, 0.28],
        [0.5, 0.5, 0.5],
      ],
      roughness: 0.6,
    },
    { strength: 0 },
  )
  const b = read(baseline, { strength: 0 })
  const c0 = read(item),
    removed = read(item, { strength: 0 })
  // Refit one public scalar deterministically. This candidate never changes the shipping definition.
  if (!c0.vector) {
    console.log(JSON.stringify({ id, blocked: 'coverage' }))
    continue
  }
  const c1 = read(item, { roughness: Math.min(1, Math.max(0, 2 * item.roughness! - c0.vector[3])) })
  const values = [a, b, c0, c1].map((x) => (x.vector ? fixed(distance(x.vector, target(item))) : null))
  console.log(
    JSON.stringify({
      id,
      values,
      observed: c0.vector.map(fixed),
      nearest: closest?.id ?? null,
      margin: peer ? fixed(distance(c0.vector, target(peer)) - values[2]!) : null,
      removed: fixed(difference(c0, removed)),
    }),
  )
}
