// 02 design audit only. Join the two design tables to the frozen 01 data.
// No scene, recipe, measurement or production index is generated here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { detailOf, inventory, rows } from './audit.mjs'
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const codes = (s) => s.split(' ')
const table = (file, re) =>
  read(file)
    .split('\n')
    .filter((l) => re.test(l))
    .map((l) =>
      l
        .split('|')
        .slice(1, -1)
        .map((t) => t.trim()),
    )
const unique = (values) => assert.equal(new Set(values).size, values.length)
const roles = codes('joint grain band patch fissure vein strand weave growth pool')
const joins = codes('raise cut inside inlay cover polish open')
const metrics = codes('size pitch axis step area lobe network opening')
const reactions = codes(
  'surface axis coat conductor sheet bulk dispersion scatter volume film motion opening',
)
const on = (s, list) => assert.ok(list.includes(s), s)
const tally = (items) =>
  Object.fromEntries([...new Set(items)].sort().map((x) => [x, items.filter((y) => x === y).length]))
export const routes = table('structures.ko.md', /^\| D\d{3} \|/)
export const extras = table('optics.ko.md', /^\| X\d\d \|/)
const signatures = (a, b, j) => {
  on(
    a,
    roles.filter((v) => v !== 'pool'),
  )
  on(b, roles)
  on(j, joins)
}
const branches = new Map()
for (const [i, row] of routes.entries()) {
  assert.equal(row.length, 9)
  const [id, family, leaf, count, a, b, join, metric, what] = row
  assert.equal(id, 'D' + String(i + 1).padStart(3, '0'))
  signatures(a, b, join)
  on(metric, metrics)
  assert.equal(join === 'open', metric === 'opening')
  const key = family + '/' + leaf
  assert.ok(!branches.has(key), key)
  const subset = rows.filter((r) => r.family === family && detailOf(r)[1] === leaf)
  assert.ok(subset.length && subset.length === +count, key)
  assert.ok(
    subset.every((r) => detailOf(r)[3] === what),
    key,
  )
  branches.set(key, { id, a, b, join, metric })
}
assert.equal(routes.length, 148)
assert.deepEqual(tally(extras.map((x) => x[0])), { X01: 5, X02: 4, X03: 5, X04: 5, X05: 5, X06: 1 })
const expected = codes(
  'gold silver copper brass titanium pane tinted_glass frosted_glass bottle rough_stone cut_gem colored_gem included_quartz jade water_layer ripples turbid_water oil_layer liquid_in_glass molded acrylic silicone elastomer coated_resin skin',
)
assert.deepEqual(
  extras.map((x) => x[1]),
  expected,
)
for (const row of extras) {
  assert.equal(row.length, 8)
  const [group, key, label, a, b, join, optics, contrast] = row
  assert.ok(group && key && label && contrast)
  signatures(a, b, join)
  for (const value of codes(optics)) on(value, reactions)
}
const [cols, ...records] = read('review-878.tsv').trimEnd().split('\n')
const review = records.map((line) => {
  const data = line.split('\t')
  const keys = cols.split('\t')
  assert.equal(keys.length, data.length)
  return Object.fromEntries(keys.map((k, i) => [k, data[i]]))
})
const channels = JSON.parse(read('channels.json'))
assert.equal(channels.catalog, inventory.tsvSHA256)
const keys = rows.map((r) => r.asset_id)
assert.deepEqual(
  review.map((r) => r.asset_id),
  keys,
)
assert.deepEqual(Object.keys(channels.byId), keys)
const layout = (r) => channels.layouts[channels.byId[r.asset_id]]
const descriptions = Map.groupBy(rows, ({ asset_id, files_hash, ...rest }) =>
  JSON.stringify([rest, channels.byId[asset_id]]),
)
const same = new Map(
  [...descriptions.values()]
    .filter((list) => list.length > 1)
    .flatMap((list) => list.map((r) => [r, list])),
)
const detail = Map.groupBy(rows, (r) => r.category)
const related = Map.groupBy(rows, (r) => r.family)
const next = (r, list) => list[(list.indexOf(r) + 1) % list.length].asset_id
const comparison = (r) => {
  if (same.has(r)) return ['peer', next(r, same.get(r))]
  if (detail.get(r.category).length > 1) return ['path', next(r, detail.get(r.category))]
  if (related.get(r.family).length > 1) return ['family', next(r, related.get(r.family))]
  return ['external', '-']
}
const tests = (r) => {
  const files = layout(r)
  const checks = ['surface']
  if (files.anisotropy_strength || /^(F2[1-3]|F3[5-7]|F39|F4[0-3])$/.test(r.family)) checks.push('axis')
  if (r.family === 'F07' || /Varnished|Glossy/.test(r.category)) checks.push('coat')
  if (r.category.startsWith('Metal/')) checks.push('conductor')
  if (files.translucent) checks.push('scatter')
  if (branch(r).join === 'open') checks.push('opening')
  return checks.join(',')
}
const branch = (r) => branches.get(r.family + '/' + detailOf(r)[1])
const rowFor = (r, i) => {
  const id = r.asset_id,
    v = review[i],
    files = layout(r)
  const { id: route, a, b, join, metric } = branch(r)
  const [pair, other] = comparison(r)
  assert.equal(v.family, r.family)
  assert.equal(v.layout, channels.byId[id])
  assert.equal(v.same_description_first_id, same.get(r)?.[0].asset_id ?? '-')
  const missing = ['Diffuse', 'nor_gl', 'Rough', 'Displacement', 'AO'].filter((k) => !files[k])
  assert.equal(missing.join(',') || '-', v.missing_keys)
  const reviewKeys = [...missing, ...(v.review === '-' ? [] : v.review.split(','))]
  if (inventory.extentOutsideBake.includes(id)) reviewKeys.unshift('extent')
  if (files.Mask) reviewKeys.push('Mask')
  if (!files.arm) reviewKeys.push('arm')
  if (!files.nor_dx) reviewKeys.push('nor_dx')
  if (r.aerial === '1') reviewKeys.push('aerial')
  return [
    id,
    'catalog.ph.' + id + '@1',
    r.family,
    route,
    a,
    b,
    join,
    metric,
    tests(r),
    pair,
    other,
    v.layout,
    reviewKeys.join(',') || '-',
  ]
}
export const targets = rows.map(rowFor)
unique([...targets.map((t) => t[1]), ...extras.map((x) => 'catalog.x.' + x[1] + '@1')])
const header =
  'asset_id entry family route primary secondary join metric response pair_scope compare_id layout review'
const expectedTSV = [codes(header), ...targets].map((r) => r.join('\t')).join('\n') + '\n'
export function compareDesign(input) {
  const actual = input.replaceAll('\r\n', '\n').split('\n')
  const expected = expectedTSV.split('\n')
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++) assert.equal(actual[i], expected[i], 'design line ' + (i + 1))
}
export const summary = {
  origins: targets.length,
  families: new Set(targets.map((t) => t[2])).size,
  routes: new Set(targets.map((t) => t[3])).size,
  comparisons: tally(targets.map((t) => t[9])),
  joins: tally(targets.map((t) => t[6])),
  measures: tally(targets.map((t) => t[7])),
  responses: tally(targets.flatMap((t) => t[8].split(','))),
  extraGroups: tally(extras.map((x) => x[0])),
  extraEntries: extras.length,
  designSHA256: createHash('sha256').update(expectedTSV).digest('hex'),
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv[2] === '--tsv') process.stdout.write(expectedTSV)
  else {
    compareDesign(read('targets-878.tsv'))
    console.log(JSON.stringify(summary, null, 2))
  }
}
