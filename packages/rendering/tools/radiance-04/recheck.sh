#!/bin/bash
# Offline replay only. Keep targeted controls separate from the full 04A/04B runs.
set -euo pipefail
s=packages/rendering/tools/radiance-04
data=docs/features/virtualized-radiance/04/recheck
for series in owners generation; do
  for dir in "$data" "$data/after"; do
    node --import tsx "$s/$series-replay.ts" "$dir/$series.json.gz" | cmp - "$dir/$series.json"
  done
done
node --import tsx "$s/retention-replay.ts" "$data/after/retention.json.gz" '' webgl2-reopen |
  cmp - "$data/after/retention.json"
node --import tsx "$s/recheck-tests.ts" "$data/after/tests.json.gz" | cmp - "$data/after/tests.json"
node --import tsx "$s/edit-replay.ts" "$data/fixed.json.gz" '' 100000 | cmp - "$data/fixed.json"
for revision in fed96abc b8208ce1 reverse/fed96abc reverse/b8208ce1; do
  node --import tsx "$s/screen-replay.ts" hosts "$data/$revision.json.gz" '' standalone-motion |
    cmp - "$data/$revision.json"
done
node --input-type=module - "$data" <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
const root = process.argv[2]
const read = name => JSON.parse(readFileSync(root + '/' + name + '.json'))
const unpack = name => JSON.parse(gunzipSync(readFileSync(root + '/' + name + '.json.gz')))
  .map(entry => JSON.parse(entry.text))
const sessions = new Set()
for (const [tag, prior] of [['fixed','paired'], ['owners','owners'], ['generation','generation']]) {
  const old = unpack('../' + prior + '-b')
  for (const run of unpack(tag)) {
    const before = old.find(r => r.count === run.count && r.trial === run.trial && r.policy === run.policy)
    assert(before)
    for (const key of ['sources','build','tool','inputHash','browser','cpu','os','version','physical','paired','staging'])
      assert.equal(run[key], before[key], key)
    assert(run.session && !sessions.has(run.session) && !old.some(r => r.session === run.session))
    sessions.add(run.session)
  }
}
for (const tag of ['generation', 'owners', 'retention']) {
  const prior = unpack(tag === 'retention' ? '../retention-b' : tag)
  for (const run of unpack('after/' + tag)) {
    const before = prior.find(r => r.trial === run.trial && r.api === run.api &&
      r.action === run.action && r.policy === run.policy)
    assert(before)
    for (const key of ['inputHash','tool','cpu','os','version','physical','browser'])
      assert.equal(run[key], before[key], key)
    const key = tag === 'generation' ? 'sources' : 'build'
    assert(run[key] && before[key] && run[key] !== before[key])
    assert(run.session && !sessions.has(run.session) && !prior.some(r => r.session === run.session))
    sessions.add(run.session)
    if (tag === 'generation') assert(run.cases.every(c => c.rejected && c.revision === 1 && c.value === 55))
    else assert.deepEqual(run.warnings, [])
  }
}
assert.equal(read('generation').overwritten, 12)
assert.equal(read('after/generation').overwritten, 0)
const photo = file => readFileSync(root + '/' + file + 'photometry.jsonl', 'utf8').trim().split('\n').map(JSON.parse)
const oldPhoto = photo('../')
const newPhoto = photo('after/')
assert.equal(oldPhoto.length, 6)
assert.equal(new Set(oldPhoto.map(r => r.trial + '/' + r.route)).size, 6)
assert(oldPhoto.every(r => r.revision === 2 && !r.stale && r.unit === 'cd' &&
  r.value.length === 3 && r.value.every(x => x === 38)))
assert.deepEqual(newPhoto, oldPhoto.map(({ trial, route }) =>
  ({ trial, route, stale: true, value: [55, 55, 55], unit: 'cd', revision: 1 })))
for (const { policy, rows, met } of read('after/owners')) {
  assert(met && rows.every(r => r.alive === 0 && r.retired === (policy === 'borrowed' ? 0 : 40)))
}
assert.equal(read('after/retention')[0].health, 'no-warning')
const original = read('../hosts').runs
const current = read('../hosts-b').runs
const claims = new Set()
for (const prefix of ['', 'reverse/']) {
  const earlier = read(prefix + 'fed96abc').runs
  const later = read(prefix + 'b8208ce1').runs
  for (const row of earlier) {
    const matches = r => r.api === row.api && r.host === row.host && r.kind === row.kind && r.trial === row.trial
    const after = later.find(matches)
    for (const r of [row, after, original.find(matches), current.find(matches)]) {
      assert(r && r.session)
      for (const key of ['browser','fingerprint','frames','firstUpload','restUpload','display'])
        assert.equal(r[key], row[key], key)
    }
    for (const r of [row, after]) {
      assert(!sessions.has(r.session))
      assert(!original.concat(current).some(old => old.session === r.session))
      sessions.add(r.session)
    }
    const aFirst = (row.api === 'webgl2') !== (row.trial === 2)
    assert.notEqual(row.origin, after.origin)
    assert.equal(row.origin < after.origin, prefix ? !aFirst : aFirst)
    claims.add([row.api, row.trial, row.origin < after.origin].join('/'))
  }
}
assert.equal(claims.size, 12)
NODE
echo 'Reproduced the focused 04 measurements, including observed failures.'
