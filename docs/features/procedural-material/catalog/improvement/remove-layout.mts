// K17, destructive *negative control* in memory only. No replacement graph is
// eligible for selection, used by the fitter, or written to a package.
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { createMaterialGraph, bakeMaterial } from '@everlight/rendering/material'
import { catalogHost, openCatalogEntry } from '../../../../../examples/rendering/materials/catalog/index'
import { lines, hash, readReference, readCandidate, read } from './reference.mjs'
import { rows } from '../audit.mjs'
import { tileValues, observe } from './observations.mts'
import { feature } from './identity.mjs'
import { lobe } from './light.mjs'
const [root, part, count, ...selected] = process.argv.slice(2)
const byId = new Map(lines('after.jsonl').map((row) => [row.id, row]))
const references = new Map(lines('source.jsonl').map((row) => [row.id, row]))
const path = join(root, 'negative')
mkdirSync(path, { recursive: true })
const missing = []
let done = 0
for (const [i, row] of rows.entries()) {
  const id = row.asset_id
  if (i % Number(count) !== Number(part) || (selected.length && !selected.includes(id))) continue
  const d = byId.get(id)!
  const { meta, tile: original } = readCandidate(root, d.stage, id)
  assert.equal(meta.sha256, d.raw)
  const input = openCatalogEntry(id)
  assert.equal(hash(JSON.stringify(input)), meta.key, id)
  const filename = join(path, id + '.json')
  if (existsSync(filename)) {
    const checkpoint = read(filename)
    assert.deepEqual([checkpoint.id, checkpoint.key, checkpoint.base], [id, meta.key, d.raw])
    continue
  }
  const ports: Record<string, number> = {}
  const copy = structuredClone(input)
  const definition = copy.definitions!.at(-1)!
  const body = definition.body
  assert.ok(body && typeof body === 'object' && 'compose' in body && Array.isArray(body.compose))
  const layout = body.compose.find((c) => c.options.as === 'layout')
  assert.match(layout.use, /^motif\./)
  const remaining = body.compose.filter((c) => c.options.as !== 'layout')
  assert.equal(remaining.length, body.compose.length - 1)
  // A neutral material occupies the surface and has a mid-height, undeformed profile.
  // Use the original physical frame in place of any per-piece coordinate mapping.
  const { calls, outputs } = JSON.parse(
    JSON.stringify({ calls: remaining, outputs: definition.outputs }, (_, v) => {
      if (v?.ref !== 'layout') return v
      ports[v.port] = (ports[v.port] ?? 0) + 1
      if (v.port === 'profile') return { ref: 'neutralProfile', port: 'value' }
      if (v.port === 'fill') return { ref: 'neutralFill', port: 'value' }
      if (v.port === 'local') return { ref: 'frame', port: 'value' }
      throw Error('Unknown port ' + v.port)
    }),
  )
  const neutral = (as: string, left: number) => ({
    use: 'combine@1',
    options: { as, op: 'add', left, right: 0 },
  })
  if (ports.fill) calls.unshift(neutral('neutralFill', 1))
  calls.unshift(neutral('neutralProfile', 0.5))
  Object.assign(body, { compose: calls })
  Object.assign(definition, { outputs })
  assert.ok(ports.profile)
  const state = createMaterialGraph({ ...catalogHost, source: copy }).read()
  assert.ok(state.valid && state.plan, id + ' ' + JSON.stringify(state.issues).slice(0, 600))
  const tile = bakeMaterial(state.plan.surface, { width: 128, height: 128, extentM: meta.extentM })
  const changes = tile.planes.map((p, k) => {
    const source = original.planes[k]
    let unequal = 0,
      max = 0,
      total = 0
    for (let j = 0; j < p.length; j++) {
      const g = Math.abs(p[j] - source[j])
      assert.ok(Number.isFinite(g))
      if (g > 0) unequal++
      max = Math.max(max, g)
      total += g
    }
    return { unequal, max, mean: total / p.length }
  })
  const reference = readReference(root, row)
  assert.deepEqual(reference.evidence, references.get(id), id)
  const candidate = tileValues(tile, meta.extentM)
  const { shape, morph, generated, measurement } = observe(
    candidate,
    reference.set,
    tile,
    reference.unitHeight,
    reference.alpha,
  )
  assert.deepEqual(shape, d.shape, id)
  const lobes = d.metric === 'lobe' ? [lobe(reference.set), lobe(candidate.set)] : undefined
  const primary = feature(d.metric, shape, morph, d.cal, lobes, [
    d.reference.coverage,
    generated.coverage,
  ])
  const raw = hash(
    Buffer.concat(tile.planes.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))),
  )
  const entry = {
    id,
    key: meta.key,
    base: d.raw,
    removed: layout.use,
    ports,
    raw,
    changes,
    primary,
    measurement,
  }
  writeFileSync(filename, JSON.stringify(entry) + '\n', { flag: 'wx' })
  if (++done % 50 === 0 || selected.length)
    console.log(
      id,
      layout.use,
      state.plan.steps.length,
      d.primary.result,
      primary.result,
      d.measurement.emss,
      measurement.emss,
    )
  if (changes.every((s) => !s.unequal)) missing.push(id)
}
console.log({ part, done, missing })
