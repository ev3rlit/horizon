// No engine imports. Drive the example's pure decision function directly and
// reconstruct both the final public projection and the first tick after restore.
import { initial, decide } from '../../../../examples/multi-world-runtime/lab/settlement.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const bytes = (name) => readFileSync(new URL(name, import.meta.url))
const read = (name) => JSON.parse(bytes(name))
const hash = (data) => createHash('sha256').update(data).digest('hex')
function digest(data) {
  return hash(
    JSON.stringify(data, (_, v) => {
      if (Object.is(v, -0)) return { $minusZero: true }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      )
    }),
  )
}
const file = 'examples/multi-world-runtime/lab/settlement.ts'
assert.equal(hash(bytes('../../../../' + file)), read('inputs-F1.json').sources[file])
const { E2: n } = read('draw.json').selected
const rows = read('manifest.json').rows.filter((r) => r.id === 'E2')
assert.equal(rows.length, 8)
const state = initial()
for (let tick = 1; tick <= 86; tick++) decide(state, tick, [])
const frames = Array.from({ length: n }, (_, i) => {
  const copy = structuredClone(state)
  copy.store.key = i + 1
  return { id: 'Village' + (i + 1), generation: i + 2, state: copy, tick: 86, log: [] }
})
function step() {
  return frames.flatMap((f) => {
    const changes = []
    decide(f.state, ++f.tick, changes)
    if (f.log.length < 512) f.log.push(...changes)
    return changes.map((decision) => ({ id: f.id, decision }))
  })
}
const log = Array.from({ length: 120 }, step)
const result = digest({ frames, log }),
  checkpoints = {}
for (const row of rows)
  for (const side of row.order) {
    const raw = JSON.parse(gunzipSync(bytes('data/' + row.key + '-' + side + '.json.gz')))
    const { actual, expected, checkpoint } = raw.audit[0].world
    assert.equal(actual, result, row.key)
    assert.equal(expected, result, row.key)
    assert.equal((checkpoints[row[side]] ??= checkpoint), checkpoint)
  }
assert.notEqual(checkpoints.S, checkpoints.D)
const next = step()
const resumed = digest({ frames, records: next })
const matchingArms = rows.length * 2
const restored = read('worlds.json')
assert.deepEqual(
  restored.map((r) => r.policy),
  ['S', 'D'],
)
for (const item of restored) {
  const image = gunzipSync(bytes('worlds/' + item.policy + '.gz'))
  assert.equal(digest(Array.from(image)), checkpoints[item.policy])
  assert.equal(image.byteLength, item.bytes)
  assert.equal(item.commit, 209)
  assert.equal(item.checkpoint, checkpoints[item.policy])
  assert.equal(item.resumed, resumed)
  assert.equal(item.to, 2)
  assert.equal(item.from, item.policy === 'S' ? 0 : 9)
  assert.equal(item.learning, 'resumed')
}
console.log(
  JSON.stringify(
    {
      villages: n,
      rows: 120 * n,
      decisions: log.flat().length,
      result,
      matchingArms,
      checkpoints,
      resumed,
    },
    null,
    2,
  ),
)
