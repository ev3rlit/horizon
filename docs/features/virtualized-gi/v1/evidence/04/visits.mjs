// Redistribute one full set of hardware masks for a stage-local counterfactual.
// Compare its exact records with new native captures before interpreting the result.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { receiverSweep } from '../../../../../../packages/rendering/src/lighting/receiver-read.ts'
import { hash } from '../03/collect.mjs'
const [source = 'V0diag', destination = 'C6', api = 'webgpu'] = process.argv.slice(2)
const probe = (set, id) => join(import.meta.dirname, 'lab', set, api + '-' + id + '-V-controls.json.gz')
const read = (path) => {
  const bin = readFileSync(path),
    receipt = JSON.parse(gunzipSync(bin))
  assert.deepEqual(receipt.errors, [])
  assert.equal(receipt.data.packets.length, 32)
  return { digest: hash(bin), ...receipt.data }
}
function enumerate(count, step, split) {
  const n = Math.min(256, count)
  if (!split) return Array.from({ length: n }, (_, i) => (step * n + i) % count)
  const { start, cursor } = receiverSweep(count, step, new Map())
  return Array.from({ length: n }, (_, i) => {
    const band = ((start + i) % count) % 256
    return band * (count >>> 8) + Math.min(count & 255, band) + (cursor[i] >>> 8)
  })
}
function index(count, packets, split) {
  const tiles = new Map()
  for (const [step, rows] of packets.entries()) {
    const order = enumerate(count, step, split)
    let prev = -1
    const batch = new Map(order.map((k) => [k, []]))
    for (const h of rows) {
      const i = order.indexOf(h.tile)
      assert(i >= 0 && i >= prev, 'tile outside expected packet or changed order')
      batch.get(h.tile).push(h)
      prev = i
    }
    for (const [tile, group] of batch) if (!tiles.has(tile)) tiles.set(tile, group)
  }
  assert.equal(tiles.size, count)
  return tiles
}
const out = join(import.meta.dirname, 'study', destination)
mkdirSync(out, { recursive: true })
for (const id of ['tower-fhd', 'basin-fhd']) {
  const a = read(probe(source, id)),
    b = existsSync(probe(destination, id)) ? read(probe(destination, id)) : null
  const [w, h] = a.frame.size
  const count = Math.ceil(w / 16) * Math.ceil(h / 16)
  const before = index(count, a.packets, false),
    current = b ? index(count, b.packets, true) : null
  const view = { source, destination, api, id, before: a.digest, after: b?.digest, count, phase: [] }
  let observed = 0,
    identical = 0
  if (b) assert.deepEqual(a.frame, b.frame)
  for (let step = 0; step < a.packets.length; step++) {
    const seq = enumerate(count, step, true).slice(0, Math.min(256, count - step * 256))
    const hits = seq.flatMap((k) => before.get(k))
    const area = hits.reduce((n, r) => n + r.area, 0)
    const matches = seq.filter(
      (k) => current && JSON.stringify(before.get(k)) === JSON.stringify(current.get(k)),
    ).length
    const scene = b && seq.flatMap((k) => current.get(k)).reduce((n, r) => n + r.area, 0)
    observed += area
    identical += matches
    view.phase.push({
      step,
      count: seq.length,
      hits: hits.length,
      area,
      scene,
      matches: current ? matches : null,
    })
  }
  view.identical = b ? identical : null
  view.totalArea = observed
  assert.equal(
    [...before.values()].flat().reduce((n, r) => n + r.area, 0),
    observed,
  )
  console.log(
    api,
    id,
    view.identical,
    'of',
    count,
    view.totalArea,
    'first',
    view.phase.slice(0, 3).map((x) => x.area),
  )
  writeFileSync(
    join(out, api + '-' + id + '-visits-' + source + '.json'),
    JSON.stringify(view, null, 2) + '\n',
  )
  if (b) assert.equal(identical, count, 'first tile observations differ')
}
