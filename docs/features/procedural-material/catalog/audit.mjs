// Offline inventory check. Optional argument: saved response to GET /assets?type=textures.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const hash = (text) => createHash('sha256').update(text).digest('hex')
const raw = read('polyhaven-878.tsv')
const [header, ...body] = raw.trimEnd().split('\n')
const keys = header.split('\t')
const rows = body.map((line) => {
  const fields = line.split('\t')
  assert.equal(fields.length, keys.length)
  return Object.fromEntries(keys.map((k, i) => [k, fields[i]]))
})
const families = read('families.ko.md')
  .split('\n')
  .filter((line) => /^\| F\d\d \|/.test(line))
  .map((line) =>
    line
      .split('|')
      .slice(1, -1)
      .map((x) => x.trim().replaceAll(String.fromCharCode(96), '')),
  )
const groups = families.filter((a) => a.length === 8)
const details = families.filter((a) => a.length === 4)
const leafName = (r) => r.category.split('/')[2] ?? '**세부분류 없음**'
export const detailOf = (r) => details.find(([key, name]) => key === r.family && name === leafName(r))
const countBy = (list, fn) => {
  const counts = new Map()
  for (const x of list) counts.set(fn(x), (counts.get(fn(x)) ?? 0) + 1)
  return Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}
const prefix = (r) => r.category.split('/').slice(0, 2).join('/')
const titles = Object.keys(countBy(rows, prefix))
const digest = hash(rows.map((r) => r.asset_id + '\n').join(''))
assert.equal(rows.length, 878)
assert.equal(new Set(rows.map((r) => r.asset_id)).size, 878)
assert.equal(digest, 'cd98d821725f0529cdc835e1885333984f8fd7bd00fa71cf1c1d19acc9359491')
assert.equal(hash(raw), 'd9150b07bcb55b88db55faeee71f40ac8d7c93c4301e017fb614c095fd96bb23')
assert.equal(titles.length, 47)
assert.equal(groups.length, 47)
assert.equal(details.length, 137 + 11)
assert.equal(families.length, groups.length + details.length)
for (const [i, title] of titles.entries()) {
  const [key, name, , count] = groups[i]
  const batch = rows.filter((r) => prefix(r) === title)
  assert.equal(key, 'F' + String(i + 1).padStart(2, '0'))
  assert.equal(name, title.split('/')[1])
  assert.equal(+count, batch.length)
  assert.ok(batch.every((r) => r.family === key))
  const actual = countBy(batch, leafName)
  const expected = details.filter(([family]) => family === key)
  assert.equal(expected.length, Object.keys(actual).length)
  assert.deepEqual(Object.fromEntries(expected.map(([, name, n]) => [name, +n])), actual)
  for (const r of batch) assert.ok(detailOf(r)?.[3].length, r.asset_id)
}
const leaves = rows.filter((r) => r.category.split('/').length === 3)
const level3 = countBy(leaves, (r) => r.category)
const few = (counts) => Object.fromEntries(Object.entries(counts).filter(([, n]) => n < 3))
const ids = (filter) => rows.filter(filter).map((r) => r.asset_id)
const conditions = rows.flatMap((r) => (r.condition === '-' ? [] : r.condition.split(',')))
export const inventory = {
  assets: rows.length,
  idListSHA256: digest,
  tsvSHA256: hash(raw),
  families: groups.length,
  explicitThirdLevelPaths: Object.keys(level3).length,
  assignedAtThirdLevel: leaves.length,
  assignedAtSecondLevel: rows.length - leaves.length,
  uniqueFileListRevisions: new Set(rows.map((r) => r.files_hash)).size,
  categories: countBy(rows, (r) => r.category.split('/')[0]),
  conditions: countBy(conditions, (c) => c),
  noCondition: ids((r) => r.condition === '-'),
  use: countBy(rows, (r) => r.surface_use),
  aerial: ids((r) => r.aerial === '1').length,
  extentOutsideBake: ids((r) =>
    [r.width_mm, r.height_mm].some((n) => !(n / 1000 >= 1e-6 && n / 1000 <= 1e6)),
  ),
  nonSquarePixels: ids((r) => r.max_width_px !== r.max_height_px).length,
  maxAbove8192: ids((r) => Math.max(+r.max_width_px, +r.max_height_px) > 8192).length,
  aspectDifferenceAboveOnePercent: ids(
    (r) => Math.abs(r.width_mm / r.height_mm / (r.max_width_px / r.max_height_px) - 1) > 0.01,
  ),
  fewerThanThreeAssets: few(countBy(rows, (r) => r.family)),
  thirdLevelBelowThree: Object.keys(few(level3)).length,
  thirdLevelSingletons: Object.values(level3).filter((n) => n === 1).length,
}
assert.equal(Object.keys(inventory.categories).length, 12)
assert.equal(inventory.explicitThirdLevelPaths, 137)
assert.equal(inventory.assignedAtThirdLevel, 831)
export { groups, rows }

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(inventory, null, 2))
  if (process.argv[2]) {
    const live = JSON.parse(readFileSync(process.argv[2], 'utf8'))
    const pinned = new Set(rows.map((r) => r.asset_id))
    const added = Object.keys(live).filter((id) => !pinned.has(id)),
      removed = [],
      changed = []
    for (const r of rows) {
      const a = live[r.asset_id]
      if (!a) {
        removed.push(r.asset_id)
        continue
      }
      const attr = a.attributes ?? {}
      const current = [
        a.category,
        ...(a.dimensions ?? []),
        ...(a.max_resolution ?? []),
        attr.surface_use ?? '-',
        attr.origin,
        attr.setting ?? '-',
        attr.aerial ? 1 : 0,
        attr.condition?.slice().sort().join(',') ?? '-',
        a.files_hash,
      ]
      if (
        a.type !== 1 ||
        current.join('\t') !==
          keys
            .slice(2)
            .map((k) => r[k])
            .join('\t')
      )
        changed.push(r.asset_id)
    }
    console.log(JSON.stringify({ added, removed, changed }))
    if (added.length + removed.length + changed.length) process.exitCode = 1
  }
}
