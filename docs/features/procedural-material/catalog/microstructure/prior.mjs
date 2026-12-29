import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { lines, hash } from '../improvement/reference.mjs'

export const index = (records, name = 'id') => {
  const lookup = new Map(records.map((r) => [r[name], r]))
  assert.equal(lookup.size, records.length)
  return lookup
}
export const previous = (name) => index(lines(name + '.jsonl'))
export const original = previous('grid-observations')
export const reference = previous('source')
export const geometry = previous('native-source')
export const summary = previous('after')
export const spectra = previous('bands-observations')
export const previousGraphs = lines('frozen-graphs.jsonl')
export const apis = ['webgpu', 'webgl2']
export const keyOf = (obj) => hash(JSON.stringify(obj))
export const ids = [...reference.keys()]
assert.equal(ids.length, 878)
export function feedbackOf(row) {
  const subject = row.samples[0]
  const { serial, raw, p90, key, matchedBaseline } = subject
  const bands = matchedBaseline ? spectra.get(row.id).samples[1] : subject.frequencies
  return { serial, raw, p90, key, luma: bands.luma, normal: bands.normal }
}
// The neutral control re-observes this graph, including its earlier charge.
export function parentTrial(folder, name, id) {
  if (name === 't7') return 'p7'
  if (name === 'r6') return 'n6'
  if (name === 'n6')
    return JSON.parse(readFileSync(join(folder, 'response', id + '.json'), 'utf8')).stage
}
export function readGraph(path, pin) {
  const raw = readFileSync(path, 'utf8')
  assert.equal(hash(raw), pin, path)
  return JSON.parse(raw)
}
export function calls(file) {
  const root = file.definitions.find((d) => d.use === file.catalog.use)
  const roles = ['layout', 'ornament'].map(
    (as) => root.body.compose.find((c) => c.options.as === as).use,
  )
  return roles.map((use) => use.split('@')[0].replace('motif.', ''))
}
export const affected = (roles) => roles.some((role) => role === 'joint' || role === 'patch')
export function scope(folder) {
  const result = new Map()
  for (const id of ids) {
    const prior = original.get(id).samples[1]
    assert.equal(prior.side, 'after')
    const file = readGraph(join(folder, id + '.json'), prior.key)
    assert.equal(file.finish, 'catalog.ph.' + id)
    const roles = calls(file)
    if (affected(roles)) result.set(id, roles)
  }
  assert.equal(result.size, 608)
  return result
}
