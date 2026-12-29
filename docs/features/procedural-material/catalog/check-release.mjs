import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { targets, extras } from './design.mjs'
import { rows } from './audit.mjs'
const load = (file) =>
  readFileSync(new URL(file + '.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
const ph = rows.map((r) => r.asset_id),
  x = extras.map((e) => e[1])
const keys = ph.concat(x)
const scaled = keys
const table = (records, expected) => {
  const ids = records.map((v) => v.id)
  assert.deepEqual(ids.sort(), [...expected].sort())
  return new Map(records.map((row) => [row.id, row]))
}
const replay = load('replay')
const installed = Map.groupBy(replay, (r) => r.id)
assert.deepEqual([...installed.keys()].sort(), [...keys].sort())
const live = replay.filter((r) => r.status === 'pass')
assert.equal(live.length, 972)
assert.equal(new Set(live.map((x) => x.digest)).size, 972)
assert.equal(
  new Set(live.filter((row) => ph.includes(row.id) && !row.variant).map((row) => row.sample)).size,
  878,
)
assert.equal(installed.get('byzantine_stone_wall')[0].status, 'pass')
assert.equal(live.filter((row) => x.includes(row.id)).length, 87)
for (const id of scaled) {
  const group = installed.get(id)
  assert.ok(group.every((v) => v.status === 'pass' && v.steps > 0 && /^[a-f0-9]{64}$/.test(v.sample)))
  assert.equal(group.length, new Set(group.map((r) => r.variant)).size)
}
const normals = table(load('normal-observations'), ph)
const profiles = table(load('profiles'), scaled)
for (const { asset_id: id, files_hash } of rows) {
  const m = normals.get(id)
  assert.equal(m.key, 'nor_gl')
  assert.equal(m.revision, files_hash)
  assert.match(m.sha256, /^[a-f0-9]{64}$/)
  assert.ok(m.angleDeg.every((v) => v >= 0 && v <= 180))
}
const summary = (numbers) =>
  numbers.length
    ? {
        count: numbers.length,
        median: numbers.sort((a, b) => a - b)[Math.floor(numbers.length / 2)],
        max: numbers.at(-1),
      }
    : null
const obs = table(load('development-observations'), ph)
const detail = table(
  load('detail-observations'),
  [...obs.values()].filter((row) => row.removed === 0).map((row) => row.id),
)
const signal = (planes) => planes.some((v) => v > 1e-6)
for (const [id, row] of detail) {
  assert.equal(row.regions.length, 3, id)
  for (const planes of [...row.regions, row.coupon]) {
    assert.equal(planes.length, 4, id)
    assert.ok(
      planes.every((v) => Number.isFinite(v) && v >= 0),
      id,
    )
  }
  assert.ok(row.span > 0 && Number.isFinite(row.span), id)
  for (const n of [row.width, row.height]) assert.ok(Number.isInteger(n) && n >= 24 && n <= 8192, id)
}
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))
const actual = load('measurements')
const reference = Map.groupBy(actual, (x) => x.id)
const provenance = table(load('improvement/source'), ph)
function target(id) {
  const data = reference.get(id)
  return [...data.find((x) => x.key === provenance.get(id).colorKey).palette[1], data.find((x) => x.key === 'Rough').roughness]
}
const allPairs = new Set()
const evidence = []
for (const [id, , , , , , , metric, , scope, opponent, , flags] of targets) {
  const observation = obs.get(id)
  if (observation.blocked) {
    evidence.push([id, metric, flags, observation.blocked])
    continue
  }
  const peers = [opponent, observation.nearest]
  const other = (peer) =>
    dist(observation.observed, target(peer)) - dist(observation.observed, target(id))
  const notes = []
  if (observation.removed === 0) {
    const { regions, coupon } = detail.get(id)
    notes.push('no-change-24')
    if (!regions.some(signal)) notes.push('no-change-regions')
    if (!signal(coupon)) notes.push('no-change-coupon')
  }
  if (!observation.values.every(Number.isFinite)) notes.push('missing-control')
  for (const name of new Set(peers)) {
    if (!name || name === '-' || !obs.get(name)?.observed) {
      notes.push('missing-peer')
      continue
    }
    if (other(name) <= 0) notes.push('closer-to-' + name)
  }
  if (scope === 'peer') {
    let current = opponent
    const peersSeen = new Set()
    while (current !== id) {
      assert.ok(current && !peersSeen.has(current))
      peersSeen.add(current)
      allPairs.add([current, id].sort().join('/'))
      const next = targets.find((t) => t[0] === current)
      assert.equal(next[9], 'peer')
      current = next[10]
      if (current === opponent) throw Error('Invalid cohort ' + id)
    }
  }
  const ref = normals.get(id).angleDeg[2],
    profile = profiles.get(id).angleDeg?.[2]
  if (profile == null) notes.push('no-coverage-128')
  evidence.push([
    id,
    metric,
    flags,
    opponent,
    observation.nearest ?? '-',
    observation.margin ?? '-',
    observation.removed,
    ref,
    profile ?? '-',
    notes.join(',') || '-',
  ])
}
const observations = [...obs.values()].filter((v) => v.observed)
const pairScores = [...allPairs].map((key) => {
  const [a, b] = key.split('/')
  const score = (a, b) => dist(obs.get(a).observed, target(b)) - dist(obs.get(a).observed, target(a))
  return Math.min(score(a, b), score(b, a))
})
const device = load('device-observations')
const optics = load('proof/optical')
assert.deepEqual(optics.map((v) => v.backend).sort(), ['webgl2', 'webgpu'])
for (const o of optics) {
  assert.equal(o.states, 87)
  assert.equal(o.channels, 8352)
  assert.ok(o.maximum >= 0 && o.maximum < 0.001)
}
const check = JSON.parse(readFileSync(new URL('proof/checks.json', import.meta.url), 'utf8'))
assert.equal(check.assigned.leftRing + check.assigned.elsewhere, 0)
assert.ok(check.assigned.rightRing > 500 && check.restoredByteForByte)
const stats = {}
for (const backend of ['webgpu', 'webgl2']) {
  const raw = device.filter((r) => r.backend === backend)
  const groups = Map.groupBy(raw, (r) => r.id)
  for (const [id, measurements] of groups) {
    const initial = measurements[0],
      last = measurements.at(-1)
    assert.equal(initial.precision, undefined, id)
    assert.equal(
      measurements.length,
      1 +
        Number(initial.errors[3] >= 0.00001),
      id,
    )
    if (initial.errors[3] >= 0.00001) assert.equal(last.precision, 'full', id)
    assert.equal(
      last.errors.length,
      targets.find((t) => t[0] === id)?.[8].includes('opening') ? 5 : 4,
      id,
    )
  }
  const rows = table(
    [...groups.values()].map((measurements) => measurements.at(-1)),
    scaled,
  )
  const passed = [...rows.values()].filter((r) => {
    assert.ok(r.errors.every(Number.isFinite))
    if (r.errors.length === 5) assert.ok(r.errors[4] < 0.002)
    return r.errors.slice(0, 3).every((v) => v < 0.002) && r.errors[3] < 0.00001
  })
  stats[backend] = {
    pass: passed.length,
    failed: [...rows.values()].filter((r) => !passed.includes(r)).map((r) => r.id),
    full: [...rows.values()].filter((r) => r.precision === 'full').length,
    max: [0, 1, 2, 3].map((i) => Math.max(...[...rows.values()].map((r) => r.errors[i]))),
  }
  assert.equal(passed.length, scaled.length)
}
const result = {
  keys: keys.length,
  live: live.length,
  profiles: profiles.size,
  firstCloser: observations.filter((s) => s.margin > 0).length,
  otherCloser: observations.filter((s) => s.margin < 0).length,
  missing: observations.filter((s) => s.margin === null).length,
  allPairs: pairScores.length,
  pairedBothCloser: pairScores.filter((v) => v > 0).length,
  removedZero: observations.filter((s) => !s.removed).length,
  closerLook: {
    total: detail.size,
    regions: [...detail.values()].filter((r) => r.regions.some(signal)).length,
    coupon: [...detail.values()].filter((r) => signal(r.coupon)).length,
    neither: [...detail.values()]
      .filter((r) => !signal(r.coupon) && !r.regions.some(signal))
      .map((r) => r.id),
  },
  distances: [0, 1, 2, 3].map((i) =>
    summary(observations.map((r) => r.values[i]).filter(Number.isFinite)),
  ),
  deltaAngle90Deg: summary(
    evidence.filter((r) => Number.isFinite(r[8])).map((r) => Math.abs(r[7] - r[8])),
  ),
  stats,
}
if (process.argv.includes('--tsv')) {
  console.log('id\tmetric\treview\tfirst\tnearest\tmargin\tremoved\trefP90Deg\tdevP90Deg\tdiagnostics')
  for (const e of evidence)
    console.log((e.length === 4 ? [...e.slice(0, 3), '-', '-', '-', '-', '-', '-', e[3]] : e).join('\t'))
} else console.log(JSON.stringify(result, null, 2))
