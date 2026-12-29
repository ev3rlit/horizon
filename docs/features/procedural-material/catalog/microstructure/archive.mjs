// Archive reproducible statistics rather than gigabytes of rendered rasters.
// The original images, native planes and base measurements belong to the
// development store. Check the viewing images only when that store is present.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { read, hash } from '../improvement/reference.mjs'
import { records } from './ledger.mjs'
import { seeds } from './variations.mjs'
import { batches } from './large.mjs'
import { sheets } from './axes-proof.mjs'
import { ids, index, keyOf, feedbackOf } from './prior.mjs'
import { bytesOf, linesOf, log, store } from './evidence.mjs'

export const stages = ['p4', 'p5', 'p6', 'p7', 't7', 'n6', 'n5', 'n4', 'r6', 'j6']
export function frameNames(r) {
  return ['original', 'before', r.samples[1].raw === r.samples[0].raw ? 'before' : 'after'].map(
    (side) => r.id + '-' + side + '.webp',
  )
}
export function pictures(path, records) {
  for (const r of records) {
    const names = frameNames(r)
    for (const [i, s] of [r.source, r.samples[0], r.samples[1]].entries()) {
      const image = readFileSync(join(path, names[i]))
      assert.deepEqual([image.length, hash(image)], [s.images.length, s.images.webp], names[i])
    }
  }
}
export function features(root, chosen) {
  return ids.map((id) => {
    const get = (stage) => read(join(root, stage, id + '.json'))
    const item = { id, input: get('input') }
    if (!chosen.has(id)) return item
    const profile = (stage) => {
      const row = get(stage)
      assert.equal(row.samples[0].windows, hash(readFileSync(join(root, stage, id + '.bin'))), id)
      return row
    }
    const anchor = existsSync(join(root, 's7/native', id + '.json')) ? profile('s7/native') : undefined
    const observation = (name) => {
      if (!existsSync(join(root, name, id + '.json'))) return
      const row = get(name)
      assert.equal(row.sha, hash(readFileSync(join(root, name, id + '.bin'))), id)
      return row
    }
    const repeat = observation('repeat')
    return {
      ...item,
      layout: get('layout'),
      regions: get('regions'),
      basis: profile('basis'),
      anchor,
      response: observation('response'),
      repeat,
      feedback: repeat && feedbackOf(get('n6/large')),
    }
  })
}
export function versions(root) {
  const all = new Map()
  for (const stage of ['s7', ...stages]) {
    for (const name of readdirSync(join(root, stage)).sort()) {
      if (!/^version(-[0-9a-f]{64})?\.json$/.test(name)) continue
      const row = read(join(root, stage, name))
      assert.equal(keyOf(row.implementation), row.version)
      if (all.has(row.version)) assert.deepEqual(row, all.get(row.version))
      all.set(row.version, row)
    }
  }
  return [...all.values()]
}
export function archives(root, publish) {
  const online = root !== 'offline'
  assert.ok(online || !publish)
  const certificates = {}
  const pending = new Map()
  function commit() {
    for (const [name, bytes] of pending)
      assert.deepEqual(store(name, bytes, true), certificates[name], name)
    pending.clear()
  }
  function text(name, collect) {
    const bytes = online ? collect() : bytesOf(name)
    if (publish) {
      const data = Buffer.from(bytes)
      pending.set(name, data)
      certificates[name] = { sha256: hash(data), bytes: data.length }
    } else certificates[name] = store(name, bytes, false)
    return Buffer.from(bytes).toString('utf8')
  }
  function ledger(name, get) {
    const path = name + '.jsonl.gz'
    const rows = text(path, () => linesOf(get()))
    return rows
      .trimEnd()
      .split('\n')
      .map((row) => JSON.parse(row))
  }
  const check = (name) => {
    certificates[name] = store(name, bytesOf(name), false)
  }
  check('screen.jsonl.gz')
  check('selection.jsonl')
  const chosen = index(log('selection.jsonl'))
  const tests = index(log('screen.jsonl.gz'))
  const observe = (where) => ids.map((id) => read(join(root, 'inspection', where, id + '.json')))
  const source = (name) => () => readFileSync(join(root, name))
  const file = (name) => JSON.parse(text(name, source(name)))
  const graphs = ledger('frozen-graphs', () => records(join(root, 'frozen-graphs.jsonl')))
  const graphByName = index(graphs, 'name')
  const high = ledger('grid-observations', () => observe('gpu'))
  if (online) pictures(join(root, 'inspection', 'gpu'), high)
  const low = index(
    ledger('coarse', () =>
      ids.map((id) => {
        const data = read(join(root, 'score/final', id + '.json'))
        const g = graphByName.get(id)
        assert.deepEqual([data.id, data.raw, data.digest], [id, g.sha256, g.digest], id)
        // Retain the non-spatial morphology so the old identity test can
        // be repeated without either source images or candidate rasters.
        return { ...data, raw128: g.raw128, score: keyOf(data) }
      }),
    ),
  )
  const edits = ledger('edits', () =>
    [...chosen.keys()].map((id) => read(join(root, 'edits', id + '.json'))),
  )
  const bytes = file('bytes.json')
  const sizes = text('bytes.tsv', source('bytes.tsv'))
  return {
    certificates,
    commit,
    stages,
    chosen,
    tests,
    graphs,
    sheets: ledger('large-observations', () => batches(root)),
    axes: ledger('axes', () => sheets(root)),
    high,
    random: ledger('seed-observations', () => seeds(root)),
    patterns: ledger('patterns', () => observe('geometry')),
    swatches: ledger('swatches', () => ids.map((id) => read(join(root, 'swatches', id + '.json')))),
    low,
    edits,
    bytes,
    sizes,
    bands: ledger('bands-observations', () => observe('bands')),
    queue: ledger('submissions', () => records(join(root, 'submissions.jsonl'))),
    events: ledger('observations', () => records(join(root, 'observations.jsonl'))),
    features: index(ledger('features', () => features(root, chosen))),
    versions: ledger('versions', () => versions(root)),
    replay: ledger('replay', () => records(join(root, 'replay.jsonl'))),
    installation: file('bundle-check.json'),
    before: JSON.parse(text('before.json', source('native/before.json'))),
    after: JSON.parse(text('after.json', source('native/after.json'))),
  }
}
