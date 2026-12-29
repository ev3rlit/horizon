// A replayable inventory for the two endpoints including alternate colors and all
// aliases of the default X states. The 25 aliases are not counted as new assets.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hash, read, lines } from './reference.mjs'
const [root, cmd = 'verify'] = process.argv.slice(2)
assert.ok(['freeze', 'verify'].includes(cmd))
const final = new Map(lines('after.jsonl').map((row) => [row.id, row]))
const published = lines('../replay.jsonl')
const key = ({ id, variant }) => id + (variant ? '~' + variant : '')
const catalog = new Map(published.map((x) => [key(x), x]))
assert.equal(catalog.size, 972)
const body = (dir) =>
  readdirSync(join(root, dir))
    .filter((n) => n.endsWith('.json'))
    .map((s) => s.slice(0, -5))
    .sort()
const records = []
const comparisons = {}
for (const stage of ['A', 'final']) {
  const before = stage === 'A'
  const names = body(cmd === 'freeze' && !before ? 'C1' : stage)
  assert.equal(names.length, 997)
  assert.equal(new Set(names.map((s) => s.split('~')[0])).size, 903)
  let aliases = 0
  for (const name of names) {
    const id = name.split('~')[0],
      entry = final.get(id)
    const source = cmd === 'freeze' && !before ? entry.stage : stage
    const file = join(root, source, name)
    const row = read(file + '.json')
    assert.equal(key(row), name)
    assert.equal(hash(readFileSync(file + '.bin')), row.sha256, name)
    if (!before) {
      const printed = catalog.get(name)
      if (printed) {
        // A bundle pins its host and dependency versions too. Its digest is
        // checked separately in verify-bundles.mts, against the packed bundle.
        assert.equal(printed.steps, row.steps, name)
      } else {
        assert.ok(entry.family.startsWith('X') && name === id)
        // The explicit default carries a named state in the graph. Its substrate
        // must reproduce the unnamed form even though its source identity differs.
        const states = published.filter((r) => r.id === id)
        assert.ok(
          states.some((s) => read(join(root, source, key(s) + '.json')).sha256 === row.sha256),
          id,
        )
        aliases++
      }
      if (name === id) {
        assert.equal(row.digest, entry.digest)
        if (entry.raw) assert.equal(row.sha256, entry.raw)
      }
    }
    records.push({ stage, name, digest: row.digest, key: row.key, sha256: row.sha256 })
  }
  if (!before) assert.equal(aliases, 25)
  comparisons[stage] = names
}
const change = (side) =>
  comparisons[side].filter((n) => !comparisons[side === 'A' ? 'final' : 'A'].includes(n))
assert.deepEqual(change('A'), ['fabric_pattern_07~col_1'])
assert.deepEqual(change('final'), ['fabric_pattern_07~col_03'])
const journal = records.map((r) => JSON.stringify(r) + '\n').join('')
const uri = new URL('frozen-graphs.jsonl', import.meta.url)
if (cmd === 'freeze') writeFileSync(uri, journal, { flag: 'wx' })
else assert.equal(hash(journal), hash(readFileSync(uri)))
console.log(
  JSON.stringify({
    checked: records.length,
    controls: 997,
    current: 997,
    aliases: 25,
    published: 972,
    sha256: hash(journal),
  }),
)
