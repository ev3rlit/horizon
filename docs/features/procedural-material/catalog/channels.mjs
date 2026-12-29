// Reconstruct the channel inventory from the frozen file-list layouts.
// Optional argument: JSONL captured by read-files.mjs. Output goes to stdout.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { rows, inventory, groups, detailOf } from './audit.mjs'

const encode = (cache) => {
  const inputs = cache
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(inputs.length, rows.length)
  const index = new Map()
  const layouts = {},
    byId = {}
  for (const [i, [id, revision, files]] of inputs.entries()) {
    assert.equal(id, rows[i].asset_id)
    assert.equal(revision, rows[i].files_hash)
    const key = JSON.stringify(files)
    if (!index.has(key)) {
      const code = 'C' + String(index.size + 1).padStart(2, '0')
      index.set(key, code)
      layouts[code] = files
    }
    byId[id] = index.get(key)
  }
  return { source: 'https://api.polyhaven.com/files/{id}', catalog: inventory.tsvSHA256, layouts, byId }
}
const review = process.argv[2] === '--review'
const input = review ? undefined : process.argv[2]
function frozen() {
  const text = readFileSync(new URL('channels.json', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  assert.equal(
    createHash('sha256').update(text).digest('hex'),
    'be1990938670109cae1cb91c83037aa85307cbc6351f116475084fda9b994afd',
  )
  return JSON.parse(text)
}
const data = input ? encode(readFileSync(input, 'utf8')) : frozen()
assert.equal(data.catalog, inventory.tsvSHA256)
assert.deepEqual(
  Object.keys(data.byId),
  rows.map((r) => r.asset_id),
)
assert.deepEqual(new Set(Object.values(data.byId)), new Set(Object.keys(data.layouts)))
const counts = {},
  missing = {},
  byLayout = {},
  singleLevel = {},
  formats = {}
const unusual = [],
  noCommon = [],
  hasMetal = [],
  missingMetalInMetal = []
const baseline = ['Diffuse', 'nor_gl', 'Rough', 'Displacement', 'AO']
const commonAt = {}
// Remove identity and revision fields before testing whether descriptors distinguish individual scans.
const peers = Map.groupBy(rows, ({ asset_id, files_hash, ...attributes }) =>
  JSON.stringify([attributes, data.byId[asset_id]]),
)
const shared = [...peers.values()].filter((list) => list.length > 1)
const peerById = new Map(shared.flatMap((list) => list.map((r) => [r.asset_id, list[0].asset_id])))
const typical = [...baseline, 'nor_dx', 'arm', 'blend', 'gltf', 'mtlx', 'Metal']
for (const r of rows) {
  const id = r.asset_id
  const code = data.byId[id]
  byLayout[code] = (byLayout[code] ?? 0) + 1
  const tree = data.layouts[code]
  const keys = Object.keys(tree)
  for (const [channel, levels] of Object.entries(tree)) {
    assert.ok(Object.keys(levels).length > 0)
    counts[channel] = (counts[channel] ?? 0) + 1
    if (levels['1k']?.length) singleLevel[channel] = (singleLevel[channel] ?? 0) + 1
    for (const [size, list] of Object.entries(levels)) {
      assert.ok(list.length, id + ' ' + channel + ' ' + size)
      for (const fmt of list) {
        const entry = channel + '/' + size + '/' + fmt
        formats[entry] = (formats[entry] ?? 0) + 1
      }
    }
  }
  for (const channel of baseline) if (!tree[channel]) (missing[channel] ??= []).push(id)
  const levels = Object.keys(tree.Diffuse ?? {}).filter((size) =>
    baseline.every((k) => tree[k]?.[size]?.length),
  )
  if (!levels.length) noCommon.push(id)
  for (const size of levels) commonAt[size] = (commonAt[size] ?? 0) + 1
  const extras = keys.filter((k) => !typical.includes(k))
  if (extras.length) unusual.push(id)
  if (tree.Metal) hasMetal.push(id)
  else if (r.category.startsWith('Metal/')) missingMetalInMetal.push(id)
}
const summary = {
  assets: rows.length,
  layoutCount: Object.keys(byLayout).length,
  sharedDescriptorGroups: shared.length,
  sharedDescriptorAssets: peerById.size,
  commonAt,
  byLayout,
  exactKeyCounts: counts,
  at1k: singleLevel,
  missingFromBaseline: missing,
  withoutCommonResolution: noCommon,
  nonstandardOrExtraKeys: unusual.length,
  metalMap: hasMetal.length,
  metalWithoutSeparateMap: missingMetalInMetal,
  diffuseJpg1k: formats['Diffuse/1k/jpg'],
  norGlJpg1k: formats['nor_gl/1k/jpg'],
  roughJpg1k: formats['Rough/1k/jpg'],
}
if (input) {
  const compact = Object.entries(data.layouts)
    .map(([k, l]) => '    ' + JSON.stringify(k) + ': ' + JSON.stringify(l))
    .join(',\n')
  const refs = Object.entries(data.byId)
    .map(([k, l]) => '    ' + JSON.stringify(k) + ': ' + JSON.stringify(l))
    .join(',\n')
  console.log(
    '{\n  "source": ' +
      JSON.stringify(data.source) +
      ',\n  "catalog": ' +
      JSON.stringify(data.catalog) +
      ',\n  "layouts": {\n' +
      compact +
      '\n  },\n  "byId": {\n' +
      refs +
      '\n  }\n}',
  )
} else if (review) {
  const results = JSON.parse(readFileSync(new URL('results.json', import.meta.url), 'utf8'))
  assert.deepEqual(results.inventory, inventory)
  const failures = new Map(results.failed.map(([id, code]) => [id, code]))
  assert.equal(results.sampled + failures.size, rows.length)
  const line = (...items) => console.log(items.join('\t'))
  line(
    'asset_id',
    'family',
    'field',
    'modifiers',
    'condition_probes',
    'inspect_ko',
    'layout',
    'missing_keys',
    'common_8k',
    'same_description_first_id',
    'review',
    'extent_probe',
  )
  for (const r of rows) {
    const id = r.asset_id
    const [, , , , field, modifiers] = groups.find(([key]) => key === r.family)
    const tree = data.layouts[data.byId[id]]
    const missing = baseline.filter((k) => !tree[k])
    const fx =
      r.condition === '-'
        ? '-'
        : r.condition
            .split(',')
            .map((c) => {
              assert.ok(Object.hasOwn(results.statusEffects, c))
              return results.statusEffects[c] ?? 'control'
            })
            .join(',')
    const flags = []
    if (inventory.aspectDifferenceAboveOnePercent.includes(id)) flags.push('aspect')
    if (Math.max(+r.max_width_px, +r.max_height_px) > 8192) flags.push('resolution')
    if (r.category.split('/').length === 2) flags.push('level2')
    if (r.family in inventory.fewerThanThreeAssets) flags.push('few-family')
    if (r.category.split('/').length === 3 && +detailOf(r)[2] < 3) flags.push('few-detail')
    if (r.category.startsWith('Metal/') && !tree.Metal) flags.push('metal')
    if (r.condition === '-') flags.push('condition')
    if (r.surface_use === '-') flags.push('use')
    line(
      id,
      r.family,
      field,
      modifiers,
      fx,
      detailOf(r)[3],
      data.byId[id],
      missing.join(',') || '-',
      Number(baseline.every((k) => tree[k]?.['8k']?.length)),
      peerById.get(id) ?? '-',
      flags.join(',') || '-',
      failures.get(id) ?? 'sampled',
    )
  }
} else console.log(JSON.stringify(summary, null, 2))
