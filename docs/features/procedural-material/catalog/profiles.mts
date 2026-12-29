// Analysis host. Normal acquisition is separate from all graph definitions.
// Samples share the 128 by 128 development grid, with no pixel-to-pixel registration.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {hash,lines,readCandidate} from './improvement/reference.mjs'
import {
  createMaterialGraph,
  bakeMaterial,
  restoreMaterial,
  exportMaterialMap,
} from '@everlight/rendering/material'
import {
  catalogHost,
  catalogEntries,
  openCatalogEntry,
} from '../../../../examples/rendering/materials/catalog/index'
const cache=process.env.PROFILE_CACHE
const changed=cache?new Set(lines('./response.jsonl').filter(r=>r.adopted).map(r=>r.id)):new Set()
const retained = cache ? new Set(lines('./retained.jsonl').map(r=>r.id)) : new Set()
const size = 128
const [part, count, dir] = process.argv.slice(2)
for (const [i, entry] of catalogEntries.entries()) {
  if (i % Number(count) !== Number(part) || !entry.extentM) continue
  if (process.argv.length > 5 && !process.argv.slice(5).includes(entry.id)) continue
  const source=openCatalogEntry(entry.id)
  function cached(dir:string){
    const {tile,meta}=readCandidate(dir,entry.family.startsWith('X')?'optics':retained.has(entry.id)?'retained':changed.has(entry.id)?'D':'C1',entry.id)
    assert.equal(meta.key,hash(JSON.stringify(source)),entry.id)
    assert.deepEqual(meta.extentM,entry.extentM)
    return tile
  }
  const tile = cache?cached(cache):bakeMaterial(createMaterialGraph({...catalogHost,source}).read().plan!.surface, {
    width: size,
    height: size,
    extentM: entry.extentM,
  })
  const angles = [],
    rgba = new Float32Array(size * size * 4)
  for (let j = 0; j < size * size; j++) {
    const p = restoreMaterial(tile, j),
      [x, y, z] = p.normal
    if (p.alpha > 0) angles.push((Math.atan2(Math.hypot(x, y), z) * 180) / Math.PI)
    const diffuse = 0.36 + 0.85 * Math.max(0, -0.58 * x + 0.58 * y + 0.57 * z)
    const gloss =
      Math.pow(Math.max(0, -0.31 * x + 0.31 * y + 0.898 * z), 2 / (0.04 + p.roughness ** 2)) *
      (1 - p.roughness) *
      0.34
    for (let k = 0; k < 3; k++)
      // This is an SDR proof sheet. Apply the display clamp only after shading.
      rgba[j * 4 + k] = Math.min(1,p.color[k] * diffuse + gloss * (p.metallic ? p.color[k] : 1))
    rgba[j * 4 + 3] = p.alpha
  }
  angles.sort((a, b) => a - b)
  const angleDeg = angles.length
    ? [0.1, 0.5, 0.9].map((q) => Number(angles[Math.floor(q * angles.length)].toFixed(5)))
    : null
  console.log(JSON.stringify({ id: entry.id, angleDeg }))
  if (dir)
    writeFileSync(
      dir + '/' + entry.id + '.png',
      exportMaterialMap({ format: 'png', width: size, height: size, rgba, encoding: 'srgb' }),
    )
}
