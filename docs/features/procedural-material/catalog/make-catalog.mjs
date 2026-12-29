// The compiler joins frozen inputs by ID. It never consults the network or a local image cache.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { rows } from './audit.mjs'
import { extentOf } from './improvement/extent.mjs'
import { extras, targets } from './design.mjs'
const file = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const snapshot = JSON.parse(file('channels.json'))
const loadRows=name=>new Map(file('improvement/'+name+'.jsonl').trim().split('\n').map(s=>{
  const r=JSON.parse(s)
  return [r.id,r]
}))
const parameters=loadRows('parameters')
const adjustments=process.argv.includes('--structure')?new Map():loadRows('adjustments')
if(adjustments.size&&!process.argv.includes('--c1')){
  for(const [id,change]of loadRows('response')){
    if(process.argv.includes('--response')||change.adopted)adjustments.get(id).adjustment.response=change.response
  }
}
assert.equal(parameters.size,878)
if(!process.argv.includes('--structure'))assert.equal(adjustments.size,878)
// Each earlier round remains reproducible without the later selection.
const previous = ['--structure', '--c1', '--response', '--previous'].some((name) =>
  process.argv.includes(name),
)
const details = new Map()
if (!previous) {
  for (const line of file('microstructure/selection.jsonl').trim().split('\n')) {
    const { id, params } = JSON.parse(line)
    assert.ok(!details.has(id) && params, id)
    details.set(id, params)
  }
  assert.equal(details.size, 608)
}
const ledger = file('measurements.jsonl')
const measurements = new Map()
const seen = new Set()
const sources = new Map(rows.map((r) => [r.asset_id, r]))
for (const line of ledger.trim().split('\n').filter(Boolean)) {
  const record = JSON.parse(line),
    { id, key, revision, sha256, url, size, authors, bytes } = record
  assert.equal(revision, sources.get(id)?.files_hash, id)
  assert.match(sha256, /^[a-f0-9]{64}$/)
  assert.ok(Object.keys(authors).length && size.every((n) => n > 0) && bytes > 0)
  assert.ok(url.startsWith('https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/' + id + '/'))
  assert.ok(snapshot.layouts[snapshot.byId[id]][key]['1k'].includes('jpg'), id)
  assert.ok(!seen.has(id + '/' + key), id + '/' + key)
  seen.add(id + '/' + key)
  if (!measurements.has(id)) measurements.set(id, [])
  measurements.get(id).push(record)
}
const entries = []
for (const [
  id,
  use,
  family,
  route,
  primary,
  secondary,
  join,
  metric,
  response,
  ,
  compareId,
] of targets) {
  const r = sources.get(id)
  assert.equal(r.family, family)
  const a = measurements.get(id) ?? [],
    rough = a.find((v) => v.key === 'Rough'),
    colors = a.filter((v) => v.key !== 'Rough')
  const {sourceColor,measure}=parameters.get(id)
  const first=colors.find(c=>c.key===sourceColor)
  const rest=colors.filter(c=>c!==first)
  {
    assert.ok(first && rough, id)
    assert.deepEqual(
      colors.map((v) => v.key),
      Object.keys(snapshot.layouts[snapshot.byId[id]])
        .filter((k) => /^(Diffuse|diff_png|col[l_]?\d+)$/.test(k))
        .sort(),
      id,
    )
  }
  const extentM = extentOf(r)
  assert.ok(extentM, id + ' requires verified map dimensions')
  const affected = [primary, secondary].some((use) => use === 'joint' || use === 'patch')
  assert.equal(details.has(id), affected && !previous, id)
  const adjustment=adjustments.get(id)?.adjustment
  if(adjustment && join==='polish' && !process.argv.includes('--c1') && !process.argv.includes('--response')){
    // A constant target wipes out artist edits. Reject this channel of the fit
    // and keep the original finish response and polish mask for those finishes.
    const knots=adjustment.fit.roughness.slice(1,-1)
    if(knots.length && knots.every(([,y])=>y===knots[0][1]))adjustment.fit.roughness=[[0,0],[1,1]]
  }
  entries.push({
    id,
    use,
    family,
    route,
    label: id
      .split('_')
      .map((s) => s[0]?.toUpperCase() + s.slice(1))
      .join(' '),
    category: r.category,
    primary,
    secondary,
    join,
    metric,
    condition: r.condition === '-' ? [] : r.condition.split(','),
    response: response.split(','),
    extentM,
    compareId,
    measure,
    adjustment,
    microstructure: details.get(id),
    palette: first?.palette ?? null,
    roughness: rough?.roughness ?? null,
    direction: first?.direction ?? null,
    pitchM: first?.pitchM ?? null,
    contrast: first?.rms ?? null,
    colors: Object.fromEntries(rest.map((v) => [v.key, v.palette])),
  })
}
for (const [family, id, label, primary, secondary, join, optics] of extras) {
  const n = Number(family.slice(1)) - 1,
    side = [0.12, 0.3, 0.04, 1, 0.12, 0.04][n]
  entries.push({
    id,
    use: 'catalog.x.' + id + '@1',
    family,
    route: family,
    label,
    category: ['금속', '유리', '광물과 보석', '액체', '고분자', '피부'][n],
    primary,
    secondary,
    join,
    metric: optics.split(' ')[0],
    condition: [],
    response: optics.split(' '),
    extentM: [side, side],
    compareId: '-',
    palette: null,
    roughness: null,
    direction: null,
    pitchM: null,
    contrast: null,
    colors: {},
  })
}
assert.equal(entries.length, 903)
assert.equal(new Set(entries.map((e) => e.id)).size, 903)
entries.sort((a, b) => (a.use < b.use ? -1 : 1))
const data = entries.map((e) => JSON.stringify(e)).join(',\n')
const revision = createHash('sha256').update(data).digest('hex')
console.log(
  '// Generated by docs/features/procedural-material/catalog/make-catalog.mjs\nexport const catalogRevision = ' +
    "'" +
    revision +
    "'" +
    '\n// prettier-ignore\nexport const data: readonly unknown[] = [\n' +
    data +
    '\n]',
)
