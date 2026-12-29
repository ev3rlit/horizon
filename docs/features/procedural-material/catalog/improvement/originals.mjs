// Build development references from actual channel bindings, independently of
// the material graph. Confidence is confidence in the binding, not a claim
// about the physical accuracy of the scan or its authoring parameters.
import { writeFileSync } from 'node:fs'
import { fileHash } from './evidence.mjs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import {
  materialReferenceSchema,
  materialReferences,
  verifyMaterialReference,
} from '@everlight/rendering/material'
import { targets, extras } from '../design.mjs'
import { lines } from './reference.mjs'
const profiles = new Map(lines('native-source.jsonl').map((x) => [x.id, x]))
const authors = new Map(
  lines('../measurements.jsonl').map((x) => [x.id, Object.keys(x.authors).join(', ')]),
)
const groups = new Map(targets.map((t) => [t[0], t[2]]))
const pinned = new Map(lines('source.jsonl').map((row) => [row.id, row]))
export function reproductionReference(id) {
  const s = pinned.get(id),
    grid = profiles.get(id)
  assert.ok(s && grid)
  const fileDigests = {},
    channels = {},
    channelUnits = {},
    encodings = {},
    confidence = {},
    missing = {}
  const add = (key, name, sha256, unit, encoding) => {
    const path = 'reference/' + id + '/' + name
    fileDigests[path] = sha256
    channels[key] = path
    channelUnits[key] = unit
    encodings[key] = encoding
    confidence[key] = 1
  }
  const jpg = (key, role, unit = 'ratio', encoding = 'linear') =>
    add(key, role + '.jpg', s.pins[role][0], unit, encoding)
  jpg('color', s.colorKey, 'reflectance', 'sRGB')
  jpg('roughness', 'Rough')
  add('normal', 'normal.png', grid.lossless, 'unit vector', 'tangent OpenGL RGB' + grid.depth)
  if (grid.profile.negativeZ)
    missing.normalValidity = 'negative tangent Z in ' + grid.profile.negativeZ + ' pixels'
  if (s.ao) jpg('ao', 'AO')
  else missing.ao = 'No scalar AO file or bound packed occlusion'
  if (typeof s.binding.metal !== 'number') jpg('metallic', 'Metal')
  else missing.metallic = 'Authored scalar ' + s.binding.metal + ', no metallic texture'
  if (s.binding.mask) add('alpha', 'mask.png', grid.maskSha256, 'ratio', 'linear PNG')
  const height = s.binding.height
  if (height)
    add('height', 'height.png', s.pins.heightPng[0], 'm', height.encoding === 'sRGB' ? 'sRGB' : 'linear')
  else
    missing.heightScale = missing.heightDatum = s.pins.Displacement
      ? 'Inactive or zero authoring displacement'
      : 'No displacement image'
  return materialReferenceSchema.parse({
    assetId: id,
    origin: id,
    sourceURL: 'https://polyhaven.com/a/' + id,
    sourceRevision: s.revision,
    fileDigests,
    license: 'CC0-1.0',
    credit: authors.get(id),
    split: 'development',
    family: groups.get(id),
    extentM: s.extentM,
    crop: [0, 0, grid.width, grid.height],
    rotation: 0,
    basis: 'UV full raster, tangent +Y, raw normal, authoring strength ' + s.binding.normal,
    channels,
    channelUnits,
    encodings,
    heightDatum: height ? 'unit map zero ' + height.zero : null,
    heightScale: height?.scaleM ?? null,
    confidence,
    missing,
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const families = [...new Set([...groups.values(), ...extras.map((r) => r[0])])]
  const [root, exportFile] = process.argv.slice(2)
  const references = [...pinned.keys()].map(reproductionReference)
  const all = materialReferences(references, families)
  assert.equal(all.originals, 878)
  let files = 0
  for (const r of references) {
    const actual = {}
    for (const path of Object.keys(r.fileDigests)) {
      actual[path] = await fileHash(root, path)
      files++
    }
    assert.equal(verifyMaterialReference(r, actual).status, 'verified', r.assetId)
  }
  const output = references.map((r) => JSON.stringify(r) + '\n').join('')
  if (exportFile) writeFileSync(exportFile, output)
  const report = {
    split: 'development',
    originals: all.originals,
    files,
    bound: {
      height: references.filter((r) => r.channels.height).length,
      ao: references.filter((r) => r.channels.ao).length,
      metallic: references.filter((r) => r.channels.metallic).length,
      alpha: references.filter((r) => r.channels.alpha).length,
    },
    missing: all.missing.length,
    negative: references.filter((r) => r.missing.normalValidity).length,
  }
  writeFileSync(new URL('originals.json', import.meta.url), JSON.stringify(report, null, 2) + '\n')
  console.log(report)
}
